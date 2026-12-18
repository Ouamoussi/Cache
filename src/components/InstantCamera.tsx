import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, Upload, X } from 'lucide-react';
import { publishFirestoreCache } from '../lib/firebaseDb';
import type { CacheInstant, UserProfile } from '../types/cache';

interface InstantCameraProps {
  currentUser: UserProfile;
  accentHex: string;
  onSent: (cache: CacheInstant) => void;
  onClose: () => void;
}

const MAX_RECORD_MS = 60_000;

export function InstantCamera({ currentUser, accentHex, onSent, onClose }: InstantCameraProps) {
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [sending, setSending] = useState(false);
  const [flash, setFlash] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordPct, setRecordPct] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const pressTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);
  const recordTickRef = useRef<number | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement>(null);
  const isHoldRecordingRef = useRef(false);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopStream();
      setCameraReady(false);
      setCameraError('');
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Live camera is unavailable in this browser. Use the button below to snap and send instantly.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: mode, width: { ideal: 720 }, height: { ideal: 1280 } },
          audio: true,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraReady(true);
      } catch {
        // Retry without audio (e.g. mic denied or desktop webcam without mic)
        try {
          const videoOnly = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: mode, width: { ideal: 720 }, height: { ideal: 1280 } },
            audio: false,
          });
          streamRef.current = videoOnly;
          if (videoRef.current) {
            videoRef.current.srcObject = videoOnly;
            await videoRef.current.play().catch(() => {});
          }
          setCameraReady(true);
        } catch (err) {
          setCameraError(
            err instanceof Error
              ? err.message
              : 'Camera access denied. Use system capture below to snap and send immediately.'
          );
        }
      }
    },
    [stopStream]
  );

  useEffect(() => {
    startCamera(facing);
    return () => {
      if (pressTimerRef.current) window.clearTimeout(pressTimerRef.current);
      if (recordTickRef.current) window.clearInterval(recordTickRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      stopStream();
    };
  }, [facing, startCamera, stopStream]);

  const publishDataUrlImmediately = useCallback(
    async (dataUrl: string, mediaType: 'image' | 'video', durationSec: number) => {
      setSending(true);
      setCameraError('');
      try {
        const created = await publishFirestoreCache(currentUser, {
          caption: '',
          location: '',
          audioLabel: mediaType === 'video' ? 'Instant audio' : 'Instant',
          mediaUrl: dataUrl,
          mediaType,
          durationSec: Math.min(60, Math.max(1, Math.round(durationSec))),
        });
        stopStream();
        onSent(created);
      } catch (err) {
        setCameraError(err instanceof Error ? err.message : 'Could not send Instant.');
        setSending(false);
      }
    },
    [currentUser, onSent, stopStream]
  );

  // One tap -> snap 720p photo and immediately send!
  const snapAndSendPhoto = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !cameraReady || sending) return;

    setFlash(true);
    window.setTimeout(() => setFlash(false), 160);

    const vw = video.videoWidth || 720;
    const vh = video.videoHeight || 1280;
    const maxDim = 720;
    const scale = Math.max(vw, vh) > maxDim ? maxDim / Math.max(vw, vh) : 1;
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (facing === 'user') {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, w, h);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    await publishDataUrlImmediately(dataUrl, 'image', 15);
  }, [cameraReady, sending, facing, publishDataUrlImmediately]);

  // Hold shutter -> record video up to 60s and send immediately on release!
  const startRecording = useCallback(() => {
    const stream = streamRef.current;
    if (!stream || typeof MediaRecorder === 'undefined' || sending) return;

    try {
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : MediaRecorder.isTypeSupported('video/mp4')
          ? 'video/mp4'
          : '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 350_000 })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        if (recordTickRef.current) {
          window.clearInterval(recordTickRef.current);
          recordTickRef.current = null;
        }
        setRecording(false);
        setRecordPct(0);
        const durationSec = Math.max(1, (Date.now() - recordStartRef.current) / 1000);
        const blobType = mimeType.includes('mp4') ? 'video/mp4' : 'video/webm';
        const blob = new Blob(chunksRef.current, { type: blobType });
        if (blob.size < 1024) return;

        const reader = new FileReader();
        reader.onload = () => {
          publishDataUrlImmediately(String(reader.result), 'video', durationSec);
        };
        reader.readAsDataURL(blob);
      };

      recorderRef.current = recorder;
      recordStartRef.current = Date.now();
      isHoldRecordingRef.current = true;
      setRecording(true);
      setRecordPct(0);
      recorder.start();

      recordTickRef.current = window.setInterval(() => {
        const elapsed = Date.now() - recordStartRef.current;
        const pct = Math.min(100, (elapsed / MAX_RECORD_MS) * 100);
        setRecordPct(pct);
        if (elapsed >= MAX_RECORD_MS && recorderRef.current?.state === 'recording') {
          recorderRef.current.stop();
        }
      }, 100);
    } catch {
      isHoldRecordingRef.current = false;
      setRecording(false);
    }
  }, [sending, publishDataUrlImmediately]);

  const handleShutterDown = () => {
    if (!cameraReady || sending) return;
    isHoldRecordingRef.current = false;
    pressTimerRef.current = window.setTimeout(() => {
      startRecording();
    }, 260);
  };

  const handleShutterUp = () => {
    if (pressTimerRef.current) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    if (isHoldRecordingRef.current && recorderRef.current?.state === 'recording') {
      isHoldRecordingRef.current = false;
      recorderRef.current.stop();
      return;
    }
    if (!sending) {
      snapAndSendPhoto();
    }
  };

  const handleFallbackCapture = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 4.2 * 1024 * 1024) {
      setCameraError('Please pick a smaller photo or shorter clip (under 4 MB).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      if (file.type.startsWith('video/')) {
        const probe = document.createElement('video');
        probe.preload = 'metadata';
        probe.onloadedmetadata = () => {
          const dur = Math.round(probe.duration);
          if (dur > 60) {
            setCameraError(`Caches are limited to 60 seconds (selected clip is ${dur}s).`);
            return;
          }
          publishDataUrlImmediately(dataUrl, 'video', Math.max(1, dur));
        };
        probe.onerror = () => publishDataUrlImmediately(dataUrl, 'video', 15);
        probe.src = dataUrl;
      } else if (file.type.startsWith('image/')) {
        publishDataUrlImmediately(dataUrl, 'image', 15);
      }
    };
    reader.readAsDataURL(file);
  };

  const ringRadius = 38;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - recordPct / 100);

  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col justify-between select-none">
      {/* Live Viewfinder */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 w-full h-full object-cover ${
          facing === 'user' ? '-scale-x-100' : ''
        }`}
      />

      {flash && <div className="absolute inset-0 bg-white/80 pointer-events-none z-20" />}

      {/* Top Overlay Controls */}
      <div className="relative z-10 pt-safe px-4 pt-4 pb-6 bg-gradient-to-b from-black/70 to-transparent flex items-center justify-between text-white">
        <button
          type="button"
          onClick={() => {
            stopStream();
            onClose();
          }}
          aria-label="Close camera"
          className="h-11 w-11 rounded-full bg-black/40 backdrop-blur-xs flex items-center justify-center"
        >
          <X className="h-5 w-5" />
        </button>

        <span className="text-xs font-medium tracking-wide text-white/90">
          {sending
            ? 'Sending Instant...'
            : recording
              ? 'Recording · Release to send'
              : 'Tap for photo · Hold for ≤60s video'}
        </span>

        <button
          type="button"
          onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}
          aria-label="Flip camera"
          className="h-11 w-11 rounded-full bg-black/40 backdrop-blur-xs flex items-center justify-center"
        >
          <RefreshCw className="h-5 w-5" />
        </button>
      </div>

      {/* Fallback message if camera unavailable */}
      {cameraError && (
        <div className="relative z-10 mx-6 p-5 rounded-2xl bg-neutral-900/90 text-white text-center space-y-4">
          <p className="text-sm leading-relaxed text-neutral-200">{cameraError}</p>
          <button
            type="button"
            disabled={sending}
            onClick={() => fallbackInputRef.current?.click()}
            className="px-5 py-3 rounded-xl text-white text-sm font-semibold inline-flex items-center gap-2"
            style={{ backgroundColor: accentHex }}
          >
            <Camera className="h-4 w-4" />
            <span>{sending ? 'Sending...' : 'Open Camera & Send'}</span>
          </button>
        </div>
      )}

      {/* Bottom Shutter Bar */}
      <div className="relative z-10 pb-safe px-8 pb-8 pt-6 bg-gradient-to-t from-black/75 to-transparent flex items-center justify-between">
        <input
          ref={fallbackInputRef}
          type="file"
          accept="image/*,video/*"
          capture="environment"
          onChange={handleFallbackCapture}
          className="hidden"
        />

        <button
          type="button"
          disabled={sending}
          onClick={() => fallbackInputRef.current?.click()}
          aria-label="Pick photo or video to send instantly"
          className="h-12 w-12 rounded-full bg-white/15 backdrop-blur-xs text-white flex items-center justify-center hover:bg-white/25 transition-colors"
        >
          <Upload className="h-5 w-5" />
        </button>

        {/* Instants One-Tap / Press-Hold Shutter */}
        <button
          type="button"
          disabled={sending || !cameraReady}
          onPointerDown={handleShutterDown}
          onPointerUp={handleShutterUp}
          onPointerCancel={() => {
            if (pressTimerRef.current) window.clearTimeout(pressTimerRef.current);
          }}
          aria-label="Capture and immediately send Cache"
          className="relative h-24 w-24 flex items-center justify-center disabled:opacity-50"
        >
          <svg className="absolute inset-0 -rotate-90" viewBox="0 0 88 88">
            <circle
              cx="44"
              cy="44"
              r={ringRadius}
              fill="none"
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="5"
            />
            {recording && (
              <circle
                cx="44"
                cy="44"
                r={ringRadius}
                fill="none"
                stroke="#F43F5E"
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
              />
            )}
          </svg>
          <span
            className={`rounded-full transition-transform ${
              recording ? 'h-12 w-12 bg-rose-500 scale-90 rounded-xl' : 'h-16 w-16 bg-white'
            }`}
          />
        </button>

        <div className="h-12 w-12" />
      </div>
    </div>
  );
}
