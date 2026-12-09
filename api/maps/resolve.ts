import {
  parseJsonBody,
  sendJson,
  verifyVercelFirebaseRequest,
  type VercelReq,
  type VercelRes,
} from '../_lib/vercelAuth.js';
import { resolveGoogleMapsShortUrl, validateGoogleMapsUrl } from '../_lib/mapsResolve.js';

export default async function handler(req: VercelReq, res: VercelRes): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const authorized = await verifyVercelFirebaseRequest(req);
  if (!authorized) {
    sendJson(res, 401, { error: 'Sesi berakhir. Silakan login kembali.' });
    return;
  }

  const body = await parseJsonBody<{ url?: string }>(req);
  const rawUrl = String(body.url || '').trim();
  if (!validateGoogleMapsUrl(rawUrl)) {
    sendJson(res, 400, {
      error: 'URL harus berupa tautan resmi Google Maps (maps.app.goo.gl atau google.com/maps).',
    });
    return;
  }

  try {
    const result = await resolveGoogleMapsShortUrl(rawUrl);
    sendJson(res, 200, result);
  } catch {
    sendJson(res, 502, {
      error: 'Gagal membaca koordinat dari link Google Maps pendek. Anda tetap bisa menempel link atau memilih titik di peta.',
    });
  }
}
