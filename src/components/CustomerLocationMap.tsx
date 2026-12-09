import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Car,
  ChevronDown,
  ChevronUp,
  Compass,
  ExternalLink,
  Footprints,
  Loader2,
  MapPin,
  Navigation,
  Route as RouteIcon,
} from 'lucide-react';
import {
  buildGoogleMapsDirectionsUrl,
  haversineDistanceMeters,
  isValidCoordPair,
} from '../utils/format.ts';

export interface RouteStepSummary {
  instruction: string;
  distanceText: string;
}

export interface RouteSummaryInfo {
  distanceMeters: number;
  durationMillis: number;
  isFallbackEstimate: boolean;
  steps: RouteStepSummary[];
}

export interface CustomerLocationMapProps {
  mode?: 'picker' | 'route';
  customerLat: number | null | undefined;
  customerLng: number | null | undefined;
  customerName?: string;
  customerAddress?: string;
  mapsUrl?: string;
  heightClass?: string;
  onSelectLocation?: (lat: number, lng: number) => void;
  autoLocateRoute?: boolean;
}

const DEFAULT_INDONESIA_CENTER: google.maps.LatLngLiteral = {
  lat: -6.2088,
  lng: 106.8456,
};

const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

type ComputeRoutesPromise = ReturnType<typeof google.maps.routes.Route.computeRoutes>;

