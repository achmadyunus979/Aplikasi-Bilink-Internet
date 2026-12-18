import React, { useEffect, useState } from 'react';
import {
  BadgeCheck,
  Building2,
  CalendarDays,
  CheckCircle2,
  MessageCircle,
  Printer,
  Wallet,
} from 'lucide-react';
import { getPublicGajiByIdFromFirestore } from '../services/firestoreService.ts';
import {
  formatRupiah,
  formatShortDateId,
  normalizeWaNumber,
} from '../utils/format.ts';
import type { PublicGajiSlipData } from '../types.ts';

interface PublicGajiSlipViewProps {
  shortSlipId: string;
}

export const PublicGajiSlipView: React.FC<PublicGajiSlipViewProps> = ({ shortSlipId }) => {
  const [data, setData] = useState<PublicGajiSlipData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');

    const load = async () => {
      try {
        const res = await getPublicGajiByIdFromFirestore(shortSlipId);
        if (!res) {
          throw new Error(
            'Nota pembayaran gaji online tidak ditemukan. Pastikan Admin sudah menyinkronkan slip gaji ini.'
          );
        }
        if (active) setData(res);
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
  }, [shortSlipId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] flex items-center justify-center p-6">
        <div className="w-full max-w-xl rounded-xl border app-surface p-8 space-y-4 animate-pulse">
          <div className="h-6 w-48 rounded bg-slate-300/30" />
          <div className="h-4 w-full rounded bg-slate-300/20" />
          <div className="h-28 w-full rounded bg-slate-300/20" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border app-surface p-8 text-center space-y-3">
          <h1 className="text-lg font-bold">Nota Gaji Tidak Ditemukan</h1>
          <p className="text-sm text-[var(--text-muted)]">
            {error || 'Periksa kembali tautan nota pembayaran gaji Anda.'}
          </p>
        </div>
      </div>
    );
  }

  const csWa = normalizeWaNumber(data.ispKontak);
  const waConfirmText = `Halo Admin ${data.ispNama}, saya ${data.namaKaryawan} mengonfirmasi penerimaan slip gaji ${data.idSlip} sebesar ${formatRupiah(
    data.totalDiterima
  )}.`;
  const waHref = csWa ? `https://wa.me/${csWa}?text=${encodeURIComponent(waConfirmText)}` : '#';

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] py-8 px-4 sm:px-6">
      <div className="max-w-2xl mx-auto space-y-4">
        {/* Top Utility Bar */}
        <div className="flex items-center justify-between gap-3 no-print">
          <span className="text-xs text-[var(--text-muted)]">Nota Pembayaran Gaji Online</span>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border app-surface text-xs font-semibold hover:opacity-90 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak / Simpan PDF</span>
          </button>
        </div>

        {/* Printable Online Salary Receipt Card */}
        <div className="print-area rounded-xl border app-surface overflow-hidden">
          <div className="p-6 sm:p-8 border-b border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-600 flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5 text-white" />
              </div>
              <div>
                <h1 className="text-lg font-bold tracking-tight">{data.ispNama}</h1>
                {data.ispAlamat && (
                  <p className="text-xs text-[var(--text-muted)]">{data.ispAlamat}</p>
                )}
              </div>
            </div>

            <div className="text-left sm:text-right">
              <div className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4" />
                <span>DIBAYAR / LUNAS</span>
              </div>
              <div className="text-xs font-mono text-[var(--text-muted)] mt-0.5">
                {data.idSlip}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                Tgl Bayar: {formatShortDateId(data.tanggalBayar)}
              </div>
            </div>
          </div>

          <div className="p-6 sm:p-8 space-y-6">
            {/* Employee & Payment Info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div className="space-y-1">
                <div className="text-xs text-[var(--text-muted)]">Penerima Gaji</div>
                <div className="text-base font-bold flex items-center gap-1.5">
                  <span>{data.namaKaryawan}</span>
                  <BadgeCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                </div>
                <div className="text-xs text-[var(--text-secondary)]">
                  Jabatan: <span className="font-semibold">{data.role}</span>
                </div>
                <div className="text-xs text-[var(--text-muted)] flex items-center gap-1.5 pt-0.5">
                  <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Periode: {formatShortDateId(data.periodeMulai)} s/d{' '}
                    {formatShortDateId(data.periodeSelesai)}
                  </span>
                </div>
              </div>

              <div className="space-y-1 sm:text-right">
                <div className="text-xs text-[var(--text-muted)]">Detail Pembayaran</div>
                <div className="text-sm font-semibold inline-flex sm:justify-end items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-emerald-500" />
                  <span>
                    {data.metodeBayar}
                    {data.bankTujuan ? ` (${data.bankTujuan})` : ''}
                  </span>
                </div>
                <div className="text-xs text-[var(--text-secondary)]">
                  Dibayarkan oleh: {data.dibayarOleh}
                </div>
              </div>
            </div>

            {/* Earnings & Deductions Breakdown */}
            <div className="border-t border-b border-[var(--border-hairline)] py-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between text-xs text-[var(--text-muted)] pb-1">
                <span>Rincian Perhitungan Gaji</span>
                <span>Nominal</span>
              </div>

              <div className="flex items-start justify-between gap-4 py-1">
                <div>
                  <div className="font-semibold">
                    Gaji Harian ({data.jumlahHari} hari memenuhi syarat)
                  </div>
                  <div className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
                    {data.jumlahHari} hari × {formatRupiah(data.tarifHarian)} / hari
                  </div>
                </div>
                <div className="font-semibold font-mono tabular-nums">
                  {formatRupiah(data.gajiPokok)}
                </div>
              </div>

              {data.bonus > 0 && (
                <div className="flex items-start justify-between gap-4 py-1">
                  <div>
                    <div className="font-medium text-emerald-600 dark:text-emerald-400">
                      Bonus / Lembur / Insentif
                    </div>
                    {data.keteranganBonus && (
                      <div className="text-xs text-[var(--text-muted)]">
                        {data.keteranganBonus}
                      </div>
                    )}
                  </div>
                  <div className="font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    +{formatRupiah(data.bonus)}
                  </div>
                </div>
              )}

              {data.potongan > 0 && (
                <div className="flex items-start justify-between gap-4 py-1">
                  <div>
                    <div className="font-medium text-rose-600 dark:text-rose-400">
                      Potongan / Kasbon
                    </div>
                    {data.keteranganPotongan && (
                      <div className="text-xs text-[var(--text-muted)]">
                        {data.keteranganPotongan}
                      </div>
                    )}
                  </div>
                  <div className="font-semibold font-mono tabular-nums text-rose-600 dark:text-rose-400">
                    -{formatRupiah(data.potongan)}
                  </div>
                </div>
              )}
            </div>

            {/* Total Box */}
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[var(--text-secondary)]">
                Total Gaji Diterima
              </span>
              <span className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatRupiah(data.totalDiterima)}
              </span>
            </div>

            {/* Validated Attendance Dates */}
            {data.daftarTanggal.length > 0 && (
              <div className="rounded-lg border app-surface-muted p-4 space-y-2">
                <div className="text-xs font-semibold text-[var(--text-secondary)]">
                  Daftar Tanggal Absensi Memenuhi Syarat ({data.daftarTanggal.length} hari)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-xs font-mono text-[var(--text-muted)]">
                  {data.daftarTanggal.map((tgl) => (
                    <div
                      key={tgl}
                      className="px-2 py-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                    >
                      {formatShortDateId(tgl)}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {data.catatan && (
              <div className="text-xs text-[var(--text-muted)] border-t border-[var(--border-hairline)] pt-3">
                Catatan: <span className="text-[var(--text-secondary)]">{data.catatan}</span>
              </div>
            )}

            {csWa && (
              <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
                <span className="text-xs text-[var(--text-muted)]">
                  Kontak Admin ISP: <span className="font-mono">+{csWa}</span>
                </span>
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Konfirmasi via WhatsApp</span>
                </a>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
