import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  MessageCircle,
  Printer,
  Wifi,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  getPublicInvoiceByIdFromFirestore,
  getPublicInvoiceFromFirestore,
} from '../services/firestoreService.ts';
import {
  formatBulanLabel,
  formatInvoicePeriodLabel,
  formatMasaAktif,
  formatRupiah,
  formatShortDateId,
  normalizeWaNumber,
} from '../utils/format.ts';
import type { PublicInvoiceData } from '../types.ts';

interface PublicInvoiceViewProps {
  shortId?: string;
  workspaceUid?: string;
  customerId: string;
  bulan: string;
  trxId?: string;
}

export const PublicInvoiceView: React.FC<PublicInvoiceViewProps> = ({
  shortId,
  workspaceUid,
  customerId,
  bulan,
  trxId,
}) => {
  const [data, setData] = useState<PublicInvoiceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [qrisZoomOpen, setQrisZoomOpen] = useState(false);

  useEffect(() => {
    if (!qrisZoomOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQrisZoomOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [qrisZoomOpen]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');

    const load = async () => {
      try {
        if (shortId) {
          const shortData = await getPublicInvoiceByIdFromFirestore(shortId);
          if (shortData) {
            if (active) setData(shortData);
            return;
          }
          if (!customerId) {
            throw new Error(
              'Nota online tidak ditemukan. Pastikan admin sudah menyinkronkan atau mengirim ulang tautan terbaru.'
            );
          }
        }
        if (workspaceUid && customerId && bulan) {
          const fsData = await getPublicInvoiceFromFirestore(workspaceUid, customerId, bulan);
          if (fsData) {
            if (active) setData(fsData);
            return;
          }
        }
        const params = new URLSearchParams();
        if (customerId) params.set('id', customerId);
        if (bulan) params.set('bulan', bulan);
        if (trxId) params.set('trx', trxId);

        const r = await fetch(`/api/public/invoice?${params.toString()}`);
        const json = await r.json();
        if (!r.ok) throw new Error(json.error || 'Invoice tidak ditemukan.');
        if (active) setData(json as PublicInvoiceData);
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
  }, [shortId, workspaceUid, customerId, bulan, trxId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] flex items-center justify-center p-6">
        <div className="w-full max-w-xl rounded-xl border app-surface p-8 space-y-4 animate-pulse">
          <div className="h-6 w-48 rounded bg-slate-300/30" />
          <div className="h-4 w-full rounded bg-slate-300/20" />
          <div className="h-24 w-full rounded bg-slate-300/20" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border app-surface p-8 text-center space-y-4">
          <h1 className="text-lg font-bold">Invoice Tidak Ditemukan</h1>
          <p className="text-sm text-[var(--text-muted)]">{error || 'Periksa kembali tautan invoice Anda.'}</p>
        </div>
      </div>
    );
  }

  const isPaid = data.status === 'LUNAS';
  const nominal = data.pembayaran ? data.pembayaran.Nominal_Bayar : data.pelanggan.Harga_Langganan;
  const periodeTagihan = data.periodeTagihan;
  const periodMonths =
    periodeTagihan && periodeTagihan.months.length > 0 ? periodeTagihan.months : [data.bulan];
  const displayBulan = periodMonths[periodMonths.length - 1] || data.bulan;
  const cleanPeriodText = formatInvoicePeriodLabel(periodMonths, undefined, undefined, displayBulan);
  const masaAktifText = formatMasaAktif(data.pelanggan.Tanggal_Jatuh_Tempo, displayBulan);
  const hasDateRange =
    Boolean(periodeTagihan?.startDate) && Boolean(periodeTagihan?.endDate);
  const periodHeaderText = cleanPeriodText;
  const csWa = normalizeWaNumber(data.isp.kontak);
  const waConfirmPeriod = cleanPeriodText;
  const waConfirmText = isPaid
    ? `Halo CS ${data.isp.nama}, saya ${data.pelanggan.Nama} (${data.pelanggan.ID_Pelanggan}) mengonfirmasi invoice lunas periode ${cleanPeriodText} (${data.pembayaran?.ID_Transaksi}).`
    : `Halo CS ${data.isp.nama}, saya ${data.pelanggan.Nama} (${data.pelanggan.ID_Pelanggan}) ingin konfirmasi pembayaran tagihan internet periode ${waConfirmPeriod} sebesar ${formatRupiah(nominal)}.`;
  const waHref = csWa ? `https://wa.me/${csWa}?text=${encodeURIComponent(waConfirmText)}` : '#';

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] py-8 px-4 sm:px-6">
      <div className="max-w-2xl mx-auto space-y-4">
        {/* Top Utility Bar (No Print) */}
        <div className="flex items-center justify-between gap-3 no-print">
          <span className="text-xs text-[var(--text-muted)]">Invoice Resmi Pelanggan</span>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border app-surface text-xs font-semibold hover:opacity-90 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak / Simpan PDF</span>
          </button>
        </div>

        {/* Printable Invoice Card */}
        <div className="print-area rounded-xl border app-surface overflow-hidden">
          <div className="p-6 sm:p-8 border-b border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-600 flex items-center justify-center shrink-0">
                <Wifi className="w-5 h-5 text-white" />
              </div>
              <div>
                <h1 className="text-lg font-bold tracking-tight">{data.isp.nama}</h1>
                <p className="text-xs text-[var(--text-muted)]">{data.isp.alamat}</p>
              </div>
            </div>

            <div className="text-left sm:text-right">
              <div className="inline-flex items-center gap-1.5 text-sm font-bold">
                {isPaid ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    <span className="text-emerald-600 dark:text-emerald-400">LUNAS</span>
                  </>
                ) : (
                  <>
                    <Clock className="w-4 h-4 text-amber-500" />
                    <span className="text-amber-600 dark:text-amber-400">BELUM BAYAR</span>
                  </>
                )}
              </div>
              <div className="text-xs text-[var(--text-muted)] font-mono mt-0.5">
                {periodHeaderText}
              </div>
              {periodMonths.length > 1 && (
                <div
                  className={`text-[11px] font-semibold mt-0.5 ${
                    isPaid
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {isPaid
                    ? `Pembayaran Lunas ${periodMonths.length} bulan`
                    : `Akumulasi ${periodMonths.length} bulan belum terbayar`}
                </div>
              )}
            </div>
          </div>

          {/* Customer & Billing Details */}
          <div className="p-6 sm:p-8 space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="space-y-1">
                <div className="text-xs text-[var(--text-muted)]">Ditagihkan Kepada</div>
                <div className="text-base font-bold">{data.pelanggan.Nama}</div>
                <div className="text-xs font-mono text-[var(--text-secondary)]">
                  ID: {data.pelanggan.ID_Pelanggan} · Status: {data.pelanggan.Status_Layanan}
                </div>
                <div className="text-xs text-[var(--text-muted)]">{data.pelanggan.Alamat}</div>
              </div>

              <div className="space-y-1 sm:text-right">
                <div className="text-xs text-[var(--text-muted)]">Masa Aktif s/d</div>
                <div className="text-sm font-semibold">{masaAktifText}</div>
                {hasDateRange && periodMonths.length === 1 && (
                  <div className="text-xs font-mono text-[var(--text-secondary)]">
                    {formatShortDateId(periodeTagihan!.startDate)} s/d{' '}
                    {formatShortDateId(periodeTagihan!.endDate)}
                  </div>
                )}
                {data.pembayaran && (
                  <div className="text-xs font-mono text-[var(--text-secondary)] pt-1">
                    No. TRX: {data.pembayaran.ID_Transaksi}
                    <br />
                    Dibayar: {data.pembayaran.Tanggal_Bayar} ({data.pembayaran.Metode_Bayar})
                  </div>
                )}
              </div>
            </div>

            {/* Line Items Table */}
            <div className="border-t border-b border-[var(--border-hairline)] py-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-[var(--text-muted)] pb-2">
                <span>Deskripsi Layanan</span>
                <span>Total</span>
              </div>
              {periodMonths.length > 1 && periodeTagihan ? (
                periodMonths.map((ym) => (
                  <div key={ym} className="flex items-center justify-between py-1.5">
                    <div>
                      <div className="text-sm font-semibold">
                        Layanan Internet {data.pelanggan.Paket_Internet}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {isPaid
                          ? `Pembayaran lunas periode ${formatBulanLabel(ym)}`
                          : `Tagihan belum bayar periode ${formatBulanLabel(ym)}`}
                      </div>
                    </div>
                    <div className="text-sm font-bold font-mono tabular-nums">
                      {formatRupiah(periodeTagihan.unitHarga)}
                    </div>
                  </div>
                ))
              ) : (
                <div className="flex items-center justify-between py-2">
                  <div>
                    <div className="text-sm font-semibold">
                      Layanan Internet {data.pelanggan.Paket_Internet}
                    </div>
                    <div className="text-xs text-[var(--text-muted)]">
                      Tagihan Bulan: {cleanPeriodText}
                    </div>
                  </div>
                  <div className="text-base font-bold font-mono tabular-nums">
                    {formatRupiah(nominal)}
                  </div>
                </div>
              )}
            </div>

            {/* Total Row */}
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[var(--text-secondary)]">
                {isPaid ? 'Total Telah Dibayar' : 'Total Tagihan'}
              </span>
              <span className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatRupiah(nominal)}
              </span>
            </div>

            {/* Payment Instructions when Unpaid */}
            {!isPaid &&
              (data.isp.daftarBank.length > 0 ||
                Boolean(data.isp.infoRekening) ||
                Boolean(data.isp.qrisImage)) && (
                <div className="pt-4 border-t border-[var(--border-hairline)] space-y-4">
                  <div className="text-sm font-semibold">
                    {data.isp.qrisImage &&
                    (data.isp.daftarBank.length > 0 || data.isp.infoRekening)
                      ? 'Metode Pembayaran Transfer & QRIS'
                      : data.isp.qrisImage
                      ? 'Metode Pembayaran QRIS'
                      : 'Metode Pembayaran Transfer Bank'}
                  </div>
                  <div
                    className={`grid grid-cols-1 gap-4 ${
                      data.isp.qrisImage &&
                      (data.isp.daftarBank.length > 0 || data.isp.infoRekening)
                        ? 'md:grid-cols-2'
                        : ''
                    }`}
                  >
                    {(data.isp.daftarBank.length > 0 || data.isp.infoRekening) && (
                      <div className="space-y-2.5">
                        <div
                          className={`grid grid-cols-1 gap-2.5 ${
                            !data.isp.qrisImage && data.isp.daftarBank.length > 1
                              ? 'sm:grid-cols-2'
                              : ''
                          }`}
                        >
                          {data.isp.daftarBank.map((bank, idx) => (
                            <div key={idx} className="p-3 rounded-lg border app-surface-muted">
                              <div className="text-xs font-semibold text-[var(--text-muted)]">
                                {bank.bank}
                              </div>
                              <div className="text-sm font-bold font-mono tabular-nums mt-0.5">
                                {bank.noRek}
                              </div>
                              <div className="text-xs text-[var(--text-secondary)]">
                                a.n {bank.atasNama}
                              </div>
                            </div>
                          ))}
                        </div>
                        {data.isp.infoRekening && (
                          <p className="text-xs text-[var(--text-muted)]">{data.isp.infoRekening}</p>
                        )}
                      </div>
                    )}

                    {data.isp.qrisImage && (
                      <div className="p-4 rounded-lg border app-surface-muted flex flex-col items-center justify-center text-center">
                        <button
                          type="button"
                          onClick={() => setQrisZoomOpen(true)}
                          className="group relative rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-zoom-in"
                          aria-label="Perbesar gambar QRIS"
                        >
                          <img
                            src={data.isp.qrisImage}
                            alt="Kode QRIS Pembayaran ISP"
                            referrerPolicy="no-referrer"
                            className="w-44 h-44 object-contain rounded bg-white p-1.5 transition-transform duration-150 group-hover:scale-[1.03]"
                          />
                          <span className="no-print inline-flex items-center gap-1 mt-2 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                            <ZoomIn className="w-3.5 h-3.5" />
                            <span>Klik QRIS untuk memperbesar</span>
                          </span>
                        </button>
                        <span className="text-[11px] text-[var(--text-muted)] mt-1">
                          Scan QRIS via e-wallet atau mobile banking
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

            {/* Action Footer */}
            <div className="pt-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 no-print">
              <div className="text-xs text-[var(--text-muted)]">
                Layanan Bantuan CS: <span className="font-mono">+{csWa || '-'}</span>
              </div>
              {csWa && (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{isPaid ? 'Hubungi CS via WhatsApp' : 'Konfirmasi Bayar via WhatsApp'}</span>
                </a>
              )}
            </div>
          </div>
        </div>
      </div>

      {qrisZoomOpen && data.isp.qrisImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm no-print"
          onClick={() => setQrisZoomOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Perbesar Kode QRIS"
        >
          <div
            className="w-full max-w-md rounded-2xl border app-surface overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-hairline)]">
              <div className="min-w-0">
                <div className="text-sm font-bold truncate">QRIS {data.isp.nama}</div>
                <div className="text-[11px] text-[var(--text-muted)] truncate">
                  {cleanPeriodText} · {formatRupiah(nominal)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQrisZoomOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer shrink-0"
                aria-label="Tutup perbesaran QRIS"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 flex flex-col items-center justify-center bg-slate-950/30">
              <img
                src={data.isp.qrisImage}
                alt="Kode QRIS Pembayaran ISP Diperbesar"
                referrerPolicy="no-referrer"
                className="w-full max-w-[360px] max-h-[65vh] object-contain rounded-xl bg-white p-3"
              />
              <p className="text-xs text-[var(--text-muted)] text-center mt-3">
                Scan langsung atau simpan gambar untuk bayar lewat e-wallet / mobile banking
              </p>
            </div>

            <div className="px-4 py-3 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
              <a
                href={data.isp.qrisImage}
                download={`QRIS-${data.isp.nama.replace(/\s+/g, '-')}.png`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-85"
              >
                <Download className="w-3.5 h-3.5 text-emerald-500" />
                <span>Simpan QRIS</span>
              </a>
              <button
                type="button"
                onClick={() => setQrisZoomOpen(false)}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
