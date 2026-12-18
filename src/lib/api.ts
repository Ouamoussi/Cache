import { sha256Hex, signEteChallenge } from './ete';
import type {
  AdminOverview,
  AgentSource,
  CacheComment,
  CacheInstant,
  ChatMessage,
  ChatThreadSummary,
  CimgAttachmentMeta,
  EteHandshakeMeta,
  LookupEntry,
  LookupStatus,
  ProfileCustomization,
  UserProfile,
} from '../types/cache';

async function parseJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status}).`);
  }
  return data;
}

function authHeaders(sessionToken: string, extra?: Record<string, string>): HeadersInit {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${sessionToken}`,
    ...extra,
  };
}

export function detectNetworkQuality(): {
  online: boolean;
  hasDecentWifi: boolean;
  label: string;
} {
  if (typeof navigator === 'undefined') {
    return { online: true, hasDecentWifi: true, label: 'Online' };
  }
  if (!navigator.onLine) {
    return { online: false, hasDecentWifi: false, label: 'Offline' };
  }
  const conn = (navigator as Navigator & {
    connection?: { effectiveType?: string; downlink?: number; type?: string; saveData?: boolean };
  }).connection;

  if (!conn) {
    return { online: true, hasDecentWifi: true, label: 'Online (web enabled)' };
  }

  const eff = conn.effectiveType || '';
  const downlink = typeof conn.downlink === 'number' ? conn.downlink : 5;
  const saveData = Boolean(conn.saveData);

  if (saveData || eff === 'slow-2g' || eff === '2g' || downlink < 0.8) {
    return {
      online: true,
      hasDecentWifi: false,
      label: `Low bandwidth (${eff || `${downlink} Mbps`}) — local only`,
    };
  }

  const kind = conn.type === 'wifi' ? 'Wi-Fi' : eff ? eff.toUpperCase() : 'Online';
  return {
    online: true,
    hasDecentWifi: true,
    label: `${kind} · ${downlink.toFixed(1)} Mbps`,
  };
}

/**
 * Automatic API ETE token challenge helper:
 * 1. Requests a single-use server nonce from /api/ete/challenge.
 * 2. Signs `${nonce}:${threadId}:${timestamp}:${sha256(payload)}` with HMAC-SHA256 using the 128-char ETE token.
 * 3. Returns headers attached automatically to message read/write API calls.
 */
async function buildAutomaticEteHeaders(params: {
  sessionToken: string;
  threadId: string;
  eteToken: string;
  payloadForHash: string;
}): Promise<Record<string, string>> {
  const chRes = await fetch('/api/ete/challenge', {
    method: 'POST',
    headers: authHeaders(params.sessionToken),
    body: JSON.stringify({ threadId: params.threadId }),
  });
  const challenge = await parseJson<{ challengeId: string; nonce: string }>(chRes);
  const timestamp = new Date().toISOString();
  const payloadHash = await sha256Hex(params.payloadForHash);
  const proof = await signEteChallenge({
    eteToken: params.eteToken,
    nonce: challenge.nonce,
    threadId: params.threadId,
    timestamp,
    payloadHash,
  });
  return {
    'X-ETE-Challenge': challenge.challengeId,
    'X-ETE-Proof': proof,
    'X-ETE-Timestamp': timestamp,
  };
}

