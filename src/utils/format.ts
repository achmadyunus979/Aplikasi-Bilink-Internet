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

export function parseBankList(jsonStr: string | undefined): BankAccount[] {
  if (!jsonStr) return [];
  try {
    const parsed = JSON.parse(jsonStr);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function buildPublicInvoiceUrl(
  baseSetting: string | undefined,
  pelangganId: string,
  bulan: string,
  trxId?: string,
  workspaceUid?: string
): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const rawBase = (baseSetting || '').trim();
  let base = rawBase && /^https?:\/\//i.test(rawBase) ? rawBase : `${origin}/exec`;
  base = base.replace(/\/+$/, '');
  const params = new URLSearchParams();
  if (workspaceUid) params.set('w', workspaceUid);
  params.set('id', pelangganId);
  params.set('bulan', bulan);
  if (trxId) params.set('trx', trxId);
  const separator = base.includes('?') ? '&' : '?';
  return `${base}${separator}${params.toString()}`;
}

export function compileWaTemplate(
  template: string,
  pelanggan: Pelanggan,
  bulan: string,
  settings: Partial<SettingsMap>,
  pembayaran?: Pembayaran | null,
  workspaceUid?: string,
  overrides?: { bulanLabel?: string; nominal?: number; trxText?: string }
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
  const bulanText = overrides?.bulanLabel || formatBulanLabel(bulan);
  const trxText = overrides?.trxText || pembayaran?.ID_Transaksi || '-';

  return (template || '')
    .replace(/\{nama\}/gi, pelanggan.Nama)
    .replace(/\{alamat\}/gi, pelanggan.Alamat)
    .replace(/\{wa\}/gi, pelanggan.No_WA)
    .replace(/\{bulan\}/gi, bulanText)
    .replace(/\{paket\}/gi, pelanggan.Paket_Internet)
    .replace(/\{nominal\}/gi, formatRupiah(nominal))
    .replace(/\{jatuh_tempo\}/gi, `Tanggal ${pelanggan.Tanggal_Jatuh_Tempo}`)
    .replace(/\{rekening\}/gi, rekeningText)
    .replace(/\{trx\}/gi, trxText)
    .replace(/\{metode\}/gi, pembayaran?.Metode_Bayar || '-')
    .replace(/\{link_invoice\}/gi, invoiceLink);
}
