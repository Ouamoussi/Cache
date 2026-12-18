import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  Bluetooth,
  Camera,
  Cpu,
  Film,
  Layers,
  MessageCircle,
  Moon,
  Server,
  Sun,
  User,
} from 'lucide-react';
import { CacheLogoMark } from './components/CacheLogo';
import { AuthGate } from './components/AuthGate';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MessagesView } from './components/MessagesView';
import { CachesView } from './components/CachesView';
import { CimgrLabView } from './components/CimgrLabView';
import { DiscachedView } from './components/DiscachedView';
import { CacheModelView } from './components/CacheModelView';
import { ProfileView } from './components/ProfileView';
import { ArchitectureView } from './components/ArchitectureView';
import { Avatar } from './components/Avatar';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { auth, testFirestoreConnection } from './lib/firebase';
import {
  fetchUserProfile,
  listUserThreads,
  sendFirestoreMessage,
  signOutFirebase,
} from './lib/firebaseDb';
import { THEME_ACCENTS } from './lib/themePresets';
import type {
  CacheInstant,
  ChatThreadSummary,
  CimgAttachmentMeta,
  NavSection,
  UserProfile,
} from './types/cache';

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  shortLabel: string;
  icon: typeof MessageCircle;
  mobileVisible: boolean;
}> = [
  { id: 'messages', label: 'Messages', shortLabel: 'Chats', icon: MessageCircle, mobileVisible: true },
  { id: 'caches', label: 'Caches', shortLabel: 'Caches', icon: Film, mobileVisible: true },
  { id: 'cimgr', label: 'Cimgr Lab', shortLabel: 'Cimgr', icon: Layers, mobileVisible: false },
  { id: 'discached', label: 'Discached', shortLabel: 'Nearby', icon: Bluetooth, mobileVisible: false },
  { id: 'model', label: 'Cache Model', shortLabel: 'Model', icon: Cpu, mobileVisible: true },
  { id: 'profile', label: 'Profile', shortLabel: 'Profile', icon: User, mobileVisible: true },
  { id: 'architecture', label: 'API & Docs', shortLabel: 'API', icon: Server, mobileVisible: true },
];

