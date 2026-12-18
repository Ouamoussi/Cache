import { useEffect, useState } from 'react';
import { Bluetooth, Smartphone, Wifi } from 'lucide-react';
import { detectNetworkQuality } from '../lib/api';

interface DiscachedViewProps {
  accentHex: string;
}

export function DiscachedView({ accentHex }: DiscachedViewProps) {
  const [net, setNet] = useState(() => detectNetworkQuality());
  const [btDeviceName, setBtDeviceName] = useState<string | null>(null);
  const [btError, setBtError] = useState('');
  const [scanning, setScanning] = useState(false);

  const hasWebBluetooth =
    typeof navigator !== 'undefined' && 'bluetooth' in navigator;

  const nativeBridge =
    typeof window !== 'undefined'
      ? (window as Window & {
          CacheAndroid?: {
            isNativeAndroid: () => boolean;
            isBluetoothEnabled: () => boolean;
            getBondedDevicesJson: () => string;
          };
        }).CacheAndroid
      : undefined;

  const bondedDevices: Array<{ name: string; address: string }> = (() => {
    try {
      if (nativeBridge?.isNativeAndroid()) {
        const parsed = JSON.parse(nativeBridge.getBondedDevicesJson());
        return Array.isArray(parsed) ? parsed : [];
      }
    } catch {
      return [];
    }
    return [];
  })();

  useEffect(() => {
    const refresh = () => setNet(detectNetworkQuality());
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    return () => {
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
    };
  }, []);

  const handleRealBluetoothScan = async () => {
    setBtError('');
    if (!hasWebBluetooth) {
      setBtError('This browser does not expose Web Bluetooth. Use the Cache mobile app for background Bluetooth peer discovery.');
      return;
    }
    setScanning(true);
    try {
      const bt = (navigator as Navigator & {
        bluetooth: {
          requestDevice: (opts: { acceptAllDevices: boolean }) => Promise<{ name?: string; id: string }>;
        };
      }).bluetooth;
      const device = await bt.requestDevice({ acceptAllDevices: true });
      setBtDeviceName(device.name || device.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bluetooth selection cancelled.';
      if (!msg.toLowerCase().includes('cancelled')) {
        setBtError(msg);
      }
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="min-h-[calc(100dvh-112px)] lg:min-h-[100dvh] px-4 sm:px-8 py-6 lg:py-8 max-w-6xl mx-auto space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-neutral-200 dark:border-neutral-800/90">
        <div>
          <h1 className="text-2xl lg:text-3xl font-display font-bold tracking-tight">
            Discached Mode
          </h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1 max-w-2xl">
            App-only nearby messaging over Bluetooth and restricted school Wi-Fi, with automatic cloud backup once internet returns. No simulated peers are listed here.
          </p>
        </div>
        <div className="text-xs text-neutral-500 flex items-center gap-2">
          <Smartphone className="h-4 w-4" />
          <span>Native mesh runs in the mobile app</span>
        </div>
      </div>

      {/* Live Browser & Network Readings */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 py-4 border-b border-neutral-200 dark:border-neutral-800/90 text-sm">
        <div>
          <div className="text-xs text-neutral-500">Bluetooth runtime</div>
          <div className="mt-1 font-semibold">
            {nativeBridge?.isNativeAndroid()
              ? nativeBridge.isBluetoothEnabled()
                ? 'Native Android (On)'
                : 'Native Android (Off)'
              : hasWebBluetooth
                ? 'Web Bluetooth available'
                : 'Web app (use Android APK for mesh)'}
          </div>
        </div>
        <div>
          <div className="text-xs text-neutral-500">Connection quality</div>
          <div className="mt-1 font-semibold">{net.label}</div>
        </div>
        <div>
          <div className="text-xs text-neutral-500">@cache web search</div>
          <div className="mt-1 font-semibold">
            {net.hasDecentWifi ? 'Enabled on this network' : 'Local SmallLM only'}
          </div>
        </div>
      </div>

      {bondedDevices.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-display font-semibold">Paired Android Bluetooth Devices</h2>
          <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border-t border-b border-neutral-200 dark:border-neutral-800 text-xs">
            {bondedDevices.map((d) => (
              <div key={d.address} className="py-2.5 flex justify-between">
                <span className="font-medium">{d.name}</span>
                <span className="font-mono text-neutral-500">{d.address}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-start">
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-base font-display font-semibold">
            <Bluetooth className="h-5 w-5" style={{ color: accentHex }} />
            <span>Bluetooth Device Picker</span>
          </div>
          <p className="text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
            When supported by your browser (Chrome/Edge on desktop or Android), you can trigger the real system Bluetooth device picker below.
          </p>
          <button
            type="button"
            disabled={scanning}
            onClick={handleRealBluetoothScan}
            className="px-4 py-2.5 rounded-xl text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50"
            style={{ backgroundColor: accentHex }}
          >
            <Bluetooth className="h-4 w-4" />
            <span>{scanning ? 'Opening picker...' : 'Scan Nearby Bluetooth'}</span>
          </button>
          {btDeviceName && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400">
              Selected device: {btDeviceName}
            </p>
          )}
          {btError && (
            <p className="text-xs text-neutral-500 dark:text-neutral-400">{btError}</p>
          )}
        </div>

        <div className="space-y-4">
          <div className="flex items-center gap-2 text-base font-display font-semibold">
            <Wifi className="h-5 w-5" style={{ color: accentHex }} />
            <span>Restricted School Wi-Fi</span>
          </div>
          <p className="text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
            In the Cache app, Discached Mode also routes messages and Cimgr images over local Wi-Fi networks that block video or social sites. Once you reconnect to standard Wi-Fi, queued messages sync automatically to the API.
          </p>
        </div>
      </div>
    </div>
  );
}
