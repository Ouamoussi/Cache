import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import { cacheApi } from '../lib/api';
import { addFirestoreLookupEntry } from '../lib/firebaseDb';
import {
  clearSmallLmCache,
  detectDeviceCapabilities,
  downloadAndLoadSmallLm,
  getLoadedSmallLm,
  runSmallLmChat,
  SMALL_LM_MODELS,
  type DeviceCapabilities,
  type SmallLmModelId,
  type SmallLmProgress,
} from '../lib/smallLm';
import type { LookupEntry, LookupStatus, ModelTurn, UserProfile } from '../types/cache';

interface CacheModelViewProps {
  sessionToken: string;
  currentUser: UserProfile;
  isAdmin: boolean;
  accentHex: string;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function CacheModelView({
  sessionToken,
  currentUser,
  isAdmin,
  accentHex,
}: CacheModelViewProps) {
  const [selectedModel, setSelectedModel] = useState<SmallLmModelId>('qwen3.5-0.8b');
  const [language, setLanguage] = useState<'en' | 'fr' | 'ar'>('en');
  const [grade, setGrade] = useState<'7th' | '8th' | '9th'>('8th');
  const [caps, setCaps] = useState<DeviceCapabilities | null>(null);

  const [loadedState, setLoadedState] = useState(() => getLoadedSmallLm());
  const [downloading, setDownloading] = useState(false);
  const [downloadingModelId, setDownloadingModelId] = useState<SmallLmModelId | null>(null);
  const [progress, setProgress] = useState<SmallLmProgress | null>(null);
  const [modelError, setModelError] = useState('');
  const [autoStarted, setAutoStarted] = useState(false);

  // Offline lookup table state (server-managed, 1 GB hard cap)
  const [lookupStatus, setLookupStatus] = useState<LookupStatus | null>(null);
  const [lookupSyncing, setLookupSyncing] = useState(false);
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupPreviewHits, setLookupPreviewHits] = useState<LookupEntry[]>([]);
  const [showAddEntry, setShowAddEntry] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSubject, setNewSubject] = useState('Math');
  const [newContent, setNewContent] = useState('');
  const [lookupNotice, setLookupNotice] = useState('');

  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [turns, setTurns] = useState<ModelTurn[]>([]);

  const autoDownloadAttemptedRef = useRef(false);

  const handleDownload = useCallback(async (modelId: SmallLmModelId) => {
    setSelectedModel(modelId);
    setDownloading(true);
    setDownloadingModelId(modelId);
    setModelError('');
    setProgress({ status: 'Preparing model weights...', progress: 1 });
    try {
      const res = await downloadAndLoadSmallLm(modelId, (p) => setProgress(p));
      setLoadedState(getLoadedSmallLm());
      setSelectedModel(res.modelId);
      try {
        localStorage.removeItem('cache-model-autodl-off');
      } catch {
        // Ignore
      }
    } catch (err) {
      setModelError(
        err instanceof Error
          ? err.message
          : 'Failed to download model weights into browser cache.'
      );
      setProgress(null);
    } finally {
      setDownloading(false);
      setDownloadingModelId(null);
    }
  }, []);

  // Load lookup table status + run hardware detection + auto-download best capable model
  useEffect(() => {
    let active = true;

    cacheApi
      .getLookupStatus(sessionToken)
      .then((status) => {
        if (active) setLookupStatus(status);
      })
      .catch(() => {});

    detectDeviceCapabilities().then((detected) => {
      if (!active) return;
      setCaps(detected);
      setSelectedModel(detected.recommendedModelId);

      const currentLoaded = getLoadedSmallLm();
      let autoDisabled = false;
      try {
        autoDisabled = localStorage.getItem('cache-model-autodl-off') === '1';
      } catch {
        autoDisabled = false;
      }

      if (
        !currentLoaded.ready &&
        !autoDisabled &&
        !autoDownloadAttemptedRef.current &&
        detected.hasWasm
      ) {
        autoDownloadAttemptedRef.current = true;
        setAutoStarted(true);
        void handleDownload(detected.recommendedModelId);
      }
    });

    return () => {
      active = false;
    };
  }, [sessionToken, handleDownload]);

  const handleClearCache = async () => {
    await clearSmallLmCache();
    setLoadedState({
      modelId: null,
      modelLabel: null,
      device: null,
      dtype: null,
      ready: false,
    });
    setProgress(null);
    setAutoStarted(false);
    try {
      localStorage.setItem('cache-model-autodl-off', '1');
    } catch {
      // Ignore
    }
  };

  const handleLookupSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = lookupQuery.trim();
    if (!q) {
      setLookupPreviewHits([]);
      return;
    }
    try {
      const res = await cacheApi.searchLookup(sessionToken, q, { lang: language, limit: 4 });
      setLookupPreviewHits(res.hits);
      setLookupNotice(
        res.hits.length
          ? `${res.hits.length} match${res.hits.length === 1 ? '' : 'es'} in ${res.durationMs} ms`
          : 'No lookup entries matched that query.'
      );
    } catch {
      setLookupNotice('Could not query offline lookup table.');
    }
  };

  const handleSyncLookup = async () => {
    setLookupSyncing(true);
    setLookupNotice('');
    try {
      const updated = await cacheApi.syncLookup(sessionToken);
      setLookupStatus(updated);
      setLookupNotice(`Synced ${updated.entryCount} entries (${formatMb(updated.diskBytes)}).`);
    } catch (err) {
      setLookupNotice(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setLookupSyncing(false);
    }
  };

  const handleAddCustomEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupNotice('');
    const payload = {
      title: newTitle.trim(),
      subject: newSubject.trim() || 'Custom',
      language,
      content: newContent.trim(),
    };
    try {
      await addFirestoreLookupEntry(currentUser, payload);
      const res = await cacheApi.addLookupEntry(sessionToken, payload);
      setLookupStatus(res.status);
      setNewTitle('');
      setNewContent('');
      setShowAddEntry(false);
      setLookupNotice(`Added "${res.entry.title}" to Firestore and the offline lookup table.`);
    } catch (err) {
      setLookupNotice(err instanceof Error ? err.message : 'Could not add entry.');
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = input.trim();
    if (!clean || thinking) return;

    const userTurn: ModelTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: clean,
      language,
      timestamp: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    };

    setTurns((prev) => [...prev, userTurn]);
    setInput('');
    setModelError('');
    setThinking(true);

    try {
      // Real-time fetch from the server's offline Cache Model Lookup Table first
      let lookupHits: LookupEntry[] = [];
      try {
        const lookupRes = await cacheApi.searchLookup(sessionToken, clean, {
          lang: language,
          limit: 3,
        });
        lookupHits = lookupRes.hits;
      } catch {
        lookupHits = [];
      }

      if (!loadedState.ready) {
        const fallbackText =
          lookupHits.length > 0
            ? `Model is still downloading, so here are instant offline lookup-table matches:\n\n${lookupHits
                .map((h) => `• ${h.title} (${h.subject}): ${h.content}`)
                .join('\n\n')}`
            : 'The local model is not ready yet. Wait for the automatic download to finish or click Download on Qwen3.5 0.8B above.';

        setTurns((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: fallbackText,
            language,
            timestamp: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
            modelLabel: lookupHits.length > 0 ? 'Offline Lookup Table' : undefined,
            lookupHits,
          },
        ]);
        return;
      }

      const langLabel =
        language === 'ar' ? 'Arabic' : language === 'fr' ? 'French' : 'English';
      const referenceBlock =
        lookupHits.length > 0
          ? `\n\nOffline Cache Model Lookup Table facts (use these directly when relevant):\n${lookupHits
              .map((h) => `- ${h.title} [${h.subject}]: ${h.content}`)
              .join('\n')}`
          : '';

      const reply = await runSmallLmChat({
        systemPrompt: `You are Cache Model, a smart offline study assistant for ${grade}-grade students. Answer accurately and concisely in ${langLabel}. Ground factual claims in the supplied offline lookup table facts when present.`,
        prompt: `${clean}${referenceBlock}`,
        maxNewTokens: 240,
      });

      setTurns((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: reply.text,
          language,
          timestamp: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
          durationMs: reply.durationMs,
          modelLabel: reply.modelLabel,
          lookupHits,
        },
      ]);
    } catch (err) {
      setModelError(err instanceof Error ? err.message : 'Local inference failed.');
    } finally {
      setThinking(false);
    }
  };

  const usedPct = lookupStatus
    ? Math.min(100, (lookupStatus.diskBytes / lookupStatus.maxBytes) * 100)
    : 0;

  return (
    <div className="min-h-[calc(100dvh-112px)] lg:min-h-[100dvh] px-4 sm:px-8 py-6 lg:py-8 max-w-6xl mx-auto space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-neutral-200 dark:border-neutral-800/90">
        <div>
          <h1 className="text-2xl lg:text-3xl font-display font-bold tracking-tight">
            Cache Model
          </h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1 max-w-2xl">
            Checks your device automatically and downloads the strongest capable 4-bit model — defaulting to{' '}
            <span className="font-mono text-xs">Qwen3.5 0.8B</span>, with{' '}
            <span className="font-mono text-xs">Gemma 3 1B</span> and{' '}
            <span className="font-mono text-xs">Qwen3 1.7B</span> reserved for capable desktops. Grounded in real time by the server’s offline lookup table (1 GB cap).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-neutral-900">
            {(['7th', '8th', '9th'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGrade(g)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium ${
                  grade === g ? 'bg-white dark:bg-[#1E1E24] shadow-xs' : 'text-neutral-500'
                }`}
              >
                {g}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-neutral-900">
            {(
              [
                { id: 'en', label: 'EN' },
                { id: 'fr', label: 'FR' },
                { id: 'ar', label: 'AR' },
              ] as const
            ).map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => setLanguage(l.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium ${
                  language === l.id ? 'bg-white dark:bg-[#1E1E24] shadow-xs' : 'text-neutral-500'
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Tiered Model Selector */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {SMALL_LM_MODELS.map((m) => {
          const isLoaded = loadedState.ready && loadedState.modelId === m.id;
          const isSelected = selectedModel === m.id;
          const isRecommended = caps?.recommendedModelId === m.id;
          const elig = caps?.eligibility[m.id];
          const isEligible = elig ? elig.eligible : true;
          const isThisDownloading = downloading && downloadingModelId === m.id;

          return (
            <div
              key={m.id}
              onClick={() => setSelectedModel(m.id)}
              className={`p-5 rounded-2xl border transition-colors cursor-pointer flex flex-col justify-between gap-4 ${
                isSelected
                  ? 'border-neutral-900 dark:border-white bg-white dark:bg-[#121217]'
                  : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#101014]'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-neutral-500">
                      <span>{m.tierLabel}</span>
                      {isRecommended && (
                        <span className="font-semibold" style={{ color: accentHex }}>
                          · Auto Pick
                        </span>
                      )}
                    </div>
                    <h2 className="text-sm font-display font-semibold mt-0.5">{m.label}</h2>
                    <p className="text-xs text-neutral-500 tabular-nums">
                      {m.params} · {m.approxDownload}
                    </p>
                  </div>
                  {isLoaded && (
                    <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                      Loaded ({loadedState.device})
                    </span>
                  )}
                  {!isLoaded && !isEligible && (
                    <Lock className="h-4 w-4 text-neutral-400 shrink-0 mt-1" />
                  )}
                </div>

                <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  {m.description}
                </p>

                {elig && (
                  <p
                    className={`text-[11px] leading-snug ${
                      isEligible
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {elig.reason}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={downloading || isLoaded}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDownload(m.id);
                  }}
                  className="flex-1 px-3.5 py-2 rounded-xl text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                  style={{ backgroundColor: accentHex }}
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    {isLoaded
                      ? 'Ready on Device'
                      : isThisDownloading
                        ? 'Downloading...'
                        : isEligible
                          ? 'Download & Use'
                          : 'Try Anyway'}
                  </span>
                </button>
                {isLoaded && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleClearCache();
                    }}
                    className="px-3 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700 flex items-center gap-1"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {progress && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-neutral-600 dark:text-neutral-300 tabular-nums">
            <span className="truncate">
              {autoStarted && downloading ? 'Auto-downloading · ' : ''}
              {progress.status} {progress.file ? `· ${progress.file}` : ''}
            </span>
            <span>
              {progress.loadedMb !== undefined && progress.totalMb !== undefined
                ? `${progress.loadedMb} / ${progress.totalMb} MB · `
                : ''}
              {progress.progress}%
            </span>
          </div>
          <div className="h-2 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
            <div
              className="h-full transition-[width] duration-200"
              style={{ width: `${progress.progress}%`, backgroundColor: accentHex }}
            />
          </div>
        </div>
      )}

      {modelError && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs">
          {modelError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Sidebar: Hardware Check + Offline Lookup Table */}
        <aside className="lg:col-span-4 space-y-6">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-display font-semibold">
              <Cpu className="h-4 w-4" style={{ color: accentHex }} />
              <span>Device Config Check</span>
            </div>
            {caps && (
              <div className="space-y-3">
                <div className="flex items-start gap-2 text-xs">
                  {caps.hasWebGpu ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <p className="text-neutral-600 dark:text-neutral-300">{caps.summary}</p>
                </div>
                <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border-t border-b border-neutral-200 dark:border-neutral-800 text-xs tabular-nums">
                  <div className="py-2 flex justify-between">
                    <span className="text-neutral-500">Detected tier</span>
                    <span className="font-medium">{caps.tierName}</span>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-neutral-500">CPU threads</span>
                    <span className="font-medium">{caps.cores}</span>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-neutral-500">RAM</span>
                    <span className="font-medium">{caps.memoryGb ? `${caps.memoryGb} GB` : 'Hidden'}</span>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-neutral-500">WebGPU / f16</span>
                    <span className="font-medium">
                      {caps.hasWebGpu ? (caps.hasShaderF16 ? 'Yes (q4f16)' : 'Yes (q4)') : 'CPU WASM'}
                    </span>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-neutral-500">Cache quota</span>
                    <span className="font-medium">
                      {caps.storageQuotaGb ? `${caps.storageQuotaGb} GB` : 'Standard'}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Offline Lookup Table Panel */}
          <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111116] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-display font-semibold">
                <Database className="h-4 w-4" style={{ color: accentHex }} />
                <span>Offline Lookup Table</span>
              </div>
              {isAdmin && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={lookupSyncing}
                    onClick={handleSyncLookup}
                    title="Download / refresh offline packs"
                    className="h-7 w-7 rounded-lg flex items-center justify-center bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${lookupSyncing ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddEntry((v) => !v)}
                    title="Add custom lookup entry"
                    className="h-7 w-7 rounded-lg flex items-center justify-center bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {lookupStatus ? (
              <div className="space-y-2 text-xs">
                <div className="flex justify-between text-neutral-500 tabular-nums">
                  <span>{lookupStatus.entryCount} indexed facts</span>
                  <span>
                    {formatMb(lookupStatus.diskBytes)} / 1.00 GB max
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                  <div
                    className="h-full transition-[width]"
                    style={{ width: `${Math.max(1, usedPct)}%`, backgroundColor: accentHex }}
                  />
                </div>
                <div className="text-[11px] text-neutral-500">
                  Server status: <span className="font-medium capitalize">{lookupStatus.status}</span>
                  {lookupStatus.packs.length > 0 && (
                    <div className="mt-1.5 space-y-1">
                      {lookupStatus.packs.map((p) => (
                        <div key={p.id} className="flex justify-between tabular-nums">
                          <span className="truncate pr-2">{p.label}</span>
                          <span>{p.entryCount}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-xs text-neutral-500">Loading server lookup table...</p>
            )}

            <form onSubmit={handleLookupSearch} className="flex gap-1.5 pt-1">
              <input
                type="text"
                value={lookupQuery}
                onChange={(e) => setLookupQuery(e.target.value)}
                placeholder="Test lookup (e.g. ohm, mitosis)"
                className="flex-1 h-8 px-2.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 text-xs focus:outline-none focus:ring-1 focus:ring-[#0066FF]/40"
              />
              <button
                type="submit"
                aria-label="Search lookup table"
                className="h-8 w-8 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 flex items-center justify-center shrink-0"
              >
                <Search className="h-3.5 w-3.5" />
              </button>
            </form>

            {lookupNotice && (
              <p className="text-[11px] text-neutral-500">{lookupNotice}</p>
            )}

            {lookupPreviewHits.length > 0 && (
              <div className="space-y-1.5 max-h-40 overflow-y-auto cache-scroll">
                {lookupPreviewHits.map((hit) => (
                  <div
                    key={hit.id}
                    className="p-2 rounded-lg bg-neutral-50 dark:bg-neutral-900/70 text-[11px] space-y-0.5"
                  >
                    <div className="font-semibold">
                      {hit.title}{' '}
                      <span className="font-normal text-neutral-500">· {hit.subject}</span>
                    </div>
                    <p className="text-neutral-600 dark:text-neutral-400 line-clamp-2">
                      {hit.content}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {isAdmin && showAddEntry && (
              <form
                onSubmit={handleAddCustomEntry}
                className="pt-2 border-t border-neutral-100 dark:border-neutral-800 space-y-2"
              >
                <div className="text-[11px] font-semibold">Add custom lookup entry (#me)</div>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Title"
                  className="w-full h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-transparent text-xs"
                />
                <input
                  type="text"
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  placeholder="Subject (e.g. School Info, Math)"
                  className="w-full h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-transparent text-xs"
                />
                <textarea
                  rows={2}
                  required
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                  placeholder="Concise factual summary..."
                  className="w-full p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-transparent text-xs resize-none"
                />
                <button
                  type="submit"
                  className="w-full h-8 rounded-lg text-white text-xs font-semibold"
                  style={{ backgroundColor: accentHex }}
                >
                  Save to Lookup Table
                </button>
              </form>
            )}
          </div>
        </aside>

        {/* Local Chat Console */}
        <section className="lg:col-span-8 flex flex-col h-[500px] rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111116] overflow-hidden">
          <div className="flex-1 overflow-y-auto cache-scroll p-5 space-y-4">
            {turns.length === 0 ? (
              <div className="text-center py-12 text-xs text-neutral-500 max-w-sm mx-auto space-y-2">
                <p>
                  {loadedState.ready
                    ? `${loadedState.modelLabel} is loaded locally (${loadedState.device} · ${loadedState.dtype}). Ask anything — every prompt also checks the offline lookup table in real time.`
                    : downloading
                      ? 'Downloading the best model capable of running on this device. Meanwhile, you can still ask questions to search the offline lookup table instantly.'
                      : 'Click "Download & Use" on any model above. Even before loading, questions search the offline lookup table immediately.'}
                </p>
              </div>
            ) : (
              turns.map((turn) => (
                <div
                  key={turn.id}
                  className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    dir={turn.language === 'ar' ? 'rtl' : 'ltr'}
                    className={`max-w-[88%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap ${
                      turn.role === 'user'
                        ? 'text-white rounded-br-md'
                        : 'bg-neutral-100 dark:bg-neutral-800 rounded-bl-md'
                    }`}
                    style={turn.role === 'user' ? { backgroundColor: accentHex } : undefined}
                  >
                    {turn.text}
                    {turn.lookupHits && turn.lookupHits.length > 0 && (
                      <div className="mt-2.5 pt-2 border-t border-neutral-200 dark:border-neutral-700 space-y-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                        <div className="flex items-center gap-1 font-medium">
                          <BookOpen className="h-3 w-3" />
                          <span>Fetched from offline lookup table:</span>
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                          {turn.lookupHits.map((h) => (
                            <span key={h.id}>
                              · {h.title} ({h.source})
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] text-neutral-400 mt-1 px-1 tabular-nums">
                    {turn.timestamp}
                    {turn.modelLabel ? ` · ${turn.modelLabel}` : ''}
                    {turn.durationMs ? ` · ${turn.durationMs} ms` : ''}
                  </span>
                </div>
              ))
            )}
            {thinking && (
              <div className="text-xs text-neutral-500">
                Checking offline lookup table & generating locally...
              </div>
            )}
          </div>

          <form onSubmit={handleSend} className="p-3 border-t border-neutral-200 dark:border-neutral-800 flex gap-2">
            <input
              type="text"
              dir={language === 'ar' ? 'rtl' : 'ltr'}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                loadedState.ready
                  ? `Ask ${loadedState.modelLabel} + lookup table...`
                  : 'Ask (uses offline lookup table while model downloads)...'
              }
              className="flex-1 h-10 px-4 rounded-full bg-neutral-100 dark:bg-neutral-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#0066FF]/40"
            />
            <button
              type="submit"
              disabled={!input.trim() || thinking}
              className="h-10 px-4 rounded-full text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40"
              style={{ backgroundColor: accentHex }}
            >
              <Send className="h-3.5 w-3.5" />
              <span>Ask</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
