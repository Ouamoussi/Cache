import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Database,
  Heart,
  LogOut,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { ProfileCardBackground } from './ProfileCardBackground';
import { PROFILE_BACKGROUNDS, THEME_ACCENTS } from '../lib/themePresets';
import { cacheApi } from '../lib/api';
import {
  deleteFirestoreUser,
  fetchFirestoreAdminOverview,
  updateFirestoreProfile,
} from '../lib/firebaseDb';
import type {
  AdminOverview,
  ProfileBackgroundId,
  ProfileCustomization,
  ThemeAccentId,
  UserProfile,
} from '../types/cache';

interface ProfileViewProps {
  sessionToken: string;
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onLogout: () => void;
}

function cropAvatar(file: File): Promise<string> {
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
      img.onerror = () => reject(new Error('Could not decode image.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

export function ProfileView({
  sessionToken,
  user,
  onUserUpdated,
  onLogout,
}: ProfileViewProps) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [handle, setHandle] = useState(user.handle);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user.avatarUrl);
  const [custom, setCustom] = useState<ProfileCustomization>(user.customization);
  const [tagDraft, setTagDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState('');

  // Hidden settings drawer containing "#someone's Girl/Boyfriend." & guide
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hiddenUnlocked, setHiddenUnlocked] = useState(user.customization.relationshipEnabled);

  // Admin panel state (only fetched when user.role === 'admin')
  const [adminOverview, setAdminOverview] = useState<AdminOverview | null>(null);
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminNotice, setAdminNotice] = useState('');

  const fileRef = useRef<HTMLInputElement>(null);

  const isAdmin = user.role === 'admin';
  const accentMeta = THEME_ACCENTS[custom.accent] || THEME_ACCENTS.cobalt;
  const isLightMinimal = custom.background === 'minimal';

  const loadAdminOverview = async () => {
    const lookupStatus = await cacheApi.getLookupStatus(sessionToken);
    return fetchFirestoreAdminOverview(lookupStatus);
  };

  useEffect(() => {
    if (!isAdmin) return;
    loadAdminOverview()
      .then((res) => setAdminOverview(res))
      .catch(() => {});
  }, [isAdmin, sessionToken]);

  const handleAdminSyncLookup = async () => {
    setAdminBusy(true);
    setAdminNotice('');
    try {
      const updatedLookup = await cacheApi.syncLookup(sessionToken);
      const overview = await fetchFirestoreAdminOverview(updatedLookup);
      setAdminOverview(overview);
      setAdminNotice('Offline lookup table refreshed.');
    } catch (err) {
      setAdminNotice(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setAdminBusy(false);
    }
  };

  const handleAdminDeleteUser = async (targetId: string, handleLabel: string) => {
    setAdminBusy(true);
    setAdminNotice('');
    try {
      await deleteFirestoreUser(targetId);
      const overview = await loadAdminOverview();
      setAdminOverview(overview);
      setAdminNotice(`Removed ${handleLabel}.`);
    } catch (err) {
      setAdminNotice(err instanceof Error ? err.message : 'Could not remove user.');
    } finally {
      setAdminBusy(false);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const cropped = await cropAvatar(file);
      setAvatarUrl(cropped);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    }
  };

  const addTag = () => {
    const clean = tagDraft.trim().slice(0, 24);
    if (!clean) return;
    if (custom.tags.length >= 8) {
      setError('You can add up to 8 custom tags.');
      return;
    }
    if (custom.tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setTagDraft('');
      return;
    }
    setCustom((prev) => ({ ...prev, tags: [...prev.tags, clean] }));
    setTagDraft('');
    setError('');
  };

  const removeTag = (tag: string) => {
    setCustom((prev) => ({ ...prev, tags: prev.tags.filter((t) => t !== tag) }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSavedNotice(false);
    try {
      const normalizedHandle = handle.trim().startsWith('#')
        ? handle.trim()
        : `#${handle.trim()}`;
      const updated = await updateFirestoreProfile(user, {
        displayName: displayName.trim(),
        handle: normalizedHandle,
        avatarUrl,
        customization: custom,
      });
      onUserUpdated(updated);
      setHandle(updated.handle);
      setCustom(updated.customization);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2400);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-[calc(100dvh-112px)] lg:min-h-[100dvh] px-4 sm:px-8 py-6 lg:py-8 max-w-6xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-neutral-200 dark:border-neutral-800/90">
        <div>
          <h1 className="text-2xl lg:text-3xl font-display font-bold tracking-tight text-neutral-900 dark:text-neutral-50">
            Profile
          </h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
            Customize your <span className="font-mono text-xs">#handle</span>, avatar, animated background, theme accent, and personal tags.
          </p>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="px-3.5 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-100 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign Out</span>
        </button>
      </div>

      {/* Live Preview Profile Banner */}
      <ProfileCardBackground background={custom.background} accent={custom.accent} className="p-6 sm:p-10">
        <div className="flex flex-col sm:flex-row sm:items-center gap-6">
          <div className="relative shrink-0">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              onChange={handleAvatarUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="h-24 w-24 sm:h-28 sm:w-28 rounded-full overflow-hidden ring-4 ring-white/25 bg-black/20 flex items-center justify-center group relative"
              aria-label="Change profile picture"
            >
              {avatarUrl ? (
                <img src={avatarUrl} alt={displayName} className="h-full w-full object-cover" />
              ) : (
                <span className="text-2xl font-display font-bold">
                  {displayName.slice(0, 2).toUpperCase() || 'CA'}
                </span>
              )}
              <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                <Camera className="h-6 w-6 text-white" />
              </span>
            </button>
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-2xl sm:text-3xl font-display font-bold tracking-tight truncate">
                {displayName || 'Your Name'}
              </h2>
              <span
                className="font-mono text-sm font-semibold"
                style={{ color: isLightMinimal ? accentMeta.hex : '#FFFFFF' }}
              >
                {handle.startsWith('#') ? handle : `#${handle}`}
              </span>
              {isAdmin && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-200 border border-amber-300/40 text-[11px] font-semibold">
                  <Shield className="h-3 w-3" />
                  <span>Admin</span>
                </span>
              )}
            </div>

            <div
              className={`text-xs ${
                isLightMinimal ? 'text-neutral-500 dark:text-neutral-400' : 'text-white/80'
              }`}
            >
              {custom.grade}
              {custom.relationshipEnabled && custom.relationshipPartnerHandle.trim() && (
                <>
                  {' · '}
                  <span className="inline-flex items-center gap-1 font-medium">
                    <Heart className="h-3 w-3 fill-rose-400 text-rose-400 inline" />
                    <span>
                      {custom.relationshipPartnerHandle.startsWith('#')
                        ? custom.relationshipPartnerHandle
                        : `#${custom.relationshipPartnerHandle}`}
                      ’s {custom.relationshipRole}
                    </span>
                  </span>
                </>
              )}
            </div>

            {custom.bio && (
              <p
                className={`text-sm leading-relaxed max-w-xl ${
                  isLightMinimal ? 'text-neutral-700 dark:text-neutral-300' : 'text-white/90'
                }`}
              >
                {custom.bio}
              </p>
            )}

            {custom.tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs">
                {custom.tags.map((tag, idx) => (
                  <span
                    key={tag}
                    className={
                      isLightMinimal ? 'text-neutral-600 dark:text-neutral-300' : 'text-white/85'
                    }
                  >
                    {idx > 0 && <span className="mr-3 opacity-50">·</span>}
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </ProfileCardBackground>

      {/* Customization Form */}
      <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
                Display name
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121217] text-sm focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
                Handle (#me reserved)
              </label>
              <input
                type="text"
                value={handle}
                onChange={(e) => {
                  const v = e.target.value;
                  setHandle(v.startsWith('#') ? v : `#${v.replace(/^#+/, '')}`);
                }}
                className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121217] font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
                Grade
              </label>
              <select
                value={custom.grade}
                onChange={(e) =>
                  setCustom((prev) => ({
                    ...prev,
                    grade: e.target.value as ProfileCustomization['grade'],
                  }))
                }
                className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121217] text-sm focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
              >
                <option value="7th Grade">7th Grade</option>
                <option value="8th Grade">8th Grade</option>
                <option value="9th Grade">9th Grade</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
                Profile picture
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="flex-1 h-10 px-3 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-xs font-medium text-neutral-800 dark:text-neutral-100"
                >
                  Upload Custom Photo
                </button>
                {avatarUrl && (
                  <button
                    type="button"
                    onClick={() => setAvatarUrl(null)}
                    className="h-10 px-3 rounded-xl text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
              Bio
            </label>
            <textarea
              rows={3}
              maxLength={220}
              value={custom.bio}
              onChange={(e) => setCustom((prev) => ({ ...prev, bio: e.target.value }))}
              placeholder="Write a short line about what you study or build..."
              className="w-full p-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121217] text-sm focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40 resize-none"
            />
          </div>

          {/* Custom Tags */}
          <div className="space-y-2.5">
            <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
              Custom tags ({custom.tags.length} / 8)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={tagDraft}
                maxLength={24}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addTag();
                  }
                }}
                placeholder="e.g. Math Club, Photography, Football"
                className="flex-1 h-10 px-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121217] text-sm focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
              />
              <button
                type="button"
                onClick={addTag}
                className="px-4 h-10 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-xs font-semibold flex items-center gap-1"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add</span>
              </button>
            </div>
            {custom.tags.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {custom.tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => removeTag(tag)}
                    className="px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs text-neutral-800 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700 flex items-center gap-1"
                  >
                    <span>{tag}</span>
                    <X className="h-3 w-3 opacity-60" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {error && (
            <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 rounded-lg">
              {error}
            </p>
          )}

          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl text-white text-sm font-semibold transition-colors disabled:opacity-50"
              style={{ backgroundColor: accentMeta.hex }}
            >
              {saving ? 'Saving...' : 'Save Profile'}
            </button>
            {savedNotice && (
              <span className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-medium">
                <Check className="h-3.5 w-3.5" />
                <span>Saved</span>
              </span>
            )}
          </div>
        </div>

        {/* Right Column: Animated Backgrounds + Theme Accent + Hidden Settings */}
        <div className="lg:col-span-5 space-y-6">
          {/* Animated Background Selector */}
          <div className="space-y-2.5">
            <div className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
              Animated background
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {PROFILE_BACKGROUNDS.map((bg) => {
                const selected = custom.background === bg.id;
                return (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() =>
                      setCustom((prev) => ({
                        ...prev,
                        background: bg.id as ProfileBackgroundId,
                      }))
                    }
                    className={`p-3 rounded-xl border text-left transition-all ${
                      selected
                        ? 'border-[#0066FF] bg-neutral-100 dark:bg-neutral-800/80'
                        : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-900'
                    }`}
                  >
                    <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                      {bg.label}
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-0.5 leading-snug">
                      {bg.description}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Theme Accent Picker */}
          <div className="space-y-2.5">
            <div className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
              Theme accent
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.values(THEME_ACCENTS).map((accent) => {
                const selected = custom.accent === accent.id;
                return (
                  <button
                    key={accent.id}
                    type="button"
                    onClick={() =>
                      setCustom((prev) => ({
                        ...prev,
                        accent: accent.id as ThemeAccentId,
                      }))
                    }
                    className={`px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors ${
                      selected
                        ? 'border-neutral-900 dark:border-white bg-neutral-100 dark:bg-neutral-800'
                        : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-900'
                    }`}
                  >
                    <span
                      className="h-3 w-3 rounded-full shrink-0"
                      style={{ backgroundColor: accent.hex }}
                    />
                    <span>{accent.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Collapsible Settings Drawer containing the Hidden Relationship Option & Guide */}
          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121217] overflow-hidden">
            <button
              type="button"
              onClick={() => setSettingsOpen((o) => !o)}
              className="w-full px-4 py-3.5 flex items-center justify-between text-sm font-medium text-neutral-900 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-900/50 transition-colors"
            >
              <span className="flex items-center gap-2">
                <Settings className="h-4 w-4 text-neutral-500" />
                <span>Profile Settings</span>
              </span>
              {settingsOpen ? <ChevronUp className="h-4 w-4 text-neutral-400" /> : <ChevronDown className="h-4 w-4 text-neutral-400" />}
            </button>

            {settingsOpen && (
              <div className="px-4 pb-5 pt-2 border-t border-neutral-100 dark:border-neutral-800 space-y-5 text-xs">
                {/* How Profiles Work */}
                <div className="space-y-1.5 text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                    How profiles work
                  </div>
                  <p>
                    1. Your unique <span className="font-mono">#handle</span> lets friends find and message you without sharing a phone number. <span className="font-mono">#me</span> is reserved on the server until opened up.
                  </p>
                  <p>
                    2. Uploaded avatars are cropped cleanly to a square WebP and stored on the server with your account.
                  </p>
                  <p>
                    3. Animated backgrounds, custom tags, and theme accents save directly to Cloud Firestore and appear immediately across Cache.
                  </p>
                </div>

                {/* Hidden Setting Toggle */}
                <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-3">
                  <button
                    type="button"
                    onClick={() => setHiddenUnlocked((v) => !v)}
                    className="text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200 underline underline-offset-4"
                  >
                    {hiddenUnlocked ? 'Hide relationship badge option' : 'More profile options'}
                  </button>

                  {hiddenUnlocked && (
                    <div className="space-y-3 pt-1">
                      <label className="flex items-center gap-2 text-neutral-800 dark:text-neutral-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={custom.relationshipEnabled}
                          onChange={(e) =>
                            setCustom((prev) => ({
                              ...prev,
                              relationshipEnabled: e.target.checked,
                            }))
                          }
                          className="rounded accent-[#0066FF]"
                        />
                        <span>Show “#someone’s Girl/Boyfriend.” on profile</span>
                      </label>

                      {custom.relationshipEnabled && (
                        <div className="grid grid-cols-2 gap-2.5">
                          <input
                            type="text"
                            value={custom.relationshipPartnerHandle}
                            onChange={(e) => {
                              const v = e.target.value;
                              setCustom((prev) => ({
                                ...prev,
                                relationshipPartnerHandle: v
                                  ? v.startsWith('#')
                                    ? v
                                    : `#${v.replace(/^#+/, '')}`
                                  : '',
                              }));
                            }}
                            placeholder="#someone"
                            className="h-9 px-3 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-transparent font-mono text-xs"
                          />
                          <select
                            value={custom.relationshipRole}
                            onChange={(e) =>
                              setCustom((prev) => ({
                                ...prev,
                                relationshipRole: e.target.value as ProfileCustomization['relationshipRole'],
                              }))
                            }
                            className="h-9 px-2.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121217] text-xs"
                          >
                            <option value="Girlfriend">Girlfriend</option>
                            <option value="Boyfriend">Boyfriend</option>
                            <option value="Partner">Partner</option>
                          </select>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </form>

      {/* Admin Controls — rendered exclusively for the #me admin account */}
      {isAdmin && (
        <section className="pt-8 border-t border-neutral-200 dark:border-neutral-800 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-base font-display font-bold">
                <Shield className="h-4 w-4 text-amber-500" />
                <span>Admin Controls ({user.handle})</span>
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Manage registered accounts and the server-side offline lookup table (1 GB max disk cap).
              </p>
            </div>
            <button
              type="button"
              disabled={adminBusy}
              onClick={handleAdminSyncLookup}
              className="px-3.5 py-2 rounded-xl text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              style={{ backgroundColor: accentMeta.hex }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${adminBusy ? 'animate-spin' : ''}`} />
              <span>Sync Lookup Table</span>
            </button>
          </div>

          {adminNotice && (
            <p className="text-xs text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800/80 px-3 py-2 rounded-lg">
              {adminNotice}
            </p>
          )}

          {adminOverview && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-4 rounded-xl bg-white dark:bg-[#121217] border border-neutral-200 dark:border-neutral-800">
                  <div className="text-[11px] text-neutral-500">Users</div>
                  <div className="text-xl font-display font-bold tabular-nums mt-0.5">
                    {adminOverview.counts.users}
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-white dark:bg-[#121217] border border-neutral-200 dark:border-neutral-800">
                  <div className="text-[11px] text-neutral-500">Messages</div>
                  <div className="text-xl font-display font-bold tabular-nums mt-0.5">
                    {adminOverview.counts.messages}
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-white dark:bg-[#121217] border border-neutral-200 dark:border-neutral-800">
                  <div className="text-[11px] text-neutral-500">Caches</div>
                  <div className="text-xl font-display font-bold tabular-nums mt-0.5">
                    {adminOverview.counts.caches}
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-white dark:bg-[#121217] border border-neutral-200 dark:border-neutral-800">
                  <div className="text-[11px] text-neutral-500 flex items-center gap-1">
                    <Database className="h-3 w-3" />
                    <span>Lookup Table</span>
                  </div>
                  <div className="text-xl font-display font-bold tabular-nums mt-0.5">
                    {adminOverview.lookup.entryCount}
                  </div>
                  <div className="text-[10px] text-neutral-500 tabular-nums">
                    {(adminOverview.lookup.diskBytes / (1024 * 1024)).toFixed(2)} MB / 1 GB
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121217] overflow-hidden">
                <div className="px-4 py-3 border-b border-neutral-100 dark:border-neutral-800 text-xs font-semibold">
                  Registered Accounts
                </div>
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {adminOverview.users.map((u) => (
                    <div key={u.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold truncate">
                          {u.displayName}{' '}
                          <span className="font-mono font-normal text-neutral-500">{u.handle}</span>
                          {u.role === 'admin' && (
                            <span className="ml-2 text-amber-600 dark:text-amber-400 font-semibold">
                              Admin
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-neutral-500">{u.customization.grade}</div>
                      </div>
                      {u.id !== user.id && (
                        <button
                          type="button"
                          disabled={adminBusy}
                          onClick={() => handleAdminDeleteUser(u.id, u.handle)}
                          className="px-2.5 py-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-1"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
