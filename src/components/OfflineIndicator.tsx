import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-[calc(env(safe-area-inset-top,0px)+58px)] lg:top-4 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-full bg-amber-600 text-white text-xs font-medium flex items-center gap-2 shadow-lg whitespace-nowrap"
    >
      <WifiOff className="h-3.5 w-3.5" />
      <span>Offline — Cached shell & local SmallLM available</span>
    </div>
  );
}
