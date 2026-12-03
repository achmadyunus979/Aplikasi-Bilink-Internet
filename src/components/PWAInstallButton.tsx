import React, { useState } from 'react';
import { Download, ExternalLink, Monitor, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  compact?: boolean;
  showAlwaysInSettings?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  showAlwaysInSettings = false,
}) => {
  const { isInstallable, isInstalled, isIOS, isInIframe, platform, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled && !showAlwaysInSettings) {
    return null;
  }

  if (isInstalled && showAlwaysInSettings) {
    return (
      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
        <Smartphone className="w-3.5 h-3.5" />
        <span>Aplikasi Sudah Terinstal (Mode Standalone)</span>
      </div>
    );
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
      return;
    }
    setShowGuide(true);
  };

  const buttonLabel = isInstallable
    ? compact
      ? 'Instal App'
      : 'Instal Aplikasi Sekarang'
    : isIOS
      ? compact
        ? 'Instal App'
        : 'Instal di iPhone / iPad'
      : compact
        ? 'Instal App'
        : 'Instal Aplikasi';

  const currentUrl = typeof window !== 'undefined' ? window.location.href : '/';

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        title="Instal aplikasi langsung ke Android, Windows/Desktop, atau iPhone"
        className={
          compact
            ? 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 whitespace-nowrap shrink-0 cursor-pointer'
            : 'inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm whitespace-nowrap shrink-0 cursor-pointer'
        }
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{buttonLabel}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-xl border app-surface p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">Instal Aplikasi ke Perangkat Anda</h3>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  Mendukung instalasi langsung di Android, desktop Windows/macOS, dan layar utama iPhone/iPad.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Tutup panduan instalasi"
                className="p-1.5 rounded-lg border app-surface-muted text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="p-3.5 rounded-lg border border-emerald-500/45 bg-emerald-500/10 space-y-2.5 text-xs">
                <div className="font-semibold text-emerald-600 dark:text-emerald-300">
                  Aplikasi sedang dibuka di dalam frame preview
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                  Browser memblokir instalasi otomatis di dalam frame preview. Buka di tab browser penuh lalu klik <strong>Instal App</strong> untuk langsung memasang ke Android atau Windows.
                </p>
                <a
                  href={currentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Buka di Tab Penuh untuk Instal</span>
                </a>
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div
                className={`p-3 rounded-lg border space-y-1.5 ${
                  platform === 'android'
                    ? 'border-emerald-500/45 bg-emerald-500/10'
                    : 'app-surface-muted'
                }`}
              >
                <div className="font-bold flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Android (Google Chrome / Edge)</span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[var(--text-secondary)]">
                  <li>Buka di tab <strong>Chrome</strong> penuh (link Vercel / tab penuh), lalu klik <strong>Instal App</strong> untuk popup instal otomatis.</li>
                  <li>Atau ketuk ikon menu <strong>⋮</strong> &rarr; <strong>Instal aplikasi</strong>.</li>
                </ol>
              </div>

              <div
                className={`p-3 rounded-lg border space-y-1.5 ${
                  platform === 'windows'
                    ? 'border-emerald-500/45 bg-emerald-500/10'
                    : 'app-surface-muted'
                }`}
              >
                <div className="font-bold flex items-center gap-1.5">
                  <Monitor className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Windows / Desktop (Edge / Chrome)</span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[var(--text-secondary)]">
                  <li>Buka di tab penuh <strong>Edge</strong> atau <strong>Chrome</strong>, klik <strong>Instal App</strong> untuk dialog instal langsung.</li>
                  <li>Atau klik ikon <strong>Instal (layar +)</strong> di ujung kanan address bar browser.</li>
                </ol>
              </div>

              <div
                className={`p-3 rounded-lg border space-y-1.5 ${
                  platform === 'ios'
                    ? 'border-emerald-500/45 bg-emerald-500/10'
                    : 'app-surface-muted'
                }`}
              >
                <div className="font-bold flex items-center gap-1.5">
                  <Share className="w-3.5 h-3.5 text-emerald-500" />
                  <span>iPhone / iPad (Safari iOS)</span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[var(--text-secondary)]">
                  <li>Sistem iOS tidak mengizinkan instalasi otomatis dari tombol web. Buka link aplikasi di <strong>Safari</strong>.</li>
                  <li>Ketuk tombol <strong>Bagikan (Share)</strong> &rarr; <strong>Tambah ke Layar Utama (Add to Home Screen)</strong> &rarr; <strong>Tambah</strong>.</li>
                </ol>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-85 cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      )}
    </>
  );
};
