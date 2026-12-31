import type { BankAccount, Pelanggan, Pembayaran, SettingsMap } from '../types.ts';

export function formatRupiah(amount: number | string | undefined | null): string {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(num);
}

export function normalizeWaNumber(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('62')) return digits;
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('8')) return '62' + digits;
  return digits;
}

export function formatBulanLabel(ym: string): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
  const [year, month] = ym.split('-').map(Number);
  const date = new Date(year, month - 1, 1);
  return new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
  }).format(date);
}

export function addMonthsToYm(ym: string, offset: number): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
  const [year, month] = ym.split('-').map(Number);
  const date = new Date(year, month - 1 + offset, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function getMonthRange(startYm: string, count: number): string[] {
  const safeCount = Math.min(12, Math.max(1, Math.round(count) || 1));
  if (!/^\d{4}-\d{2}$/.test(startYm)) return [startYm];
  const result: string[] = [];
  for (let i = 0; i < safeCount; i++) {
    result.push(addMonthsToYm(startYm, i));
  }
  return result;
}

export function formatMultiBulanLabel(months: string[]): string {
  if (months.length === 0) return '-';
  if (months.length === 1) return formatBulanLabel(months[0]);
  return `${formatBulanLabel(months[0])} – ${formatBulanLabel(months[months.length - 1])} (${months.length} bulan)`;
}

export function formatShortDateId(isoDate: string | undefined): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '';
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function getInstallMonth(tanggalPemasangan: string | undefined): string | null {
  if (!tanggalPemasangan) return null;
  const clean = tanggalPemasangan.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  return clean.slice(0, 7);
}

export function isMonthBeforeInstall(
  ym: string,
  tanggalPemasangan: string | undefined
): boolean {
  if (!/^\d{4}-\d{2}$/.test(ym)) return false;
  const installMonth = getInstallMonth(tanggalPemasangan);
  if (!installMonth) return false;
  return ym < installMonth;
}

export function getEarliestTransactionMonth(
  transactions: Pick<Pembayaran, 'Bulan_Tagihan'>[]
): string | null {
  let earliest: string | null = null;
  for (const t of transactions) {
    const ym = String(t.Bulan_Tagihan || '').trim();
    if (!/^\d{4}-\d{2}$/.test(ym)) continue;
    if (!earliest || ym < earliest) earliest = ym;
  }
  return earliest;
}

export function isCustomerBillableInMonth(
  customer: Pick<Pelanggan, 'Tanggal_Pemasangan'>,
  ym: string,
  earliestTxMonth: string | null,
  currentRealMonth: string = getCurrentMonth()
): boolean {
  if (!/^\d{4}-\d{2}$/.test(ym)) return true;
  const installMonth = getInstallMonth(customer.Tanggal_Pemasangan);
  if (installMonth) {
    return ym >= installMonth;
  }
  if (ym < currentRealMonth && (!earliestTxMonth || ym < earliestTxMonth)) {
    return false;
  }
  return true;
}

export function getCurrentMonth(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getTodayDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getMonthStartDate(ym: string): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return `${getCurrentMonth()}-01`;
  return `${ym}-01`;
}

export function getMonthEndDate(ym: string): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) {
    const cur = getCurrentMonth();
    const [cy, cm] = cur.split('-').map(Number);
    const last = new Date(cy, cm, 0).getDate();
    return `${cur}-${String(last).padStart(2, '0')}`;
  }
  const [year, month] = ym.split('-').map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  return `${ym}-${String(lastDay).padStart(2, '0')}`;
}

export function getMonthsBetweenDates(startDate: string, endDate: string, maxMonths = 12): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return [];
  }
  const startYm = startDate.slice(0, 7);
  const endYm = endDate.slice(0, 7);
  const [fromYm, toYm] = startYm <= endYm ? [startYm, endYm] : [endYm, startYm];
  const [sy, sm] = fromYm.split('-').map(Number);
  const [ey, em] = toYm.split('-').map(Number);
  const totalDiff = (ey - sy) * 12 + (em - sm) + 1;
  const count = Math.min(maxMonths, Math.max(1, totalDiff));
  return getMonthRange(fromYm, count);
}

