import { useState } from 'react';
import { Activity, Check, Copy, KeyRound, RefreshCw } from 'lucide-react';
import { analyzeEteToken, generateEteToken } from '../lib/ete';

interface HealthResult {
  status: string;
  service: string;
  timestamp: string;
  uptimeSeconds: number;
  memoryMb: number;
  registeredUsers: number;
  activeThreads: number;
  publishedCaches: number;
  reservedHandles: string[];
  eteMode: string;
  aiEngine: string;
  roundTripMs: number;
}

interface ArchitectureViewProps {
  accentHex: string;
}

export function ArchitectureView({ accentHex }: ArchitectureViewProps) {
  const [health, setHealth] = useState<HealthResult | null>(null);
  const [pinging, setPinging] = useState(false);
  const [pingError, setPingError] = useState('');
  const [sampleToken, setSampleToken] = useState(() => generateEteToken());
  const [copied, setCopied] = useState(false);

  const stats = analyzeEteToken(sampleToken);

  const handlePing = async () => {
    setPinging(true);
    setPingError('');
    const t0 = performance.now();
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      if (!res.ok) throw new Error('Health endpoint returned an error.');
      setHealth({ ...data, roundTripMs: Math.round(performance.now() - t0) });
    } catch (err) {
      setPingError(err instanceof Error ? err.message : 'Unable to reach health endpoint.');
    } finally {
      setPinging(false);
    }
  };

  const handleCopyToken = async () => {
    try {
      await navigator.clipboard.writeText(sampleToken);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="min-h-[calc(100dvh-112px)] lg:min-h-[100dvh] px-4 sm:px-8 py-6 lg:py-8 max-w-6xl mx-auto space-y-10">
      <div className="pb-6 border-b border-neutral-200 dark:border-neutral-800/90">
        <h1 className="text-2xl lg:text-3xl font-display font-bold tracking-tight">
          API & Architecture
        </h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1 max-w-2xl">
          Live server health, automatic HMAC-SHA256 ETE token challenges per message, reserved <span className="font-mono text-xs">#handles</span>, and zero cloud LLM dependencies.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-6 space-y-4">
          <h2 className="text-base font-display font-semibold">Always-On API Ping</h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
            In production, Render’s cron job pings Cache’s health route continuously to avoid cold starts. Ping the live API server right now to inspect real database counts.
          </p>
          <button
            type="button"
            onClick={handlePing}
            disabled={pinging}
            className="px-4 py-2.5 rounded-xl text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            style={{ backgroundColor: accentHex }}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>{pinging ? 'Pinging...' : 'Ping /api/health'}</span>
          </button>
          {pingError && <p className="text-xs text-rose-600">{pingError}</p>}
          {health && (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800/80 border-t border-b border-neutral-200 dark:border-neutral-800/80 text-xs tabular-nums">
              <div className="py-2 flex justify-between">
                <span className="text-neutral-500">Status</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">{health.status}</span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-neutral-500">Round trip</span>
                <span className="font-medium">{health.roundTripMs} ms</span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-neutral-500">Registered accounts</span>
                <span className="font-medium">{health.registeredUsers}</span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-neutral-500">Active threads</span>
                <span className="font-medium">{health.activeThreads}</span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-neutral-500">Published Caches</span>
                <span className="font-medium">{health.publishedCaches}</span>
              </div>
              <div className="py-2 flex justify-between gap-4">
                <span className="text-neutral-500">Reserved handles</span>
                <span className="font-mono">{health.reservedHandles.join(', ')}</span>
              </div>
              <div className="py-2 flex justify-between gap-4">
                <span className="text-neutral-500">AI engine</span>
                <span className="text-right">{health.aiEngine}</span>
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-display font-semibold flex items-center gap-2">
              <KeyRound className="h-4 w-4" style={{ color: accentHex }} />
              <span>128-Char ETE Token</span>
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyToken}
                className="px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs font-medium flex items-center gap-1"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={() => setSampleToken(generateEteToken())}
                className="px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs font-medium flex items-center gap-1"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>New</span>
              </button>
            </div>
          </div>
          <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111116] font-mono text-xs break-all select-all">
            {sampleToken}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-500 tabular-nums">
            <span>{stats.length} chars</span>
            <span>· {stats.upper} upper</span>
            <span>· {stats.lower} lower</span>
            <span>· {stats.digits} digits</span>
            <span>· {stats.special} special</span>
          </div>
        </div>
      </div>
    </div>
  );
}
