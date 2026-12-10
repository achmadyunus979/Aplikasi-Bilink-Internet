import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Wifi, WifiOff } from 'lucide-react';

export type NetworkAccessStatus = 'checking' | 'online' | 'offline';

async function probeServerConnectivity(timeoutMs = 6000): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(`/api/ai/status?_ping=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export function useOnlineStatus(): boolean {
  const { status } = useNetworkAccess();
  return status === 'online';
}

export function useNetworkAccess(): {
  status: NetworkAccessStatus;
  retrying: boolean;
  lastError: string;
  retryNow: () => Promise<void>;
} {
  const [status, setStatus] = useState<NetworkAccessStatus>(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'offline';
    }
    return 'checking';
  });
  const [retrying, setRetrying] = useState(false);
  const [lastError, setLastError] = useState('');
  const consecutiveFailuresRef = useRef(0);
  const statusRef = useRef<NetworkAccessStatus>(status);
  statusRef.current = status;

  const runProbe = useCallback(async (strictSingleFail: boolean) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      consecutiveFailuresRef.current = 0;
      setStatus('offline');
      setLastError('Data seluler atau Wi-Fi sedang tidak aktif.');
      return;
    }

    const reachable = await probeServerConnectivity();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      consecutiveFailuresRef.current = 0;
      setStatus('offline');
      setLastError('Data seluler atau Wi-Fi sedang tidak aktif.');
      return;
    }

    if (reachable) {
      consecutiveFailuresRef.current = 0;
      setLastError('');
      setStatus('online');
      return;
    }

    consecutiveFailuresRef.current += 1;
    if (strictSingleFail || consecutiveFailuresRef.current >= 2) {
      setStatus('offline');
      setLastError('Tidak dapat terhubung ke internet atau server. Pastikan Data Seluler / Wi-Fi aktif.');
    }
  }, []);

  const retryNow = useCallback(async () => {
    setRetrying(true);
    setLastError('');
    try {
      await runProbe(true);
    } finally {
      setRetrying(false);
    }
  }, [runProbe]);

  useEffect(() => {
    void runProbe(true);

    const handleOffline = () => {
      consecutiveFailuresRef.current = 0;
      setLastError('Data seluler atau Wi-Fi sedang tidak aktif.');
      setStatus('offline');
    };

    const handleOnline = () => {
      if (statusRef.current === 'offline') {
        setStatus('checking');
      }
      void runProbe(true);
    };

    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        handleOffline();
        return;
      }
      void runProbe(statusRef.current !== 'online');
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    const interval = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        handleOffline();
        return;
      }
      void runProbe(statusRef.current !== 'online');
    }, 15_000);

    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.clearInterval(interval);
    };
  }, [runProbe]);

  return { status, retrying, lastError, retryNow };
}

interface OnlineRequiredGateProps {
  status: Exclude<NetworkAccessStatus, 'online'>;
  retrying: boolean;
  lastError: string;
  onRetry: () => Promise<void>;
}

export const OnlineRequiredGate: React.FC<OnlineRequiredGateProps> = ({
  status,
  retrying,
  lastError,
  onRetry,
}) => {
  if (status === 'checking') {
    return (
      <div className="min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="w-12 h-12 rounded-2xl bg-emerald-600 flex items-center justify-center text-white shadow-lg">
            <Wifi className="w-6 h-6" />
          </div>
          <div className="text-base font-bold tracking-tight">NetBill Pro</div>
          <div className="text-xs text-[var(--text-muted)]">
            Memeriksa koneksi internet...
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md rounded-2xl border app-surface p-6 sm:p-8 space-y-5 shadow-xl">
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center">
            <WifiOff className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold tracking-tight">Koneksi Internet Diperlukan</h1>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
            Aplikasi ini berjalan <span className="font-semibold text-[var(--text-primary)]">full online</span>.
            Data seluler atau Wi-Fi Anda sedang mati atau tidak tersambung ke internet, sehingga
            akses masuk aplikasi dikunci.
          </p>
        </div>

        <div className="rounded-xl border border-[var(--border-hairline)] app-surface-muted p-4 space-y-2 text-xs text-[var(--text-secondary)]">
          <div className="font-semibold text-[var(--text-primary)]">
            Langkah untuk melanjutkan:
          </div>
          <div>1. Nyalakan Data Seluler atau hubungkan ke jaringan Wi-Fi yang aktif.</div>
          <div>2. Pastikan sinyal internet tersedia, lalu tekan tombol di bawah.</div>
        </div>

        {lastError && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-300 text-center"
          >
            {lastError}
          </div>
        )}

        <button
          type="button"
          disabled={retrying}
          onClick={() => void onRetry()}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${retrying ? 'animate-spin' : ''}`} />
          <span>{retrying ? 'Memeriksa Koneksi...' : 'Coba Sambungkan Lagi'}</span>
        </button>
      </div>
    </div>
  );
};

export const OfflineIndicator: React.FC = () => {
  return null;
};
