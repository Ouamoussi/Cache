import { useEffect, useRef, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { AlertCircle, Camera, Check, Shield, X } from 'lucide-react';
import { CacheLogoMark } from './CacheLogo';
import {
  checkHandleInFirestore,
  createOnboardingProfile,
  signInWithGoogleAccount,
  signOutFirebase,
} from '../lib/firebaseDb';
import { cacheApi } from '../lib/api';
import type { UserProfile } from '../types/cache';

interface AuthGateProps {
  firebaseUser: FirebaseUser | null;
  onAuthenticated: (user: UserProfile, idToken: string) => void;
}

function resizeAvatarToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 220;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable.'));
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        ctx.drawImage(
          img,
          (img.naturalWidth - side) / 2,
          (img.naturalHeight - side) / 2,
          side,
          side,
          0,
          0,
          size,
          size
        );
        resolve(canvas.toDataURL('image/webp', 0.8));
      };
      img.onerror = () => reject(new Error('Could not load selected image.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

export function AuthGate({ firebaseUser, onAuthenticated }: AuthGateProps) {
  const [displayName, setDisplayName] = useState(firebaseUser?.displayName || '');
  const [handleInput, setHandleInput] = useState('#');
  const [grade, setGrade] = useState<'7th Grade' | '8th Grade' | '9th Grade' | 'Other'>('9th Grade');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [handleCheck, setHandleCheck] = useState<{
    status: 'idle' | 'checking' | 'ok' | 'bad';
    isMe?: boolean;
    message: string;
  }>({ status: 'idle', message: '' });

  const [meClaimOpen, setMeClaimOpen] = useState(false);
  const [meSentence, setMeSentence] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (firebaseUser?.displayName && !displayName) {
      setDisplayName(firebaseUser.displayName);
    }
  }, [firebaseUser?.displayName, displayName]);

  useEffect(() => {
    if (!firebaseUser) return;
    const raw = handleInput.trim();
    if (!raw || raw === '#') {
      setHandleCheck({ status: 'idle', message: '' });
      return;
    }
    const timer = window.setTimeout(async () => {
      setHandleCheck({ status: 'checking', message: 'Checking...' });
      try {
        const res = await checkHandleInFirestore(raw);
        setHandleCheck({
          status: res.available ? 'ok' : res.isMe ? 'idle' : 'bad',
          isMe: res.isMe,
          message: res.reason,
        });
      } catch {
        setHandleCheck({ status: 'idle', message: '' });
      }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [handleInput, firebaseUser]);

  useEffect(() => {
    if (handleInput.trim().toLowerCase() !== '#me') {
      setMeClaimOpen(false);
      setMeSentence('');
    }
  }, [handleInput]);

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setError('');
    try {
      await signInWithGoogleAccount();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await resizeAvatarToDataUrl(file);
      setAvatarUrl(dataUrl);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Avatar upload failed.');
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setBusy(true);
    setError('');
    try {
      const normalized = handleInput.trim().startsWith('#')
        ? handleInput.trim().toLowerCase()
        : `#${handleInput.trim().toLowerCase()}`;

      let claimMeApproved = false;
      const idToken = await firebaseUser.getIdToken();

      if (normalized === '#me') {
        if (!meClaimOpen) {
          const status = await cacheApi.getMeStatus();
          if (status.claimed) {
            setError('#me has already been claimed.');
            return;
          }
          setMeClaimOpen(true);
          return;
        }
        if (!meSentence.trim()) {
          setError('Type the verification sentence to activate #me.');
          return;
        }
        await cacheApi.claimMeVerify(idToken, {
          sentence: meSentence,
          firebaseUid: firebaseUser.uid,
        });
        claimMeApproved = true;
      }

      const profile = await createOnboardingProfile({
        firebaseUser,
        handle: normalized,
        displayName: displayName.trim(),
        grade,
        avatarUrl,
        claimMeApproved,
      });

      onAuthenticated(profile, idToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not finish profile setup.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[#FAFAFA] dark:bg-[#0A0A0D] text-neutral-900 dark:text-neutral-50 flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
        {/* Brand Column */}
        <div className="lg:col-span-6 space-y-5">
          <div className="flex items-center gap-2.5 text-neutral-950 dark:text-white">
            <CacheLogoMark className="h-8 w-8" />
            <span className="font-display font-bold text-2xl tracking-tight">Cache</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight leading-tight text-neutral-950 dark:text-white">
            Real chats, your own #handle, powered by Firebase.
          </h1>
          <p className="text-sm sm:text-base text-neutral-600 dark:text-neutral-400 leading-relaxed max-w-md">
            Sign in with Google to message friends by <span className="font-mono text-xs">#handle</span> with automatic per-message ETE token challenges, callable <span className="font-mono text-xs">@cache</span> verification, Cimgr image compression, and downloadable on-device <span className="font-mono text-xs">Qwen3.5</span> / <span className="font-mono text-xs">Gemma 3</span> models.
          </p>
          <div className="space-y-2 pt-2 text-xs text-neutral-500 dark:text-neutral-400">
            <p>· Cloud-synced accounts, DMs, group chats, and one-tap 720p Instants stored in Firestore.</p>
            <p>· Every message runs an automatic HMAC-SHA256 ETE challenge verified by the API.</p>
            <p>· Unique <span className="font-mono">#handle</span> registry — <span className="font-mono">#me</span> is reserved for one-time admin verification.</p>
          </div>
        </div>

        {/* Sign-In or Onboarding Card */}
        <div className="lg:col-span-6">
          <div className="rounded-3xl bg-white dark:bg-[#121217] border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8 space-y-6">
            {!firebaseUser ? (
              <div className="space-y-5">
                <div className="space-y-1.5">
                  <h2 className="text-lg font-display font-bold">Welcome to Cache</h2>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    Sign in with Google to access your chats, Caches, and profile securely across devices.
                  </p>
                </div>

                {error && (
                  <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 rounded-lg">
                    {error}
                  </p>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGoogleSignIn}
                  className="w-full h-12 rounded-xl bg-[#0066FF] hover:bg-[#0055D6] disabled:opacity-50 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2.5"
                >
                  <Shield className="h-4 w-4" />
                  <span>{busy ? 'Opening Google Sign-In...' : 'Continue with Google'}</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleCompleteOnboarding} className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-display font-bold">Pick your #handle</h2>
                    <p className="text-xs text-neutral-500 mt-0.5 truncate">
                      Signed in as {firebaseUser.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => signOutFirebase()}
                    className="text-xs text-neutral-500 hover:underline shrink-0"
                  >
                    Switch account
                  </button>
                </div>

                <div className="flex items-center gap-4">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    onChange={handleAvatarChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="h-16 w-16 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 overflow-hidden flex items-center justify-center shrink-0 transition-colors"
                    aria-label="Upload profile picture"
                  >
                    {avatarUrl ? (
                      <img src={avatarUrl} alt="Preview" className="h-full w-full object-cover" />
                    ) : (
                      <Camera className="h-5 w-5 text-neutral-500" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs font-semibold">Custom profile picture</div>
                    <div className="flex items-center gap-2 text-xs text-neutral-500">
                      <button
                        type="button"
                        onClick={() => fileRef.current?.click()}
                        className="text-[#0066FF] hover:underline font-medium"
                      >
                        {avatarUrl ? 'Change photo' : 'Upload photo'}
                      </button>
                      {avatarUrl && (
                        <button
                          type="button"
                          onClick={() => setAvatarUrl(null)}
                          className="text-neutral-400 hover:text-neutral-600 inline-flex items-center gap-0.5"
                        >
                          <X className="h-3 w-3" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
                    Display name
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Yasser"
                    className="w-full h-11 px-3.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
                    Handle
                  </label>
                  <input
                    type="text"
                    required
                    value={handleInput}
                    onChange={(e) => {
                      const v = e.target.value;
                      setHandleInput(v.startsWith('#') ? v : `#${v.replace(/^#+/, '')}`);
                    }}
                    placeholder="#yasser"
                    className="w-full h-11 px-3.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
                  />
                  {handleCheck.message && (
                    <p
                      className={`mt-1.5 text-xs flex items-center gap-1 ${
                        handleCheck.status === 'ok'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : handleCheck.status === 'bad'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {handleCheck.status === 'ok' && <Check className="h-3.5 w-3.5" />}
                      {handleCheck.status === 'bad' && <AlertCircle className="h-3.5 w-3.5" />}
                      <span>{handleCheck.message}</span>
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
                    Grade
                  </label>
                  <select
                    value={grade}
                    onChange={(e) => setGrade(e.target.value as typeof grade)}
                    className="w-full h-11 px-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121217] text-sm focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
                  >
                    <option value="7th Grade">7th Grade</option>
                    <option value="8th Grade">8th Grade</option>
                    <option value="9th Grade">9th Grade</option>
                    <option value="Other">Other</option>
                  </select>
                </div>

                {meClaimOpen && (
                  <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 space-y-2.5">
                    <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                      One-time #me verification
                    </div>
                    <p className="text-[11px] text-amber-800/90 dark:text-amber-200/80 leading-relaxed">
                      Type the required verification sentence below to activate <span className="font-mono">#me</span> with admin privileges. This step only happens once.
                    </p>
                    <input
                      type="text"
                      required
                      autoFocus
                      value={meSentence}
                      onChange={(e) => setMeSentence(e.target.value)}
                      placeholder="Type verification sentence..."
                      className="w-full h-10 px-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-[#121217] text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                    />
                  </div>
                )}

                {error && (
                  <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 rounded-lg">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-11 rounded-xl bg-[#0066FF] hover:bg-[#0055D6] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                >
                  {busy
                    ? 'Saving...'
                    : meClaimOpen
                      ? 'Verify & Activate #me'
                      : 'Enter Cache'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
