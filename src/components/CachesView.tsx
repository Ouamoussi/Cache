import { useEffect, useState } from 'react';
import {
  Camera,
  Heart,
  MessageCircle,
  Pause,
  Play,
  Send,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { CacheInstant, UserProfile } from '../types/cache';
import { Avatar } from './Avatar';
import { InstantCamera } from './InstantCamera';
import {
  addFirestoreCacheComment,
  listFirestoreCaches,
  toggleFirestoreCacheLike,
} from '../lib/firebaseDb';

interface CachesViewProps {
  currentUser: UserProfile;
  accentHex: string;
  autoOpenCamera?: boolean;
  onCameraClosed?: () => void;
  onShareToChat: (cache: CacheInstant) => void;
  onInstantSent?: () => void;
}

export function CachesView({
  currentUser,
  accentHex,
  autoOpenCamera = false,
  onCameraClosed,
  onShareToChat,
  onInstantSent,
}: CachesViewProps) {
  const [caches, setCaches] = useState<CacheInstant[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState<string>('');
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [commentCacheId, setCommentCacheId] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState('');
  const [cameraOpen, setCameraOpen] = useState(autoOpenCamera);
  const [error, setError] = useState('');

  useEffect(() => {
    if (autoOpenCamera) setCameraOpen(true);
  }, [autoOpenCamera]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listFirestoreCaches(currentUser.id)
      .then((list) => {
        if (!cancelled) {
          setCaches(list);
          setActiveId(list[0]?.id || '');
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load Caches.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUser.id]);

  const activeCache = caches.find((c) => c.id === activeId) ?? caches[0] ?? null;
  const commentingCache = caches.find((c) => c.id === commentCacheId) ?? null;

  useEffect(() => {
    setProgress(0);
  }, [activeCache?.id]);

  useEffect(() => {
    if (!activeCache || paused) return;
    const durationMs = Math.min(60, Math.max(5, activeCache.durationSec)) * 1000;
    const tick = 100;
    const timer = window.setInterval(() => {
      setProgress((prev) => {
        const next = prev + (tick / durationMs) * 100;
        return next >= 100 ? 0 : next;
      });
    }, tick);
    return () => window.clearInterval(timer);
  }, [activeCache, paused]);

  const handleToggleLike = async (item: CacheInstant) => {
    try {
      const res = await toggleFirestoreCacheLike(
        item.id,
        currentUser.id,
        item.likedByMe,
        item.likes
      );
      setCaches((prev) =>
        prev.map((c) => (c.id === item.id ? { ...c, likes: res.likes, likedByMe: res.likedByMe } : c))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update like.');
    }
  };

  const handleCommentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentingCache || !commentDraft.trim()) return;
    try {
      const comment = await addFirestoreCacheComment(
        commentingCache.id,
        currentUser,
        commentDraft.trim()
      );
      setCaches((prev) =>
        prev.map((c) =>
          c.id === commentingCache.id ? { ...c, comments: [...c.comments, comment] } : c
        )
      );
      setCommentDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post comment.');
    }
  };

  const handleCloseCamera = () => {
    setCameraOpen(false);
    onCameraClosed?.();
  };

  const handleInstantSent = (created: CacheInstant) => {
    setCaches((prev) => [created, ...prev]);
    setActiveId(created.id);
    setCameraOpen(false);
    onCameraClosed?.();
    onInstantSent?.();
  };

  return (
    <div className="min-h-[calc(100dvh-112px)] lg:min-h-[100dvh] px-4 sm:px-8 py-6 lg:py-8 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-neutral-200 dark:border-neutral-800/90">
        <div>
          <h1 className="text-2xl lg:text-3xl font-display font-bold tracking-tight">Caches</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
            Tap the camera to snap and send immediately — synced live with Firestore. 720p · ≤60s.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCameraOpen(true)}
          className="px-4 py-2.5 rounded-full text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 active:scale-95 transition-transform"
          style={{ backgroundColor: accentHex }}
        >
          <Camera className="h-4 w-4" />
          <span>Snap Instant</span>
        </button>
      </div>

      {error && (
        <div className="mt-6 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs">
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-16 text-center text-sm text-neutral-500">Loading Caches...</div>
      ) : caches.length === 0 ? (
        <div className="py-20 text-center max-w-md mx-auto space-y-5">
          <button
            type="button"
            onClick={() => setCameraOpen(true)}
            aria-label="Open Instant camera"
            className="mx-auto h-20 w-20 rounded-full text-white flex items-center justify-center active:scale-95 transition-transform shadow-lg"
            style={{ backgroundColor: accentHex }}
          >
            <Camera className="h-9 w-9" />
          </button>
          <div className="space-y-2">
            <h2 className="text-lg font-display font-semibold">No Caches yet</h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              Tap the camera button, shoot a 720p photo or hold for a short clip, and it sends immediately.
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {activeCache && (
            <div className="lg:col-span-6 xl:col-span-5 flex justify-center lg:justify-start">
              <div className="relative w-full max-w-[390px] aspect-[9/16] max-h-[700px] rounded-[28px] overflow-hidden bg-neutral-950 select-none">
                {activeCache.mediaType === 'video' ? (
                  <video
                    key={activeCache.id}
                    src={activeCache.mediaUrl}
                    autoPlay={!paused}
                    loop
                    muted={muted}
                    playsInline
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <img
                    src={activeCache.mediaUrl}
                    alt={activeCache.caption || 'Cache Instant'}
                    className="h-full w-full object-cover"
                  />
                )}

                <div className="absolute inset-x-0 top-0 p-4 bg-gradient-to-b from-black/70 via-black/25 to-transparent">
                  <div className="h-1 w-full rounded-full bg-white/30 overflow-hidden mb-3">
                    <div
                      className="h-full bg-white transition-[width] duration-100 ease-linear"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-white">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        src={activeCache.authorAvatarUrl || undefined}
                        name={activeCache.authorName}
                        initials={activeCache.authorName.slice(0, 2).toUpperCase()}
                        size="sm"
                        className="ring-1 ring-white/40"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">
                          {activeCache.authorName}{' '}
                          <span className="font-mono text-xs opacity-75">{activeCache.authorHandle}</span>
                        </div>
                        <div className="text-[11px] text-white/80 tabular-nums truncate">
                          {activeCache.resolution} · {activeCache.durationSec}s · {activeCache.postedAt}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPaused((p) => !p)}
                        className="h-9 w-9 rounded-full flex items-center justify-center text-white hover:bg-white/15"
                      >
                        {paused ? <Play className="h-4 w-4 fill-white" /> : <Pause className="h-4 w-4 fill-white" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMuted((m) => !m)}
                        className="h-9 w-9 rounded-full flex items-center justify-center text-white hover:bg-white/15"
                      >
                        {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="absolute inset-x-0 bottom-0 p-5 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white">
                  <div className="flex items-end justify-between gap-4">
                    <div className="min-w-0 space-y-1.5">
                      {activeCache.caption && <p className="text-sm leading-snug line-clamp-3">{activeCache.caption}</p>}
                      <p className="text-xs text-white/75 truncate">
                        {[activeCache.location, activeCache.audioLabel].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <div className="flex flex-col items-center gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleLike(activeCache)}
                        className="flex flex-col items-center gap-0.5 text-white"
                      >
                        <Heart className={`h-6 w-6 ${activeCache.likedByMe ? 'fill-rose-500 text-rose-500' : ''}`} />
                        <span className="text-[11px] tabular-nums">{activeCache.likes}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCommentCacheId(activeCache.id)}
                        className="flex flex-col items-center gap-0.5 text-white"
                      >
                        <MessageCircle className="h-6 w-6" />
                        <span className="text-[11px] tabular-nums">{activeCache.comments.length}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onShareToChat(activeCache)}
                        className="flex flex-col items-center gap-0.5 text-white"
                      >
                        <Send className="h-5 w-5" />
                        <span className="text-[11px]">Share</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="lg:col-span-6 xl:col-span-7 space-y-4">
            <h2 className="text-base font-display font-semibold">Recent Instants ({caches.length})</h2>
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800/80 border-t border-b border-neutral-200 dark:border-neutral-800/80">
              {caches.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveId(item.id)}
                  className={`w-full py-4 px-2 flex items-center gap-4 text-left transition-colors ${
                    item.id === activeCache?.id
                      ? 'bg-neutral-100/80 dark:bg-neutral-900/70'
                      : 'hover:bg-neutral-50 dark:hover:bg-neutral-900/40'
                  }`}
                >
                  <div className="h-24 w-16 rounded-xl overflow-hidden bg-neutral-200 dark:bg-neutral-800 shrink-0">
                    {item.mediaType === 'video' ? (
                      <video src={item.mediaUrl} muted className="h-full w-full object-cover" />
                    ) : (
                      <img src={item.mediaUrl} alt={item.caption || 'Cache'} className="h-full w-full object-cover" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold truncate">
                        {item.authorName} <span className="font-mono text-xs text-neutral-500">{item.authorHandle}</span>
                      </span>
                      <span className="text-xs text-neutral-500 tabular-nums shrink-0">
                        {item.resolution} · {item.durationSec}s
                      </span>
                    </div>
                    <p className="text-xs text-neutral-600 dark:text-neutral-300 line-clamp-2">
                      {item.caption || item.audioLabel}
                    </p>
                    <div className="text-[11px] text-neutral-500 tabular-nums">
                      {item.likes} likes · {item.comments.length} comments · {item.postedAt}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* One-Tap Live Instant Camera */}
      {cameraOpen && (
        <InstantCamera
          currentUser={currentUser}
          accentHex={accentHex}
          onSent={handleInstantSent}
          onClose={handleCloseCamera}
        />
      )}

      {/* Comments Drawer */}
      {commentingCache && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#141419] border border-neutral-200 dark:border-neutral-800 max-h-[80vh] flex flex-col">
            <div className="px-5 py-4 flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800">
              <h3 className="text-sm font-display font-semibold">Comments</h3>
              <button
                type="button"
                onClick={() => setCommentCacheId(null)}
                className="h-8 w-8 rounded-full flex items-center justify-center text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto cache-scroll p-5 space-y-4">
              {commentingCache.comments.length === 0 ? (
                <p className="text-sm text-neutral-500 text-center py-6">No comments yet.</p>
              ) : (
                commentingCache.comments.map((c) => (
                  <div key={c.id} className="space-y-0.5">
                    <div className="flex items-baseline gap-2">
                      <span className="text-xs font-semibold">{c.authorName}</span>
                      <span className="text-[11px] font-mono text-neutral-400">{c.authorHandle}</span>
                      <span className="text-[11px] text-neutral-400 tabular-nums">{c.timestamp}</span>
                    </div>
                    <p className="text-sm text-neutral-700 dark:text-neutral-300">{c.text}</p>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleCommentSubmit} className="p-4 pb-safe border-t border-neutral-200 dark:border-neutral-800 flex gap-2">
              <input
                type="text"
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.target.value)}
                placeholder="Write a comment..."
                className="flex-1 h-10 px-4 rounded-full bg-neutral-100 dark:bg-neutral-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
              />
              <button
                type="submit"
                disabled={!commentDraft.trim()}
                className="px-4 h-10 rounded-full text-white text-xs font-semibold disabled:opacity-40"
                style={{ backgroundColor: accentHex }}
              >
                Post
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