export function clampDateRangeToMonths(
  startDate: string,
  endDate: string,
  targetMonths: string[]
): { startDate: string; endDate: string } {
  const validMonths = targetMonths.filter((m) => /^\d{4}-\d{2}$/.test(m)).sort();
  if (validMonths.length === 0) return { startDate, endDate };

  const minBound = getMonthStartDate(validMonths[0]);
  const maxBound = getMonthEndDate(validMonths[validMonths.length - 1]);

  let nextStart = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : minBound;
  let nextEnd = /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : maxBound;

  if (nextStart < minBound) nextStart = minBound;
  if (nextEnd > maxBound) nextEnd = maxBound;
  if (nextStart > nextEnd) {
    nextStart = minBound;
    nextEnd = maxBound;
  }

  return { startDate: nextStart, endDate: nextEnd };
}

export function formatMasaAktif(jatuhTempoDay: number | undefined, targetYm: string): string {
  const ym = /^\d{4}-\d{2}$/.test(targetYm) ? targetYm : getCurrentMonth();
  const [year, month] = ym.split('-').map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  const safeDay = Math.min(lastDay, Math.max(1, Math.round(Number(jatuhTempoDay) || 10)));
  const date = new Date(year, month - 1, safeDay);
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

function isContiguousMonthList(months: string[]): boolean {
  if (months.length <= 1) return true;
  for (let i = 1; i < months.length; i++) {
    if (addMonthsToYm(months[i - 1], 1) !== months[i]) return false;
  }
  return true;
}

function formatMonthOnlyId(ym: string): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
  const [year, month] = ym.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { month: 'long' }).format(new Date(year, month - 1, 1));
}

export function formatInvoicePeriodLabel(
  months: string[],
  _startDate?: string,
  _endDate?: string,
  fallbackBulan?: string
): string {
  const validMonths = Array.from(
    new Set(months.filter((m) => /^\d{4}-\d{2}$/.test(m)))
  ).sort();

  if (validMonths.length > 1) {
    const first = validMonths[0];
    const last = validMonths[validMonths.length - 1];
    const sameYear = first.slice(0, 4) === last.slice(0, 4);

    if (isContiguousMonthList(validMonths)) {
      if (sameYear) {
        return `${formatMonthOnlyId(first)} - ${formatMonthOnlyId(last)} ${last.slice(0, 4)}`;
      }
      return `${formatBulanLabel(first)} - ${formatBulanLabel(last)}`;
    }

    if (sameYear) {
      return `${validMonths.map(formatMonthOnlyId).join(', ')} ${last.slice(0, 4)}`;
    }
    return validMonths.map((m) => formatBulanLabel(m)).join(', ');
  }

  const singleMonth = validMonths[0] || fallbackBulan || getCurrentMonth();
  return formatBulanLabel(singleMonth);
}

