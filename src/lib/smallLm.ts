/**
 * On-device Local Model Engine powered by @huggingface/transformers.
 * Tiered lineup:
 *  - Qwen3.5 0.8B (4-bit): safest default pick for almost all devices.
 *  - Gemma 3 1B Instruct (4-bit): desktop tier when WebGPU + RAM/CPU allow.
 *  - Qwen3 1.7B (4-bit): high-end desktop tier only.
 *
 * Weights download directly into browser Cache Storage and execute locally
 * via WebGPU (with q4f16/q4 fallback) or WebAssembly CPU. Zero cloud LLM calls.
 */

export type SmallLmModelId = 'qwen3.5-0.8b' | 'gemma3-1b' | 'qwen3-1.7b';

export interface SmallLmSpec {
  id: SmallLmModelId;
  hfRepo: string;
  label: string;
  tier: 'default' | 'desktop' | 'high-end';
  tierLabel: string;
  approxDownload: string;
  approxMb: number;
  params: string;
  minCores: number;
  minMemoryGb: number;
  minStorageGb: number;
  requiresWebGpu: boolean;
  desktopOnly: boolean;
  preferredDtype: 'q4f16' | 'q4';
  description: string;
}

export const SMALL_LM_MODELS: SmallLmSpec[] = [
  {
    id: 'qwen3.5-0.8b',
    hfRepo: 'onnx-community/Qwen3.5-0.8B-ONNX',
    label: 'Qwen3.5 0.8B (4-bit)',
    tier: 'default',
    tierLabel: 'Safest Default',
    approxDownload: '~500–600 MB (q4)',
    approxMb: 560,
    params: '0.8B',
    minCores: 2,
    minMemoryGb: 2,
    minStorageGb: 0.9,
    requiresWebGpu: false,
    desktopOnly: false,
    preferredDtype: 'q4',
    description:
      'Single safest pick across phones, tablets, and laptops. Strong multilingual reasoning (EN/FR/AR) in a compact 4-bit package.',
  },
  {
    id: 'gemma3-1b',
    hfRepo: 'onnx-community/gemma-3-1b-it-ONNX',
    label: 'Gemma 3 1B Instruct (4-bit)',
    tier: 'desktop',
    tierLabel: 'Desktop Tier',
    approxDownload: '~680–850 MB (q4)',
    approxMb: 780,
    params: '1B',
    minCores: 6,
    minMemoryGb: 6,
    minStorageGb: 1.8,
    requiresWebGpu: true,
    desktopOnly: true,
    preferredDtype: 'q4f16',
    description:
      'Reserved for capable desktops/laptops with WebGPU. Very crisp instruction following and fast local generation.',
  },
  {
    id: 'qwen3-1.7b',
    hfRepo: 'onnx-community/Qwen3-1.7B-ONNX',
    label: 'Qwen3 1.7B (4-bit)',
    tier: 'high-end',
    tierLabel: 'High-End Desktop Only',
    approxDownload: '~1.0–1.2 GB (q4)',
    approxMb: 1120,
    params: '1.7B',
    minCores: 8,
    minMemoryGb: 8,
    minStorageGb: 2.5,
    requiresWebGpu: true,
    desktopOnly: true,
    preferredDtype: 'q4f16',
    description:
      'Strictly reserved for high-end desktops with WebGPU, 8+ threads, and 8+ GB RAM. Best reasoning, math, and multilingual quality.',
  },
];

export interface ModelEligibility {
  modelId: SmallLmModelId;
  eligible: boolean;
  reason: string;
}

export interface DeviceCapabilities {
  cores: number;
  memoryGb: number | null;
  hasWebGpu: boolean;
  hasShaderF16: boolean;
  hasWasm: boolean;
  isMobile: boolean;
  storageQuotaGb: number | null;
  tierName: 'High-End Desktop' | 'Desktop' | 'Standard / Mobile';
  recommendedModelId: SmallLmModelId;
  summary: string;
  eligibility: Record<SmallLmModelId, ModelEligibility>;
}

export interface SmallLmProgress {
  status: string;
  file?: string;
  progress: number; // 0-100
  loadedMb?: number;
  totalMb?: number;
}

type TextGenPipeline = (
  messages: Array<{ role: string; content: string }>,
  options: {
    max_new_tokens?: number;
    do_sample?: boolean;
    temperature?: number;
    return_full_text?: boolean;
  }
) => Promise<Array<{ generated_text: string | Array<{ role: string; content: string }> }>>;

let activePipeline: TextGenPipeline | null = null;
let loadedModelId: SmallLmModelId | null = null;
let loadedDevice: 'webgpu' | 'wasm' | null = null;
let loadedDtype: 'q4f16' | 'q4' | null = null;
let activeCapabilities: DeviceCapabilities | null = null;

