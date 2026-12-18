import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileUp, Send, Upload } from 'lucide-react';
import {
  decodeCimgToDataUrl,
  encodeWithCimgr,
  formatBytes,
  formatRepeatableExample,
  loadImageFromFile,
  type CimgrResult,
} from '../lib/cimgr';
import type { CimgAttachmentMeta } from '../types/cache';

interface CimgrLabViewProps {
  accentHex: string;
  onSendToChat: (meta: CimgAttachmentMeta, label: string) => void;
}

export function CimgrLabView({ accentHex, onSendToChat }: CimgrLabViewProps) {
  const [customLabel, setCustomLabel] = useState<string>('No image loaded');
  const [loadedImg, setLoadedImg] = useState<{ img: HTMLImageElement; bytes: number } | null>(null);
  const [maxWidth, setMaxWidth] = useState(128);
  const [quantStep, setQuantStep] = useState(20);
  const [result, setResult] = useState<CimgrResult | null>(null);
  const [filterHex, setFilterHex] = useState('');
  const [error, setError] = useState('');
  const [decodedUpload, setDecodedUpload] = useState<{
    dataUrl: string;
    width: number;
    height: number;
    quantStep: number;
    repeatableCount: number;
    fileName: string;
  } | null>(null);

  const imgInputRef = useRef<HTMLInputElement>(null);
  const cimgInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!loadedImg) return;
    try {
      const encoded = encodeWithCimgr(loadedImg.img, loadedImg.bytes, {
        maxWidth,
        quantStep,
      });
      setResult(encoded);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Encoding failed.');
    }
  }, [loadedImg, maxWidth, quantStep]);

  const filteredRepeatables = useMemo(() => {
    if (!result) return [];
    const q = filterHex.trim().toUpperCase();
    if (!q) return result.topRepeatables;
    return result.topRepeatables.filter((entry) => entry.hex.includes(q));
  }, [result, filterHex]);

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDecodedUpload(null);
    try {
      const loaded = await loadImageFromFile(file);
      setCustomLabel(file.name);
      setLoadedImg({ img: loaded.img, bytes: loaded.byteLength });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read image.');
    }
  };

  const handleUploadCimg = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const decoded = decodeCimgToDataUrl(text);
      setDecodedUpload({ ...decoded, fileName: file.name });
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not decode .cimg file.');
    }
  };

  const handleDownload = () => {
    if (!result) return;
    const blob = new Blob([result.cimgText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${customLabel.replace(/[^a-z0-9_-]/gi, '_').toLowerCase()}.cimg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSend = () => {
    if (!result) return;
    const sampleLine = result.topRepeatables[0]
      ? formatRepeatableExample(result.topRepeatables[0])
      : `${result.payload.uniqueColors} unique colors`;
    onSendToChat(
      {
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
      customLabel
    );
  };

  return (
    <div className="min-h-[calc(100dvh-112px)] lg:min-h-[100dvh] px-4 sm:px-8 py-6 lg:py-8 max-w-6xl mx-auto space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-neutral-200 dark:border-neutral-800/90">
        <div>
          <h1 className="text-2xl lg:text-3xl font-display font-bold tracking-tight">Cimgr Lab</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1 max-w-2xl">
            Pure JavaScript encoder & decoder for <span className="font-mono text-xs">.cimg</span>. Upload any image from your device to quantize colors and pack repeated hex bytes into coordinate repeatables.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input ref={imgInputRef} type="file" accept="image/*" onChange={handleUploadImage} className="hidden" />
          <input ref={cimgInputRef} type="file" accept=".cimg,text/plain" onChange={handleUploadCimg} className="hidden" />
          <button
            type="button"
            onClick={() => imgInputRef.current?.click()}
            className="px-3.5 py-2 rounded-xl text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            style={{ backgroundColor: accentHex }}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Upload Image</span>
          </button>
          <button
            type="button"
            onClick={() => cimgInputRef.current?.click()}
            className="px-3.5 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileUp className="h-3.5 w-3.5" />
            <span>Decode .cimg</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-sm">
          {error}
        </div>
      )}

      {decodedUpload && (
        <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121217] flex flex-col sm:flex-row items-center gap-5">
          <img
            src={decodedUpload.dataUrl}
            alt="Decoded uploaded .cimg"
            className="h-36 w-48 object-contain rounded-xl bg-neutral-100 dark:bg-neutral-900 shrink-0"
          />
          <div className="space-y-1 text-sm">
            <h3 className="font-display font-semibold">Decoded {decodedUpload.fileName}</h3>
            <p className="text-xs text-neutral-500 tabular-nums">
              {decodedUpload.width}×{decodedUpload.height} · Q{decodedUpload.quantStep} · {decodedUpload.repeatableCount} repeatable groups rebuilt.
            </p>
          </div>
        </div>
      )}

      {!result ? (
        <div className="py-20 text-center max-w-md mx-auto space-y-4">
          <h2 className="text-lg font-display font-semibold">No image selected yet</h2>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            Upload a PNG, JPG, or WebP from your device to inspect its real repeatable hex byte map, export a <span className="font-mono text-xs">.cimg</span> file, or send it directly inside any ETE-verified chat.
          </p>
          <button
            type="button"
            onClick={() => imgInputRef.current?.click()}
            className="px-5 py-2.5 rounded-xl text-white text-sm font-semibold"
            style={{ backgroundColor: accentHex }}
          >
            Choose Image
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-end">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-500">Color quantization step</span>
                <span className="font-mono tabular-nums">Q{quantStep}</span>
              </div>
              <input
                type="range"
                min={4}
                max={48}
                step={4}
                value={quantStep}
                onChange={(e) => setQuantStep(Number(e.target.value))}
                className="w-full accent-[#0066FF]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-xs text-neutral-500">Working width</div>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-neutral-900">
                {[80, 128, 180].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setMaxWidth(w)}
                    className={`flex-1 py-1.5 rounded-lg text-xs font-mono tabular-nums ${
                      maxWidth === w ? 'bg-white dark:bg-[#1E1E24] shadow-xs' : 'text-neutral-500'
                    }`}
                  >
                    {w}px
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <figure className="space-y-2">
              <div className="aspect-[4/3] rounded-2xl overflow-hidden bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex items-center justify-center">
                <img src={result.originalPreviewDataUrl} alt="Source" className="w-full h-full object-contain" />
              </div>
              <figcaption className="flex justify-between text-xs text-neutral-500 tabular-nums px-1">
                <span>Source ({result.payload.width}×{result.payload.height})</span>
                <span>Raw RGBA: {formatBytes(result.payload.rawRgbaBytes)}</span>
              </figcaption>
            </figure>

            <figure className="space-y-2">
              <div className="aspect-[4/3] rounded-2xl overflow-hidden bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex items-center justify-center">
                <img src={result.decodedDataUrl} alt="Decoded .cimg" className="w-full h-full object-contain" />
              </div>
              <figcaption className="flex justify-between text-xs text-neutral-500 tabular-nums px-1">
                <span>Decoded from .cimg</span>
                <span>Encoded in {result.encodeMs} ms</span>
              </figcaption>
            </figure>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 py-5 border-y border-neutral-200 dark:border-neutral-800/90 tabular-nums">
            <div>
              <div className="text-xs text-neutral-500">Original file</div>
              <div className="text-xl font-display font-bold mt-1">{formatBytes(result.payload.originalBytes)}</div>
            </div>
            <div>
              <div className="text-xs text-neutral-500">.cimg payload</div>
              <div className="text-xl font-display font-bold mt-1">{formatBytes(result.cimgBytes)}</div>
            </div>
            <div>
              <div className="text-xs text-neutral-500">Repeatable bytes</div>
              <div className="text-xl font-display font-bold mt-1">{result.payload.repeatableColors.toLocaleString()}</div>
            </div>
            <div>
              <div className="text-xs text-neutral-500">Unique colors</div>
              <div className="text-xl font-display font-bold mt-1">{result.payload.uniqueColors.toLocaleString()}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleDownload}
              className="px-4 py-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs font-medium flex items-center gap-1.5"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download .cimg</span>
            </button>
            <button
              type="button"
              onClick={handleSend}
              className="px-4 py-2.5 rounded-xl text-white text-xs font-semibold flex items-center gap-1.5"
              style={{ backgroundColor: accentHex }}
            >
              <Send className="h-3.5 w-3.5" />
              <span>Send to Chat</span>
            </button>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-display font-semibold">Repeatable Byte Map</h2>
              <input
                type="text"
                value={filterHex}
                onChange={(e) => setFilterHex(e.target.value)}
                placeholder="Filter hex (e.g. 0xE8)"
                className="h-9 px-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 text-xs font-mono w-48"
              />
            </div>

            <div className="border-t border-b border-neutral-200 dark:border-neutral-800/90 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800/80 text-neutral-500">
                    <th className="py-2.5 pr-4 font-medium">Byte</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Repeats</th>
                    <th className="py-2.5 font-medium">Coordinate pairs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/60">
                  {filteredRepeatables.slice(0, 14).map((entry) => (
                    <tr key={entry.hex}>
                      <td className="py-2.5 pr-4 whitespace-nowrap">
                        <div className="flex items-center gap-2 font-mono">
                          <span
                            className="h-3.5 w-3.5 rounded-sm border border-black/10 dark:border-white/15 shrink-0"
                            style={{ backgroundColor: '#' + entry.hex.slice(2) }}
                          />
                          <span>{entry.hex}</span>
                        </div>
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums">{entry.count}</td>
                      <td className="py-2.5 font-mono text-[11px] text-neutral-500 truncate max-w-[480px]">
                        [{entry.coords.map(([x, y]) => `(${x},${y})`).join(', ')}
                        {entry.count > entry.coords.length ? `, +${entry.count - entry.coords.length} more` : ''}]
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