export function parseBankList(jsonStr: string | undefined): BankAccount[] {
  if (!jsonStr) return [];
  try {
    const parsed = JSON.parse(jsonStr);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const SHORT_CODE_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

function sanitizeIdPart(val: string, maxLen = 64): string {
  return String(val || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, maxLen);
}

function mix64Hash(input: string, seed: bigint): bigint {
  let h = seed & 0xffffffffffffffffn;
  for (let i = 0; i < input.length; i++) {
    h ^= BigInt(input.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
    h ^= h >> 30n;
    h = (h * 0xbf58476d1ce4e5b9n) & 0xffffffffffffffffn;
    h ^= h >> 27n;
  }
  h = (h * 0x94d049bb133111ebn) & 0xffffffffffffffffn;
  h ^= h >> 31n;
  return h;
}

export function buildShortInvoiceCode(
  workspaceUid: string,
  pelangganId: string,
  bulan: string
): string {
  const normalizedKey = `${String(workspaceUid || '').trim()}|${sanitizeIdPart(pelangganId, 64)}|${String(bulan || '').trim()}`;
  const h1 = mix64Hash(normalizedKey, 0xcbf29ce484222325n);
  const h2 = mix64Hash(`${normalizedKey}#n1`, 0x9e3779b97f4a7c15n);
  const modulus = 62n ** 10n;
  let combined = ((h1 ^ (h2 << 13n) ^ (h2 >> 19n)) & 0xffffffffffffffffn) % modulus;
  let out = '';
  for (let i = 0; i < 10; i++) {
    out = SHORT_CODE_ALPHABET[Number(combined % 62n)] + out;
    combined /= 62n;
  }
  return out;
}

export function buildPublicInvoiceUrl(
  baseSetting: string | undefined,
  pelangganId: string,
  bulan: string,
  trxId?: string,
  workspaceUid?: string
): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const rawBase = (baseSetting || '').trim().replace(/\/+$/, '');
  const hasExplicitLegacyExec =
    Boolean(rawBase) && (rawBase.includes('?') || /\/exec$/i.test(rawBase));

  if (!hasExplicitLegacyExec && workspaceUid) {
    const shortBase = rawBase && /^https?:\/\//i.test(rawBase) ? rawBase : origin;
    const code = buildShortInvoiceCode(workspaceUid, pelangganId, bulan);
    return `${shortBase}/n/${code}`;
  }

  const base = rawBase && /^https?:\/\//i.test(rawBase) ? rawBase : `${origin}/exec`;
  const params = new URLSearchParams();
  if (workspaceUid) params.set('w', workspaceUid);
  params.set('id', pelangganId);
  params.set('bulan', bulan);
  if (trxId) params.set('trx', trxId);
  const separator = base.includes('?') ? '&' : '?';
  return `${base}${separator}${params.toString()}`;
}

export function buildShortLocationCode(workspaceUid: string, pelangganId: string): string {
  const normalizedKey = `${String(workspaceUid || '').trim()}|${sanitizeIdPart(pelangganId, 64)}|loc`;
  const h1 = mix64Hash(normalizedKey, 0xcbf29ce484222325n);
  const h2 = mix64Hash(`${normalizedKey}#l1`, 0x9e3779b97f4a7c15n);
  const modulus = 62n ** 10n;
  let combined = ((h1 ^ (h2 << 13n) ^ (h2 >> 19n)) & 0xffffffffffffffffn) % modulus;
  let out = '';
  for (let i = 0; i < 10; i++) {
    out = SHORT_CODE_ALPHABET[Number(combined % 62n)] + out;
    combined /= 62n;
  }
  return out;
}

export function buildPublicLocationUrl(
  baseSetting: string | undefined,
  pelangganId: string,
  workspaceUid?: string
): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const rawBase = (baseSetting || '').trim().replace(/\/+$/, '');
  const hasExplicitLegacyExec =
    Boolean(rawBase) && (rawBase.includes('?') || /\/exec$/i.test(rawBase));
  const baseOrigin =
    !hasExplicitLegacyExec && rawBase && /^https?:\/\//i.test(rawBase) ? rawBase : origin;

  if (workspaceUid) {
    const code = buildShortLocationCode(workspaceUid, pelangganId);
    return `${baseOrigin}/l/${code}`;
  }
  return `${origin}/?loc=${encodeURIComponent(pelangganId)}`;
}

export function buildShortGajiCode(workspaceUid: string, slipId: string): string {
  const normalizedKey = `${String(workspaceUid || '').trim()}|${sanitizeIdPart(slipId, 64)}|gaji`;
  const h1 = mix64Hash(normalizedKey, 0xcbf29ce484222325n);
  const h2 = mix64Hash(`${normalizedKey}#g1`, 0x9e3779b97f4a7c15n);
  const modulus = 62n ** 10n;
  let combined = ((h1 ^ (h2 << 13n) ^ (h2 >> 19n)) & 0xffffffffffffffffn) % modulus;
  let out = '';
  for (let i = 0; i < 10; i++) {
    out = SHORT_CODE_ALPHABET[Number(combined % 62n)] + out;
    combined /= 62n;
  }
  return out;
}

export function buildPublicGajiUrl(
  baseSetting: string | undefined,
  slipId: string,
  workspaceUid?: string
): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const rawBase = (baseSetting || '').trim().replace(/\/+$/, '');
  const hasExplicitLegacyExec =
    Boolean(rawBase) && (rawBase.includes('?') || /\/exec$/i.test(rawBase));
  const baseOrigin =
    !hasExplicitLegacyExec && rawBase && /^https?:\/\//i.test(rawBase) ? rawBase : origin;

  if (workspaceUid) {
    const code = buildShortGajiCode(workspaceUid, slipId);
    return `${baseOrigin}/g/${code}`;
  }
  return `${origin}/?gaji=${encodeURIComponent(slipId)}`;
}

