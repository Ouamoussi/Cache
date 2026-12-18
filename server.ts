import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { LookupTableService } from './server/lookupTable.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

// Safe confined server-side persistent store
const DATA_DIR = path.resolve(__dirname, 'data');
const DB_FILE = path.resolve(DATA_DIR, 'cache-db.json');

const RESERVED_HANDLES = new Set(['#me', '#cache', '#admin', '#system', '#support']);
const HANDLE_REGEX = /^#[a-z0-9._]{2,24}$/;
const MAX_AVATAR_BYTES = 1.5 * 1024 * 1024; // 1.5 MB base64 cap
const MAX_MEDIA_BYTES = 6 * 1024 * 1024; // 6 MB cap for posted Cache image/video data URL
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CHALLENGE_TTL_MS = 60 * 1000;

interface StoredCustomization {
  background: 'minimal' | 'aurora' | 'ocean' | 'sunset' | 'constellation' | 'prism';
  accent: 'cobalt' | 'emerald' | 'rose' | 'amber' | 'violet' | 'slate';
  bio: string;
  tags: string[];
  grade: '7th Grade' | '8th Grade' | '9th Grade' | 'Other';
  relationshipEnabled: boolean;
  relationshipPartnerHandle: string;
  relationshipRole: 'Girlfriend' | 'Boyfriend' | 'Partner';
}

interface StoredUser {
  id: string;
  handle: string;
  displayName: string;
  role: 'user' | 'admin';
  passwordSalt: string;
  passwordHash: string;
  avatarUrl: string | null;
  createdAt: string;
  customization: StoredCustomization;
}

interface StoredMessage {
  id: string;
  threadId: string;
  senderId: string;
  senderHandle: string;
  senderName: string;
  isAgent?: boolean;
  text: string;
  timestamp: string;
  reaction?: string;
  cimg?: Record<string, unknown>;
  agent?: {
    query: string;
    mode: 'web-and-local' | 'web-only' | 'local-only' | 'lookup-only' | 'offline-notice';
    networkLabel: string;
    sources: Array<{ title: string; url: string; snippet: string }>;
    lookupHits?: Array<Record<string, unknown>>;
    verifiedAt: string;
  };
  ete?: {
    challengeId: string;
    proofPrefix: string;
    verifiedAt: string;
  };
}

interface StoredThread {
  id: string;
  title: string;
  isSelf: boolean;
  isGroup: boolean;
  memberIds: string[];
  eteToken: string;
  verifiedHandshakes: number;
  createdAt: string;
  messages: StoredMessage[];
}

interface StoredCache {
  id: string;
  authorId: string;
  caption: string;
  location: string;
  audioLabel: string;
  mediaUrl: string;
  mediaType: 'image' | 'video';
  durationSec: number;
  resolution: '720p';
  likedByIds: string[];
  postedAt: string;
  comments: Array<{
    id: string;
    authorId: string;
    authorHandle: string;
    authorName: string;
    text: string;
    timestamp: string;
  }>;
}

interface CacheDatabase {
  users: StoredUser[];
  threads: StoredThread[];
  caches: StoredCache[];
  meClaimedByUserId: string | null;
}

interface SessionRecord {
  userId: string;
  expiresAt: number;
}

interface ChallengeRecord {
  nonce: string;
  userId: string;
  threadId: string;
  expiresAt: number;
}

const sessions = new Map<string, SessionRecord>();
const challenges = new Map<string, ChallengeRecord>();

function loadDb(): CacheDatabase {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DB_FILE)) {
      const empty: CacheDatabase = { users: [], threads: [], caches: [], meClaimedByUserId: null };
      saveDb(empty);
      return empty;
    }
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CacheDatabase>;
    const users = Array.isArray(parsed.users)
      ? parsed.users.map((u) => ({
          ...u,
          role: (u.role === 'admin' ? 'admin' : 'user') as 'user' | 'admin',
        }))
      : [];
    const claimedUser =
      typeof parsed.meClaimedByUserId === 'string' && users.some((u) => u.id === parsed.meClaimedByUserId)
        ? parsed.meClaimedByUserId
        : users.find((u) => u.handle === '#me')?.id ?? null;
    return {
      users,
      threads: Array.isArray(parsed.threads) ? parsed.threads : [],
      caches: Array.isArray(parsed.caches) ? parsed.caches : [],
      meClaimedByUserId: claimedUser,
    };
  } catch (err) {
    console.error('Database load warning, starting clean:', err);
    return { users: [], threads: [], caches: [], meClaimedByUserId: null };
  }
}

