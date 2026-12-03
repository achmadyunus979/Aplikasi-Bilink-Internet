import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { createPengeluaranDoc, deletePengeluaranDoc } from '../services/firestoreService.ts';
import { formatBulanLabel, formatRupiah, getTodayDate } from '../utils/format.ts';
import { exportLaporanRekapExcel } from '../utils/sheetExport.ts';
import type { Pelanggan, Pembayaran, Pengeluaran } from '../types.ts';

interface PengeluaranLaporanViewProps {
  ownerUid: string;
  mode: 'keuangan' | 'laporan';
  bulan: string;
  onBulanChange: (bulan: string) => void;
  allExpenses: Pengeluaran[];
  allTransactions: Pembayaran[];
  customers?: Pelanggan[];
}

const EXPENSE_CATEGORIES = [
  'Bandwidth Upstream',
  'Maintenance Kabel',
  'Listrik & Tower',
  'Gaji & Operasional',
  'Lainnya',
] as const;

type LedgerFilter = 'ALL' | 'KELUAR' | 'MASUK';

export const PengeluaranLaporanView: React.FC<PengeluaranLaporanViewProps> = ({
  ownerUid,
  mode,
  bulan,
  onBulanChange,
  allExpenses,
  allTransactions,
  customers = [],
}) => {
  const [tanggal, setTanggal] = useState(getTodayDate());
  const [kategori, setKategori] = useState<string>('Bandwidth Upstream');
  const [keterangan, setKeterangan] = useState('');
  const [nominal, setNominal] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>('ALL');
  const [ledgerSearch, setLedgerSearch] = useState('');

  const expenses = useMemo(
    () => allExpenses.filter((e) => e.Tanggal.slice(0, 7) === bulan),
    [allExpenses, bulan]
  );

  const transaksi = useMemo(
    () => allTransactions.filter((t) => t.Bulan_Tagihan === bulan),
    [allTransactions, bulan]
  );

  const piutangStats = useMemo(() => {
    const paidIds = new Set(transaksi.map((t) => t.ID_Pelanggan));
    let total = 0;
    let count = 0;
    for (const c of customers) {
      if (c.Status_Layanan !== 'Nonaktif' && !paidIds.has(c.ID_Pelanggan)) {
        total += Number(c.Harga_Langganan) || 0;
        count++;
      }
    }
    return { total, count };
  }, [customers, transaksi]);

  const laporan = useMemo(() => {
    const petugasMap = new Map<string, { petugas: string; jumlah_trx: number; total: number }>();
    const metodeMap = new Map<string, { metode: string; jumlah_trx: number; total: number }>();
    const kategoriMap = new Map<string, { kategori: string; count: number; total: number }>();
    let totalPemasukan = 0;

    for (const t of transaksi) {
      const nom = Number(t.Nominal_Bayar) || 0;
      totalPemasukan += nom;

      const pKey = t.Petugas_Penerima || 'Lainnya';
      const curP = petugasMap.get(pKey) || { petugas: pKey, jumlah_trx: 0, total: 0 };
      curP.jumlah_trx += 1;
      curP.total += nom;
      petugasMap.set(pKey, curP);

      const mKey = t.Metode_Bayar || 'Tunai';
      const curM = metodeMap.get(mKey) || { metode: mKey, jumlah_trx: 0, total: 0 };
      curM.jumlah_trx += 1;
      curM.total += nom;
      metodeMap.set(mKey, curM);
    }

    let totalPengeluaran = 0;
    for (const exp of expenses) {
      const nom = Number(exp.Nominal) || 0;
      totalPengeluaran += nom;
      const kKey = exp.Kategori || 'Lainnya';
      const curK = kategoriMap.get(kKey) || { kategori: kKey, count: 0, total: 0 };
      curK.count += 1;
      curK.total += nom;
      kategoriMap.set(kKey, curK);
    }

    return {
      bulan,
      perPetugas: Array.from(petugasMap.values()).sort((a, b) => b.total - a.total),
      perMetode: Array.from(metodeMap.values()).sort((a, b) => b.total - a.total),
      perKategori: Array.from(kategoriMap.values()).sort((a, b) => b.total - a.total),
      totalPemasukan,
      totalPengeluaran,
      labaBersih: totalPemasukan - totalPengeluaran,
    };
  }, [bulan, transaksi, expenses]);

  const ledgerRows = useMemo(() => {
    type LedgerEntry = {
      id: string;
      tanggal: string;
      jenis: 'MASUK' | 'KELUAR';
      judul: string;
      subjudul: string;
      nominal: number;
      canDelete: boolean;
    };

    const items: LedgerEntry[] = [];

    if (ledgerFilter === 'ALL' || ledgerFilter === 'MASUK') {
      for (const t of transaksi) {
        items.push({
          id: t.ID_Transaksi,
          tanggal: t.Tanggal_Bayar,
          jenis: 'MASUK',
          judul: `Tagihan ${t.Nama_Pelanggan}`,
          subjudul: `${t.Metode_Bayar}${t.Bank_Tujuan ? ` (${t.Bank_Tujuan})` : ''} · Petugas: ${t.Petugas_Penerima}`,
          nominal: Number(t.Nominal_Bayar) || 0,
          canDelete: false,
        });
      }
    }

    if (ledgerFilter === 'ALL' || ledgerFilter === 'KELUAR') {
      for (const exp of expenses) {
        items.push({
          id: exp.ID_Pengeluaran,
          tanggal: exp.Tanggal,
          jenis: 'KELUAR',
          judul: exp.Kategori,
          subjudul: exp.Keterangan,
          nominal: Number(exp.Nominal) || 0,
          canDelete: true,
        });
      }
    }

    items.sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.id.localeCompare(a.id));

    const q = ledgerSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (row) =>
        row.id.toLowerCase().includes(q) ||
        row.judul.toLowerCase().includes(q) ||
        row.subjudul.toLowerCase().includes(q)
    );
  }, [transaksi, expenses, ledgerFilter, ledgerSearch]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keterangan.trim() || nominal <= 0) return;
    setSaving(true);
    setError('');
    try {
      await createPengeluaranDoc(ownerUid, allExpenses, {
        Tanggal: tanggal,
        Kategori: kategori,
        Keterangan: keterangan.trim(),
        Nominal: nominal,
      });
      setKeterangan('');
      setNominal(0);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteExpense = async (id: string) => {
    setError('');
    try {
      await deletePengeluaranDoc(ownerUid, id);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const marginPercent =
    laporan.totalPemasukan > 0
      ? Math.round((laporan.labaBersih / laporan.totalPemasukan) * 100)
      : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight">
            {mode === 'keuangan' ? 'Keuangan & Arus Kas' : 'Laporan & Rekap Setoran'}
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            {mode === 'keuangan'
              ? `Buku kas masuk, pengeluaran operasional & saldo bersih periode ${formatBulanLabel(bulan)}`
              : `Rekap setoran petugas dan metode pembayaran periode ${formatBulanLabel(bulan)}`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="month"
            value={bulan}
            onChange={(e) => onBulanChange(e.target.value)}
            aria-label="Filter bulan keuangan"
            className="px-3 py-2 rounded-lg border app-surface text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />

          <button
            type="button"
            onClick={() =>
              exportLaporanRekapExcel(
                bulan,
                laporan.perPetugas,
                laporan.perMetode,
                transaksi,
                expenses
              )
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>{mode === 'keuangan' ? 'Ekspor Kas Excel' : 'Ekspor Laporan Excel'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-500">
          {error}
        </div>
      )}

      {mode === 'keuangan' ? (
        <div className="space-y-6">
          {/* 4 Financial Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="p-5 rounded-xl border app-surface">
              <div className="text-xs font-medium text-[var(--text-muted)]">Kas Masuk (Lunas)</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatRupiah(laporan.totalPemasukan)}
              </div>
              <div className="mt-2 text-xs text-[var(--text-secondary)]">
                {transaksi.length} pembayaran pelanggan
              </div>
            </div>

            <div className="p-5 rounded-xl border app-surface">
              <div className="text-xs font-medium text-[var(--text-muted)]">
                Kas Keluar (Operasional)
              </div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                {formatRupiah(laporan.totalPengeluaran)}
              </div>
              <div className="mt-2 text-xs text-[var(--text-secondary)]">
                {expenses.length} catatan pengeluaran
              </div>
            </div>

            <div className="p-5 rounded-xl border app-surface">
              <div className="text-xs font-medium text-[var(--text-muted)]">Saldo Bersih Periode</div>
              <div
                className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
                  laporan.labaBersih < 0 ? 'text-red-500' : ''
                }`}
              >
                {formatRupiah(laporan.labaBersih)}
              </div>
              <div className="mt-2 text-xs text-[var(--text-secondary)]">
                {laporan.labaBersih >= 0 ? 'Surplus' : 'Defisit'} · Margin {marginPercent}%
              </div>
            </div>

            <div className="p-5 rounded-xl border app-surface">
              <div className="text-xs font-medium text-[var(--text-muted)]">
                Piutang Belum Tertagih
              </div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums">
                {formatRupiah(piutangStats.total)}
              </div>
              <div className="mt-2 text-xs text-[var(--text-secondary)]">
                {piutangStats.count} pelanggan aktif belum bayar
              </div>
            </div>
          </div>

          {/* Cash Breakdown by Payment Method & Expense Category */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 p-5 rounded-xl border app-surface space-y-4">
              <div>
                <h3 className="text-sm font-bold">Posisi Kas Masuk per Metode Bayar</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Rekonsiliasi dana tunai kasir, transfer rekening bank &amp; QRIS
                </p>
              </div>

              <div className="space-y-3">
                {(['Tunai', 'Transfer Bank', 'QRIS'] as const).map((metodeKey) => {
                  const found = laporan.perMetode.find((m) => m.metode === metodeKey);
                  const total = found?.total || 0;
                  const count = found?.jumlah_trx || 0;
                  const pct =
                    laporan.totalPemasukan > 0
                      ? Math.round((total / laporan.totalPemasukan) * 100)
                      : 0;
                  return (
                    <div key={metodeKey} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold">
                          {metodeKey}{' '}
                          <span className="font-normal text-[var(--text-muted)]">
                            · {count} transaksi ({pct}%)
                          </span>
                        </span>
                        <span className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {formatRupiah(total)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[var(--bg-surface-muted)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-500 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-6 p-5 rounded-xl border app-surface space-y-4">
              <div>
                <h3 className="text-sm font-bold">Alokasi Biaya per Kategori</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Sebaran biaya bandwidth, jaringan, listrik &amp; operasional
                </p>
              </div>

              {laporan.perKategori.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                  Belum ada pengeluaran di periode ini.
                </div>
              ) : (
                <div className="space-y-3">
                  {laporan.perKategori.map((cat) => {
                    const pct =
                      laporan.totalPengeluaran > 0
                        ? Math.round((cat.total / laporan.totalPengeluaran) * 100)
                        : 0;
                    return (
                      <div key={cat.kategori} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold truncate pr-2">
                            {cat.kategori}{' '}
                            <span className="font-normal text-[var(--text-muted)]">
                              · {cat.count} item ({pct}%)
                            </span>
                          </span>
                          <span className="font-mono font-bold tabular-nums text-amber-600 dark:text-amber-400 shrink-0">
                            {formatRupiah(cat.total)}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[var(--bg-surface-muted)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-amber-500 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Expense Entry Form + Unified Cash Ledger */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleAddExpense}
              className="lg:col-span-4 p-5 rounded-xl border app-surface space-y-3.5 h-fit"
            >
              <div>
                <h3 className="text-sm font-bold">Catat Pengeluaran Operasional</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Otomatis mengurangi saldo bersih periode berjalan
                </p>
              </div>
              <div className="text-xs space-y-3">
                <div>
                  <label className="block font-medium mb-1">Tanggal</label>
                  <input
                    type="date"
                    value={tanggal}
                    onChange={(e) => setTanggal(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Kategori Biaya</label>
                  <select
                    value={kategori}
                    onChange={(e) => setKategori(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                  >
                    {EXPENSE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Keterangan</label>
                  <input
                    type="text"
                    value={keterangan}
                    onChange={(e) => setKeterangan(e.target.value)}
                    required
                    placeholder="Contoh: Pembelian ODP 16 port / Sewa upstream"
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Nominal (Rp)</label>
                  <input
                    type="number"
                    value={nominal || ''}
                    onChange={(e) => setNominal(Number(e.target.value))}
                    required
                    min={1}
                    placeholder="150000"
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono font-bold"
                  />
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>{saving ? 'Menyimpan...' : 'Simpan Pengeluaran'}</span>
                </button>
              </div>
            </form>

            <div className="lg:col-span-8 p-5 rounded-xl border app-surface space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold">Buku Kas &amp; Mutasi Keuangan</h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Menampilkan {ledgerRows.length} mutasi pada {formatBulanLabel(bulan)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 p-1 rounded-lg border app-surface-muted">
                    {(['ALL', 'MASUK', 'KELUAR'] as LedgerFilter[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setLedgerFilter(f)}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          ledgerFilter === f
                            ? 'bg-emerald-600 text-white'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {f === 'ALL' ? 'Semua' : f === 'MASUK' ? 'Kas Masuk' : 'Pengeluaran'}
                      </button>
                    ))}
                  </div>

                  <div className="relative w-full sm:w-48">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={ledgerSearch}
                      onChange={(e) => setLedgerSearch(e.target.value)}
                      placeholder="Cari mutasi..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg border app-surface-muted text-xs"
                    />
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
                      <th className="py-2.5 pr-3 font-medium">Tanggal &amp; ID</th>
                      <th className="py-2.5 px-3 font-medium">Uraian Mutasi</th>
                      <th className="py-2.5 px-3 font-medium">Arus</th>
                      <th className="py-2.5 px-3 font-medium text-right">Nominal</th>
                      <th className="py-2.5 pl-3 font-medium text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                    {ledgerRows.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-[var(--text-muted)]">
                          Belum ada mutasi keuangan pada periode ini.
                        </td>
                      </tr>
                    )}
                    {ledgerRows.map((row) => (
                      <tr key={row.id} className="hover:bg-[var(--bg-surface-muted)]/60">
                        <td className="py-3 pr-3 font-mono whitespace-nowrap">
                          <div className="font-semibold">{row.tanggal}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{row.id}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold">{row.judul}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{row.subjudul}</div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {row.jenis === 'MASUK' ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                              <ArrowDownLeft className="w-3.5 h-3.5" />
                              <span>Masuk</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                              <ArrowUpRight className="w-3.5 h-3.5" />
                              <span>Keluar</span>
                            </span>
                          )}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                            row.jenis === 'MASUK'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {row.jenis === 'MASUK' ? '+' : '-'}
                          {formatRupiah(row.nominal)}
                        </td>
                        <td className="py-3 pl-3 text-right">
                          {row.canDelete ? (
                            <button
                              type="button"
                              onClick={() => handleDeleteExpense(row.id)}
                              className="p-1.5 rounded-lg border app-surface-muted text-red-500 hover:opacity-80 cursor-pointer"
                              title="Hapus Pengeluaran"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <span className="text-[11px] text-[var(--text-muted)]">Tagihan</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-5 rounded-xl border app-surface">
              <div className="text-xs text-[var(--text-muted)]">Total Pemasukan</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-500">
                {formatRupiah(laporan.totalPemasukan)}
              </div>
            </div>
            <div className="p-5 rounded-xl border app-surface">
              <div className="text-xs text-[var(--text-muted)]">Total Pengeluaran</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-500">
                {formatRupiah(laporan.totalPengeluaran)}
              </div>
            </div>
            <div className="p-5 rounded-xl border app-surface">
              <div className="text-xs text-[var(--text-muted)]">Laba Bersih Periode</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums">
                {formatRupiah(laporan.labaBersih)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-5 rounded-xl border app-surface space-y-3">
              <h3 className="text-sm font-bold">Rekap Setoran per Petugas</h3>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                    <th className="py-2 font-medium">Petugas Penerima</th>
                    <th className="py-2 font-medium text-right">Transaksi</th>
                    <th className="py-2 font-medium text-right">Total Setoran</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {laporan.perPetugas.length === 0 && (
                    <tr>
                      <td colSpan={3} className="py-8 text-center text-[var(--text-muted)]">
                        Belum ada data setoran.
                      </td>
                    </tr>
                  )}
                  {laporan.perPetugas.map((row) => (
                    <tr key={row.petugas}>
                      <td className="py-2.5 font-semibold">{row.petugas}</td>
                      <td className="py-2.5 text-right font-mono">{row.jumlah_trx}</td>
                      <td className="py-2.5 text-right font-mono font-bold text-emerald-500">
                        {formatRupiah(row.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-5 rounded-xl border app-surface space-y-3">
              <h3 className="text-sm font-bold">Rekap per Metode Pembayaran</h3>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                    <th className="py-2 font-medium">Metode Bayar</th>
                    <th className="py-2 font-medium text-right">Transaksi</th>
                    <th className="py-2 font-medium text-right">Total Nominal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {laporan.perMetode.length === 0 && (
                    <tr>
                      <td colSpan={3} className="py-8 text-center text-[var(--text-muted)]">
                        Belum ada data metode bayar.
                      </td>
                    </tr>
                  )}
                  {laporan.perMetode.map((row) => (
                    <tr key={row.metode}>
                      <td className="py-2.5 font-semibold">{row.metode}</td>
                      <td className="py-2.5 text-right font-mono">{row.jumlah_trx}</td>
                      <td className="py-2.5 text-right font-mono font-bold text-emerald-500">
                        {formatRupiah(row.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