export function isValidCoordPair(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  return lat !== 0 || lng !== 0;
}

export function parseGoogleMapsCoords(input: string | undefined | null): { lat: number; lng: number } | null {
  const raw = String(input || '').trim();
  if (!raw) return null;

  const tryPair = (latStr: string, lngStr: string): { lat: number; lng: number } | null => {
    const lat = Number(latStr);
    const lng = Number(lngStr);
    if (!isValidCoordPair(lat, lng)) return null;
    return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
  };

  // 1. Direct "lat, lng" input
  const plainMatch = raw.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (plainMatch) {
    const res = tryPair(plainMatch[1], plainMatch[2]);
    if (res) return res;
  }

  // 2. Protobuf place coordinates "!3dLAT!4dLNG"
  const protoMatch = raw.match(/!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/);
  if (protoMatch) {
    const res = tryPair(protoMatch[1], protoMatch[2]);
    if (res) return res;
  }

  // 3. Path "@LAT,LNG" or "/maps/search/LAT,+LNG"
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

  // 4. Query params (?q=LAT,LNG, &query=LAT,LNG, &destination=LAT,LNG, &ll=LAT,LNG, &center=LAT,LNG)
  const queryMatch = raw.match(
    /(?:[?&](?:q|query|destination|ll|center|sll)=)(-?\d{1,2}(?:\.\d+)?)(?:,|%2C)\s*\+?(-?\d{1,3}(?:\.\d+)?)/i
  );
  if (queryMatch) {
    const res = tryPair(queryMatch[1], queryMatch[2]);
    if (res) return res;
  }

  return null;
}

export function isShortGoogleMapsUrl(raw: string | undefined | null): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return host === 'maps.app.goo.gl' || (host === 'goo.gl' && parsed.pathname.startsWith('/maps'));
  } catch {
    return false;
  }
}

export function formatUserFriendlyError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Terjadi kesalahan.');
  let parsedError = raw;
  let parsedPath = '';

  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const obj = JSON.parse(raw) as { error?: string; path?: string };
      if (obj.error) parsedError = String(obj.error);
      if (obj.path) parsedPath = String(obj.path);
    } catch {
      // keep raw
    }
  }

  if (/missing or insufficient permissions|permission-denied|permission_denied/i.test(parsedError)) {
    if (parsedPath.includes('/pelanggan')) {
      return 'Gagal menyimpan pelanggan (izin Firestore ditolak). Jika aplikasi berjalan di Vercel dengan proyek Firebase sendiri, pastikan aturan firestore.rules terbaru (kolom tanggalPemasangan, mapsUrl, lat, lng & publicLocations) sudah di-Publish di Firebase Console → Firestore Database → Rules.';
    }
    return 'Izin akses Firestore ditolak. Pastikan Anda sudah login dengan akun berizin dan aturan firestore.rules terbaru sudah dipublikasikan di Firebase Console.';
  }

  return parsedError;
}

export function normalizeMapsUrlInput(raw: string | undefined | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, 500);
  const coords = parseGoogleMapsCoords(trimmed);
  if (coords) {
    return `https://www.google.com/maps?q=${coords.lat},${coords.lng}`;
  }
  return trimmed.slice(0, 500);
}