function CacheAppShell() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [sessionToken, setSessionToken] = useState<string>('');
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);

  const [section, setSection] = useState<NavSection>('messages');
  const [dark, setDark] = useState<boolean>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark');
    }
    return false;
  });

  const [threads, setThreads] = useState<ChatThreadSummary[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>('');
  const [quickCameraOpen, setQuickCameraOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (dark) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('cache-theme', dark ? 'dark' : 'light');
    } catch {
      // Ignore
    }
  }, [dark]);

  // Auth Readiness Gate + Firestore Startup Check
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (!fbUser) {
        setSessionToken('');
        setCurrentUser(null);
        setThreads([]);
        setActiveThreadId('');
        setAuthReady(true);
        return;
      }

      try {
        await testFirestoreConnection();
        const idToken = await fbUser.getIdToken();
        setSessionToken(idToken);
        const profile = await fetchUserProfile(fbUser.uid);
        setCurrentUser(profile);
      } catch (err) {
        console.error('Auth hydration failed:', err);
        setCurrentUser(null);
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  };

  const refreshThreads = useCallback(async () => {
    if (!currentUser) return;
    const list = await listUserThreads(currentUser.id);
    setThreads(list);
    setActiveThreadId((prev) => {
      if (prev && list.some((t) => t.id === prev)) return prev;
      return list[0]?.id || '';
    });
  }, [currentUser]);

  useEffect(() => {
    if (currentUser) {
      refreshThreads().catch(() => {});
    }
  }, [currentUser, refreshThreads]);

  const handleAuthenticated = (user: UserProfile, idToken: string) => {
    setSessionToken(idToken);
    setCurrentUser(user);
    setSection('messages');
  };

  const handleLogout = async () => {
    await signOutFirebase().catch(() => {});
    setSessionToken('');
    setCurrentUser(null);
  };

  const accentHex =
    currentUser?.customization.accent && THEME_ACCENTS[currentUser.customization.accent]
      ? THEME_ACCENTS[currentUser.customization.accent].hex
      : '#0066FF';

  const handleSendCimgToChat = async (meta: CimgAttachmentMeta, label: string) => {
    if (!currentUser) return;
    const target = threads.find((t) => t.id === activeThreadId) ?? threads[0];
    if (!target) {
      showToast('Create or open a chat first');
      setSection('messages');
      return;
    }
    try {
      await sendFirestoreMessage(target.id, target.eteToken, currentUser, {
        text: `Compressed "${label}" with Cimgr:`,
        cimg: meta,
      });
      await refreshThreads();
      setActiveThreadId(target.id);
      setSection('messages');
      showToast(`Sent .cimg to ${target.title}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not send .cimg');
    }
  };

  const handleShareCacheToChat = async (cache: CacheInstant) => {
    if (!currentUser) return;
    const target = threads.find((t) => t.id === activeThreadId) ?? threads[0];
    if (!target) {
      setSection('messages');
      return;
    }
    try {
      await sendFirestoreMessage(target.id, target.eteToken, currentUser, {
        text: `Shared ${cache.authorHandle}’s Cache (${cache.resolution} · ${cache.durationSec}s): "${cache.caption || 'Instant'}"`,
      });
      await refreshThreads();
      setActiveThreadId(target.id);
      setSection('messages');
      showToast(`Shared Cache to ${target.title}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Share failed');
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-dvh bg-[#FAFAFA] dark:bg-[#0A0A0D] flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-neutral-500 text-sm">
          <CacheLogoMark className="h-6 w-6 animate-pulse" />
          <span>Connecting to Firebase...</span>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !currentUser) {
    return (
      <>
        <OfflineIndicator />
        <AuthGate firebaseUser={firebaseUser} onAuthenticated={handleAuthenticated} />
      </>
    );
  }

  return (
    <div className="min-h-dvh bg-[#FAFAFA] dark:bg-[#0A0A0D] text-[#111318] dark:text-[#F4F5F7] flex flex-col lg:flex-row">
      <OfflineIndicator />

      {/* Desktop Left Navigation Rail */}
      <aside className="hidden lg:flex lg:w-[236px] xl:w-[250px] shrink-0 flex-col justify-between border-r border-neutral-200 dark:border-neutral-800/90 bg-white dark:bg-[#0D0D11] sticky top-0 h-dvh px-3 py-6">
        <div className="space-y-6">
          <button
            type="button"
            onClick={() => setSection('messages')}
            className="px-3 flex items-center gap-2.5 text-neutral-900 dark:text-neutral-50 whitespace-nowrap shrink-0"
          >
            <CacheLogoMark className="h-7 w-7" />
            <span className="font-display font-bold text-xl tracking-tight">Cache</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSection('caches');
              setQuickCameraOpen(true);
            }}
            className="w-full px-3 py-2.5 rounded-xl text-white text-sm font-semibold flex items-center justify-center gap-2 hover:opacity-90 active:scale-[0.98] transition-all"
            style={{ backgroundColor: accentHex }}
          >
            <Camera className="h-4 w-4" />
            <span>Snap Instant</span>
          </button>

          <nav className="space-y-1" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`w-full px-3 py-2.5 rounded-xl flex items-center gap-3 text-sm transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-neutral-100 dark:bg-neutral-800/80 font-semibold text-neutral-950 dark:text-white'
                      : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-neutral-100'
                  }`}
                >
                  <Icon
                    className="h-5 w-5 shrink-0"
                    style={active ? { color: accentHex } : undefined}
                    strokeWidth={active ? 2.2 : 1.75}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2 pt-4 border-t border-neutral-100 dark:border-neutral-800/70">
          <PWAInstallButton accentHex={accentHex} />
          <button
            type="button"
            onClick={() => setSection('profile')}
            className="w-full px-2.5 py-2 rounded-xl flex items-center gap-2.5 text-left hover:bg-neutral-50 dark:hover:bg-neutral-900 transition-colors"
          >
            <Avatar
              src={currentUser.avatarUrl || undefined}
              name={currentUser.displayName}
              initials={currentUser.displayName.slice(0, 2).toUpperCase()}
              size="sm"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold truncate">{currentUser.displayName}</div>
              <div className="text-[11px] font-mono text-neutral-500 truncate">
                {currentUser.handle}
                {currentUser.role === 'admin' ? ' · Admin' : ''}
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            className="w-full px-3 py-2 rounded-xl flex items-center gap-3 text-xs text-neutral-600 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-900 transition-colors whitespace-nowrap"
          >
            {dark ? <Sun className="h-4 w-4" strokeWidth={1.75} /> : <Moon className="h-4 w-4" strokeWidth={1.75} />}
            <span>{dark ? 'Light Mode' : 'Dark Mode'}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Compact Sticky Top Bar with iOS Safe Area */}
      <header className="lg:hidden sticky top-0 z-30 pt-safe bg-white/90 dark:bg-[#0D0D11]/90 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800">
        <div className="h-[52px] px-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSection('messages')}
            className="flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <CacheLogoMark className="h-6 w-6" />
            <span className="font-display font-bold text-lg tracking-tight">Cache</span>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <PWAInstallButton compact accentHex={accentHex} />
            <button
              type="button"
              onClick={() => {
                setSection('caches');
                setQuickCameraOpen(true);
              }}
              aria-label="Snap Instant"
              className="h-10 w-10 rounded-full flex items-center justify-center"
              style={{ color: accentHex }}
            >
              <Camera className="h-5 w-5" strokeWidth={2.1} />
            </button>
            <button
              type="button"
              onClick={() => setSection('cimgr')}
              aria-label="Cimgr Lab"
              className="h-10 w-10 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-300"
            >
              <Layers className="h-5 w-5" strokeWidth={1.8} />
            </button>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              aria-label="Toggle theme"
              className="h-10 w-10 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-300"
            >
              {dark ? <Sun className="h-5 w-5" strokeWidth={1.8} /> : <Moon className="h-5 w-5" strokeWidth={1.8} />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 min-w-0 pb-[60px] lg:pb-0">
        {section === 'messages' && (
          <MessagesView
            sessionToken={sessionToken}
            currentUser={currentUser}
            threads={threads}
            activeThreadId={activeThreadId}
            accentHex={accentHex}
            onSelectThread={setActiveThreadId}
            onThreadsChanged={refreshThreads}
            onOpenCimgrLab={() => setSection('cimgr')}
            onOpenModel={() => setSection('model')}
          />
        )}
        {section === 'caches' && (
          <CachesView
            currentUser={currentUser}
            accentHex={accentHex}
            autoOpenCamera={quickCameraOpen}
            onCameraClosed={() => setQuickCameraOpen(false)}
            onShareToChat={handleShareCacheToChat}
            onInstantSent={() => showToast('Instant sent!')}
          />
        )}
        {section === 'cimgr' && (
          <CimgrLabView accentHex={accentHex} onSendToChat={handleSendCimgToChat} />
        )}
        {section === 'discached' && <DiscachedView accentHex={accentHex} />}
        {section === 'model' && (
          <CacheModelView
            sessionToken={sessionToken}
            currentUser={currentUser}
            isAdmin={currentUser.role === 'admin'}
            accentHex={accentHex}
          />
        )}
        {section === 'profile' && (
          <ProfileView
            sessionToken={sessionToken}
            user={currentUser}
            onUserUpdated={setCurrentUser}
            onLogout={handleLogout}
          />
        )}
        {section === 'architecture' && <ArchitectureView accentHex={accentHex} />}
      </main>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 h-[60px] pb-safe bg-white/95 dark:bg-[#0D0D11]/95 backdrop-blur-md border-t border-neutral-200 dark:border-neutral-800 grid grid-cols-5 items-center"
      >
        {NAV_ITEMS.filter((item) => item.mobileVisible).map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-neutral-500 dark:text-neutral-400"
              style={active ? { color: accentHex } : undefined}
            >
              <Icon className="h-5 w-5" strokeWidth={active ? 2.2 : 1.75} />
              <span className="text-[10px] font-medium tracking-tight whitespace-nowrap">
                {item.shortLabel}
              </span>
            </button>
          );
        })}
      </nav>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 px-4 py-2.5 rounded-xl bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CacheAppShell />
    </ErrorBoundary>
  );
}
