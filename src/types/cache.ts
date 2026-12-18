export type NavSection =
  | 'messages'
  | 'caches'
  | 'cimgr'
  | 'discached'
  | 'model'
  | 'profile'
  | 'architecture';

export type ProfileBackgroundId =
  | 'minimal'
  | 'aurora'
  | 'ocean'
  | 'sunset'
  | 'constellation'
  | 'prism';

export type ThemeAccentId =
  | 'cobalt'
  | 'emerald'
  | 'rose'
  | 'amber'
  | 'violet'
  | 'slate';

export interface ProfileCustomization {
  background: ProfileBackgroundId;
  accent: ThemeAccentId;
  bio: string;
  tags: string[];
  grade: '7th Grade' | '8th Grade' | '9th Grade' | 'Other';
  /** Hidden setting in Profile -> Settings */
  relationshipEnabled: boolean;
  relationshipPartnerHandle: string; // e.g. "#salma"
  relationshipRole: 'Girlfriend' | 'Boyfriend' | 'Partner';
}

export interface UserProfile {
  id: string;
  handle: string; // Always starts with "#", lowercase alphanumeric + underscore/dot, "#me" reserved for one-time admin claim
  displayName: string;
  role: 'user' | 'admin';
  avatarUrl: string | null;
  createdAt: string;
  customization: ProfileCustomization;
}

export interface LookupEntry {
  id: string;
  title: string;
  subject: string;
  language: 'en' | 'fr' | 'ar';
  content: string;
  tags: string[];
  source: 'core' | 'wikipedia' | 'custom';
  url?: string;
  updatedAt: string;
  score?: number;
}

export interface LookupPackMeta {
  id: string;
  label: string;
  file: string;
  entryCount: number;
  bytes: number;
  updatedAt: string;
}

export interface LookupStatus {
  version: number;
  status: 'idle' | 'syncing' | 'ready' | 'partial' | 'error';
  lastSyncedAt: string | null;
  lastError: string | null;
  maxBytes: number;
  diskBytes: number;
  entryCount: number;
  packs: LookupPackMeta[];
}

export interface AdminOverview {
  users: UserProfile[];
  counts: {
    users: number;
    threads: number;
    caches: number;
    messages: number;
  };
  lookup: LookupStatus;
  meClaimedByHandle: string | null;
}

export interface CimgAttachmentMeta {
  width: number;
  height: number;
  quantStep: number;
  originalBytes: number;
  cimgBytes: number;
  repeatableColors: number;
  sampleLine: string;
  previewDataUrl: string;
  cimgText?: string;
}

export interface AgentSource {
  title: string;
  url: string;
  snippet: string;
}

export interface AgentVerificationMeta {
  query: string;
  mode: 'web-and-local' | 'web-only' | 'local-only' | 'lookup-only' | 'offline-notice';
  networkLabel: string;
  sources: AgentSource[];
  lookupHits?: LookupEntry[];
  verifiedAt: string;
}

export interface EteHandshakeMeta {
  challengeId: string;
  proofPrefix: string;
  verifiedAt: string;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  senderId: string;
  senderHandle: string;
  senderName: string;
  isAgent?: boolean;
  text: string;
  timestamp: string;
  reaction?: string;
  cimg?: CimgAttachmentMeta;
  agent?: AgentVerificationMeta;
  ete?: EteHandshakeMeta;
}

export interface ChatThreadSummary {
  id: string;
  title: string;
  isSelf: boolean;
  isGroup: boolean;
  memberHandles: string[];
  peer?: UserProfile | null;
  eteToken: string; // 128-character thread secret used by client + server for automatic HMAC challenges
  verifiedHandshakes: number;
  lastMessagePreview: string;
  lastMessageAt: string;
  messageCount: number;
}

export interface CacheComment {
  id: string;
  authorId: string;
  authorHandle: string;
  authorName: string;
  text: string;
  timestamp: string;
}

export interface CacheInstant {
  id: string;
  authorId: string;
  authorHandle: string;
  authorName: string;
  authorAvatarUrl: string | null;
  caption: string;
  location: string;
  audioLabel: string;
  mediaUrl: string;
  mediaType: 'image' | 'video';
  durationSec: number;
  resolution: '720p';
  likes: number;
  likedByMe: boolean;
  postedAt: string;
  comments: CacheComment[];
}

export interface DiscachedQueueItem {
  id: string;
  recipient: string;
  fileName: string;
  sizeLabel: string;
  transport: 'Bluetooth' | 'Local Wi-Fi' | 'Restricted Wi-Fi';
  status: 'Queued Offline' | 'Backed Up';
  timestamp: string;
}

export interface ModelTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  language: 'en' | 'fr' | 'ar';
  timestamp: string;
  durationMs?: number;
  modelLabel?: string;
  lookupHits?: LookupEntry[];
}