export function buildGoogleMapsDirectionsUrl(options: {
  lat?: number | null;
  lng?: number | null;
  mapsUrl?: string;
  address?: string;
}): string {
  if (isValidCoordPair(options.lat, options.lng)) {
    return `https://www.google.com/maps/dir/?api=1&destination=${options.lat},${options.lng}`;
  }
  const parsed = parseGoogleMapsCoords(options.mapsUrl);
  if (parsed) {
    return `https://www.google.com/maps/dir/?api=1&destination=${parsed.lat},${parsed.lng}`;
  }
  const cleanUrl = String(options.mapsUrl || '').trim();
  if (/^https?:\/\//i.test(cleanUrl)) {
    return cleanUrl;
  }
  const cleanAddr = String(options.address || '').trim();
  if (cleanAddr) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(cleanAddr)}`;
  }
  return '';
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function compileWaTemplate(
  template: string,
  pelanggan: Pelanggan,
  bulan: string,
  settings: Partial<SettingsMap>,
  pembayaran?: Pembayaran | null,
  workspaceUid?: string,
  overrides?: {
    bulanLabel?: string;
    nominal?: number;
    trxText?: string;
    startDate?: string;
    endDate?: string;
    unpaidMonths?: string[];
    months?: string[];
  }
): string {
  const banks = parseBankList(settings.DAFTAR_BANK);
  const bankLines = banks.map((b) => `${b.bank}: ${b.noRek} a.n ${b.atasNama}`).join('\n');
  const rekeningText = [bankLines, settings.INFO_REKENING].filter(Boolean).join('\n') || '-';
  const invoiceLink = buildPublicInvoiceUrl(
    settings.LINK_INVOICE_BASE,
    pelanggan.ID_Pelanggan,
    bulan,
    pembayaran?.ID_Transaksi,
    workspaceUid
  );
  const nominal =
    overrides?.nominal !== undefined
      ? overrides.nominal
      : pembayaran
      ? pembayaran.Nominal_Bayar
      : pelanggan.Harga_Langganan;
  const clampedOverrides =
    overrides?.unpaidMonths &&
    overrides.unpaidMonths.length > 0 &&
    overrides.startDate &&
    overrides.endDate
      ? clampDateRangeToMonths(overrides.startDate, overrides.endDate, overrides.unpaidMonths)
      : { startDate: overrides?.startDate, endDate: overrides?.endDate };

  const targetMonths =
    overrides?.unpaidMonths && overrides.unpaidMonths.length > 0
      ? overrides.unpaidMonths
      : overrides?.months && overrides.months.length > 0
      ? overrides.months
      : [bulan];
  const lastTargetMonth = targetMonths[targetMonths.length - 1] || bulan;

  const computedPeriodLabel = formatInvoicePeriodLabel(
    targetMonths,
    clampedOverrides.startDate,
    clampedOverrides.endDate,
    bulan
  );
  const bulanText = overrides?.bulanLabel || computedPeriodLabel;
  const dateRangeOnly =
    clampedOverrides.startDate && clampedOverrides.endDate
      ? `${formatShortDateId(clampedOverrides.startDate)} s/d ${formatShortDateId(clampedOverrides.endDate)}`
      : formatBulanLabel(lastTargetMonth);
  const masaAktifText = formatMasaAktif(pelanggan.Tanggal_Jatuh_Tempo, lastTargetMonth);
  const trxText = overrides?.trxText || pembayaran?.ID_Transaksi || '-';

  // Upgrade legacy "Masa aktif s/d {jatuh_tempo} {bulan}" inline pattern to {masa_aktif}
  const normalizedTemplate = (template || '').replace(
    /Masa\s+aktif\s+s\/d\s*\{jatuh_tempo\}\s*\{bulan\}/gi,
    'Masa aktif s/d {masa_aktif}'
  );

  return normalizedTemplate
    .replace(/\{nama\}/gi, pelanggan.Nama)
    .replace(/\{alamat\}/gi, pelanggan.Alamat)
    .replace(/\{wa\}/gi, pelanggan.No_WA)
    .replace(/\{bulan\}/gi, bulanText)
    .replace(/\{periode_tanggal\}/gi, dateRangeOnly)
    .replace(/\{masa_aktif\}/gi, masaAktifText)
    .replace(/\{paket\}/gi, pelanggan.Paket_Internet)
    .replace(/\{harga_bulanan\}/gi, formatRupiah(pelanggan.Harga_Langganan))
    .replace(/\{nominal\}/gi, formatRupiah(nominal))
    .replace(/\{jatuh_tempo\}/gi, `Tanggal ${pelanggan.Tanggal_Jatuh_Tempo}`)
    .replace(/\{rekening\}/gi, rekeningText)
    .replace(/\{trx\}/gi, trxText)
    .replace(/\{metode\}/gi, pembayaran?.Metode_Bayar || '-')
    .replace(/\{link_invoice\}/gi, invoiceLink);
}
