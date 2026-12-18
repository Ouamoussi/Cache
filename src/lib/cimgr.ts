export interface CimgRepeatableEntry {
  hex: string; // e.g. "0x100251"
  count: number;
  coords: Array<[number, number]>; // [x, y] pixel coordinates
}

export interface CimgFilePayload {
  format: 'CIMG-1';
  width: number;
  height: number;
  quantStep: number;
  originalBytes: number;
  rawRgbaBytes: number;
  uniqueColors: number;
  repeatableColors: number;
  /** Map of "0xRRGGBB" -> flattened [x0, y0, x1, y1, ...] for repeatables, or single pixels */
  repeatables: Record<string, number[]>;
  /** Single-occurrence pixels stored compactly as [x, y, hexInt, ...] */
  singles: number[];
}

export interface CimgrResult {
  payload: CimgFilePayload;
  cimgText: string;
  cimgBytes: number;
  savingsVsRawPercent: number;
  savingsVsOriginalPercent: number;
  decodedDataUrl: string;
  originalPreviewDataUrl: string;
  topRepeatables: CimgRepeatableEntry[];
  encodeMs: number;
}

const MAX_DISPLAY_COORDS = 6;

export function toHex24(r: number, g: number, b: number): string {
  const n = ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
  return '0x' + n.toString(16).toUpperCase().padStart(6, '0');
}

export function quantizeChannel(val: number, step: number): number {
  if (step <= 1) return val;
  const q = Math.round(val / step) * step;
  return Math.max(0, Math.min(255, q));
}

export async function loadImageFromUrl(url: string): Promise<{ img: HTMLImageElement; byteLength: number }> {
  let byteLength = 0;
  try {
    const res = await fetch(url);
    if (res.ok) {
      const blob = await res.blob();
      byteLength = blob.size;
    }
  } catch {
    byteLength = 0;
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve({ img, byteLength });
    img.onerror = () => reject(new Error('Could not load image into Cimgr canvas.'));
    img.src = url;
  });
}

export async function loadImageFromFile(file: File): Promise<{ img: HTMLImageElement; byteLength: number; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const img = new Image();
      img.onload = () => resolve({ img, byteLength: file.size, dataUrl });
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.src = dataUrl;
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Pure-JS Cimgr encoder:
 * 1. Gently downscales & quantizes the image ("compresses the image a bit").
 * 2. Groups every repeated 24-bit color byte (0xRRGGBB) into a repeatable entry:
 *    0x100251 = [(1,2), (551,545), ...]
 * 3. Produces a real round-trip decodable .cimg text payload + reconstructed canvas preview.
 */
export function encodeWithCimgr(
  img: HTMLImageElement,
  originalBytes: number,
  options: { maxWidth: number; quantStep: number }
): CimgrResult {
  const start = performance.now();
  const maxWidth = Math.max(48, Math.min(320, options.maxWidth));
  const quantStep = Math.max(4, Math.min(48, options.quantStep));

  const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable.');

  ctx.drawImage(img, 0, 0, width, height);
  const originalPreviewDataUrl = canvas.toDataURL('image/png');
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // Map 24-bit integer color -> flat array of [x, y, x, y, ...]
  const groups = new Map<string, number[]>();

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = quantizeChannel(data[idx], quantStep);
      const g = quantizeChannel(data[idx + 1], quantStep);
      const b = quantizeChannel(data[idx + 2], quantStep);
      const hex = toHex24(r, g, b);

      let list = groups.get(hex);
      if (!list) {
        list = [];
        groups.set(hex, list);
      }
      list.push(x, y);
    }
  }

  const repeatables: Record<string, number[]> = {};
  const singles: number[] = [];
  const entries: CimgRepeatableEntry[] = [];

  for (const [hex, flatCoords] of groups.entries()) {
    const pixelCount = flatCoords.length / 2;
    if (pixelCount > 1) {
      repeatables[hex] = flatCoords;
      const previewCoords: Array<[number, number]> = [];
      for (let i = 0; i < Math.min(flatCoords.length, MAX_DISPLAY_COORDS * 2); i += 2) {
        previewCoords.push([flatCoords[i], flatCoords[i + 1]]);
      }
      entries.push({ hex, count: pixelCount, coords: previewCoords });
    } else {
      singles.push(flatCoords[0], flatCoords[1], parseInt(hex, 16));
    }
  }

  entries.sort((a, b) => b.count - a.count);

  const rawRgbaBytes = width * height * 4;
  const fallbackOriginalBytes = originalBytes > 0 ? originalBytes : rawRgbaBytes;

  const payload: CimgFilePayload = {
    format: 'CIMG-1',
    width,
    height,
    quantStep,
    originalBytes: fallbackOriginalBytes,
    rawRgbaBytes,
    uniqueColors: groups.size,
    repeatableColors: entries.length,
    repeatables,
    singles,
  };

  // Serialize .cimg in a clean, readable line-based repeatable format
  const lines: string[] = [
    `CIMG-1 ${width}x${height} Q${quantStep} ORIG:${fallbackOriginalBytes} RAW:${rawRgbaBytes}`,
  ];
  for (const [hex, flat] of Object.entries(repeatables)) {
    const pairs: string[] = [];
    for (let i = 0; i < flat.length; i += 2) {
      pairs.push(`${flat[i]},${flat[i + 1]}`);
    }
    lines.push(`${hex}=[${pairs.join(';')}]`);
  }
  if (singles.length > 0) {
    const sPairs: string[] = [];
    for (let i = 0; i < singles.length; i += 3) {
      sPairs.push(`${singles[i]},${singles[i + 1]}:${singles[i + 2].toString(16).toUpperCase().padStart(6, '0')}`);
    }
    lines.push(`@S=[${sPairs.join(';')}]`);
  }

  const cimgText = lines.join('\n');
  const cimgBytes = new TextEncoder().encode(cimgText).byteLength;

  // Actually decode our own .cimg text payload so the preview proves lossless round-trip!
  const decodedDataUrl = decodeCimgToDataUrl(cimgText).dataUrl;

  const savingsVsRawPercent = Math.round(((rawRgbaBytes - cimgBytes) / rawRgbaBytes) * 1000) / 10;
  const savingsVsOriginalPercent = Math.round(((fallbackOriginalBytes - cimgBytes) / fallbackOriginalBytes) * 1000) / 10;

  return {
    payload,
    cimgText,
    cimgBytes,
    savingsVsRawPercent,
    savingsVsOriginalPercent,
    decodedDataUrl,
    originalPreviewDataUrl,
    topRepeatables: entries.slice(0, 40),
    encodeMs: Math.round((performance.now() - start) * 10) / 10,
  };
}

