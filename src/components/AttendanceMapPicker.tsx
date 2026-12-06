import React, { useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import { ExternalLink, MapPin } from 'lucide-react';

export interface AttendanceMapPickerProps {
  officeLat: number | null;
  officeLng: number | null;
  officeLabel?: string;
  radiusMeters?: number;
  employeeLat?: number | null;
  employeeLng?: number | null;
  employeeLabel?: string;
  interactive?: boolean;
  showRadiusCircle?: boolean;
  heightClass?: string;
  onSelectOffice?: (lat: number, lng: number) => void;
}

const DEFAULT_INDONESIA_CENTER: google.maps.LatLngLiteral = {
  lat: -6.2088,
  lng: 106.8456,
};

const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

const GeofenceCircleOverlay: React.FC<{
  center: google.maps.LatLngLiteral | null;
  radiusMeters: number;
  visible: boolean;
}> = ({ center, radiusMeters, visible }) => {
  const map = useMap();
  const circleRef = useRef<google.maps.Circle | null>(null);

  useEffect(() => {
    if (!map || !visible || !center || radiusMeters <= 0) {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
      return;
    }

    if (!circleRef.current) {
      circleRef.current = new google.maps.Circle({
        map,
        center,
        radius: radiusMeters,
        strokeColor: '#10b981',
        strokeOpacity: 0.9,
        strokeWeight: 2,
        fillColor: '#10b981',
        fillOpacity: 0.16,
        clickable: false,
      });
    } else {
      circleRef.current.setMap(map);
      circleRef.current.setCenter(center);
      circleRef.current.setRadius(radiusMeters);
    }
  }, [map, center?.lat, center?.lng, radiusMeters, visible]);

  useEffect(() => {
    return () => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
    };
  }, []);

  return null;
};

const MapAutoPan: React.FC<{ target: google.maps.LatLngLiteral | null }> = ({ target }) => {
  const map = useMap();
  const lastTargetRef = useRef<string>('');

  useEffect(() => {
    if (!map || !target) return;
    const key = `${target.lat.toFixed(6)},${target.lng.toFixed(6)}`;
    if (lastTargetRef.current === key) return;
    lastTargetRef.current = key;
    map.panTo(target);
  }, [map, target?.lat, target?.lng]);

  return null;
};

export const AttendanceMapPicker: React.FC<AttendanceMapPickerProps> = ({
  officeLat,
  officeLng,
  officeLabel = 'Lokasi Kantor',
  radiusMeters = 100,
  employeeLat = null,
  employeeLng = null,
  employeeLabel = 'Posisi Anda',
  interactive = false,
  showRadiusCircle = true,
  heightClass = 'h-64 sm:h-72',
  onSelectOffice,
}) => {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const [mapLoadError, setMapLoadError] = useState(false);

  const hasOffice =
    officeLat !== null &&
    officeLng !== null &&
    Number.isFinite(officeLat) &&
    Number.isFinite(officeLng) &&
    (officeLat !== 0 || officeLng !== 0);

  const hasEmployee =
    employeeLat !== null &&
    employeeLng !== null &&
    Number.isFinite(employeeLat) &&
    Number.isFinite(employeeLng) &&
    (employeeLat !== 0 || employeeLng !== 0);

  const officePos: google.maps.LatLngLiteral | null = hasOffice
    ? { lat: officeLat as number, lng: officeLng as number }
    : null;
  const employeePos: google.maps.LatLngLiteral | null = hasEmployee
    ? { lat: employeeLat as number, lng: employeeLng as number }
    : null;

  const initialCenter = officePos || employeePos || DEFAULT_INDONESIA_CENTER;
  const initialZoom = officePos || employeePos ? 16 : 11;
  const panTarget = interactive ? officePos : employeePos || officePos;

  if (!apiKey || mapLoadError) {
    const fallbackCoord = employeePos || officePos;
    return (
      <div
        className={`w-full ${heightClass} rounded-xl border app-surface-muted flex flex-col items-center justify-center p-4 text-center gap-2`}
      >
        <MapPin className="w-7 h-7 text-emerald-500" />
        <div className="text-xs font-semibold text-[var(--text-primary)]">
          {!apiKey
            ? 'Peta interaktif menunggu VITE_GOOGLE_MAPS_API_KEY.'
            : 'Peta Google Maps tidak dapat dimuat saat ini.'}
        </div>
        <p className="text-[11px] text-[var(--text-muted)] max-w-md">
          Koordinat GPS tetap tercatat otomatis dan dapat diverifikasi melalui tautan Google Maps.
        </p>
        {fallbackCoord && (
          <a
            href={`https://www.google.com/maps?q=${fallbackCoord.lat},${fallbackCoord.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-xs font-semibold text-emerald-600 dark:text-emerald-300"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Buka Koordinat di Google Maps</span>
          </a>
        )}
      </div>
    );
  }

  return (
    <div className={`w-full ${heightClass} rounded-xl overflow-hidden border border-[var(--border-hairline)] relative`}>
      <APIProvider
        apiKey={apiKey}
        libraries={['marker']}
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
            if (!interactive || !onSelectOffice || !e.detail.latLng) return;
            onSelectOffice(
              Number(e.detail.latLng.lat.toFixed(6)),
              Number(e.detail.latLng.lng.toFixed(6))
            );
          }}
        >
          <MapAutoPan target={panTarget} />

          {officePos && (
            <>
              <GeofenceCircleOverlay
                center={officePos}
                radiusMeters={radiusMeters}
                visible={showRadiusCircle}
              />
              <AdvancedMarker
                position={officePos}
                draggable={interactive}
                title={officeLabel}
                onDragEnd={(e) => {
                  if (!interactive || !onSelectOffice || !e.latLng) return;
                  onSelectOffice(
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
            </>
          )}

          {employeePos && (
            <AdvancedMarker position={employeePos} title={employeeLabel}>
              <Pin
                background="#0284c7"
                borderColor="#075985"
                glyphColor="#ffffff"
                scale={1.05}
              />
            </AdvancedMarker>
          )}
        </GoogleMap>
      </APIProvider>
    </div>
  );
};
