import type { ProfileBackgroundId, ThemeAccentId } from '../types/cache';
import { THEME_ACCENTS } from '../lib/themePresets';

interface ProfileCardBackgroundProps {
  background: ProfileBackgroundId;
  accent: ThemeAccentId;
  children: React.ReactNode;
  className?: string;
}

/**
 * Renders smooth GPU compositor-only animated profile backgrounds
 * (only transform and opacity are animated; honors prefers-reduced-motion).
 */
export function ProfileCardBackground({
  background,
  accent,
  children,
  className = '',
}: ProfileCardBackgroundProps) {
  const accentHex = THEME_ACCENTS[accent]?.hex || '#0066FF';

  if (background === 'minimal') {
    return (
      <div
        className={`relative overflow-hidden rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111116] text-neutral-900 dark:text-neutral-50 ${className}`}
      >
        {children}
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden rounded-3xl text-white ${
        background === 'constellation'
          ? 'bg-[#090B14]'
          : background === 'ocean'
            ? 'bg-[#051829]'
            : background === 'sunset'
              ? 'bg-[#1F0F24]'
              : background === 'prism'
                ? 'bg-[#11131C]'
                : 'bg-[#0A1224]'
      } ${className}`}
    >
      {/* Animated GPU-only background layers */}
      {background === 'aurora' && (
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none overflow-hidden">
          <div
            className="animate-profile-drift absolute -top-20 -left-20 h-72 w-72 rounded-full blur-3xl opacity-60"
            style={{ background: accentHex }}
          />
          <div
            className="animate-profile-orbit absolute -bottom-24 right-0 h-80 w-80 rounded-full blur-3xl opacity-45"
            style={{ background: '#14B8A6' }}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/15 via-black/25 to-black/55" />
        </div>
      )}

      {background === 'ocean' && (
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none overflow-hidden">
          <div
            className="animate-profile-drift absolute -bottom-28 -left-16 h-80 w-[130%] rounded-[50%] blur-2xl opacity-55"
            style={{ background: 'linear-gradient(90deg, #0284C7, #06B6D4, #1D4ED8)' }}
          />
          <div
            className="animate-profile-orbit absolute -top-20 right-4 h-64 w-64 rounded-full blur-3xl opacity-40"
            style={{ background: accentHex }}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/20 to-black/15" />
        </div>
      )}

      {background === 'sunset' && (
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none overflow-hidden">
          <div
            className="animate-profile-drift absolute -top-12 -right-12 h-72 w-72 rounded-full blur-3xl opacity-60"
            style={{ background: '#F97316' }}
          />
          <div
            className="animate-profile-orbit absolute -bottom-16 -left-12 h-80 w-80 rounded-full blur-3xl opacity-55"
            style={{ background: '#E11D48' }}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/10 via-black/25 to-black/60" />
        </div>
      )}

      {background === 'constellation' && (
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none overflow-hidden">
          <div
            className="animate-profile-orbit absolute top-0 left-1/4 h-72 w-72 rounded-full blur-3xl opacity-30"
            style={{ background: accentHex }}
          />
          <svg
            className="animate-profile-drift absolute inset-0 w-full h-full opacity-55"
            viewBox="0 0 600 320"
            preserveAspectRatio="xMidYMid slice"
          >
            <circle cx="62" cy="48" r="1.5" fill="white" />
            <circle cx="145" cy="92" r="1.2" fill="white" opacity="0.7" />
            <circle cx="220" cy="40" r="1.8" fill="white" opacity="0.9" />
            <circle cx="315" cy="110" r="1.1" fill="white" opacity="0.6" />
            <circle cx="420" cy="60" r="1.6" fill="white" opacity="0.85" />
            <circle cx="530" cy="88" r="1.4" fill="white" opacity="0.75" />
            <circle cx="110" cy="210" r="1.4" fill="white" opacity="0.8" />
            <circle cx="285" cy="235" r="1.2" fill="white" opacity="0.6" />
            <circle cx="465" cy="220" r="1.7" fill="white" opacity="0.85" />
            <path
              d="M62 48 L145 92 L220 40 M420 60 L530 88 L465 220"
              stroke="white"
              strokeOpacity="0.16"
              strokeWidth="0.75"
              fill="none"
            />
          </svg>
          <div className="absolute inset-0 bg-gradient-to-b from-transparent via-black/15 to-black/55" />
        </div>
      )}

      {background === 'prism' && (
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none overflow-hidden">
          <div
            className="animate-profile-shimmer absolute -inset-x-20 top-0 h-full opacity-50 blur-2xl"
            style={{
              background: `linear-gradient(115deg, transparent 20%, ${accentHex} 45%, #38BDF8 55%, #C084FC 65%, transparent 82%)`,
            }}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-black/25 to-black/60" />
        </div>
      )}

      <div className="relative z-10">{children}</div>
    </div>
  );
}