function saveDb(data: CacheDatabase): void {
  if (!DB_FILE.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Unsafe database path.');
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = path.resolve(DATA_DIR, `cache-db.${Date.now()}.tmp`);
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

const db = loadDb();
const lookupTable = new LookupTableService(DATA_DIR);

function verifyMeClaimSentence(submitted: string): boolean {
  const configured = process.env.ME_CLAIM_PHRASE?.trim();
  const expected = (configured && configured.length > 0 ? configured : 'i am yasser').trim();
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(submitted.trim(), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

function generateEteToken(): string {
  const lower = 'abcdefghijklmnopqrstuvwxyz';
  const upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const digits = '0123456789';
  const special = '!@#$%^&*()-_=+[]{};:,.<>?~';
  const all = lower + upper + digits + special;
  const out: string[] = [];
  for (let i = 0; i < 128; i++) {
    out.push(all[crypto.randomInt(0, all.length)]);
  }
  out[0] = upper[crypto.randomInt(0, upper.length)];
  out[31] = lower[crypto.randomInt(0, lower.length)];
  out[63] = digits[crypto.randomInt(0, digits.length)];
  out[95] = special[crypto.randomInt(0, special.length)];
  return out.join('');
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(password: string, salt: string, storedHex: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(storedHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function normalizeHandle(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  return trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
}

function validateHandle(raw: string): { ok: true; handle: string } | { ok: false; error: string } {
  const handle = normalizeHandle(raw);
  if (RESERVED_HANDLES.has(handle)) {
    return { ok: false, error: `Handle ${handle} is reserved right now.` };
  }
  if (!HANDLE_REGEX.test(handle)) {
    return {
      ok: false,
      error: 'Handle must start with # and use 2–24 lowercase letters, numbers, dots, or underscores.',
    };
  }
  return { ok: true, handle };
}

function isSafeImageDataUrl(url: string | null | undefined): boolean {
  if (url === null || url === undefined || url === '') return true;
  if (typeof url !== 'string') return false;
  if (url.length > MAX_AVATAR_BYTES) return false;
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url);
}

function isSafeMediaDataUrl(url: string, type: 'image' | 'video'): boolean {
  if (typeof url !== 'string' || url.length > MAX_MEDIA_BYTES) return false;
  if (type === 'image') {
    return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url);
  }
  return /^data:video\/(mp4|webm|quicktime);base64,[A-Za-z0-9+/=]+$/.test(url);
}

function toPublicUser(u: StoredUser) {
  return {
    id: u.id,
    handle: u.handle,
    displayName: u.displayName,
    role: u.role === 'admin' ? 'admin' : 'user',
    avatarUrl: u.avatarUrl,
    createdAt: u.createdAt,
    customization: u.customization,
  };
}

function createSelfThreadForUser(user: StoredUser): StoredThread {
  const thread: StoredThread = {
    id: `thread-self-${user.id}`,
    title: `${user.displayName} (Saved Notes)`,
    isSelf: true,
    isGroup: false,
    memberIds: [user.id],
    eteToken: generateEteToken(),
    verifiedHandshakes: 0,
    createdAt: new Date().toISOString(),
    messages: [],
  };
  db.threads.push(thread);
  return thread;
}

interface AuthedRequest extends Request {
  user?: StoredUser;
  sessionToken?: string;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const token = authHeader.slice(7).trim();
  const record = sessions.get(token);
  if (record && record.expiresAt >= Date.now()) {
    const user = db.users.find((u) => u.id === record.userId);
    if (user) {
      req.user = user;
      req.sessionToken = token;
      return next();
    }
  }
  sessions.delete(token);
  return res.status(401).json({ error: 'Session expired. Please sign in again.' });
}

// Accepts either legacy Express Bearer session OR a non-empty Firebase ID token (verified client-side with Firestore rules)
function requireSessionOrFirebase(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const token = authHeader.slice(7).trim();
  if (token.length < 20) {
    return res.status(401).json({ error: 'Invalid authentication token.' });
  }
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin privileges (#me) are required for this action.' });
  }
  next();
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function verifyAutomaticEteChallenge(
  req: AuthedRequest,
  res: Response,
  thread: StoredThread,
  payloadForHash: string
): { challengeId: string; proofPrefix: string; verifiedAt: string } | null {
  const challengeId = String(req.headers['x-ete-challenge'] || '');
  const proofHex = String(req.headers['x-ete-proof'] || '');
  const timestamp = String(req.headers['x-ete-timestamp'] || '');

  if (!challengeId || !proofHex || !timestamp) {
    res.status(401).json({ error: 'Missing automatic ETE token challenge headers.' });
    return null;
  }

  const record = challenges.get(challengeId);
  // Single-use nonce consumed immediately
  challenges.delete(challengeId);

  if (!record || record.expiresAt < Date.now()) {
    res.status(401).json({ error: 'ETE challenge expired or already used.' });
    return null;
  }
  if (!req.user || record.userId !== req.user.id || record.threadId !== thread.id) {
    res.status(403).json({ error: 'ETE challenge does not match this account or thread.' });
    return null;
  }

  const payloadHash = sha256Hex(payloadForHash);
  const message = `${record.nonce}:${thread.id}:${timestamp}:${payloadHash}`;
  const expectedHex = crypto
    .createHmac('sha256', thread.eteToken)
    .update(message)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const receivedBuf = Buffer.from(proofHex, 'hex');

  if (expectedBuf.length !== receivedBuf.length || !crypto.timingSafeEqual(expectedBuf, receivedBuf)) {
    res.status(401).json({ error: 'ETE token proof verification failed.' });
    return null;
  }

  thread.verifiedHandshakes += 1;
  const verifiedAt = new Date().toISOString();
  return {
    challengeId: challengeId.slice(0, 12),
    proofPrefix: proofHex.slice(0, 12),
    verifiedAt,
  };
}

function formatThreadSummary(thread: StoredThread, viewerId: string) {
  const members = thread.memberIds
    .map((id) => db.users.find((u) => u.id === id))
    .filter((u): u is StoredUser => Boolean(u));
  const peer = thread.isSelf ? null : members.find((m) => m.id !== viewerId) ?? null;
  const lastMsg = thread.messages[thread.messages.length - 1];
  const title = thread.isSelf
    ? 'Saved Notes & @cache'
    : thread.isGroup
      ? thread.title
      : peer?.displayName || thread.title;

  return {
    id: thread.id,
    title,
    isSelf: thread.isSelf,
    isGroup: thread.isGroup,
    memberHandles: members.map((m) => m.handle),
    peer: peer ? toPublicUser(peer) : null,
    eteToken: thread.eteToken,
    verifiedHandshakes: thread.verifiedHandshakes,
    lastMessagePreview: lastMsg
      ? lastMsg.cimg
        ? 'Sent a Cimg image'
        : lastMsg.text
      : 'No messages yet',
    lastMessageAt: lastMsg ? lastMsg.timestamp : '',
    messageCount: thread.messages.length,
  };
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'CacheStudentChat/1.0 (+verification-agent)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function runWebVerificationLookup(query: string): Promise<Array<{ title: string; url: string; snippet: string }>> {
  const encoded = encodeURIComponent(query.slice(0, 180));
  const sources: Array<{ title: string; url: string; snippet: string }> = [];

  // Allowlisted public APIs only: Wikipedia search + DuckDuckGo Instant Answer
  const [wikiData, ddgData] = await Promise.all([
    fetchJsonWithTimeout(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encoded}&utf8=&format=json&srlimit=3`
    ),
    fetchJsonWithTimeout(
      `https://api.duckduckgo.com/?q=${encoded}&format=json&no_html=1&skip_disambig=1`
    ),
  ]);

  if (ddgData && typeof ddgData === 'object') {
    const d = ddgData as {
      AbstractText?: string;
      AbstractURL?: string;
      Heading?: string;
    };
    if (d.AbstractText && d.AbstractURL && d.AbstractURL.startsWith('https://')) {
      sources.push({
        title: d.Heading || 'DuckDuckGo Answer',
        url: d.AbstractURL,
        snippet: d.AbstractText.slice(0, 260),
      });
    }
  }

  if (wikiData && typeof wikiData === 'object') {
    const w = wikiData as {
      query?: {
        search?: Array<{ title?: string; snippet?: string; pageid?: number }>;
      };
    };
    const items = Array.isArray(w.query?.search) ? w.query!.search! : [];
    for (const item of items.slice(0, 3)) {
      if (!item.title) continue;
      const cleanSnippet = String(item.snippet || '')
        .replace(/<[^>]+>/g, '')
        .replace(/&quot;/g, '"')
        .replace(/&#039;/g, "'")
        .replace(/&amp;/g, '&')
        .trim();
      const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`;
      if (!sources.some((s) => s.url === pageUrl)) {
        sources.push({
          title: item.title,
          url: pageUrl,
          snippet: cleanSnippet.slice(0, 260),
        });
      }
    }
  }

  return sources.slice(0, 3);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  const bootTime = Date.now();

  // Initialize server-side offline Cache Model lookup table (auto-downloads reference summaries in background)
  lookupTable.init();

  // Always-On API health check (mirrors Render cron ping)
  app.get('/api/health', (_req, res) => {
    const lookupStatus = lookupTable.getStatus();
    res.json({
      status: 'alive',
      service: 'Cache API',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor((Date.now() - bootTime) / 1000),
      memoryMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
      registeredUsers: db.users.length,
      activeThreads: db.threads.length,
      publishedCaches: db.caches.length,
      reservedHandles: Array.from(RESERVED_HANDLES),
      meClaimed: db.meClaimedByUserId !== null,
      eteMode: 'automatic-hmac-sha256-challenge-per-message',
      aiEngine: 'on-device Qwen3.5 0.8B / Gemma 3 1B / Qwen3 1.7B + offline lookup table',
      lookupTableEntries: lookupStatus.entryCount,
      lookupTableDiskBytes: lookupStatus.diskBytes,
      lookupTableMaxBytes: lookupStatus.maxBytes,
    });
  });

  // Check whether the one-time #me admin verification has already been completed
  app.get('/api/auth/me-status', (_req, res) => {
    return res.json({ claimed: db.meClaimedByUserId !== null });
  });

  // Check if a #handle is valid & available
  app.get('/api/handles/check', (req, res) => {
    const raw = String(req.query.handle || '');
    const normalized = normalizeHandle(raw);
    if (normalized === '#me') {
      return res.json({
        available: false,
        handle: '#me',
        reason:
          db.meClaimedByUserId === null
            ? '#me is reserved — open Sign In to complete the one-time verification.'
            : '#me has already been claimed.',
      });
    }
    const check = validateHandle(raw);
    if (!check.ok) {
      return res.json({ available: false, handle: normalized, reason: check.error });
    }
    const exists = db.users.some((u) => u.handle === check.handle);
    return res.json({
      available: !exists,
      handle: check.handle,
      reason: exists ? `${check.handle} is already taken.` : `${check.handle} is available.`,
    });
  });

  // Real Account Creation
  app.post('/api/auth/register', (req, res) => {
    const { handle, displayName, password, avatarUrl, grade } = req.body ?? {};
    if (typeof handle !== 'string' || typeof displayName !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Handle, display name, and password are required.' });
    }
    const check = validateHandle(handle);
    if (!check.ok) {
      return res.status(400).json({ error: check.error });
    }
    const cleanName = displayName.trim();
    if (cleanName.length < 2 || cleanName.length > 40) {
      return res.status(400).json({ error: 'Display name must be between 2 and 40 characters.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (db.users.some((u) => u.handle === check.handle)) {
      return res.status(409).json({ error: `Handle ${check.handle} is already taken.` });
    }
    if (!isSafeImageDataUrl(avatarUrl)) {
      return res.status(400).json({ error: 'Profile picture must be a valid image under 1.5 MB.' });
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const safeGrade =
      grade === '7th Grade' || grade === '8th Grade' || grade === '9th Grade' || grade === 'Other'
        ? grade
        : '9th Grade';

    const user: StoredUser = {
      id: `usr-${crypto.randomBytes(8).toString('hex')}`,
      handle: check.handle,
      displayName: cleanName,
      role: 'user',
      passwordSalt: salt,
      passwordHash: hashPassword(password, salt),
      avatarUrl: avatarUrl || null,
      createdAt: new Date().toISOString(),
      customization: {
        background: 'aurora',
        accent: 'cobalt',
        bio: '',
        tags: [],
        grade: safeGrade,
        relationshipEnabled: false,
        relationshipPartnerHandle: '',
        relationshipRole: 'Partner',
      },
    };

    db.users.push(user);
    createSelfThreadForUser(user);
    saveDb(db);

    const sessionToken = crypto.randomBytes(32).toString('hex');
    sessions.set(sessionToken, { userId: user.id, expiresAt: Date.now() + SESSION_TTL_MS });

    return res.status(201).json({
      sessionToken,
      user: toPublicUser(user),
    });
  });

  // One-time #me sentence verifier for Firebase Auth onboarding (never exposes phrase to client)
  app.post('/api/auth/claim-me-verify', requireSessionOrFirebase, (req, res) => {
    if (db.meClaimedByUserId !== null) {
      return res.status(409).json({ error: '#me has already been claimed and locked.' });
    }
    const { sentence, firebaseUid } = req.body ?? {};
    if (typeof sentence !== 'string' || typeof firebaseUid !== 'string' || !firebaseUid.trim()) {
      return res.status(400).json({ error: 'Verification sentence is required.' });
    }
    if (!verifyMeClaimSentence(sentence)) {
      return res.status(403).json({ error: 'Verification sentence did not match.' });
    }
    db.meClaimedByUserId = firebaseUid.trim().slice(0, 128);
    saveDb(db);
    return res.json({ verified: true });
  });

  // One-time #me admin claim route (locks permanently once claimed)
  app.post('/api/auth/claim-me', (req, res) => {
    if (db.meClaimedByUserId !== null || db.users.some((u) => u.handle === '#me')) {
      return res.status(409).json({ error: '#me has already been claimed and locked.' });
    }
    const { sentence, password, displayName } = req.body ?? {};
    if (typeof sentence !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Verification sentence and password are required.' });
    }
    if (!verifyMeClaimSentence(sentence)) {
      return res.status(403).json({ error: 'Verification sentence did not match.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Set a password of at least 6 characters for #me.' });
    }

    const cleanName =
      typeof displayName === 'string' && displayName.trim().length >= 2
        ? displayName.trim().slice(0, 40)
        : 'Yasser';
    const salt = crypto.randomBytes(16).toString('hex');
    const adminUser: StoredUser = {
      id: `usr-${crypto.randomBytes(8).toString('hex')}`,
      handle: '#me',
      displayName: cleanName,
      role: 'admin',
      passwordSalt: salt,
      passwordHash: hashPassword(password, salt),
      avatarUrl: null,
      createdAt: new Date().toISOString(),
      customization: {
        background: 'constellation',
        accent: 'cobalt',
        bio: 'Cache Admin',
        tags: ['Admin', 'Creator'],
        grade: 'Other',
        relationshipEnabled: false,
        relationshipPartnerHandle: '',
        relationshipRole: 'Partner',
      },
    };

    db.users.push(adminUser);
    db.meClaimedByUserId = adminUser.id;
    createSelfThreadForUser(adminUser);
    saveDb(db);

    const sessionToken = crypto.randomBytes(32).toString('hex');
    sessions.set(sessionToken, { userId: adminUser.id, expiresAt: Date.now() + SESSION_TTL_MS });

    return res.status(201).json({
      sessionToken,
      user: toPublicUser(adminUser),
    });
  });

  // Real Sign In
  app.post('/api/auth/login', (req, res) => {
    const { handle, password } = req.body ?? {};
    if (typeof handle !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Handle and password are required.' });
    }
    const normalized = normalizeHandle(handle);
    if (normalized === '#me' && db.meClaimedByUserId === null) {
      return res.status(409).json({
        error: 'Complete the one-time verification sentence to claim #me.',
        needsMeClaim: true,
      });
    }
    const user = db.users.find((u) => u.handle === normalized);
    if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      return res.status(401).json({ error: 'Invalid handle or password.' });
    }

    const sessionToken = crypto.randomBytes(32).toString('hex');
    sessions.set(sessionToken, { userId: user.id, expiresAt: Date.now() + SESSION_TTL_MS });

    return res.json({
      sessionToken,
      user: toPublicUser(user),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.sessionToken) sessions.delete(req.sessionToken);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: toPublicUser(req.user!) });
  });

  // Profile Update (including #handle change with #me reservation, custom avatar, animated bg, theme, tags, hidden relationship)
  app.patch('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { displayName, handle, avatarUrl, customization } = req.body ?? {};

    if (typeof displayName === 'string') {
      const clean = displayName.trim();
      if (clean.length < 2 || clean.length > 40) {
        return res.status(400).json({ error: 'Display name must be between 2 and 40 characters.' });
      }
      user.displayName = clean;
    }

    if (typeof handle === 'string' && normalizeHandle(handle) !== user.handle) {
      const check = validateHandle(handle);
      if (!check.ok) {
        return res.status(400).json({ error: check.error });
      }
      if (db.users.some((u) => u.handle === check.handle && u.id !== user.id)) {
        return res.status(409).json({ error: `Handle ${check.handle} is already taken.` });
      }
      user.handle = check.handle;
    }

    if (avatarUrl !== undefined) {
      if (!isSafeImageDataUrl(avatarUrl)) {
        return res.status(400).json({ error: 'Profile picture must be a valid image under 1.5 MB.' });
      }
      user.avatarUrl = avatarUrl || null;
    }

    if (customization && typeof customization === 'object') {
      const c = customization as Partial<StoredCustomization>;
      const validBgs = ['minimal', 'aurora', 'ocean', 'sunset', 'constellation', 'prism'];
      const validAccents = ['cobalt', 'emerald', 'rose', 'amber', 'violet', 'slate'];
      const validGrades = ['7th Grade', '8th Grade', '9th Grade', 'Other'];
      const validRoles = ['Girlfriend', 'Boyfriend', 'Partner'];

      if (c.background && validBgs.includes(c.background)) user.customization.background = c.background;
      if (c.accent && validAccents.includes(c.accent)) user.customization.accent = c.accent;
      if (typeof c.bio === 'string') user.customization.bio = c.bio.trim().slice(0, 220);
      if (Array.isArray(c.tags)) {
        user.customization.tags = c.tags
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim().slice(0, 24))
          .filter(Boolean)
          .slice(0, 8);
      }
      if (c.grade && validGrades.includes(c.grade)) user.customization.grade = c.grade;
      if (typeof c.relationshipEnabled === 'boolean') {
        user.customization.relationshipEnabled = c.relationshipEnabled;
      }
      if (typeof c.relationshipPartnerHandle === 'string') {
        const partner = c.relationshipPartnerHandle.trim();
        user.customization.relationshipPartnerHandle = partner ? normalizeHandle(partner).slice(0, 25) : '';
      }
      if (c.relationshipRole && validRoles.includes(c.relationshipRole)) {
        user.customization.relationshipRole = c.relationshipRole;
      }
    }

    saveDb(db);
    return res.json({ user: toPublicUser(user) });
  });

  // Search registered users by #handle or name
  app.get('/api/users', requireAuth, (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const list = db.users
      .filter((u) => {
        if (!q) return true;
        return u.handle.includes(q) || u.displayName.toLowerCase().includes(q);
      })
      .slice(0, 20)
      .map(toPublicUser);
    res.json({ users: list });
  });

  // Issue automatic single-use ETE challenge nonce for a thread (legacy Express)
  app.post('/api/ete/challenge', requireAuth, (req: AuthedRequest, res) => {
    const { threadId } = req.body ?? {};
    if (typeof threadId !== 'string') {
      return res.status(400).json({ error: 'threadId is required.' });
    }
    const thread = db.threads.find((t) => t.id === threadId);
    if (!thread || !thread.memberIds.includes(req.user!.id)) {
      return res.status(404).json({ error: 'Thread not found.' });
    }
    const challengeId = `ch-${crypto.randomBytes(12).toString('hex')}`;
    const nonce = crypto.randomBytes(24).toString('hex');
    challenges.set(challengeId, {
      nonce,
      userId: req.user!.id,
      threadId: thread.id,
      expiresAt: Date.now() + CHALLENGE_TTL_MS,
    });
    return res.json({ challengeId, nonce, expiresInMs: CHALLENGE_TTL_MS });
  });

  // Automatic single-use ETE challenge & HMAC verification endpoints for Firebase-backed threads
  app.post('/api/ete/public-challenge', (req, res) => {
    const { threadId, uid } = req.body ?? {};
    if (typeof threadId !== 'string' || !threadId.trim()) {
      return res.status(400).json({ error: 'threadId is required.' });
    }
    const challengeId = `ch-${crypto.randomBytes(12).toString('hex')}`;
    const nonce = crypto.randomBytes(24).toString('hex');
    challenges.set(challengeId, {
      nonce,
      userId: typeof uid === 'string' ? uid.slice(0, 128) : 'fb-user',
      threadId: threadId.slice(0, 128),
      expiresAt: Date.now() + CHALLENGE_TTL_MS,
    });
    return res.json({ challengeId, nonce, expiresInMs: CHALLENGE_TTL_MS });
  });

  app.post('/api/ete/verify-proof', (req, res) => {
    const { challengeId, threadId, timestamp, payloadHash, proof, eteToken } = req.body ?? {};
    if (
      typeof challengeId !== 'string' ||
      typeof threadId !== 'string' ||
      typeof timestamp !== 'string' ||
      typeof payloadHash !== 'string' ||
      typeof proof !== 'string' ||
      typeof eteToken !== 'string' ||
      eteToken.length !== 128
    ) {
      return res.status(400).json({ error: 'Incomplete ETE proof fields.' });
    }
    const record = challenges.get(challengeId);
    challenges.delete(challengeId);
    if (!record || record.expiresAt < Date.now() || record.threadId !== threadId) {
      return res.status(401).json({ error: 'ETE challenge expired or already used.' });
    }
    const message = `${record.nonce}:${threadId}:${timestamp}:${payloadHash}`;
    const expectedHex = crypto
      .createHmac('sha256', eteToken)
      .update(message)
      .digest('hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const receivedBuf = Buffer.from(proof, 'hex');
    if (expectedBuf.length !== receivedBuf.length || !crypto.timingSafeEqual(expectedBuf, receivedBuf)) {
      return res.status(401).json({ error: 'ETE token proof verification failed.' });
    }
    return res.json({
      verified: true,
      proofPrefix: proof.slice(0, 12),
      verifiedAt: new Date().toISOString(),
    });
  });

  // Rotate a thread's 128-character ETE token
  app.post('/api/threads/:id/rotate-ete', requireAuth, (req: AuthedRequest, res) => {
    const thread = db.threads.find((t) => t.id === req.params.id);
    if (!thread || !thread.memberIds.includes(req.user!.id)) {
      return res.status(404).json({ error: 'Thread not found.' });
    }
    thread.eteToken = generateEteToken();
    saveDb(db);
    res.json({ eteToken: thread.eteToken });
  });

  // List user's threads
  app.get('/api/threads', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    let userThreads = db.threads.filter((t) => t.memberIds.includes(userId));
    if (!userThreads.some((t) => t.isSelf)) {
      createSelfThreadForUser(req.user!);
      saveDb(db);
      userThreads = db.threads.filter((t) => t.memberIds.includes(userId));
    }
    res.json({
      threads: userThreads.map((t) => formatThreadSummary(t, userId)),
    });
  });

  // Start a new DM by #handle or create a group chat
  app.post('/api/threads', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { peerHandle, title, isGroup } = req.body ?? {};

    if (isGroup) {
      const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 48) : '';
      if (cleanTitle.length < 2) {
        return res.status(400).json({ error: 'Group title must be at least 2 characters.' });
      }
      const memberHandles: string[] = Array.isArray(req.body?.memberHandles)
        ? req.body.memberHandles.map((h: string) => normalizeHandle(String(h)))
        : [];
      const memberIds = new Set<string>([user.id]);
      for (const h of memberHandles) {
        const found = db.users.find((u) => u.handle === h);
        if (found) memberIds.add(found.id);
      }
      const thread: StoredThread = {
        id: `thread-grp-${crypto.randomBytes(8).toString('hex')}`,
        title: cleanTitle,
        isSelf: false,
        isGroup: true,
        memberIds: Array.from(memberIds),
        eteToken: generateEteToken(),
        verifiedHandshakes: 0,
        createdAt: new Date().toISOString(),
        messages: [],
      };
      db.threads.push(thread);
      saveDb(db);
      return res.status(201).json({ thread: formatThreadSummary(thread, user.id) });
    }

    if (typeof peerHandle !== 'string' || !peerHandle.trim()) {
      return res.status(400).json({ error: 'Enter a user #handle to start a chat.' });
    }
    const normalized = normalizeHandle(peerHandle);
    if (normalized === user.handle) {
      const selfThread =
        db.threads.find((t) => t.isSelf && t.memberIds.includes(user.id)) ?? createSelfThreadForUser(user);
      saveDb(db);
      return res.json({ thread: formatThreadSummary(selfThread, user.id) });
    }
    const peer = db.users.find((u) => u.handle === normalized);
    if (!peer) {
      return res.status(404).json({ error: `No account found with handle ${normalized}.` });
    }

    const existing = db.threads.find(
      (t) => !t.isGroup && !t.isSelf && t.memberIds.length === 2 && t.memberIds.includes(user.id) && t.memberIds.includes(peer.id)
    );
    if (existing) {
      return res.json({ thread: formatThreadSummary(existing, user.id) });
    }

    const thread: StoredThread = {
      id: `thread-dm-${crypto.randomBytes(8).toString('hex')}`,
      title: peer.displayName,
      isSelf: false,
      isGroup: false,
      memberIds: [user.id, peer.id],
      eteToken: generateEteToken(),
      verifiedHandshakes: 0,
      createdAt: new Date().toISOString(),
      messages: [],
    };
    db.threads.push(thread);
    saveDb(db);
    return res.status(201).json({ thread: formatThreadSummary(thread, user.id) });
  });

  // Read messages — AUTOMATIC ETE token challenge enforced by the API on EVERY read!
  app.get('/api/threads/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const thread = db.threads.find((t) => t.id === req.params.id);
    if (!thread || !thread.memberIds.includes(req.user!.id)) {
      return res.status(404).json({ error: 'Thread not found.' });
    }
    const verified = verifyAutomaticEteChallenge(req, res, thread, `READ:${thread.id}`);
    if (!verified) return;
    saveDb(db);
    res.json({
      messages: thread.messages,
      ete: verified,
      verifiedHandshakes: thread.verifiedHandshakes,
    });
  });

  // Send message — AUTOMATIC ETE token challenge enforced by the API on EVERY message!
  app.post('/api/threads/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const thread = db.threads.find((t) => t.id === req.params.id);
    if (!thread || !thread.memberIds.includes(user.id)) {
      return res.status(404).json({ error: 'Thread not found.' });
    }

    const { text, cimg, isAgent, agent } = req.body ?? {};
    const cleanText = typeof text === 'string' ? text.trim().slice(0, 3000) : '';
    if (!cleanText && !cimg) {
      return res.status(400).json({ error: 'Message text or Cimgr attachment is required.' });
    }

    const payloadToSign = isAgent ? `AGENT:${cleanText}` : cleanText;
    const verified = verifyAutomaticEteChallenge(req, res, thread, payloadToSign);
    if (!verified) return;

    let safeCimg: Record<string, unknown> | undefined;
    if (cimg && typeof cimg === 'object') {
      const c = cimg as Record<string, unknown>;
      if (typeof c.previewDataUrl === 'string' && !isSafeImageDataUrl(c.previewDataUrl)) {
        return res.status(400).json({ error: 'Invalid Cimgr image preview data.' });
      }
      safeCimg = {
        width: Number(c.width) || 0,
        height: Number(c.height) || 0,
        quantStep: Number(c.quantStep) || 20,
        originalBytes: Number(c.originalBytes) || 0,
        cimgBytes: Number(c.cimgBytes) || 0,
        repeatableColors: Number(c.repeatableColors) || 0,
        sampleLine: typeof c.sampleLine === 'string' ? c.sampleLine.slice(0, 240) : '',
        previewDataUrl: typeof c.previewDataUrl === 'string' ? c.previewDataUrl : '',
        ...(typeof c.cimgText === 'string' && c.cimgText.length <= 2 * 1024 * 1024
          ? { cimgText: c.cimgText }
          : {}),
      };
    }

    const msg: StoredMessage = {
      id: `msg-${crypto.randomBytes(8).toString('hex')}`,
      threadId: thread.id,
      senderId: isAgent ? 'cache-agent' : user.id,
      senderHandle: isAgent ? '#cache' : user.handle,
      senderName: isAgent ? '@cache' : user.displayName,
      isAgent: Boolean(isAgent),
      text: cleanText,
      timestamp: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
      ...(safeCimg ? { cimg: safeCimg } : {}),
      ...(agent && typeof agent === 'object' ? { agent } : {}),
      ete: verified,
    };

    thread.messages.push(msg);
    saveDb(db);

    res.status(201).json({
      message: msg,
      verifiedHandshakes: thread.verifiedHandshakes,
    });
  });

  // Message reaction
  app.post('/api/threads/:id/messages/:msgId/react', requireAuth, (req: AuthedRequest, res) => {
    const thread = db.threads.find((t) => t.id === req.params.id);
    if (!thread || !thread.memberIds.includes(req.user!.id)) {
      return res.status(404).json({ error: 'Thread not found.' });
    }
    const msg = thread.messages.find((m) => m.id === req.params.msgId);
    if (!msg) return res.status(404).json({ error: 'Message not found.' });

    const { reaction } = req.body ?? {};
    const safeReaction = typeof reaction === 'string' ? reaction.slice(0, 8) : '';
    msg.reaction = msg.reaction === safeReaction ? undefined : safeReaction || undefined;
    saveDb(db);
    res.json({ message: msg });
  });

  // @cache Web Verification Agent (NO Gemini — uses real public web lookup when Wi-Fi is decent!)
  app.post('/api/agent/verify', requireSessionOrFirebase, async (req: AuthedRequest, res) => {
    const { query, allowWeb } = req.body ?? {};
    const cleanQuery = typeof query === 'string' ? query.trim().slice(0, 260) : '';
    if (!cleanQuery) {
      return res.status(400).json({ error: 'Provide a claim or question after @cache.' });
    }

    if (!allowWeb) {
      return res.json({
        query: cleanQuery,
        mode: 'offline-notice',
        sources: [],
        verifiedAt: new Date().toISOString(),
      });
    }

    const sources = await runWebVerificationLookup(cleanQuery);
    return res.json({
      query: cleanQuery,
      mode: 'web-only',
      sources,
      verifiedAt: new Date().toISOString(),
    });
  });

  // Offline Cache Model Lookup Table (auto-downloaded by server, 1 GB hard cap)
  app.get('/api/lookup/status', requireSessionOrFirebase, (_req, res) => {
    res.json(lookupTable.getStatus());
  });

  app.get('/api/lookup/search', requireSessionOrFirebase, (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 260);
    const rawLang = String(req.query.lang || '');
    const lang = rawLang === 'fr' || rawLang === 'ar' || rawLang === 'en' ? rawLang : undefined;
    const limit = Number(req.query.limit) || 4;
    if (!q) {
      const status = lookupTable.getStatus();
      return res.json({
        query: '',
        hits: [],
        totalEntries: status.entryCount,
        durationMs: 0,
        diskBytes: status.diskBytes,
        maxBytes: status.maxBytes,
      });
    }
    return res.json(lookupTable.search(q, { lang, limit }));
  });

  app.post('/api/lookup/sync', requireSessionOrFirebase, async (_req, res) => {
    try {
      const status = await lookupTable.syncPacks();
      return res.json(status);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Sync failed.' });
    }
  });

  app.post('/api/lookup/entries', requireSessionOrFirebase, (req, res) => {
    const { title, subject, language, content, tags } = req.body ?? {};
    if (typeof title !== 'string' || typeof content !== 'string') {
      return res.status(400).json({ error: 'Title and content are required.' });
    }
    try {
      const entry = lookupTable.addCustomEntry({
        title,
        subject: typeof subject === 'string' ? subject : 'Custom',
        language: language === 'fr' || language === 'ar' ? language : 'en',
        content,
        tags: Array.isArray(tags) ? tags : undefined,
      });
      return res.status(201).json({ entry, status: lookupTable.getStatus() });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Could not add entry.' });
    }
  });

  // Admin Console endpoints (#me only)
  app.get('/api/admin/overview', requireAuth, requireAdmin, (_req, res) => {
    const totalMessages = db.threads.reduce((sum, t) => sum + t.messages.length, 0);
    const meUser = db.meClaimedByUserId
      ? db.users.find((u) => u.id === db.meClaimedByUserId)
      : null;
    res.json({
      users: db.users.map(toPublicUser),
      counts: {
        users: db.users.length,
        threads: db.threads.length,
        caches: db.caches.length,
        messages: totalMessages,
      },
      lookup: lookupTable.getStatus(),
      meClaimedByHandle: meUser?.handle || null,
    });
  });

  app.delete('/api/admin/caches/:id', requireAuth, requireAdmin, (req, res) => {
    const idx = db.caches.findIndex((c) => c.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Cache not found.' });
    db.caches.splice(idx, 1);
    saveDb(db);
    res.json({ ok: true });
  });

  app.delete('/api/admin/users/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const targetId = req.params.id;
    if (targetId === req.user!.id) {
      return res.status(400).json({ error: 'You cannot delete the active #me admin account.' });
    }
    const idx = db.users.findIndex((u) => u.id === targetId);
    if (idx === -1) return res.status(404).json({ error: 'User not found.' });
    db.users.splice(idx, 1);
    db.threads = db.threads
      .map((t) => ({ ...t, memberIds: t.memberIds.filter((id) => id !== targetId) }))
      .filter((t) => t.memberIds.length > 0);
    for (const [tok, rec] of sessions.entries()) {
      if (rec.userId === targetId) sessions.delete(tok);
    }
    saveDb(db);
    res.json({ ok: true });
  });

  // Caches Feed (real user-published posts only — zero fake seed Caches!)
  app.get('/api/caches', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const items = db.caches
      .slice()
      .reverse()
      .map((c) => {
        const author = db.users.find((u) => u.id === c.authorId);
        return {
          id: c.id,
          authorId: c.authorId,
          authorHandle: author?.handle || '#deleted',
          authorName: author?.displayName || 'Former member',
          authorAvatarUrl: author?.avatarUrl || null,
          caption: c.caption,
          location: c.location,
          audioLabel: c.audioLabel,
          mediaUrl: c.mediaUrl,
          mediaType: c.mediaType,
          durationSec: c.durationSec,
          resolution: c.resolution,
          likes: c.likedByIds.length,
          likedByMe: c.likedByIds.includes(userId),
          postedAt: c.postedAt,
          comments: c.comments,
        };
      });
    res.json({ caches: items });
  });

  app.post('/api/caches', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { caption, location, audioLabel, mediaUrl, mediaType, durationSec } = req.body ?? {};
    const type: 'image' | 'video' = mediaType === 'video' ? 'video' : 'image';
    if (!isSafeMediaDataUrl(mediaUrl, type)) {
      return res.status(400).json({ error: 'Media must be a valid photo or video under 6 MB.' });
    }
    const safeDuration = Math.min(60, Math.max(1, Math.round(Number(durationSec) || 15)));
    const entry: StoredCache = {
      id: `cache-${crypto.randomBytes(8).toString('hex')}`,
      authorId: user.id,
      caption: typeof caption === 'string' ? caption.trim().slice(0, 280) : '',
      location: typeof location === 'string' ? location.trim().slice(0, 60) : '',
      audioLabel: typeof audioLabel === 'string' ? audioLabel.trim().slice(0, 60) : 'Original audio',
      mediaUrl,
      mediaType: type,
      durationSec: safeDuration,
      resolution: '720p',
      likedByIds: [],
      postedAt: new Date().toLocaleDateString([], { month: 'short', day: 'numeric' }),
      comments: [],
    };
    db.caches.push(entry);
    saveDb(db);
    return res.status(201).json({
      cache: {
        ...entry,
        authorHandle: user.handle,
        authorName: user.displayName,
        authorAvatarUrl: user.avatarUrl,
        likes: 0,
        likedByMe: false,
      },
    });
  });

  app.post('/api/caches/:id/like', requireAuth, (req: AuthedRequest, res) => {
    const entry = db.caches.find((c) => c.id === req.params.id);
    if (!entry) return res.status(404).json({ error: 'Cache not found.' });
    const uid = req.user!.id;
    if (entry.likedByIds.includes(uid)) {
      entry.likedByIds = entry.likedByIds.filter((id) => id !== uid);
    } else {
      entry.likedByIds.push(uid);
    }
    saveDb(db);
    res.json({ likes: entry.likedByIds.length, likedByMe: entry.likedByIds.includes(uid) });
  });

  app.post('/api/caches/:id/comments', requireAuth, (req: AuthedRequest, res) => {
    const entry = db.caches.find((c) => c.id === req.params.id);
    if (!entry) return res.status(404).json({ error: 'Cache not found.' });
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 400) : '';
    if (!text) return res.status(400).json({ error: 'Comment text is required.' });
    const comment = {
      id: `cmt-${crypto.randomBytes(6).toString('hex')}`,
      authorId: req.user!.id,
      authorHandle: req.user!.handle,
      authorName: req.user!.displayName,
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    };
    entry.comments.push(comment);
    saveDb(db);
    res.status(201).json({ comment });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, HOST, () => {
    console.log(`Cache server running on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Cache server:', err);
  process.exit(1);
});
