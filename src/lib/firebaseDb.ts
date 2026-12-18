import {
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './firebase';
import { generateEteToken, sha256Hex, signEteChallenge } from './ete';
import type {
  AdminOverview,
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

const HANDLE_REGEX = /^#[a-z0-9._]{2,24}$/;
const RESERVED_NON_ME = new Set(['#cache', '#admin', '#system', '#support']);
const MAX_AVATAR_LEN = 220_000;
const MAX_CACHE_MEDIA_LEN = 750_000;

export function normalizeHandle(raw: string): string {
  const clean = raw.trim().toLowerCase();
  return clean.startsWith('#') ? clean : `#${clean}`;
}

export function handleToKey(handle: string): string {
  return normalizeHandle(handle).slice(1);
}

function makeDocId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${hex}`;
}

function formatCreatedAt(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function docToUserProfile(data: Record<string, unknown>): UserProfile {
  const tags = Array.isArray(data.tags)
    ? data.tags.filter((t): t is string => typeof t === 'string').slice(0, 8)
    : [];
  return {
    id: String(data.uid || ''),
    handle: String(data.handle || '#user'),
    displayName: String(data.displayName || 'Student'),
    role: data.role === 'admin' ? 'admin' : 'user',
    avatarUrl: typeof data.avatarUrl === 'string' && data.avatarUrl ? data.avatarUrl : null,
    createdAt: formatCreatedAt(data.createdAt),
    customization: {
      background: (data.background as ProfileCustomization['background']) || 'aurora',
      accent: (data.accent as ProfileCustomization['accent']) || 'cobalt',
      bio: typeof data.bio === 'string' ? data.bio : '',
      tags,
      grade: (data.grade as ProfileCustomization['grade']) || '9th Grade',
      relationshipEnabled: Boolean(data.relationshipEnabled),
      relationshipPartnerHandle:
        typeof data.relationshipPartnerHandle === 'string'
          ? data.relationshipPartnerHandle
          : '',
      relationshipRole:
        (data.relationshipRole as ProfileCustomization['relationshipRole']) || 'Partner',
    },
  };
}

export async function signInWithGoogleAccount(): Promise<FirebaseUser> {
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return docToUserProfile(snap.data() as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function checkHandleInFirestore(raw: string): Promise<{
  available: boolean;
  handle: string;
  isMe: boolean;
  reason: string;
}> {
  const handle = normalizeHandle(raw);
  if (RESERVED_NON_ME.has(handle)) {
    return { available: false, handle, isMe: false, reason: `${handle} is reserved.` };
  }
  if (!HANDLE_REGEX.test(handle)) {
    return {
      available: false,
      handle,
      isMe: false,
      reason: 'Start with # and use 2–24 lowercase letters, numbers, dots, or underscores.',
    };
  }
  const key = handleToKey(handle);
  if (auth.currentUser) {
    try {
      const snap = await getDoc(doc(db, 'handles', key));
      if (snap.exists()) {
        return {
          available: false,
          handle,
          isMe: handle === '#me',
          reason:
            handle === '#me'
              ? '#me has already been claimed.'
              : `${handle} is already taken.`,
        };
      }
    } catch {
      // Fall through to status message
    }
  }
  if (handle === '#me') {
    return {
      available: false,
      handle: '#me',
      isMe: true,
      reason: '#me requires the one-time verification sentence to activate admin access.',
    };
  }
  return { available: true, handle, isMe: false, reason: `${handle} is available.` };
}

export async function createOnboardingProfile(params: {
  firebaseUser: FirebaseUser;
  handle: string;
  displayName: string;
  grade: ProfileCustomization['grade'];
  avatarUrl: string | null;
  claimMeApproved?: boolean;
}): Promise<UserProfile> {
  const uid = params.firebaseUser.uid;
  const handle = normalizeHandle(params.handle);
  const handleKey = handleToKey(handle);
  const cleanName = params.displayName.trim().slice(0, 40);

  if (cleanName.length < 2) throw new Error('Display name must be at least 2 characters.');
  if (!HANDLE_REGEX.test(handle)) {
    throw new Error('Handle must start with # and use 2–24 lowercase letters, numbers, dots, or underscores.');
  }
  if (RESERVED_NON_ME.has(handle)) {
    throw new Error(`${handle} is reserved.`);
  }
  if (handle === '#me' && !params.claimMeApproved) {
    throw new Error('#me requires the one-time verification sentence.');
  }
  if (params.avatarUrl && params.avatarUrl.length > MAX_AVATAR_LEN) {
    throw new Error('Profile picture is too large for Firestore. Choose a smaller photo.');
  }

  const isClaimingMe = handle === '#me' && Boolean(params.claimMeApproved);
  const role: 'user' | 'admin' = isClaimingMe ? 'admin' : 'user';

  // Ensure handle is not already claimed by another user
  const handleSnap = await getDoc(doc(db, 'handles', handleKey)).catch((e) =>
    handleFirestoreError(e, OperationType.GET, `handles/${handleKey}`)
  );
  if (handleSnap.exists() && handleSnap.data()?.ownerId !== uid) {
    throw new Error(`${handle} is already taken.`);
  }

  const now = serverTimestamp();
  const batch = writeBatch(db);

  batch.set(doc(db, 'users', uid), {
    uid,
    handle,
    displayName: cleanName,
    role,
    avatarUrl: params.avatarUrl || null,
    grade: params.grade,
    bio: isClaimingMe ? 'Cache Admin' : '',
    background: isClaimingMe ? 'constellation' : 'aurora',
    accent: 'cobalt',
    tags: isClaimingMe ? ['Admin', 'Creator'] : [],
    relationshipEnabled: false,
    relationshipPartnerHandle: '',
    relationshipRole: 'Partner',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'users', uid, 'private', 'info'), {
    uid,
    email: params.firebaseUser.email || '',
    createdAt: now,
  });

  batch.set(doc(db, 'handles', handleKey), {
    handle,
    ownerId: uid,
    createdAt: now,
  });

  if (isClaimingMe) {
    batch.set(doc(db, 'admins', uid), {
      uid,
      handle: '#me',
      grantedAt: now,
    });
  }

  const selfThreadId = `thread-self-${uid}`;
  batch.set(doc(db, 'threads', selfThreadId), {
    id: selfThreadId,
    title: 'Saved Notes & @cache',
    isSelf: true,
    isGroup: false,
    memberIds: [uid],
    memberHandles: [handle],
    eteToken: generateEteToken(),
    verifiedHandshakes: 0,
    lastMessagePreview: 'No messages yet',
    lastMessageAt: '',
    createdBy: uid,
    createdAt: now,
    updatedAt: now,
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  const created = await fetchUserProfile(uid);
  if (!created) throw new Error('Profile created but could not be loaded.');
  return created;
}

export async function updateFirestoreProfile(
  current: UserProfile,
  payload: {
    displayName: string;
    handle: string;
    avatarUrl: string | null;
    customization: ProfileCustomization;
  }
): Promise<UserProfile> {
  const uid = current.id;
  const nextHandle = normalizeHandle(payload.handle);
  const oldKey = handleToKey(current.handle);
  const newKey = handleToKey(nextHandle);
  const cleanName = payload.displayName.trim().slice(0, 40);

  if (cleanName.length < 2) throw new Error('Display name must be at least 2 characters.');
  if (!HANDLE_REGEX.test(nextHandle)) {
    throw new Error('Handle must start with # and use 2–24 lowercase letters, numbers, dots, or underscores.');
  }
  if (RESERVED_NON_ME.has(nextHandle)) {
    throw new Error(`${nextHandle} is reserved.`);
  }
  if (nextHandle === '#me' && current.role !== 'admin') {
    throw new Error('#me is reserved for admin.');
  }
  if (payload.avatarUrl && payload.avatarUrl.length > MAX_AVATAR_LEN) {
    throw new Error('Profile picture is too large. Please pick a smaller image.');
  }

  const batch = writeBatch(db);

  if (newKey !== oldKey) {
    const existingSnap = await getDoc(doc(db, 'handles', newKey)).catch((e) =>
      handleFirestoreError(e, OperationType.GET, `handles/${newKey}`)
    );
    if (existingSnap.exists() && existingSnap.data()?.ownerId !== uid) {
      throw new Error(`${nextHandle} is already taken.`);
    }
    batch.set(doc(db, 'handles', newKey), {
      handle: nextHandle,
      ownerId: uid,
      createdAt: serverTimestamp(),
    });
    batch.delete(doc(db, 'handles', oldKey));
  }

  batch.update(doc(db, 'users', uid), {
    handle: nextHandle,
    displayName: cleanName,
    avatarUrl: payload.avatarUrl || null,
    grade: payload.customization.grade,
    bio: payload.customization.bio.trim().slice(0, 220),
    background: payload.customization.background,
    accent: payload.customization.accent,
    tags: payload.customization.tags.map((t) => t.trim().slice(0, 24)).filter(Boolean).slice(0, 8),
    relationshipEnabled: Boolean(payload.customization.relationshipEnabled),
    relationshipPartnerHandle: payload.customization.relationshipPartnerHandle
      ? normalizeHandle(payload.customization.relationshipPartnerHandle).slice(0, 25)
      : '',
    relationshipRole: payload.customization.relationshipRole,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }

  const refreshed = await fetchUserProfile(uid);
  if (!refreshed) throw new Error('Could not reload updated profile.');
  return refreshed;
}

export async function searchFirestoreUsers(rawQuery: string): Promise<UserProfile[]> {
  const qText = rawQuery.trim().toLowerCase();
  try {
    const snap = await getDocs(query(collection(db, 'users'), limit(25)));
    const all = snap.docs.map((d) => docToUserProfile(d.data() as Record<string, unknown>));
    if (!qText) return all;
    return all.filter(
      (u) => u.handle.includes(qText) || u.displayName.toLowerCase().includes(qText)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function listUserThreads(uid: string): Promise<ChatThreadSummary[]> {
  try {
    const q = query(
      collection(db, 'threads'),
      where('memberIds', 'array-contains', uid),
      limit(30)
    );
    const snap = await getDocs(q);
    const results: ChatThreadSummary[] = [];

    for (const d of snap.docs) {
      const data = d.data() as Record<string, unknown>;
      const memberIds = Array.isArray(data.memberIds) ? (data.memberIds as string[]) : [];
      const memberHandles = Array.isArray(data.memberHandles)
        ? (data.memberHandles as string[])
        : [];
      const isSelf = Boolean(data.isSelf);
      const isGroup = Boolean(data.isGroup);
      let peer: UserProfile | null = null;
      if (!isSelf && !isGroup) {
        const peerUid = memberIds.find((id) => id !== uid);
        if (peerUid) {
          peer = await fetchUserProfile(peerUid).catch(() => null);
        }
      }
      results.push({
        id: String(data.id || d.id),
        title: peer ? peer.displayName : String(data.title || 'Chat'),
        isSelf,
        isGroup,
        memberHandles,
        peer,
        eteToken: String(data.eteToken || ''),
        verifiedHandshakes: Number(data.verifiedHandshakes) || 0,
        lastMessagePreview: String(data.lastMessagePreview || 'No messages yet'),
        lastMessageAt: String(data.lastMessageAt || ''),
        messageCount: 0,
      });
    }
    return results;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'threads');
  }
}

export async function createFirestoreThread(
  currentUser: UserProfile,
  body: { peerHandle?: string; title?: string; isGroup?: boolean; memberHandles?: string[] }
): Promise<ChatThreadSummary> {
  const uid = currentUser.id;
  if (body.isGroup) {
    const cleanTitle = (body.title || '').trim().slice(0, 64);
    if (cleanTitle.length < 2) throw new Error('Group title must be at least 2 characters.');
    const memberIds = new Set<string>([uid]);
    const memberHandles = new Set<string>([currentUser.handle]);
    const rawHandles = (body.memberHandles || []).map(normalizeHandle).slice(0, 20);
    for (const h of rawHandles) {
      const hSnap = await getDoc(doc(db, 'handles', handleToKey(h))).catch(() => null);
      if (hSnap?.exists()) {
        const ownerId = String(hSnap.data()?.ownerId || '');
        if (ownerId) {
          memberIds.add(ownerId);
          memberHandles.add(h);
        }
      }
    }
    const threadId = makeDocId('thread-grp');
    const eteToken = generateEteToken();
    const docData = {
      id: threadId,
      title: cleanTitle,
      isSelf: false,
      isGroup: true,
      memberIds: Array.from(memberIds),
      memberHandles: Array.from(memberHandles),
      eteToken,
      verifiedHandshakes: 0,
      lastMessagePreview: 'No messages yet',
      lastMessageAt: '',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'threads', threadId), docData);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `threads/${threadId}`);
    }
    return {
      id: threadId,
      title: cleanTitle,
      isSelf: false,
      isGroup: true,
      memberHandles: Array.from(memberHandles),
      peer: null,
      eteToken,
      verifiedHandshakes: 0,
      lastMessagePreview: 'No messages yet',
      lastMessageAt: '',
      messageCount: 0,
    };
  }

  if (!body.peerHandle?.trim()) throw new Error('Enter a friend’s #handle.');
  const targetHandle = normalizeHandle(body.peerHandle);
  if (targetHandle === currentUser.handle) {
    const existingSelf = (await listUserThreads(uid)).find((t) => t.isSelf);
    if (existingSelf) return existingSelf;
  }

  const hSnap = await getDoc(doc(db, 'handles', handleToKey(targetHandle))).catch((e) =>
    handleFirestoreError(e, OperationType.GET, `handles/${handleToKey(targetHandle)}`)
  );
  if (!hSnap.exists()) {
    throw new Error(`No account found with handle ${targetHandle}.`);
  }
  const peerUid = String(hSnap.data()?.ownerId || '');
  const peerProfile = await fetchUserProfile(peerUid);
  if (!peerProfile) throw new Error(`Profile for ${targetHandle} could not be loaded.`);

  // Reuse existing DM if present
  const mine = await listUserThreads(uid);
  const existing = mine.find(
    (t) => !t.isGroup && !t.isSelf && t.peer?.id === peerUid
  );
  if (existing) return existing;

  const threadId = makeDocId('thread-dm');
  const eteToken = generateEteToken();
  try {
    await setDoc(doc(db, 'threads', threadId), {
      id: threadId,
      title: peerProfile.displayName,
      isSelf: false,
      isGroup: false,
      memberIds: [uid, peerUid],
      memberHandles: [currentUser.handle, peerProfile.handle],
      eteToken,
      verifiedHandshakes: 0,
      lastMessagePreview: 'No messages yet',
      lastMessageAt: '',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `threads/${threadId}`);
  }

  return {
    id: threadId,
    title: peerProfile.displayName,
    isSelf: false,
    isGroup: false,
    memberHandles: [currentUser.handle, peerProfile.handle],
    peer: peerProfile,
    eteToken,
    verifiedHandshakes: 0,
    lastMessagePreview: 'No messages yet',
    lastMessageAt: '',
    messageCount: 0,
  };
}

export async function rotateFirestoreThreadEte(threadId: string): Promise<string> {
  const newToken = generateEteToken();
  try {
    await updateDoc(doc(db, 'threads', threadId), {
      eteToken: newToken,
      updatedAt: serverTimestamp(),
    });
    return newToken;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `threads/${threadId}`);
  }
}

async function runAutomaticServerEteProof(
  threadId: string,
  eteToken: string,
  payloadForHash: string
): Promise<EteHandshakeMeta> {
  const chRes = await fetch('/api/ete/public-challenge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ threadId, uid: auth.currentUser?.uid || '' }),
  });
  const chData = (await chRes.json()) as { challengeId?: string; nonce?: string; error?: string };
  if (!chRes.ok || !chData.challengeId || !chData.nonce) {
    throw new Error(chData.error || 'Could not obtain automatic ETE challenge nonce.');
  }
  const timestamp = new Date().toISOString();
  const payloadHash = await sha256Hex(payloadForHash);
  const proof = await signEteChallenge({
    eteToken,
    nonce: chData.nonce,
    threadId,
    timestamp,
    payloadHash,
  });

  const vRes = await fetch('/api/ete/verify-proof', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      challengeId: chData.challengeId,
      threadId,
      timestamp,
      payloadHash,
      proof,
      eteToken,
    }),
  });
  const vData = (await vRes.json()) as { verified?: boolean; proofPrefix?: string; verifiedAt?: string; error?: string };
  if (!vRes.ok || !vData.verified) {
    throw new Error(vData.error || 'Automatic ETE token verification failed.');
  }
  return {
    challengeId: chData.challengeId.slice(0, 12),
    proofPrefix: vData.proofPrefix || proof.slice(0, 12),
    verifiedAt: vData.verifiedAt || timestamp,
  };
}

export async function fetchThreadMessages(
  threadId: string,
  eteToken: string
): Promise<{ messages: ChatMessage[]; ete: EteHandshakeMeta; verifiedHandshakes: number }> {
  const ete = await runAutomaticServerEteProof(threadId, eteToken, `READ:${threadId}`);
  const path = `threads/${threadId}/messages`;
  try {
    const snap = await getDocs(
      query(collection(db, path), orderBy('createdAt', 'asc'), limit(100))
    );
    const messages: ChatMessage[] = snap.docs.map((d) => {
      const m = d.data() as Record<string, unknown>;
      return {
        id: String(m.id || d.id),
        threadId: String(m.threadId || threadId),
        senderId: String(m.senderId || ''),
        senderHandle: String(m.senderHandle || ''),
        senderName: String(m.senderName || ''),
        isAgent: Boolean(m.isAgent),
        text: String(m.text || ''),
        timestamp: String(m.timestamp || ''),
        reaction: typeof m.reaction === 'string' ? m.reaction : undefined,
        cimg: m.cimg && typeof m.cimg === 'object' ? (m.cimg as CimgAttachmentMeta) : undefined,
        agent: m.agent && typeof m.agent === 'object' ? (m.agent as ChatMessage['agent']) : undefined,
        ete: m.ete && typeof m.ete === 'object' ? (m.ete as EteHandshakeMeta) : undefined,
      };
    });

    const threadSnap = await getDoc(doc(db, 'threads', threadId));
    const currentCount = Number(threadSnap.data()?.verifiedHandshakes) || 0;
    const nextCount = currentCount + 1;
    await updateDoc(doc(db, 'threads', threadId), {
      verifiedHandshakes: nextCount,
      updatedAt: serverTimestamp(),
    });

    return { messages, ete, verifiedHandshakes: nextCount };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function sendFirestoreMessage(
  threadId: string,
  eteToken: string,
  sender: UserProfile,
  payload: {
    text: string;
    cimg?: CimgAttachmentMeta;
    isAgent?: boolean;
    agent?: ChatMessage['agent'];
  }
): Promise<{ message: ChatMessage; verifiedHandshakes: number }> {
  const cleanText = payload.text.trim().slice(0, 3000);
  const payloadToSign = payload.isAgent ? `AGENT:${cleanText}` : cleanText;
  const ete = await runAutomaticServerEteProof(threadId, eteToken, payloadToSign);

  const msgId = makeDocId('msg');
  const timestampStr = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  const threadSnap = await getDoc(doc(db, 'threads', threadId)).catch((e) =>
    handleFirestoreError(e, OperationType.GET, `threads/${threadId}`)
  );
  const nextCount = (Number(threadSnap.data()?.verifiedHandshakes) || 0) + 1;

  // Keep optional Cimgr payload strictly compact for Firestore 1MB limit
  let safeCimg: CimgAttachmentMeta | undefined;
  if (payload.cimg) {
    if (payload.cimg.previewDataUrl.length > 350_000) {
      throw new Error('Compressed Cimg preview is too large for Firestore.');
    }
    safeCimg = {
      width: payload.cimg.width,
      height: payload.cimg.height,
      quantStep: payload.cimg.quantStep,
      originalBytes: payload.cimg.originalBytes,
      cimgBytes: payload.cimg.cimgBytes,
      repeatableColors: payload.cimg.repeatableColors,
      sampleLine: payload.cimg.sampleLine.slice(0, 240),
      previewDataUrl: payload.cimg.previewDataUrl,
      ...(payload.cimg.cimgText && payload.cimg.cimgText.length <= 250_000
        ? { cimgText: payload.cimg.cimgText }
        : {}),
    };
  }

  const msgDoc: Record<string, unknown> = {
    id: msgId,
    threadId,
    senderId: payload.isAgent ? 'cache-agent' : sender.id,
    senderHandle: payload.isAgent ? '#cache' : sender.handle,
    senderName: payload.isAgent ? '@cache' : sender.displayName,
    isAgent: Boolean(payload.isAgent),
    text: cleanText,
    timestamp: timestampStr,
    ete,
    createdAt: serverTimestamp(),
  };
  if (safeCimg) msgDoc.cimg = safeCimg;
  if (payload.agent) msgDoc.agent = payload.agent;

  const batch = writeBatch(db);
  batch.set(doc(db, 'threads', threadId, 'messages', msgId), msgDoc);
  batch.update(doc(db, 'threads', threadId), {
    verifiedHandshakes: nextCount,
    lastMessagePreview: (safeCimg ? 'Sent a Cimg image' : cleanText).slice(0, 200),
    lastMessageAt: timestampStr,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `threads/${threadId}/messages/${msgId}`);
  }

  return {
    message: {
      id: msgId,
      threadId,
      senderId: payload.isAgent ? 'cache-agent' : sender.id,
      senderHandle: payload.isAgent ? '#cache' : sender.handle,
      senderName: payload.isAgent ? '@cache' : sender.displayName,
      isAgent: Boolean(payload.isAgent),
      text: cleanText,
      timestamp: timestampStr,
      cimg: safeCimg,
      agent: payload.agent,
      ete,
    },
    verifiedHandshakes: nextCount,
  };
}

export async function reactFirestoreMessage(
  threadId: string,
  messageId: string,
  currentReaction: string | undefined,
  emoji: string
): Promise<string | undefined> {
  const next = currentReaction === emoji ? null : emoji.slice(0, 12);
  try {
    await updateDoc(doc(db, 'threads', threadId, 'messages', messageId), {
      reaction: next,
    });
    return next ?? undefined;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `threads/${threadId}/messages/${messageId}`);
  }
}

export async function listFirestoreCaches(viewerUid: string): Promise<CacheInstant[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'caches'), orderBy('createdAt', 'desc'), limit(25))
    );
    const items: CacheInstant[] = [];

    for (const d of snap.docs) {
      const c = d.data() as Record<string, unknown>;
      const cacheId = String(c.id || d.id);
      const [likeSnap, commentSnap] = await Promise.all([
        getDoc(doc(db, 'caches', cacheId, 'likes', viewerUid)).catch(() => null),
        getDocs(
          query(collection(db, 'caches', cacheId, 'comments'), orderBy('createdAt', 'asc'), limit(40))
        ).catch(() => null),
      ]);

      const comments: CacheComment[] = (commentSnap?.docs || []).map((cd) => {
        const cm = cd.data() as Record<string, unknown>;
        return {
          id: String(cm.id || cd.id),
          authorId: String(cm.authorId || ''),
          authorHandle: String(cm.authorHandle || ''),
          authorName: String(cm.authorName || ''),
          text: String(cm.text || ''),
          timestamp: String(cm.timestamp || ''),
        };
      });

      items.push({
        id: cacheId,
        authorId: String(c.authorId || ''),
        authorHandle: String(c.authorHandle || ''),
        authorName: String(c.authorName || ''),
        authorAvatarUrl: typeof c.authorAvatarUrl === 'string' && c.authorAvatarUrl ? c.authorAvatarUrl : null,
        caption: String(c.caption || ''),
        location: String(c.location || ''),
        audioLabel: String(c.audioLabel || 'Original audio'),
        mediaUrl: String(c.mediaUrl || ''),
        mediaType: c.mediaType === 'video' ? 'video' : 'image',
        durationSec: Number(c.durationSec) || 1,
        resolution: '720p',
        likes: Number(c.likesCount) || 0,
        likedByMe: Boolean(likeSnap?.exists()),
        postedAt: String(c.postedAt || ''),
        comments,
      });
    }
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'caches');
  }
}

export async function publishFirestoreCache(
  author: UserProfile,
  body: {
    caption: string;
    location: string;
    audioLabel: string;
    mediaUrl: string;
    mediaType: 'image' | 'video';
    durationSec: number;
  }
): Promise<CacheInstant> {
  if (body.mediaUrl.length > MAX_CACHE_MEDIA_LEN) {
    throw new Error('This clip is too large for Firestore (max ~550 KB). Snap a photo or record a shorter clip.');
  }
  const cacheId = makeDocId('cache');
  const postedAt = new Date().toLocaleDateString([], { month: 'short', day: 'numeric' });
  const durationSec = Math.min(60, Math.max(1, Math.round(body.durationSec || 1)));

  try {
    await setDoc(doc(db, 'caches', cacheId), {
      id: cacheId,
      authorId: author.id,
      authorHandle: author.handle,
      authorName: author.displayName.slice(0, 48),
      authorAvatarUrl: author.avatarUrl && author.avatarUrl.length <= MAX_AVATAR_LEN ? author.avatarUrl : null,
      caption: body.caption.trim().slice(0, 280),
      location: body.location.trim().slice(0, 60),
      audioLabel: body.audioLabel.trim().slice(0, 60) || 'Original audio',
      mediaUrl: body.mediaUrl,
      mediaType: body.mediaType,
      durationSec,
      resolution: '720p',
      likesCount: 0,
      postedAt,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `caches/${cacheId}`);
  }

  return {
    id: cacheId,
    authorId: author.id,
    authorHandle: author.handle,
    authorName: author.displayName,
    authorAvatarUrl: author.avatarUrl,
    caption: body.caption.trim().slice(0, 280),
    location: body.location.trim().slice(0, 60),
    audioLabel: body.audioLabel.trim().slice(0, 60) || 'Original audio',
    mediaUrl: body.mediaUrl,
    mediaType: body.mediaType,
    durationSec,
    resolution: '720p',
    likes: 0,
    likedByMe: false,
    postedAt,
    comments: [],
  };
}

export async function toggleFirestoreCacheLike(
  cacheId: string,
  uid: string,
  currentlyLiked: boolean,
  currentLikesCount: number
): Promise<{ likes: number; likedByMe: boolean }> {
  const nextLikes = currentlyLiked ? Math.max(0, currentLikesCount - 1) : currentLikesCount + 1;
  const batch = writeBatch(db);
  const likeRef = doc(db, 'caches', cacheId, 'likes', uid);
  const cacheRef = doc(db, 'caches', cacheId);

  if (currentlyLiked) {
    batch.delete(likeRef);
  } else {
    batch.set(likeRef, { uid, createdAt: serverTimestamp() });
  }
  batch.update(cacheRef, { likesCount: nextLikes });

  try {
    await batch.commit();
    return { likes: nextLikes, likedByMe: !currentlyLiked };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `caches/${cacheId}`);
  }
}

export async function addFirestoreCacheComment(
  cacheId: string,
  author: UserProfile,
  text: string
): Promise<CacheComment> {
  const clean = text.trim().slice(0, 400);
  if (!clean) throw new Error('Comment text is required.');
  const commentId = makeDocId('cmt');
  const timestamp = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  try {
    await setDoc(doc(db, 'caches', cacheId, 'comments', commentId), {
      id: commentId,
      authorId: author.id,
      authorHandle: author.handle,
      authorName: author.displayName.slice(0, 48),
      text: clean,
      timestamp,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `caches/${cacheId}/comments/${commentId}`);
  }

  return {
    id: commentId,
    authorId: author.id,
    authorHandle: author.handle,
    authorName: author.displayName,
    text: clean,
    timestamp,
  };
}

export async function fetchFirestoreAdminOverview(lookupStatus: LookupStatus): Promise<AdminOverview> {
  try {
    const [usersSnap, usersCount, cachesCount, threadsCount] = await Promise.all([
      getDocs(query(collection(db, 'users'), limit(50))),
      getCountFromServer(collection(db, 'users')),
      getCountFromServer(collection(db, 'caches')),
      getCountFromServer(collection(db, 'threads')),
    ]);
    const users = usersSnap.docs.map((d) => docToUserProfile(d.data() as Record<string, unknown>));
    const meUser = users.find((u) => u.handle === '#me');
    return {
      users,
      counts: {
        users: usersCount.data().count,
        threads: threadsCount.data().count,
        caches: cachesCount.data().count,
        messages: 0,
      },
      lookup: lookupStatus,
      meClaimedByHandle: meUser?.handle || null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function deleteFirestoreUser(uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
  }
}

export async function deleteFirestoreCache(cacheId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'caches', cacheId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `caches/${cacheId}`);
  }
}

export async function addFirestoreLookupEntry(
  author: UserProfile,
  entry: { title: string; subject: string; language: 'en' | 'fr' | 'ar'; content: string }
): Promise<LookupEntry> {
  const id = makeDocId('lk');
  try {
    await setDoc(doc(db, 'lookupEntries', id), {
      id,
      title: entry.title.trim().slice(0, 120),
      subject: entry.subject.trim().slice(0, 60) || 'Custom',
      language: entry.language,
      content: entry.content.trim().slice(0, 2000),
      authorId: author.id,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `lookupEntries/${id}`);
  }
  return {
    id,
    title: entry.title.trim(),
    subject: entry.subject.trim() || 'Custom',
    language: entry.language,
    content: entry.content.trim(),
    tags: [],
    source: 'custom',
    updatedAt: new Date().toISOString(),
  };
}