function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
}

export async function detectDeviceCapabilities(): Promise<DeviceCapabilities> {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    gpu?: {
      requestAdapter?: () => Promise<{ features?: { has?: (name: string) => boolean } } | null>;
    };
  };

  const cores = nav.hardwareConcurrency || 2;
  const memoryGb = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;
  const hasWasm = typeof WebAssembly === 'object';
  const isMobile = isMobileDevice();

  let hasWebGpu = false;
  let hasShaderF16 = false;
  if (nav.gpu && typeof nav.gpu.requestAdapter === 'function') {
    try {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        hasWebGpu = true;
        hasShaderF16 = Boolean(adapter.features?.has?.('shader-f16'));
      }
    } catch {
      hasWebGpu = Boolean(nav.gpu);
    }
  } else if (nav.gpu) {
    hasWebGpu = true;
  }

  let storageQuotaGb: number | null = null;
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (typeof est.quota === 'number') {
        storageQuotaGb = Math.round((est.quota / 1024 ** 3) * 10) / 10;
      }
    }
  } catch {
    storageQuotaGb = null;
  }

  const eligibility = {} as Record<SmallLmModelId, ModelEligibility>;

  for (const m of SMALL_LM_MODELS) {
    const reasons: string[] = [];
    if (!hasWasm && !hasWebGpu) reasons.push('Needs WebAssembly or WebGPU');
    if (m.desktopOnly && isMobile) reasons.push('Desktop-only tier');
    if (m.requiresWebGpu && !hasWebGpu) reasons.push('Requires WebGPU');
    if (cores < m.minCores) reasons.push(`Needs ${m.minCores}+ CPU threads (detected ${cores})`);
    if (memoryGb !== null && memoryGb < m.minMemoryGb) {
      reasons.push(`Needs ${m.minMemoryGb}+ GB RAM (detected ${memoryGb} GB)`);
    }
    if (storageQuotaGb !== null && storageQuotaGb < m.minStorageGb) {
      reasons.push(`Needs ${m.minStorageGb}+ GB cache quota`);
    }

    eligibility[m.id] = {
      modelId: m.id,
      eligible: reasons.length === 0,
      reason: reasons.length === 0 ? 'Capable on this device' : reasons.join(' · '),
    };
  }

  // Always prefer strongest eligible tier: Qwen3 1.7B -> Gemma 3 1B -> Qwen3.5 0.8B
  let recommendedModelId: SmallLmModelId = 'qwen3.5-0.8b';
  let tierName: DeviceCapabilities['tierName'] = 'Standard / Mobile';

  if (eligibility['qwen3-1.7b'].eligible) {
    recommendedModelId = 'qwen3-1.7b';
    tierName = 'High-End Desktop';
  } else if (eligibility['gemma3-1b'].eligible) {
    recommendedModelId = 'gemma3-1b';
    tierName = 'Desktop';
  }

  const spec = SMALL_LM_MODELS.find((m) => m.id === recommendedModelId)!;
  const summary =
    tierName === 'High-End Desktop'
      ? `High-end desktop detected — auto-selecting ${spec.label} (${hasShaderF16 ? 'WebGPU q4f16' : 'WebGPU q4'}).`
      : tierName === 'Desktop'
        ? `Capable desktop detected — auto-selecting ${spec.label} (WebGPU).`
        : `Using ${spec.label} — the single safest quantized pick for this device (${hasWebGpu ? 'WebGPU' : 'WASM CPU'}).`;

  const caps: DeviceCapabilities = {
    cores,
    memoryGb,
    hasWebGpu,
    hasShaderF16,
    hasWasm,
    isMobile,
    storageQuotaGb,
    tierName,
    recommendedModelId,
    summary,
    eligibility,
  };
  activeCapabilities = caps;
  return caps;
}

export function getLoadedSmallLm(): {
  modelId: SmallLmModelId | null;
  modelLabel: string | null;
  device: 'webgpu' | 'wasm' | null;
  dtype: 'q4f16' | 'q4' | null;
  ready: boolean;
} {
  const spec = loadedModelId ? SMALL_LM_MODELS.find((m) => m.id === loadedModelId) : null;
  return {
    modelId: loadedModelId,
    modelLabel: spec?.label ?? null,
    device: loadedDevice,
    dtype: loadedDtype,
    ready: activePipeline !== null,
  };
}