export const cacheApi = {
  async checkHandle(handle: string): Promise<{ available: boolean; handle: string; reason: string }> {
    const res = await fetch(`/api/handles/check?handle=${encodeURIComponent(handle)}`);
    return parseJson(res);
  },

  async register(body: {
    handle: string;
    displayName: string;
    password: string;
    avatarUrl?: string | null;
    grade: '7th Grade' | '8th Grade' | '9th Grade' | 'Other';
  }): Promise<{ sessionToken: string; user: UserProfile }> {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return parseJson(res);
  },

  async getMeStatus(): Promise<{ claimed: boolean }> {
    const res = await fetch('/api/auth/me-status');
    return parseJson(res);
  },

  async claimMe(body: {
    sentence: string;
    password: string;
    displayName?: string;
  }): Promise<{ sessionToken: string; user: UserProfile }> {
    const res = await fetch('/api/auth/claim-me', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return parseJson(res);
  },

  async claimMeVerify(
    idToken: string,
    body: { sentence: string; firebaseUid: string }
  ): Promise<{ verified: boolean }> {
    const res = await fetch('/api/auth/claim-me-verify', {
      method: 'POST',
      headers: authHeaders(idToken),
      body: JSON.stringify(body),
    });
    return parseJson(res);
  },

  async login(body: { handle: string; password: string }): Promise<{ sessionToken: string; user: UserProfile }> {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return parseJson(res);
  },

  async logout(sessionToken: string): Promise<void> {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: authHeaders(sessionToken),
    });
  },

  async updateProfile(
    sessionToken: string,
    payload: {
      displayName?: string;
      handle?: string;
      avatarUrl?: string | null;
      customization?: Partial<ProfileCustomization>;
    }
  ): Promise<{ user: UserProfile }> {
    const res = await fetch('/api/profile', {
      method: 'PATCH',
      headers: authHeaders(sessionToken),
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async searchUsers(sessionToken: string, query: string): Promise<{ users: UserProfile[] }> {
    const res = await fetch(`/api/users?q=${encodeURIComponent(query)}`, {
      headers: authHeaders(sessionToken),
    });
    return parseJson(res);
  },

  async listThreads(sessionToken: string): Promise<{ threads: ChatThreadSummary[] }> {
    const res = await fetch('/api/threads', { headers: authHeaders(sessionToken) });
    return parseJson(res);
  },

  async createThread(
    sessionToken: string,
    body: { peerHandle?: string; title?: string; isGroup?: boolean; memberHandles?: string[] }
  ): Promise<{ thread: ChatThreadSummary }> {
    const res = await fetch('/api/threads', {
      method: 'POST',
      headers: authHeaders(sessionToken),
      body: JSON.stringify(body),
    });
    return parseJson(res);
  },

  async rotateThreadEte(sessionToken: string, threadId: string): Promise<{ eteToken: string }> {
    const res = await fetch(`/api/threads/${encodeURIComponent(threadId)}/rotate-ete`, {
      method: 'POST',
      headers: authHeaders(sessionToken),
    });
    return parseJson(res);
  },

  async fetchMessages(
    sessionToken: string,
    threadId: string,
    eteToken: string
  ): Promise<{ messages: ChatMessage[]; ete: EteHandshakeMeta; verifiedHandshakes: number }> {
    const eteHeaders = await buildAutomaticEteHeaders({
      sessionToken,
      threadId,
      eteToken,
      payloadForHash: `READ:${threadId}`,
    });
    const res = await fetch(`/api/threads/${encodeURIComponent(threadId)}/messages`, {
      headers: authHeaders(sessionToken, eteHeaders),
    });
    return parseJson(res);
  },

  async sendMessage(
    sessionToken: string,
    threadId: string,
    eteToken: string,
    payload: {
      text: string;
      cimg?: CimgAttachmentMeta;
      isAgent?: boolean;
      agent?: ChatMessage['agent'];
    }
  ): Promise<{ message: ChatMessage; verifiedHandshakes: number }> {
    const payloadForHash = payload.isAgent ? `AGENT:${payload.text.trim()}` : payload.text.trim();
    const eteHeaders = await buildAutomaticEteHeaders({
      sessionToken,
      threadId,
      eteToken,
      payloadForHash,
    });
    const res = await fetch(`/api/threads/${encodeURIComponent(threadId)}/messages`, {
      method: 'POST',
      headers: authHeaders(sessionToken, eteHeaders),
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async reactMessage(
    sessionToken: string,
    threadId: string,
    messageId: string,
    reaction: string
  ): Promise<{ message: ChatMessage }> {
    const res = await fetch(
      `/api/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}/react`,
      {
        method: 'POST',
        headers: authHeaders(sessionToken),
        body: JSON.stringify({ reaction }),
      }
    );
    return parseJson(res);
  },

  async verifyWithAgentWeb(
    sessionToken: string,
    query: string,
    allowWeb: boolean
  ): Promise<{
    query: string;
    mode: 'web-only' | 'offline-notice';
    sources: AgentSource[];
    verifiedAt: string;
  }> {
    const res = await fetch('/api/agent/verify', {
      method: 'POST',
      headers: authHeaders(sessionToken),
      body: JSON.stringify({ query, allowWeb }),
    });
    return parseJson(res);
  },

  async listCaches(sessionToken: string): Promise<{ caches: CacheInstant[] }> {
    const res = await fetch('/api/caches', { headers: authHeaders(sessionToken) });
    return parseJson(res);
  },

  async publishCache(
    sessionToken: string,
    body: {
      caption: string;
      location: string;
      audioLabel: string;
      mediaUrl: string;
      mediaType: 'image' | 'video';
      durationSec: number;
    }
  ): Promise<{ cache: CacheInstant }> {
    const res = await fetch('/api/caches', {
      method: 'POST',
      headers: authHeaders(sessionToken),
      body: JSON.stringify(body),
    });
    return parseJson(res);
  },

  async toggleCacheLike(
    sessionToken: string,
    cacheId: string
  ): Promise<{ likes: number; likedByMe: boolean }> {
    const res = await fetch(`/api/caches/${encodeURIComponent(cacheId)}/like`, {
      method: 'POST',
      headers: authHeaders(sessionToken),
    });
    return parseJson(res);
  },

  async addCacheComment(
    sessionToken: string,
    cacheId: string,
    text: string
  ): Promise<{ comment: CacheComment }> {
    const res = await fetch(`/api/caches/${encodeURIComponent(cacheId)}/comments`, {
      method: 'POST',
      headers: authHeaders(sessionToken),
      body: JSON.stringify({ text }),
    });
    return parseJson(res);
  },

  async getLookupStatus(sessionToken: string): Promise<LookupStatus> {
    const res = await fetch('/api/lookup/status', { headers: authHeaders(sessionToken) });
    return parseJson(res);
  },

  async searchLookup(
    sessionToken: string,
    query: string,
    options?: { lang?: 'en' | 'fr' | 'ar'; limit?: number }
  ): Promise<{
    query: string;
    hits: LookupEntry[];
    totalEntries: number;
    durationMs: number;
    diskBytes: number;
    maxBytes: number;
  }> {
    const params = new URLSearchParams({ q: query });
    if (options?.lang) params.set('lang', options.lang);
    if (options?.limit) params.set('limit', String(options.limit));
    const res = await fetch(`/api/lookup/search?${params.toString()}`, {
      headers: authHeaders(sessionToken),
    });
    return parseJson(res);
  },

  async syncLookup(sessionToken: string): Promise<LookupStatus> {
    const res = await fetch('/api/lookup/sync', {
      method: 'POST',
      headers: authHeaders(sessionToken),
    });
    return parseJson(res);
  },

  async addLookupEntry(
    sessionToken: string,
    body: {
      title: string;
      subject: string;
      language: 'en' | 'fr' | 'ar';
      content: string;
      tags?: string[];
    }
  ): Promise<{ entry: LookupEntry; status: LookupStatus }> {
    const res = await fetch('/api/lookup/entries', {
      method: 'POST',
      headers: authHeaders(sessionToken),
      body: JSON.stringify(body),
    });
    return parseJson(res);
  },

  async getAdminOverview(sessionToken: string): Promise<AdminOverview> {
    const res = await fetch('/api/admin/overview', { headers: authHeaders(sessionToken) });
    return parseJson(res);
  },

  async adminDeleteCache(sessionToken: string, cacheId: string): Promise<{ ok: boolean }> {
    const res = await fetch(`/api/admin/caches/${encodeURIComponent(cacheId)}`, {
      method: 'DELETE',
      headers: authHeaders(sessionToken),
    });
    return parseJson(res);
  },

  async adminDeleteUser(sessionToken: string, userId: string): Promise<{ ok: boolean }> {
    const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers: authHeaders(sessionToken),
    });
    return parseJson(res);
  },
};
