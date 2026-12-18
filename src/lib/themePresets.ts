import type { ProfileBackgroundId, ThemeAccentId } from '../types/cache';

export const THEME_ACCENTS: Record<
  ThemeAccentId,
  { id: ThemeAccentId; label: string; hex: string; softBg: string; ring: string }
> = {
  cobalt: {
    id: 'cobalt',
    label: 'Cobalt',
    hex: '#0066FF',
    softBg: 'rgba(0, 102, 255, 0.12)',
    ring: 'rgba(0, 102, 255, 0.35)',
  },
  emerald: {
    id: 'emerald',
    label: 'Emerald',
    hex: '#10B981',
    softBg: 'rgba(16, 185, 129, 0.14)',
    ring: 'rgba(16, 185, 129, 0.35)',
  },
  rose: {
    id: 'rose',
    label: 'Rose',
    hex: '#F43F5E',
    softBg: 'rgba(244, 63, 94, 0.14)',
    ring: 'rgba(244, 63, 94, 0.35)',
  },
  amber: {
    id: 'amber',
    label: 'Amber',
    hex: '#D97706',
    softBg: 'rgba(217, 119, 6, 0.14)',
    ring: 'rgba(217, 119, 6, 0.35)',
  },
  violet: {
    id: 'violet',
    label: 'Violet',
    hex: '#7C3AED',
    softBg: 'rgba(124, 58, 237, 0.14)',
    ring: 'rgba(124, 58, 237, 0.35)',
  },
  slate: {
    id: 'slate',
    label: 'Graphite',
    hex: '#334155',
    softBg: 'rgba(51, 65, 85, 0.14)',
    ring: 'rgba(51, 65, 85, 0.35)',
  },
};

export const PROFILE_BACKGROUNDS: Array<{
  id: ProfileBackgroundId;
  label: string;
  description: string;
  darkTextSafe: boolean;
}> = [
  { id: 'minimal', label: 'Minimal', description: 'Clean monochrome surface', darkTextSafe: true },
  { id: 'aurora', label: 'Aurora', description: 'Soft drifting cobalt & teal light', darkTextSafe: false },
  { id: 'ocean', label: 'Ocean Pulse', description: 'Flowing deep-blue horizon layers', darkTextSafe: false },
  { id: 'sunset', label: 'Sunset Drift', description: 'Warm amber, rose, and twilight wave', darkTextSafe: false },
  { id: 'constellation', label: 'Constellation', description: 'Gentle drifting starlight sky', darkTextSafe: false },
  { id: 'prism', label: 'Prism Glass', description: 'Subtle iridescent shimmer band', darkTextSafe: false },
];