export async function downloadAndLoadSmallLm(
  modelId: SmallLmModelId,
  onProgress?: (info: SmallLmProgress) => void
): Promise<{ modelId: SmallLmModelId; device: 'webgpu' | 'wasm'; dtype: 'q4f16' | 'q4' }> {
  const spec = SMALL_LM_MODELS.find((m) => m.id === modelId);
  if (!spec) throw new Error('Unknown model selected.');

  if (activePipeline && loadedModelId === modelId && loadedDevice && loadedDtype) {
    return { modelId, device: loadedDevice, dtype: loadedDtype };
  }

  onProgress?.({ status: `Preparing ${spec.label}...`, progress: 2 });

  const caps = activeCapabilities ?? (await detectDeviceCapabilities());
  const transformers = await import('@huggingface/transformers');
  const { pipeline, env } = transformers;

  env.allowLocalModels = false;
  env.useBrowserCache = true;

  const progressCallback = (raw: Record<string, unknown>) => {
    const status = String(raw.status || 'Downloading');
    const file = typeof raw.file === 'string' ? raw.file : undefined;
    const loaded = typeof raw.loaded === 'number' ? raw.loaded : undefined;
    const total = typeof raw.total === 'number' ? raw.total : undefined;
    const pct =
      typeof raw.progress === 'number'
        ? Math.min(100, Math.max(0, Math.round(raw.progress)))
        : loaded && total
          ? Math.min(100, Math.round((loaded / total) * 100))
          : 0;

    onProgress?.({
      status,
      file,
      progress: pct,
      loadedMb: loaded ? Math.round((loaded / (1024 * 1024)) * 10) / 10 : undefined,
      totalMb: total ? Math.round((total / (1024 * 1024)) * 10) / 10 : undefined,
    });
  };

  // Ordered attempt plan based on hardware support
  const attempts: Array<{ device: 'webgpu' | 'wasm'; dtype: 'q4f16' | 'q4' }> = [];
  if (caps.hasWebGpu) {
    if (caps.hasShaderF16 && spec.preferredDtype === 'q4f16') {
      attempts.push({ device: 'webgpu', dtype: 'q4f16' });
    }
    attempts.push({ device: 'webgpu', dtype: 'q4' });
  }
  attempts.push({ device: 'wasm', dtype: 'q4' });

  let created: unknown = null;
  let finalDevice: 'webgpu' | 'wasm' = 'wasm';
  let finalDtype: 'q4f16' | 'q4' = 'q4';
  let lastError: unknown = null;

  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    if (i > 0) {
      onProgress?.({
        status: `Retrying ${spec.label} with ${attempt.device.toUpperCase()} (${attempt.dtype})...`,
        progress: 4,
      });
    }
    try {
      created = await pipeline('text-generation', spec.hfRepo, {
        device: attempt.device,
        dtype: attempt.dtype,
        progress_callback: progressCallback,
      });
      finalDevice = attempt.device;
      finalDtype = attempt.dtype;
      break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!created) {
    throw lastError instanceof Error
      ? lastError
      : new Error(`Could not load ${spec.label} on this device.`);
  }

  activePipeline = created as TextGenPipeline;
  loadedModelId = modelId;
  loadedDevice = finalDevice;
  loadedDtype = finalDtype;

  onProgress?.({ status: `${spec.label} ready on device`, progress: 100 });
  return { modelId, device: finalDevice, dtype: finalDtype };
}

function cleanModelOutput(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\|im_end\|>|<\|endoftext\|>|<end_of_turn>/gi, '')
    .trim();
}

export async function runSmallLmChat(params: {
  prompt: string;
  systemPrompt: string;
  maxNewTokens?: number;
}): Promise<{ text: string; durationMs: number; modelLabel: string }> {
  if (!activePipeline || !loadedModelId) {
    throw new Error('Local model is not downloaded yet. Open Cache Model to load it onto your device.');
  }
  const spec = SMALL_LM_MODELS.find((m) => m.id === loadedModelId);
  const t0 = performance.now();

  const output = await activePipeline(
    [
      { role: 'system', content: params.systemPrompt },
      { role: 'user', content: params.prompt },
    ],
    {
      max_new_tokens: params.maxNewTokens ?? 220,
      do_sample: true,
      temperature: 0.3,
      return_full_text: false,
    }
  );

  const first = output?.[0]?.generated_text;
  let text = '';
  if (typeof first === 'string') {
    text = first;
  } else if (Array.isArray(first)) {
    const last = first[first.length - 1];
    text = typeof last?.content === 'string' ? last.content : '';
  }

  const cleaned = cleanModelOutput(text);
  return {
    text: cleaned || 'The on-device model returned an empty reply. Try rephrasing shorter.',
    durationMs: Math.round(performance.now() - t0),
    modelLabel: spec?.label ?? loadedModelId,
  };
}

export async function clearSmallLmCache(): Promise<void> {
  activePipeline = null;
  loadedModelId = null;
  loadedDevice = null;
  loadedDtype = null;
  if (typeof caches !== 'undefined') {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.toLowerCase().includes('transformers') || k.toLowerCase().includes('onnx'))
        .map((k) => caches.delete(k))
    );
  }
}