function formatDistanceId(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '-';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDurationId(millis: number): string {
  if (!Number.isFinite(millis) || millis <= 0) return '-';
  const totalMins = Math.max(1, Math.round(millis / 60000));
  if (totalMins < 60) return `${totalMins} menit`;
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hrs} jam ${mins} mnt` : `${hrs} jam`;
}

function isQuotaError(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err || '').toUpperCase();
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('QUOTA') ||
    msg.includes('429')
  );
}

const MapAutoPan: React.FC<{ target: google.maps.LatLngLiteral | null; disabled?: boolean }> = ({
  target,
  disabled = false,
}) => {
  const map = useMap();
  const lastKeyRef = useRef('');

  useEffect(() => {
    if (!map || !target || disabled) return;
    const key = `${target.lat.toFixed(6)},${target.lng.toFixed(6)}`;
    if (lastKeyRef.current === key) return;
    lastKeyRef.current = key;
    map.panTo(target);
  }, [map, target?.lat, target?.lng, disabled]);

  return null;
};

interface RouteOverlayProps {
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  travelMode: 'DRIVING' | 'WALKING';
  onSummary: (summary: RouteSummaryInfo | null) => void;
  onStatusChange: (status: { loading: boolean; error: string }) => void;
}

const RouteOverlay: React.FC<RouteOverlayProps> = ({
  originLat,
  originLng,
  destLat,
  destLng,
  travelMode,
  onSummary,
  onStatusChange,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');

  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const fallbackLineRef = useRef<google.maps.Polyline | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{ key: string; promise: ComputeRoutesPromise } | null>(null);

  const onSummaryRef = useRef(onSummary);
  const onStatusChangeRef = useRef(onStatusChange);
  useEffect(() => {
    onSummaryRef.current = onSummary;
    onStatusChangeRef.current = onStatusChange;
  });

  const clearLines = useCallback(() => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];
    if (fallbackLineRef.current) {
      fallbackLineRef.current.setMap(null);
      fallbackLineRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!map || !routesLib) return;

    const originKey = `${originLat.toFixed(6)},${originLng.toFixed(6)}`;
    const destKey = `${destLat.toFixed(6)},${destLng.toFixed(6)}`;
    const requestKey = `${originKey}->${destKey}:${travelMode}`;

    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      if (fallbackLineRef.current && fallbackLineRef.current.getMap() !== map) {
        fallbackLineRef.current.setMap(map);
      }
      return;
    }

    let cancelled = false;
    const reuseInFlight = inFlightRef.current?.key === requestKey;
    let activePromise: ComputeRoutesPromise;

    if (reuseInFlight && inFlightRef.current) {
      activePromise = inFlightRef.current.promise;
    } else {
      clearLines();
      lastFetchedKeyRef.current = null;
      const request: google.maps.routes.ComputeRoutesRequest = {
        origin: { lat: originLat, lng: originLng },
        destination: { lat: destLat, lng: destLng },
        travelMode,
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport', 'legs'],
      };
      activePromise = routesLib.Route.computeRoutes(request);
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    onStatusChangeRef.current({ loading: true, error: '' });

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;

        const primaryRoute = routes?.[0];
        if (!primaryRoute) {
          throw new Error('Rute jalan tidak ditemukan untuk titik koordinat ini.');
        }

        const newPolylines = primaryRoute.createPolylines();
        newPolylines.forEach((polyline: google.maps.Polyline) => {
          polyline.setOptions({
            strokeColor: travelMode === 'WALKING' ? '#0284c7' : '#059669',
            strokeWeight: 6,
            strokeOpacity: 0.92,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport);
        }

        const steps: RouteStepSummary[] = [];
        const firstLeg = primaryRoute.legs?.[0];
        if (firstLeg && Array.isArray(firstLeg.steps)) {
          for (const st of firstLeg.steps) {
            const instr = String(st.instructions || '').trim();
            if (!instr) continue;
            const distText =
              st.localizedValues?.distance || formatDistanceId(Number(st.distanceMeters) || 0);
            steps.push({ instruction: instr, distanceText: distText });
          }
        }

        onSummaryRef.current({
          distanceMeters: Number(primaryRoute.distanceMeters) || haversineDistanceMeters(originLat, originLng, destLat, destLng),
          durationMillis: Number(primaryRoute.durationMillis) || 0,
          isFallbackEstimate: false,
          steps,
        });
        onStatusChangeRef.current({ loading: false, error: '' });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;

        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }

        // Graceful visual fallback: draw dashed straight line & fit bounds
        clearLines();
        const originPt = { lat: originLat, lng: originLng };
        const destPt = { lat: destLat, lng: destLng };
        const dashedLine = new google.maps.Polyline({
          path: [originPt, destPt],
          geodesic: true,
          strokeColor: '#0284c7',
          strokeOpacity: 0,
          icons: [
            {
              icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.85, scale: 3 },
              offset: '0',
              repeat: '16px',
            },
          ],
          map,
        });
        fallbackLineRef.current = dashedLine;

        const bounds = new google.maps.LatLngBounds();
        bounds.extend(originPt);
        bounds.extend(destPt);
        map.fitBounds(bounds);

        const directMeters = haversineDistanceMeters(originLat, originLng, destLat, destLng);
        const speedMetersPerMin = travelMode === 'WALKING' ? 75 : 500;
        const estMillis = Math.max(60000, Math.round((directMeters / speedMetersPerMin) * 60000));

        onSummaryRef.current({
          distanceMeters: directMeters,
          durationMillis: estMillis,
          isFallbackEstimate: true,
          steps: [],
        });
        onStatusChangeRef.current({
          loading: false,
          error: 'Menampilkan garis arah langsung. Klik "Navigasi Google Maps" untuk panduan belokan lengkap.',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, originLat, originLng, destLat, destLng, travelMode, clearLines]);

  useEffect(() => {
    return () => {
      clearLines();
    };
  }, [clearLines]);

  return null;
};

export const CustomerLocationMap: React.FC<CustomerLocationMapProps> = ({
  mode = 'route',
  customerLat,
  customerLng,
  customerName = 'Lokasi Pelanggan',
  customerAddress = '',
  mapsUrl = '',
  heightClass = 'h-64 sm:h-80',
  onSelectLocation,
  autoLocateRoute = false,
}) => {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const [mapLoadError, setMapLoadError] = useState(false);

  const hasCustomerPin = isValidCoordPair(customerLat, customerLng);
  const customerPos: google.maps.LatLngLiteral | null = hasCustomerPin
    ? { lat: Number(customerLat), lng: Number(customerLng) }
    : null;

  const [techPos, setTechPos] = useState<google.maps.LatLngLiteral | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState('');
  const [travelMode, setTravelMode] = useState<'DRIVING' | 'WALKING'>('DRIVING');
  const [routeSummary, setRouteSummary] = useState<RouteSummaryInfo | null>(null);
  const [routeStatus, setRouteStatus] = useState<{ loading: boolean; error: string }>({
    loading: false,
    error: '',
  });
  const [stepsExpanded, setStepsExpanded] = useState(false);

  const requestMyGps = useCallback(
    (forPicker: boolean) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setGpsError('Perangkat/browser ini tidak mendukung GPS.');
        return;
      }
      setGpsLoading(true);
      setGpsError('');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          setGpsLoading(false);
          if (forPicker) {
            onSelectLocation?.(lat, lng);
          } else {
            setTechPos({ lat, lng });
          }
        },
        (err) => {
          setGpsLoading(false);
          if (err.code === err.PERMISSION_DENIED) {
            setGpsError('Izin akses lokasi GPS ditolak. Aktifkan izin lokasi di browser/HP Anda.');
          } else if (err.code === err.TIMEOUT) {
            setGpsError('Waktu pencarian GPS habis. Coba lagi di area terbuka.');
          } else {
            setGpsError('Gagal membaca lokasi GPS saat ini.');
          }
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 }
      );
    },
    [onSelectLocation]
  );

  useEffect(() => {
    if (mode === 'route' && autoLocateRoute && hasCustomerPin && !techPos) {
      requestMyGps(false);
    }
  }, [mode, autoLocateRoute, hasCustomerPin, techPos, requestMyGps]);

  const handleSummary = useCallback((summary: RouteSummaryInfo | null) => {
    setRouteSummary(summary);
  }, []);

  const handleStatusChange = useCallback((status: { loading: boolean; error: string }) => {
    setRouteStatus(status);
  }, []);

  const externalDirectionsUrl = buildGoogleMapsDirectionsUrl({
    lat: customerPos?.lat ?? null,
    lng: customerPos?.lng ?? null,
    mapsUrl,
    address: customerAddress,
  });

  const externalDirectionsWithOrigin =
    externalDirectionsUrl && techPos && externalDirectionsUrl.includes('/maps/dir/')
      ? `${externalDirectionsUrl}&origin=${techPos.lat},${techPos.lng}&travelmode=${travelMode === 'WALKING' ? 'walking' : 'driving'}`
      : externalDirectionsUrl;

  const initialCenter = customerPos || techPos || DEFAULT_INDONESIA_CENTER;
  const initialZoom = customerPos ? 16 : 11;

  return (
    <div className="space-y-3">
      {/* Control bar */}
      {mode === 'picker' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-[var(--text-muted)]">
            Klik di peta atau geser pin hijau untuk menentukan titik rumah pelanggan.
          </div>
          <button
            type="button"
            onClick={() => requestMyGps(true)}
            disabled={gpsLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-500/20 cursor-pointer disabled:opacity-60"
          >
            {gpsLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Compass className="w-3.5 h-3.5" />
            )}
            <span>{gpsLoading ? 'Mencari GPS...' : 'Gunakan GPS Sekarang'}</span>
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {hasCustomerPin && (
              <button
                type="button"
                onClick={() => requestMyGps(false)}
                disabled={gpsLoading}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {gpsLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RouteIcon className="w-3.5 h-3.5" />
                )}
                <span>
                  {gpsLoading
                    ? 'Melacak Posisi...'
                    : techPos
                    ? 'Perbarui Rute GPS Saya'
                    : 'Tampilkan Rute dari GPS Saya'}
                </span>
              </button>
            )}

            {techPos && hasCustomerPin && (
              <div className="inline-flex items-center rounded-lg border app-surface-muted p-0.5">
                <button
                  type="button"
                  onClick={() => setTravelMode('DRIVING')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                    travelMode === 'DRIVING'
                      ? 'bg-emerald-600 text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Car className="w-3 h-3" />
                  <span>Berkendara</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTravelMode('WALKING')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                    travelMode === 'WALKING'
                      ? 'bg-sky-600 text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Footprints className="w-3 h-3" />
                  <span>Jalan Kaki</span>
                </button>
              </div>
            )}
          </div>

          {externalDirectionsWithOrigin && (
            <a
              href={externalDirectionsWithOrigin}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>Buka Rute di Google Maps</span>
              <ExternalLink className="w-3 h-3 opacity-80" />
            </a>
          )}
        </div>
      )}

      {gpsError && (
        <div className="px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 text-xs">
          {gpsError}
        </div>
      )}

      {/* Map Container */}
      {!apiKey || mapLoadError ? (
        <div
          className={`w-full ${heightClass} rounded-xl border app-surface-muted flex flex-col items-center justify-center p-5 text-center gap-2.5`}
        >
          <MapPin className="w-7 h-7 text-emerald-500" />
          <div className="text-xs font-semibold text-[var(--text-primary)]">
            {!apiKey
              ? customerPos
                ? 'Titik Lokasi Pelanggan Siap Dinavigasi'
                : mode === 'picker'
                ? 'Gunakan GPS Sekarang atau tempel link Google Maps'
                : 'Navigasi via Aplikasi Google Maps Tersedia'
              : 'Peta interaktif Google Maps tidak dapat dimuat saat ini.'}
          </div>
          {customerPos && (
            <div className="text-[11px] font-mono text-[var(--text-muted)]">
              Koordinat: {customerPos.lat.toFixed(6)}, {customerPos.lng.toFixed(6)}
            </div>
          )}
          {externalDirectionsWithOrigin && (
            <a
              href={externalDirectionsWithOrigin}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>Buka Navigasi di Google Maps</span>
            </a>
          )}
        </div>
      ) : !hasCustomerPin && mode === 'route' ? (
        <div
          className={`w-full ${heightClass} rounded-xl border app-surface-muted flex flex-col items-center justify-center p-5 text-center gap-2.5`}
        >
          <MapPin className="w-7 h-7 text-amber-500" />
          <div className="text-xs font-semibold text-[var(--text-primary)]">
            Titik koordinat peta belum tersimpan untuk pelanggan ini.
          </div>
          <p className="text-[11px] text-[var(--text-muted)] max-w-md">
            Admin dapat mengisi link atau memilih titik Google Maps pada data pelanggan.
            {customerAddress ? ' Anda tetap bisa membuka pencarian rute berdasarkan alamat.' : ''}
          </p>
          {externalDirectionsWithOrigin && (
            <a
              href={externalDirectionsWithOrigin}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>Cari Alamat di Google Maps</span>
            </a>
          )}
        </div>
      ) : (
        <div
          className={`w-full ${heightClass} rounded-xl overflow-hidden border border-[var(--border-hairline)] relative`}
        >
          <APIProvider
            apiKey={apiKey}
            libraries={['marker', 'routes']}
            language="id"
            region="ID"
            onError={() => setMapLoadError(true)}
          >
            <GoogleMap
              mapId="DEMO_MAP_ID"
              internalUsageAttributionIds={ATTRIBUTION_IDS}
              defaultCenter={initialCenter}
              defaultZoom={initialZoom}
              gestureHandling="greedy"
              streetViewControl={false}
              mapTypeControl={false}
              fullscreenControl={true}
              style={{ width: '100%', height: '100%' }}
              onClick={(e) => {
                if (mode !== 'picker' || !onSelectLocation || !e.detail.latLng) return;
                onSelectLocation(
                  Number(e.detail.latLng.lat.toFixed(6)),
                  Number(e.detail.latLng.lng.toFixed(6))
                );
              }}
            >
              <MapAutoPan
                target={customerPos}
                disabled={Boolean(mode === 'route' && techPos && customerPos)}
              />

              {customerPos && (
                <AdvancedMarker
                  position={customerPos}
                  draggable={mode === 'picker'}
                  title={customerName}
                  onDragEnd={(e) => {
                    if (mode !== 'picker' || !onSelectLocation || !e.latLng) return;
                    onSelectLocation(
                      Number(e.latLng.lat().toFixed(6)),
                      Number(e.latLng.lng().toFixed(6))
                    );
                  }}
                >
                  <Pin
                    background="#059669"
                    borderColor="#065f46"
                    glyphColor="#ffffff"
                    scale={1.15}
                  />
                </AdvancedMarker>
              )}

              {mode === 'route' && techPos && (
                <AdvancedMarker position={techPos} title="Posisi Anda (Teknisi)">
                  <Pin
                    background="#0284c7"
                    borderColor="#075985"
                    glyphColor="#ffffff"
                    scale={1.05}
                  />
                </AdvancedMarker>
              )}

              {mode === 'route' && techPos && customerPos && (
                <RouteOverlay
                  originLat={techPos.lat}
                  originLng={techPos.lng}
                  destLat={customerPos.lat}
                  destLng={customerPos.lng}
                  travelMode={travelMode}
                  onSummary={handleSummary}
                  onStatusChange={handleStatusChange}
                />
              )}
            </GoogleMap>
          </APIProvider>
        </div>
      )}

      {/* Route metrics & steps */}
      {mode === 'route' && (routeStatus.loading || routeSummary || routeStatus.error) && (
        <div className="rounded-xl border app-surface-muted p-3.5 space-y-2.5 text-xs">
          {routeStatus.loading ? (
            <div className="flex items-center gap-2 text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
              <span>Menghitung rute tercepat ke lokasi pelanggan...</span>
            </div>
          ) : (
            routeSummary && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4">
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {routeSummary.isFallbackEstimate ? 'Jarak Garis Lurus' : 'Jarak Tempuh'}
                    </div>
                    <div className="text-base font-bold font-mono text-emerald-600 dark:text-emerald-400">
                      {formatDistanceId(routeSummary.distanceMeters)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Estimasi Waktu</div>
                    <div className="text-base font-bold font-mono text-sky-600 dark:text-sky-400">
                      ~{formatDurationId(routeSummary.durationMillis)}
                    </div>
                  </div>
                </div>

                {routeSummary.steps.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setStepsExpanded((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border app-surface text-[11px] font-semibold cursor-pointer"
                  >
                    <span>Panduan Belokan ({routeSummary.steps.length})</span>
                    {stepsExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>
            )
          )}

          {routeStatus.error && (
            <div className="text-[11px] text-amber-600 dark:text-amber-300">
              {routeStatus.error}
            </div>
          )}

          {stepsExpanded && routeSummary && routeSummary.steps.length > 0 && (
            <ol className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5 max-h-52 overflow-y-auto pr-1">
              {routeSummary.steps.map((st, idx) => (
                <li
                  key={idx}
                  className="flex items-start justify-between gap-3 text-[11px] py-1 border-b border-[var(--border-hairline)] last:border-b-0"
                >
                  <span className="text-[var(--text-primary)] leading-snug">
                    <span className="font-mono font-bold text-emerald-500 mr-1.5">{idx + 1}.</span>
                    {st.instruction}
                  </span>
                  <span className="font-mono text-[var(--text-muted)] whitespace-nowrap shrink-0">
                    {st.distanceText}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
};
