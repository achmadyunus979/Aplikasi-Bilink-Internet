import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Wifi,
} from 'lucide-react';
import { getPublicLocationByIdFromFirestore } from '../services/firestoreService.ts';
import {
  buildGoogleMapsDirectionsUrl,
  isValidCoordPair,
  normalizeWaNumber,
} from '../utils/format.ts';
import { CustomerLocationMap } from './CustomerLocationMap.tsx';
import type { PublicLocationData } from '../types.ts';

interface PublicLocationViewProps {
  locationId: string;
}

export const PublicLocationView: React.FC<PublicLocationViewProps> = ({ locationId }) => {
  const [data, setData] = useState<PublicLocationData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copiedCoord, setCopiedCoord] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');

    const load = async () => {
      try {
        const result = await getPublicLocationByIdFromFirestore(locationId);
        if (!result) {
          throw new Error(
            'Tautan lokasi pelanggan tidak ditemukan. Minta Admin membagikan ulang tautan lokasi dari menu Pelanggan.'
          );
        }
        if (active) setData(result);
      } catch (err) {
        if (active) setError((err as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [locationId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] flex items-center justify-center p-6">
        <div className="w-full max-w-2xl rounded-xl border app-surface p-8 space-y-4 animate-pulse">
          <div className="h-6 w-52 rounded bg-slate-300/30" />
          <div className="h-4 w-full rounded bg-slate-300/20" />
          <div className="h-64 w-full rounded bg-slate-300/20" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border app-surface p-8 text-center space-y-4">
          <MapPin className="w-10 h-10 text-amber-500 mx-auto" />
          <h1 className="text-lg font-bold">Lokasi Pelanggan Tidak Ditemukan</h1>
          <p className="text-sm text-[var(--text-muted)]">
            {error || 'Periksa kembali tautan lokasi yang dikirimkan kepada Anda.'}
          </p>
        </div>
      </div>
    );
  }

  const custWa = normalizeWaNumber(data.noWa);
  const csWa = normalizeWaNumber(data.ispKontak);
  const hasCoords = isValidCoordPair(data.lat, data.lng);
  const directionsUrl = buildGoogleMapsDirectionsUrl({
    lat: data.lat,
    lng: data.lng,
    mapsUrl: data.mapsUrl,
    address: data.alamat,
  });

  const handleCopyCoord = async () => {
    if (!hasCoords) return;
    try {
      await navigator.clipboard.writeText(`${data.lat}, ${data.lng}`);
      setCopiedCoord(true);
      window.setTimeout(() => setCopiedCoord(false), 2000);
    } catch {
      // ignore clipboard errors on restricted browsers
    }
  };

  const custWaGreeting = `Halo Bapak/Ibu ${data.namaPelanggan}, kami dari tim teknisi ${data.ispNama} sedang menuju lokasi untuk penanganan layanan internet (${data.idPelanggan}).`;
  const custWaHref = custWa
    ? `https://wa.me/${custWa}?text=${encodeURIComponent(custWaGreeting)}`
    : '';

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] py-6 sm:py-8 px-4 sm:px-6">
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-[var(--text-muted)]">Kartu Lokasi &amp; Rute Teknisi</span>
          {directionsUrl && (
            <a
              href={directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>Navigasi Google Maps</span>
            </a>
          )}
        </div>

        <div className="rounded-xl border app-surface overflow-hidden">
          {/* ISP & Status Header */}
          <div className="p-5 sm:p-6 border-b border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-600 flex items-center justify-center shrink-0">
                <Wifi className="w-5 h-5 text-white" />
              </div>
              <div>
                <h1 className="text-lg font-bold tracking-tight">{data.ispNama}</h1>
                <p className="text-xs text-[var(--text-muted)]">Penanganan &amp; Kunjungan Teknisi</p>
              </div>
            </div>

            <div className="text-left sm:text-right">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold border ${
                  data.statusLayanan === 'Aktif'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : data.statusLayanan === 'Isolir'
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                    : 'border-red-500/30 bg-red-500/10 text-red-500'
                }`}
              >
                Status: {data.statusLayanan}
              </span>
              <div className="text-xs font-mono text-[var(--text-muted)] mt-1">
                ID: {data.idPelanggan}
              </div>
            </div>
          </div>

          {/* Customer Details */}
          <div className="p-5 sm:p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">
                  Data Pelanggan
                </div>
                <div className="text-base font-bold">{data.namaPelanggan}</div>
                <div className="text-xs text-[var(--text-secondary)]">
                  Paket: <span className="font-semibold">{data.paketInternet}</span>
                </div>
                <div className="text-xs text-[var(--text-secondary)] leading-relaxed pt-0.5">
                  {data.alamat || 'Alamat belum dilengkapi'}
                </div>
              </div>

              <div className="space-y-2 sm:text-right">
                <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">
                  Kontak &amp; Koordinat
                </div>
                {custWa && (
                  <div className="text-xs font-mono font-semibold text-[var(--text-primary)]">
                    +{custWa}
                  </div>
                )}
                {hasCoords && (
                  <div className="flex flex-wrap sm:justify-end items-center gap-2">
                    <span className="text-[11px] font-mono text-[var(--text-muted)]">
                      {data.lat?.toFixed(6)}, {data.lng?.toFixed(6)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyCoord()}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border app-surface-muted text-[11px] font-medium hover:opacity-80 cursor-pointer"
                    >
                      {copiedCoord ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-500" />
                          <span>Tersalin</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Salin</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                {custWa && (
                  <div className="flex flex-wrap sm:justify-end gap-2 pt-1">
                    <a
                      href={custWaHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Chat Pelanggan</span>
                    </a>
                    <a
                      href={`tel:+${custWa}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-80"
                    >
                      <Phone className="w-3.5 h-3.5 text-sky-500" />
                      <span>Telepon</span>
                    </a>
                  </div>
                )}
              </div>
            </div>

            {/* Interactive Google Map + In-App Live Route */}
            <div className="pt-4 border-t border-[var(--border-hairline)]">
              <CustomerLocationMap
                mode="route"
                customerLat={data.lat}
                customerLng={data.lng}
                customerName={data.namaPelanggan}
                customerAddress={data.alamat}
                mapsUrl={data.mapsUrl}
                heightClass="h-72 sm:h-96"
              />
            </div>

            {csWa && (
              <div className="pt-3 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                <span>
                  Koordinasi Admin / CS {data.ispNama}:{' '}
                  <span className="font-mono">+{csWa}</span>
                </span>
                <a
                  href={`https://wa.me/${csWa}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-600 dark:text-emerald-400 font-semibold hover:underline"
                >
                  Hubungi Admin
                </a>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