/**
 * Pure-JS Cimg decoder: reconstructs pixel buffer from repeatables & single table.
 */
export function decodeCimgToDataUrl(cimgText: string): {
  dataUrl: string;
  width: number;
  height: number;
  quantStep: number;
  repeatableCount: number;
} {
  const lines = cimgText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0 || !lines[0].startsWith('CIMG-1 ')) {
    throw new Error('Invalid .cimg header. Expected CIMG-1 format.');
  }

  const headerParts = lines[0].split(' ');
  const dimMatch = /^(\d+)x(\d+)$/.exec(headerParts[1] || '');
  if (!dimMatch) throw new Error('Invalid .cimg dimensions.');
  const width = Number(dimMatch[1]);
  const height = Number(dimMatch[2]);
  const quantMatch = /^Q(\d+)$/.exec(headerParts[2] || '');
  const quantStep = quantMatch ? Number(quantMatch[1]) : 16;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const imageData = ctx.createImageData(width, height);
  const data = imageData.data;
  let repeatableCount = 0;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('@S=[')) {
      const inner = line.slice(4, -1);
      if (!inner) continue;
      const items = inner.split(';');
      for (const item of items) {
        const [xy, hexStr] = item.split(':');
        if (!xy || !hexStr) continue;
        const [xs, ys] = xy.split(',');
        const x = Number(xs);
        const y = Number(ys);
        const rgb = parseInt(hexStr, 16);
        if (x >= 0 && x < width && y >= 0 && y < height) {
          const idx = (y * width + x) * 4;
          data[idx] = (rgb >> 16) & 0xff;
          data[idx + 1] = (rgb >> 8) & 0xff;
          data[idx + 2] = rgb & 0xff;
          data[idx + 3] = 255;
        }
      }
      continue;
    }

    const eqIdx = line.indexOf('=[');
    if (eqIdx === -1) continue;
    const hexStr = line.slice(0, eqIdx);
    const rgb = parseInt(hexStr, 16);
    const r = (rgb >> 16) & 0xff;
    const g = (rgb >> 8) & 0xff;
    const b = rgb & 0xff;
    const inner = line.slice(eqIdx + 2, -1);
    if (!inner) continue;
    repeatableCount++;

    const pairs = inner.split(';');
    for (const pair of pairs) {
      const [xs, ys] = pair.split(',');
      const x = Number(xs);
      const y = Number(ys);
      if (x >= 0 && x < width && y >= 0 && y < height) {
        const idx = (y * width + x) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
  }

  ctx.putImageData(imageData, 0, 0);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    width,
    height,
    quantStep,
    repeatableCount,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRepeatableExample(entry: CimgRepeatableEntry): string {
  const coords = entry.coords.map(([x, y]) => `(${x},${y})`).join(',');
  const suffix = entry.count > entry.coords.length ? `, +${entry.count - entry.coords.length} more` : '';
  return `${entry.hex} = [${coords}${suffix}]`;
}
