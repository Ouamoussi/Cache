import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  Image as ImageIcon,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  ChatThreadSummary,
  CimgAttachmentMeta,
  UserProfile,
} from '../types/cache';
import { Avatar } from './Avatar';
import { cacheApi, detectNetworkQuality } from '../lib/api';
import {
  createFirestoreThread,
  fetchThreadMessages,
  reactFirestoreMessage,
  rotateFirestoreThreadEte,
  searchFirestoreUsers,
  sendFirestoreMessage,
} from '../lib/firebaseDb';
import {
  encodeWithCimgr,
  formatBytes,
  formatRepeatableExample,
  loadImageFromFile,
} from '../lib/cimgr';
import { analyzeEteToken } from '../lib/ete';
import { getLoadedSmallLm, runSmallLmChat } from '../lib/smallLm';
import { ProfileCardBackground } from './ProfileCardBackground';

interface MessagesViewProps {
  sessionToken: string;
  currentUser: UserProfile;
  threads: ChatThreadSummary[];
  activeThreadId: string;
  accentHex: string;
  onSelectThread: (id: string) => void;
  onThreadsChanged: () => Promise<void>;
  onOpenCimgrLab: () => void;
  onOpenModel: () => void;
}

const QUICK_REACTIONS = ['👍', '❤️', '🔥', '😂'];

