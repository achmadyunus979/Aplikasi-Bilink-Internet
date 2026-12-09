import { isIP } from 'node:net';

const ALLOWED_EXACT_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'maps.google.com',
  'www.google.com',
  'google.com',
  'maps.google.co.id',
  'www.google.co.id',
]);

function isPrivateOrDisallowedHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  if (!lower || lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.internal')) {
    return true;
  }
  if (isIP(lower) !== 0) {
    return true;
  }
  return false;
}

export function validateGoogleMapsUrl(rawUrl: string): URL | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 1000) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password || parsed.port) return null;

  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrDisallowedHost(host) || !ALLOWED_EXACT_HOSTS.has(host)) {
    return null;
  }

  if (host === 'goo.gl' && !parsed.pathname.startsWith('/maps')) {
    return null;
  }
  if (
    (host === 'www.google.com' || host === 'google.com' || host === 'www.google.co.id') &&
    !parsed.pathname.startsWith('/maps')
  ) {
    return null;
  }

  return parsed;
}

function isValidCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    (lat !== 0 || lng !== 0)
  );
}

export function extractCoordsFromGoogleMapsText(input: string): { lat: number; lng: number } | null {
  const raw = String(input || '');
  if (!raw) return null;

  const tryPair = (latStr: string, lngStr: string): { lat: number; lng: number } | null => {
    const lat = Number(latStr);
    const lng = Number(lngStr);
    if (!isValidCoord(lat, lng)) return null;
    return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
  };

  const protoMatch = raw.match(/!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/);
  if (protoMatch) {
    const res = tryPair(protoMatch[1], protoMatch[2]);
    if (res) return res;
  }

  const atMatch = raw.match(/@(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/);
  if (atMatch) {
    const res = tryPair(atMatch[1], atMatch[2]);
    if (res) return res;
  }

  const searchPathMatch = raw.match(/\/maps\/search\/(-?\d{1,2}(?:\.\d+)?),\+?(-?\d{1,3}(?:\.\d+)?)/i);
  if (searchPathMatch) {
    const res = tryPair(searchPathMatch[1], searchPathMatch[2]);
    if (res) return res;
  }

  const queryMatch = raw.match(
    /(?:[?&](?:q|query|destination|ll|center|sll)=)(-?\d{1,2}(?:\.\d+)?)(?:,|%2C)\s*\+?(-?\d{1,3}(?:\.\d+)?)/i
  );
  if (queryMatch) {
    const res = tryPair(queryMatch[1], queryMatch[2]);
    if (res) return res;
  }

  return null;
}

export async function resolveGoogleMapsShortUrl(
  rawUrl: string
): Promise<{ resolvedUrl: string; lat: number | null; lng: number | null }> {
  let currentUrl = validateGoogleMapsUrl(rawUrl);
  if (!currentUrl) {
    throw new Error('URL harus berupa tautan resmi Google Maps (maps.app.goo.gl atau google.com/maps).');
  }

  const direct = extractCoordsFromGoogleMapsText(currentUrl.toString());
  if (direct) {
    return { resolvedUrl: currentUrl.toString().slice(0, 500), lat: direct.lat, lng: direct.lng };
  }

  const maxHops = 6;
  let finalUrlStr = currentUrl.toString();

  for (let hop = 0; hop < maxHops; hop++) {
    const resp = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NetBillPro/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
    });

    const locationHeader = resp.headers.get('location');
    if (resp.status >= 300 && resp.status < 400 && locationHeader) {
      let nextUrlRaw: string;
      try {
        nextUrlRaw = new URL(locationHeader, currentUrl).toString();
      } catch {
        break;
      }

      const coordsFromLocation = extractCoordsFromGoogleMapsText(nextUrlRaw);
      finalUrlStr = nextUrlRaw;
      if (coordsFromLocation) {
        return {
          resolvedUrl: nextUrlRaw.slice(0, 500),
          lat: coordsFromLocation.lat,
          lng: coordsFromLocation.lng,
        };
      }

      const validatedNext = validateGoogleMapsUrl(nextUrlRaw);
      if (!validatedNext) {
        break;
      }
      currentUrl = validatedNext;
      continue;
    }

    // Final non-redirect response: check URL and small text snippet for canonical/og/meta coords
    const urlCoords = extractCoordsFromGoogleMapsText(finalUrlStr);
    if (urlCoords) {
      return {
        resolvedUrl: finalUrlStr.slice(0, 500),
        lat: urlCoords.lat,
        lng: urlCoords.lng,
      };
    }

    const contentType = resp.headers.get('content-type') || '';
    if (contentType.includes('text/html') || contentType.includes('text/plain')) {
      const text = (await resp.text()).slice(0, 128_000);
      const bodyCoords = extractCoordsFromGoogleMapsText(text);
      if (bodyCoords) {
        return {
          resolvedUrl: finalUrlStr.slice(0, 500),
          lat: bodyCoords.lat,
          lng: bodyCoords.lng,
        };
      }
    }
    break;
  }

  return {
    resolvedUrl: finalUrlStr.slice(0, 500),
    lat: null,
    lng: null,
  };
}