export function MessagesView({
  sessionToken,
  currentUser,
  threads,
  activeThreadId,
  accentHex,
  onSelectThread,
  onThreadsChanged,
  onOpenCimgrLab,
  onOpenModel,
}: MessagesViewProps) {
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const [showEtePanel, setShowEtePanel] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const [verifiedHandshakes, setVerifiedHandshakes] = useState(0);
  const [msgError, setMsgError] = useState('');

  // New chat / user search modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newTab, setNewTab] = useState<'dm' | 'group'>('dm');
  const [userQuery, setUserQuery] = useState('');
  const [foundUsers, setFoundUsers] = useState<UserProfile[]>([]);
  const [groupTitle, setGroupTitle] = useState('');
  const [groupHandles, setGroupHandles] = useState('');
  const [newError, setNewError] = useState('');

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [inspectCimg, setInspectCimg] = useState<CimgAttachmentMeta | null>(null);
  const [inspectProfile, setInspectProfile] = useState<UserProfile | null>(null);
  const [reactingMessageId, setReactingMessageId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? threads[0] ?? null,
    [threads, activeThreadId]
  );

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.memberHandles.some((h) => h.includes(q))
    );
  }, [threads, search]);

  const tokenStats = useMemo(
    () => (activeThread ? analyzeEteToken(activeThread.eteToken) : null),
    [activeThread]
  );

  const loadThreadMessages = useCallback(async (thread: ChatThreadSummary) => {
    setLoadingMessages(true);
    setMsgError('');
    try {
      const res = await fetchThreadMessages(thread.id, thread.eteToken);
      setMessages(res.messages);
      setVerifiedHandshakes(res.verifiedHandshakes);
    } catch (err) {
      setMsgError(err instanceof Error ? err.message : 'Could not load messages.');
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    if (activeThread) {
      loadThreadMessages(activeThread);
    } else {
      setMessages([]);
    }
  }, [activeThread?.id, activeThread?.eteToken, loadThreadMessages]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, agentBusy]);

  useEffect(() => {
    if (!showNewModal) return;
    let cancelled = false;
    searchFirestoreUsers(userQuery)
      .then((users) => {
        if (!cancelled) setFoundUsers(users);
      })
      .catch(() => {
        if (!cancelled) setFoundUsers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [showNewModal, userQuery]);

  const handleCopy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  const runCacheAgent = async (thread: ChatThreadSummary, rawText: string) => {
    const query = rawText.replace(/@cache\b/gi, '').trim();
    if (!query) return;

    setAgentBusy(true);
    try {
      const net = detectNetworkQuality();
      const lm = getLoadedSmallLm();

      let webSources: NonNullable<ChatMessage['agent']>['sources'] = [];
      let lookupHits: NonNullable<ChatMessage['agent']>['lookupHits'] = [];
      let verifiedAt = new Date().toISOString();

      // Always fetch fast offline lookup-table matches first
      const [lookupResult, webResult] = await Promise.all([
        cacheApi.searchLookup(sessionToken, query, { limit: 3 }).catch(() => null),
        net.hasDecentWifi
          ? cacheApi.verifyWithAgentWeb(sessionToken, query, true).catch(() => null)
          : Promise.resolve(null),
      ]);

      if (lookupResult?.hits?.length) {
        lookupHits = lookupResult.hits;
      }
      if (webResult) {
        webSources = webResult.sources;
        verifiedAt = webResult.verifiedAt;
      }

      let agentText = '';
      let mode: NonNullable<ChatMessage['agent']>['mode'] = 'offline-notice';

      if (lm.ready) {
        const lookupSnippet =
          lookupHits.length > 0
            ? `\n\nOffline Cache Model Lookup Table:\n${lookupHits.map((h) => `- ${h.title} (${h.subject}): ${h.content}`).join('\n')}`
            : '';
        const webSnippet =
          webSources.length > 0
            ? `\n\nWeb reference notes:\n${webSources.map((s) => `- ${s.title}: ${s.snippet}`).join('\n')}`
            : '';
        try {
          const localReply = await runSmallLmChat({
            systemPrompt:
              'You are @cache, a concise verification helper inside a student chatting app. Briefly verify or answer the claim in plain language using the supplied offline lookup table and web reference notes when present.',
            prompt: `Claim or question: ${query}${lookupSnippet}${webSnippet}`,
            maxNewTokens: 180,
          });
          agentText = localReply.text;
          mode = webSources.length > 0 ? 'web-and-local' : 'local-only';
        } catch {
          agentText =
            lookupHits.length > 0
              ? lookupHits.map((h) => `• ${h.title}: ${h.content}`).join('\n\n')
              : webSources.length > 0
                ? `Found ${webSources.length} web source${webSources.length === 1 ? '' : 's'} for "${query}": ${webSources[0].snippet}`
                : 'Local model could not complete this check.';
          mode =
            lookupHits.length > 0
              ? 'lookup-only'
              : webSources.length > 0
                ? 'web-only'
                : 'offline-notice';
        }
      } else if (webSources.length > 0) {
        mode = 'web-only';
        const lookupPrefix =
          lookupHits.length > 0
            ? `${lookupHits[0].title}: ${lookupHits[0].content}\n\n`
            : '';
        agentText =
          lookupPrefix +
          webSources.map((s, i) => `${i + 1}. ${s.title}: ${s.snippet}`).join('\n\n');
      } else if (lookupHits.length > 0) {
        mode = 'lookup-only';
        agentText = lookupHits
          .map((h) => `${h.title} (${h.subject}): ${h.content}`)
          .join('\n\n');
      } else if (!net.hasDecentWifi) {
        mode = 'offline-notice';
        agentText = `No strong Wi-Fi detected (${net.label}), no offline lookup match, and on-device model isn't downloaded yet. Open Cache Model to load Qwen3.5 0.8B.`;
      } else {
        mode = 'offline-notice';
        agentText = `I couldn't find a direct lookup or web summary for "${query}". Try rephrasing, or open Cache Model to run Qwen3.5 0.8B locally.`;
      }

      const compactLookupHits = lookupHits.slice(0, 3).map((h) => ({
        ...h,
        content: h.content.slice(0, 400),
        tags: h.tags.slice(0, 6),
      }));

      const saved = await sendFirestoreMessage(thread.id, thread.eteToken, currentUser, {
        text: agentText,
        isAgent: true,
        agent: {
          query,
          mode,
          networkLabel: net.label,
          sources: webSources,
          lookupHits: compactLookupHits,
          verifiedAt,
        },
      });
      setMessages((prev) => [...prev, saved.message]);
      setVerifiedHandshakes(saved.verifiedHandshakes);
      await onThreadsChanged();
    } catch (err) {
      setMsgError(err instanceof Error ? err.message : '@cache agent failed.');
    } finally {
      setAgentBusy(false);
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || sending) return;
    const trimmed = draft.trim();
    if (!trimmed) return;

    setSending(true);
    setMsgError('');
    try {
      const saved = await sendFirestoreMessage(
        activeThread.id,
        activeThread.eteToken,
        currentUser,
        {
          text: trimmed,
        }
      );
      setMessages((prev) => [...prev, saved.message]);
      setVerifiedHandshakes(saved.verifiedHandshakes);
      setDraft('');
      await onThreadsChanged();

      // Automatically trigger @cache verification agent if mentioned anywhere in the message
      if (/@cache\b/i.test(trimmed)) {
        await runCacheAgent(activeThread, trimmed);
      }
    } catch (err) {
      setMsgError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleAttachImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeThread) return;
    setCompressing(true);
    setMsgError('');
    try {
      const loaded = await loadImageFromFile(file);
      const result = encodeWithCimgr(loaded.img, loaded.byteLength, {
        maxWidth: 128,
        quantStep: 20,
      });
      const sampleLine = result.topRepeatables[0]
        ? formatRepeatableExample(result.topRepeatables[0])
        : `${result.payload.uniqueColors} unique colors`;

      const saved = await sendFirestoreMessage(
        activeThread.id,
        activeThread.eteToken,
        currentUser,
        {
          text: `Sent Cimgr image (${file.name})`,
          cimg: {
            width: result.payload.width,
            height: result.payload.height,
            quantStep: result.payload.quantStep,
            originalBytes: result.payload.originalBytes,
            cimgBytes: result.cimgBytes,
            repeatableColors: result.payload.repeatableColors,
            sampleLine,
            previewDataUrl: result.decodedDataUrl,
            cimgText: result.cimgText,
          },
        }
      );
      setMessages((prev) => [...prev, saved.message]);
      setVerifiedHandshakes(saved.verifiedHandshakes);
      await onThreadsChanged();
    } catch (err) {
      setMsgError(err instanceof Error ? err.message : 'Image compression failed.');
    } finally {
      setCompressing(false);
    }
  };

  const handleReact = async (messageId: string, emoji: string) => {
    if (!activeThread) return;
    setReactingMessageId(null);
    const currentMsg = messages.find((m) => m.id === messageId);
    try {
      const nextReaction = await reactFirestoreMessage(
        activeThread.id,
        messageId,
        currentMsg?.reaction,
        emoji
      );
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, reaction: nextReaction } : m))
      );
    } catch {
      // Ignore
    }
  };

  const handleRotateToken = async () => {
    if (!activeThread) return;
    try {
      await rotateFirestoreThreadEte(activeThread.id);
      await onThreadsChanged();
    } catch (err) {
      setMsgError(err instanceof Error ? err.message : 'Could not rotate ETE token.');
    }
  };

  const handleStartDm = async (peerHandle: string) => {
    setNewError('');
    try {
      const thread = await createFirestoreThread(currentUser, { peerHandle });
      await onThreadsChanged();
      onSelectThread(thread.id);
      setShowNewModal(false);
      setMobileShowChat(true);
    } catch (err) {
      setNewError(err instanceof Error ? err.message : 'Could not start chat.');
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewError('');
    try {
      const handles = groupHandles
        .split(/[\s,]+/)
        .map((h) => h.trim())
        .filter(Boolean);
      const thread = await createFirestoreThread(currentUser, {
        isGroup: true,
        title: groupTitle.trim(),
        memberHandles: handles,
      });
      await onThreadsChanged();
      onSelectThread(thread.id);
      setGroupTitle('');
      setGroupHandles('');
      setShowNewModal(false);
      setMobileShowChat(true);
    } catch (err) {
      setNewError(err instanceof Error ? err.message : 'Could not create group.');
    }
  };

  const handleDownloadCimg = (meta: CimgAttachmentMeta) => {
    if (!meta.cimgText) return;
    const blob = new Blob([meta.cimgText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cache_${meta.width}x${meta.height}.cimg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex h-[calc(100dvh-112px)] lg:h-[100dvh] w-full bg-white dark:bg-[#0D0D11]">
      {/* Left Thread List */}
      <aside
        className={`${
          mobileShowChat ? 'hidden md:flex' : 'flex'
        } w-full md:w-[320px] lg:w-[340px] shrink-0 flex-col border-r border-neutral-200 dark:border-neutral-800/90 bg-white dark:bg-[#0D0D11]`}
      >
        <div className="px-5 pt-5 pb-3 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-display font-bold tracking-tight text-neutral-900 dark:text-neutral-50">
              Messages
            </h1>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {currentUser.handle} · Auto ETE API
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setNewError('');
              setShowNewModal(true);
            }}
            aria-label="New conversation"
            className="h-9 w-9 rounded-full flex items-center justify-center text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors shrink-0"
          >
            <Plus className="h-5 w-5" strokeWidth={1.9} />
          </button>
        </div>

        <div className="px-4 pb-3">
          <div className="relative">
            <Search className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter chats or #handles"
              className="w-full h-9 pl-9 pr-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 text-sm text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto cache-scroll">
          {filteredThreads.length === 0 ? (
            <div className="px-5 py-10 text-center space-y-2">
              <p className="text-sm text-neutral-500">No conversations found.</p>
              <button
                type="button"
                onClick={() => setShowNewModal(true)}
                className="text-xs font-medium hover:underline"
                style={{ color: accentHex }}
              >
                Start a chat by #handle
              </button>
            </div>
          ) : (
            filteredThreads.map((thread) => {
              const isSelected = activeThread?.id === thread.id;
              return (
                <button
                  key={thread.id}
                  type="button"
                  onClick={() => {
                    onSelectThread(thread.id);
                    setMobileShowChat(true);
                  }}
                  className={`w-full px-4 py-3 flex items-center gap-3 text-left transition-colors ${
                    isSelected
                      ? 'bg-neutral-100/90 dark:bg-neutral-800/70'
                      : 'hover:bg-neutral-50 dark:hover:bg-neutral-900/60'
                  }`}
                >
                  <Avatar
                    src={thread.isSelf ? currentUser.avatarUrl || undefined : thread.peer?.avatarUrl || undefined}
                    name={thread.title}
                    initials={thread.title.slice(0, 2).toUpperCase()}
                    size="lg"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                        {thread.title}
                      </span>
                      <span className="text-xs text-neutral-400 whitespace-nowrap shrink-0 tabular-nums">
                        {thread.lastMessageAt}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400 truncate">
                      {thread.lastMessagePreview}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Active Conversation Pane */}
      {activeThread ? (
        <section
          className={`${
            mobileShowChat ? 'flex' : 'hidden md:flex'
          } flex-1 min-w-0 flex-col bg-[#FAFAFA] dark:bg-[#0A0A0D]`}
        >
          {/* Thread Header */}
          <header className="h-[68px] px-4 lg:px-6 flex items-center justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800/90 bg-white dark:bg-[#0D0D11] shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileShowChat(false)}
                aria-label="Back to messages"
                className="md:hidden h-10 w-10 -ml-2 flex items-center justify-center rounded-full text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (activeThread.peer) setInspectProfile(activeThread.peer);
                  else if (activeThread.isSelf) setInspectProfile(currentUser);
                }}
                className="flex items-center gap-3 min-w-0 text-left hover:opacity-85 transition-opacity"
              >
                <Avatar
                  src={activeThread.isSelf ? currentUser.avatarUrl || undefined : activeThread.peer?.avatarUrl || undefined}
                  name={activeThread.title}
                  initials={activeThread.title.slice(0, 2).toUpperCase()}
                />
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50 truncate">
                    {activeThread.title}
                  </h2>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate tabular-nums">
                    {activeThread.memberHandles.join(', ')} · {verifiedHandshakes} ETE checks
                  </p>
                </div>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowEtePanel((v) => !v)}
              className={`px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                showEtePanel
                  ? 'text-white'
                  : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700'
              }`}
              style={showEtePanel ? { backgroundColor: accentHex } : undefined}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>ETE Handshake</span>
            </button>
          </header>

          {/* Expandable Automatic ETE Handshake Inspector */}
          {showEtePanel && tokenStats && (
            <div className="px-4 lg:px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111116]">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1 max-w-2xl">
                  <div className="flex items-center gap-2 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    <ShieldCheck className="h-4 w-4" style={{ color: accentHex }} />
                    <span>Automatic HMAC-SHA256 ETE Challenge</span>
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    On every message read and send, the API issues a single-use nonce and verifies your client’s HMAC-SHA256 proof signed with this thread’s 128-character ETE token.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopy(activeThread.eteToken, 'header-token')}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-neutral-100 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700 flex items-center gap-1.5"
                  >
                    {copiedId === 'header-token' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedId === 'header-token' ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRotateToken}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-neutral-100 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700 flex items-center gap-1.5"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Rotate</span>
                  </button>
                </div>
              </div>
              <div className="mt-3 p-3 rounded-lg bg-neutral-100 dark:bg-neutral-900 font-mono text-[11px] leading-relaxed break-all text-neutral-800 dark:text-neutral-200 select-all">
                {activeThread.eteToken}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-neutral-500 tabular-nums">
                <span>Length: {tokenStats.length}</span>
                <span>· Upper: {tokenStats.upper}</span>
                <span>· Lower: {tokenStats.lower}</span>
                <span>· Digits: {tokenStats.digits}</span>
                <span>· Special: {tokenStats.special}</span>
                <span>· Verified handshakes: {verifiedHandshakes}</span>
              </div>
            </div>
          )}

          {/* Messages Feed */}
          <div className="flex-1 overflow-y-auto cache-scroll px-4 lg:px-8 py-6 space-y-4">
            {msgError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs">
                {msgError}
              </div>
            )}

            {loadingMessages ? (
              <div className="text-center text-xs text-neutral-500 py-8">
                Verifying ETE challenge and loading messages...
              </div>
            ) : messages.length === 0 ? (
              <div className="text-center max-w-md mx-auto py-12 space-y-2">
                <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
                  No messages here yet.
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Send a message, attach an image compressed with Cimgr, or type{' '}
                  <span className="font-mono">@cache your question</span> to call the verification agent right inside this chat.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isMe = msg.senderId === currentUser.id && !msg.isAgent;
                const isAgent = Boolean(msg.isAgent);
                return (
                  <div
                    key={msg.id}
                    className={`group flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                  >
                    {!isMe && (
                      <span className="text-[11px] text-neutral-500 mb-1 px-1">
                        {isAgent ? '@cache verification agent' : `${msg.senderName} · ${msg.senderHandle}`}
                      </span>
                    )}

                    <div
                      className={`flex items-end gap-2 max-w-[85%] lg:max-w-[70%] ${
                        isMe ? 'flex-row-reverse' : 'flex-row'
                      }`}
                    >
                      <div className="relative">
                        <div
                          className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                            isMe
                              ? 'text-white rounded-br-md'
                              : isAgent
                                ? 'bg-neutral-100 dark:bg-[#171820] text-neutral-900 dark:text-neutral-100 border border-neutral-200 dark:border-neutral-700/80 rounded-bl-md'
                                : 'bg-white dark:bg-[#17171C] text-neutral-900 dark:text-neutral-100 border border-neutral-200/80 dark:border-neutral-800 rounded-bl-md'
                          }`}
                          style={isMe ? { backgroundColor: accentHex } : undefined}
                        >
                          {msg.text && <p>{msg.text}</p>}

                          {msg.agent && (
                            <div className="mt-3 pt-2.5 border-t border-neutral-200 dark:border-neutral-700 space-y-2 text-xs">
                              <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                                {msg.agent.mode === 'web-and-local'
                                  ? 'Checked with Web Search + Lookup Table + On-Device Model'
                                  : msg.agent.mode === 'web-only'
                                    ? 'Checked with Web Search'
                                    : msg.agent.mode === 'local-only'
                                      ? 'Checked offline with Lookup Table + On-Device Model'
                                      : msg.agent.mode === 'lookup-only'
                                        ? 'Fetched from Offline Lookup Table'
                                        : 'Verification note'}{' '}
                                · {msg.agent.networkLabel}
                              </div>
                              {msg.agent.lookupHits && msg.agent.lookupHits.length > 0 && (
                                <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                                  Lookup matches: {msg.agent.lookupHits.map((h) => h.title).join(' · ')}
                                </div>
                              )}
                              {msg.agent.sources.length > 0 && (
                                <div className="space-y-1.5">
                                  {msg.agent.sources.map((src) => (
                                    <a
                                      key={src.url}
                                      href={src.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="flex items-center gap-1.5 font-medium hover:underline"
                                      style={{ color: accentHex }}
                                    >
                                      <ExternalLink className="h-3 w-3 shrink-0" />
                                      <span className="truncate">{src.title}</span>
                                    </a>
                                  ))}
                                </div>
                              )}
                              {msg.agent.mode === 'offline-notice' && (
                                <button
                                  type="button"
                                  onClick={onOpenModel}
                                  className="font-medium hover:underline"
                                  style={{ color: accentHex }}
                                >
                                  Open Cache Model to load Qwen3.5 0.8B
                                </button>
                              )}
                            </div>
                          )}

                          {msg.cimg && (
                            <button
                              type="button"
                              onClick={() => setInspectCimg(msg.cimg!)}
                              className={`mt-2 block w-full text-left rounded-xl overflow-hidden ${
                                isMe ? 'bg-black/15' : 'bg-neutral-100 dark:bg-neutral-900'
                              }`}
                            >
                              <img
                                src={msg.cimg.previewDataUrl}
                                alt="Compressed Cimg attachment"
                                className="w-64 max-w-full h-44 object-cover"
                              />
                              <div className={`px-3 py-2 text-[11px] tabular-nums ${isMe ? 'text-white/90' : 'text-neutral-600 dark:text-neutral-300'}`}>
                                <div className="font-semibold">
                                  Cimg · {msg.cimg.width}×{msg.cimg.height} · {msg.cimg.repeatableColors} repeatables
                                </div>
                                <div>
                                  {formatBytes(msg.cimg.originalBytes)} → {formatBytes(msg.cimg.cimgBytes)}
                                </div>
                              </div>
                            </button>
                          )}
                        </div>

                        {msg.reaction && (
                          <span
                            className={`absolute -bottom-2.5 ${
                              isMe ? 'left-2' : 'right-2'
                            } text-xs px-1.5 py-0.5 rounded-full bg-white dark:bg-[#1F1F26] border border-neutral-200 dark:border-neutral-700 leading-none`}
                          >
                            {msg.reaction}
                          </span>
                        )}

                        {reactingMessageId === msg.id && (
                          <div
                            className={`absolute -top-9 ${
                              isMe ? 'right-0' : 'left-0'
                            } z-10 flex items-center gap-1 px-2 py-1 rounded-full bg-white dark:bg-[#1F1F26] border border-neutral-200 dark:border-neutral-700`}
                          >
                            {QUICK_REACTIONS.map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => handleReact(msg.id, emoji)}
                                className="h-6 w-6 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs flex items-center justify-center"
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setReactingMessageId((prev) => (prev === msg.id ? null : msg.id))
                        }
                        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-[11px] text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 px-1.5 py-1 transition-opacity"
                      >
                        React
                      </button>
                    </div>

                    <div
                      className={`text-[10px] text-neutral-400 tabular-nums mt-1.5 ${
                        msg.reaction ? 'pt-1' : ''
                      } ${isMe ? 'pr-1' : 'pl-1'}`}
                    >
                      {msg.timestamp}
                      {msg.ete && (
                        <span className="ml-2 font-mono opacity-80">
                          ETE {msg.ete.proofPrefix}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {agentBusy && (
              <div className="text-xs text-neutral-500 px-1">
                @cache is checking...
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Composer */}
          <form
            onSubmit={handleSendText}
            className="px-4 lg:px-6 py-3 border-t border-neutral-200 dark:border-neutral-800/90 bg-white dark:bg-[#0D0D11] shrink-0 space-y-1.5"
          >
            {/@cache/i.test(draft) && (
              <div className="text-[11px] text-neutral-500 dark:text-neutral-400 px-2">
                @cache will check this claim ({detectNetworkQuality().label})
              </div>
            )}
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleAttachImage}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={compressing}
                title="Attach Cimgr-compressed image"
                aria-label="Attach Cimgr image"
                className="h-10 w-10 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors shrink-0"
              >
                <ImageIcon className="h-5 w-5" strokeWidth={1.8} />
              </button>

              <button
                type="button"
                onClick={() => setDraft((d) => (d.includes('@cache') ? d : `@cache ${d}`))}
                title="Call @cache agent to verify"
                className="h-9 px-2.5 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-[11px] font-mono font-medium text-neutral-700 dark:text-neutral-200 shrink-0"
              >
                @cache
              </button>

              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  compressing
                    ? 'Compressing image with Cimgr...'
                    : 'Message or type @cache to verify...'
                }
                className="flex-1 h-11 px-4 rounded-full bg-neutral-100 dark:bg-neutral-900 text-sm text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
              />

              <button
                type="submit"
                disabled={!draft.trim() || sending}
                className="h-11 px-4 rounded-full disabled:opacity-40 text-white text-sm font-medium flex items-center gap-1.5 transition-colors shrink-0"
                style={{ backgroundColor: accentHex }}
              >
                <Send className="h-4 w-4" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </div>
          </form>
        </section>
      ) : (
        <div className="flex-1 flex items-center justify-center p-8 text-center">
          <div className="space-y-3 max-w-sm">
            <h2 className="text-base font-display font-semibold">Select or start a chat</h2>
            <p className="text-xs text-neutral-500">
              Search any friend’s <span className="font-mono">#handle</span> to start an ETE-verified conversation.
            </p>
            <button
              type="button"
              onClick={() => setShowNewModal(true)}
              className="px-4 py-2 rounded-xl text-white text-xs font-semibold"
              style={{ backgroundColor: accentHex }}
            >
              New Chat
            </button>
          </div>
        </div>
      )}

      {/* New Chat / Group Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141419] border border-neutral-200 dark:border-neutral-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold">New Conversation</h3>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="h-8 w-8 rounded-full flex items-center justify-center text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-neutral-900">
              <button
                type="button"
                onClick={() => setNewTab('dm')}
                className={`flex-1 py-1.5 rounded-lg text-xs font-medium ${
                  newTab === 'dm' ? 'bg-white dark:bg-[#1E1E24] shadow-xs' : 'text-neutral-500'
                }`}
              >
                Direct (#handle)
              </button>
              <button
                type="button"
                onClick={() => setNewTab('group')}
                className={`flex-1 py-1.5 rounded-lg text-xs font-medium ${
                  newTab === 'group' ? 'bg-white dark:bg-[#1E1E24] shadow-xs' : 'text-neutral-500'
                }`}
              >
                Group Chat
              </button>
            </div>

            {newError && <p className="text-xs text-rose-600 dark:text-rose-400">{newError}</p>}

            {newTab === 'dm' ? (
              <div className="space-y-3">
                <input
                  type="text"
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  placeholder="Search registered #handle..."
                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
                />
                <div className="max-h-56 overflow-y-auto cache-scroll divide-y divide-neutral-100 dark:divide-neutral-800">
                  {foundUsers.length === 0 ? (
                    <p className="text-xs text-neutral-500 py-4 text-center">
                      No matching accounts yet. Create a second account in another session or sign in with another handle to chat live!
                    </p>
                  ) : (
                    foundUsers.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => handleStartDm(u.handle)}
                        className="w-full py-2.5 px-1 flex items-center gap-3 text-left hover:bg-neutral-50 dark:hover:bg-neutral-900/60 rounded-lg"
                      >
                        <Avatar
                          src={u.avatarUrl || undefined}
                          name={u.displayName}
                          initials={u.displayName.slice(0, 2).toUpperCase()}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium truncate">
                            {u.displayName} {u.id === currentUser.id ? '(You)' : ''}
                          </div>
                          <div className="text-xs font-mono text-neutral-500">{u.handle}</div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateGroup} className="space-y-3">
                <input
                  type="text"
                  required
                  value={groupTitle}
                  onChange={(e) => setGroupTitle(e.target.value)}
                  placeholder="Group title (e.g. Math 9th)"
                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
                />
                <input
                  type="text"
                  value={groupHandles}
                  onChange={(e) => setGroupHandles(e.target.value)}
                  placeholder="Member handles separated by commas (optional)"
                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
                />
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowNewModal(false)}
                    className="px-4 py-2 rounded-xl text-xs font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl text-xs font-semibold text-white"
                    style={{ backgroundColor: accentHex }}
                  >
                    Create Group
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Inspect User Profile Modal */}
      {inspectProfile && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md relative">
            <button
              type="button"
              onClick={() => setInspectProfile(null)}
              aria-label="Close profile preview"
              className="absolute top-3 right-3 z-20 h-8 w-8 rounded-full bg-black/40 text-white flex items-center justify-center hover:bg-black/60"
            >
              <X className="h-4 w-4" />
            </button>
            <ProfileCardBackground
              background={inspectProfile.customization.background}
              accent={inspectProfile.customization.accent}
              className="p-7 space-y-4"
            >
              <div className="flex items-center gap-4">
                <Avatar
                  src={inspectProfile.avatarUrl || undefined}
                  name={inspectProfile.displayName}
                  initials={inspectProfile.displayName.slice(0, 2).toUpperCase()}
                  size="lg"
                />
                <div>
                  <h3 className="text-lg font-display font-bold">{inspectProfile.displayName}</h3>
                  <p className="text-xs font-mono opacity-85">{inspectProfile.handle}</p>
                </div>
              </div>
              <p className="text-xs opacity-80">
                {inspectProfile.customization.grade}
                {inspectProfile.customization.relationshipEnabled &&
                  inspectProfile.customization.relationshipPartnerHandle && (
                    <> · {inspectProfile.customization.relationshipPartnerHandle}’s {inspectProfile.customization.relationshipRole}</>
                  )}
              </p>
              {inspectProfile.customization.bio && (
                <p className="text-sm leading-relaxed opacity-95">
                  {inspectProfile.customization.bio}
                </p>
              )}
              {inspectProfile.customization.tags.length > 0 && (
                <p className="text-xs opacity-80">
                  {inspectProfile.customization.tags.join(' · ')}
                </p>
              )}
            </ProfileCardBackground>
          </div>
        </div>
      )}

      {/* Cimg Inspector Modal */}
      {inspectCimg && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#141419] border border-neutral-200 dark:border-neutral-800 overflow-hidden">
            <div className="px-5 py-4 flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800">
              <div>
                <h3 className="text-sm font-display font-semibold">Cimg File Inspector</h3>
                <p className="text-xs text-neutral-500 tabular-nums">
                  {inspectCimg.width}×{inspectCimg.height} · Q{inspectCimg.quantStep} · {inspectCimg.repeatableColors} repeatables
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectCimg(null)}
                className="h-8 w-8 rounded-full flex items-center justify-center text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <img
                src={inspectCimg.previewDataUrl}
                alt="Decoded Cimg preview"
                className="w-full max-h-72 object-contain rounded-xl bg-neutral-100 dark:bg-neutral-900"
              />
              <div className="p-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 font-mono text-[11px] break-all">
                {inspectCimg.sampleLine}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setInspectCimg(null);
                    onOpenCimgrLab();
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-medium bg-neutral-100 dark:bg-neutral-800"
                >
                  Open Cimgr Lab
                </button>
                {inspectCimg.cimgText && (
                  <button
                    type="button"
                    onClick={() => handleDownloadCimg(inspectCimg)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5"
                    style={{ backgroundColor: accentHex }}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download .cimg</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
