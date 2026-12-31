import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { activeFirebaseProjectId } from '../firebase.ts';
import {
  createKasbonDoc,
  deleteKasbonDoc,
  updatePengaturanDocs,
} from '../services/firestoreService.ts';
import { formatRupiah, formatShortDateId, getTodayDate } from '../utils/format.ts';
import type {
  KasbonRecord,
  Pengeluaran,
  SettingsMap,
  UserAccount,
} from '../types.ts';

interface KasbonPanelProps {
  ownerUid: string;
  currentUser: UserAccount;
  staffUsers: UserAccount[];
  kasbonList: KasbonRecord[];
  allExpenses?: Pengeluaran[];
  settings: Partial<SettingsMap>;
  syncError?: string;
  onNotice: (notice: { type: 'success' | 'error'; text: string }) => void;
}

type KasbonStatusFilter = 'ALL' | 'Belum Dipotong' | 'Dicicil' | 'Sudah Dipotong';

function getRemainingKasbon(k: KasbonRecord): number {
  if (typeof k.Sisa_Nominal === 'number' && Number.isFinite(k.Sisa_Nominal)) {
    return Math.max(0, k.Sisa_Nominal);
  }
  return k.Status === 'Sudah Dipotong' ? 0 : Math.max(0, Number(k.Nominal) || 0);
}

function getDeductedKasbon(k: KasbonRecord): number {
  if (typeof k.Total_Dipotong === 'number' && Number.isFinite(k.Total_Dipotong)) {
    return Math.max(0, k.Total_Dipotong);
  }
  return k.Status === 'Sudah Dipotong' ? Math.max(0, Number(k.Nominal) || 0) : 0;
}

function formatKasbonError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (raw.includes('Missing or insufficient permissions') || raw.includes('permission-denied')) {
    return `Akses Firestore untuk data kasbon ditolak pada project Firebase "${activeFirebaseProjectId}". Pastikan file firestore.rules terbaru (yang sudah memiliki aturan /kasbon) sudah di-Publish di Firebase Console -> Firestore Database -> Rules, lalu muat ulang halaman.`;
  }
  return raw || fallback;
}

export const KasbonPanel: React.FC<KasbonPanelProps> = ({
  ownerUid,
  currentUser,
  staffUsers,
  kasbonList,
  allExpenses = [],
  settings,
  syncError,
  onNotice,
}) => {
  const isAdmin = currentUser.Role === 'Admin';
  const maxKasbon = Math.max(0, Math.round(Number(settings.KASBON_MAX_NOMINAL || 0) || 0));

  const [maxDraft, setMaxDraft] = useState(String(maxKasbon));
  const [savingMax, setSavingMax] = useState(false);

  const [selectedUserId, setSelectedUserId] = useState<string>(currentUser.ID_User);
  const [tanggal, setTanggal] = useState<string>(getTodayDate());
  const [nominalStr, setNominalStr] = useState<string>('');
  const [keterangan, setKeterangan] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  const [statusFilter, setStatusFilter] = useState<KasbonStatusFilter>('ALL');
  const [staffFilter, setStaffFilter] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [deletingId, setDeletingId] = useState<string>('');

  useEffect(() => {
    setMaxDraft(String(maxKasbon));
  }, [maxKasbon]);

  useEffect(() => {
    if (!isAdmin) {
      setSelectedUserId(currentUser.ID_User);
    }
  }, [isAdmin, currentUser.ID_User]);

  const sortedStaff = useMemo(
    () => [...staffUsers].sort((a, b) => a.Nama_Lengkap.localeCompare(b.Nama_Lengkap)),
    [staffUsers]
  );

  const targetStaff = useMemo(() => {
    if (!isAdmin) return currentUser;
    return sortedStaff.find((u) => u.ID_User === selectedUserId) || currentUser;
  }, [isAdmin, currentUser, sortedStaff, selectedUserId]);

  const scopedKasbon = useMemo(
    () =>
      isAdmin ? kasbonList : kasbonList.filter((k) => k.ID_User === currentUser.ID_User),
    [isAdmin, kasbonList, currentUser.ID_User]
  );

  const activeTotalForTarget = useMemo(
    () =>
      kasbonList
        .filter((k) => k.ID_User === targetStaff.ID_User && k.Status !== 'Sudah Dipotong')
        .reduce((sum, k) => sum + getRemainingKasbon(k), 0),
    [kasbonList, targetStaff.ID_User]
  );

  const sisaKuotaForTarget = maxKasbon > 0 ? Math.max(0, maxKasbon - activeTotalForTarget) : null;
  const nominalNum = Math.max(0, Math.round(Number(nominalStr) || 0));
  const exceedsLimit =
    maxKasbon > 0 && nominalNum > 0 && activeTotalForTarget + nominalNum > maxKasbon;

  const summary = useMemo(() => {
    let belumCount = 0;
    let dicicilCount = 0;
    let belumTotal = 0;
    let sudahCount = 0;
    let sudahTotal = 0;
    for (const k of scopedKasbon) {
      sudahTotal += getDeductedKasbon(k);
      if (k.Status === 'Sudah Dipotong') {
        sudahCount++;
      } else {
        belumCount++;
        if (k.Status === 'Dicicil') dicicilCount++;
        belumTotal += getRemainingKasbon(k);
      }
    }
    return { belumCount, dicicilCount, belumTotal, sudahCount, sudahTotal };
  }, [scopedKasbon]);

  const filteredKasbon = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedKasbon.filter((k) => {
      if (statusFilter !== 'ALL' && k.Status !== statusFilter) return false;
      if (isAdmin && staffFilter !== 'ALL' && k.ID_User !== staffFilter) return false;
      if (!q) return true;
      return (
        k.ID_Kasbon.toLowerCase().includes(q) ||
        k.Nama_Karyawan.toLowerCase().includes(q) ||
        k.Keterangan.toLowerCase().includes(q) ||
        k.ID_Slip_Potongan.toLowerCase().includes(q)
      );
    });
  }, [scopedKasbon, statusFilter, isAdmin, staffFilter, search]);

  const handleSaveMaxKasbon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const nextMax = Math.max(0, Math.round(Number(maxDraft) || 0));
    setSavingMax(true);
    try {
      await updatePengaturanDocs(ownerUid, {
        KASBON_MAX_NOMINAL: String(nextMax),
      });
      onNotice({
        type: 'success',
        text:
          nextMax > 0
            ? `Batas maksimal kasbon diperbarui menjadi ${formatRupiah(nextMax)} per karyawan.`
            : 'Batas maksimal kasbon dinonaktifkan (tanpa batas).',
      });
    } catch (err) {
      onNotice({
        type: 'error',
        text: formatKasbonError(err, 'Gagal menyimpan batas maksimal kasbon.'),
      });
    } finally {
      setSavingMax(false);
    }
  };

  const handleSubmitKasbon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nominalNum <= 0) {
      onNotice({ type: 'error', text: 'Masukkan nominal kasbon yang valid (lebih dari Rp 0).' });
      return;
    }
    if (exceedsLimit) {
      onNotice({
        type: 'error',
        text: `Nominal melebihi batas maksimal kasbon. Sisa kuota ${targetStaff.Nama_Lengkap}: ${formatRupiah(sisaKuotaForTarget || 0)} dari batas ${formatRupiah(maxKasbon)}.`,
      });
      return;
    }
    setSubmitting(true);
    try {
      const created = await createKasbonDoc(ownerUid, kasbonList, {
        Tanggal: tanggal,
        ID_User: targetStaff.ID_User,
        Nama_Karyawan: targetStaff.Nama_Lengkap,
        Role: targetStaff.Role,
        Nominal: nominalNum,
        Keterangan: keterangan.trim() || 'Kasbon karyawan',
        Dicatat_Oleh: currentUser.Nama_Lengkap,
        Max_Kasbon: maxKasbon,
        All_Expenses: allExpenses,
        Catat_Ke_Keuangan: true,
      });
      setNominalStr('');
      setKeterangan('');
      onNotice({
        type: 'success',
        text: `Kasbon ${created.ID_Kasbon} untuk ${created.Nama_Karyawan} sebesar ${formatRupiah(created.Nominal)} tersimpan${
          created.ID_Pengeluaran
            ? ` & otomatis tercatat sebagai Uang Keluar (${created.ID_Pengeluaran} · Kasbon Karyawan) di Keuangan / Laporan.`
            : '.'
        } Akan dipotong otomatis di slip gaji berikutnya.`,
      });
    } catch (err) {
      onNotice({
        type: 'error',
        text: formatKasbonError(err, 'Gagal menyimpan kasbon.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteKasbon = async (item: KasbonRecord) => {
    if (item.Status !== 'Belum Dipotong') return;
    if (!isAdmin && item.ID_User !== currentUser.ID_User) return;
    setDeletingId(item.ID_Kasbon);
    try {
      await deleteKasbonDoc(ownerUid, item.ID_Kasbon, item.ID_Pengeluaran);
      onNotice({
        type: 'success',
        text: `Kasbon ${item.ID_Kasbon}${
          item.ID_Pengeluaran ? ` dan catatan Uang Keluar (${item.ID_Pengeluaran})` : ''
        } berhasil dihapus.`,
      });
    } catch (err) {
      onNotice({
        type: 'error',
        text: formatKasbonError(err, 'Gagal menghapus kasbon.'),
      });
    } finally {
      setDeletingId('');
    }
  };

  return (
    <div className="space-y-6">
      {syncError && (
        <div className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs sm:text-sm flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{formatKasbonError(syncError, 'Gagal memuat data kasbon dari Firestore.')}</span>
        </div>
      )}

      {/* Ringkasan Kasbon */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border app-surface space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Batas Maksimal Kasbon
          </div>
          <div className="text-lg font-bold font-mono tabular-nums">
            {maxKasbon > 0 ? formatRupiah(maxKasbon) : 'Tanpa Batas'}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">
            {maxKasbon > 0 ? 'Batas aktif per karyawan' : 'Belum dibatasi Admin'}
          </div>
        </div>

        <div className="p-4 rounded-xl border app-surface space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Sisa Belum Lunas
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {formatRupiah(summary.belumTotal)}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">
            {summary.belumCount} kasbon aktif
            {summary.dicicilCount > 0 ? ` (${summary.dicicilCount} dicicil)` : ''}
          </div>
        </div>

        <div className="p-4 rounded-xl border app-surface space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Total Sudah Dipotong
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatRupiah(summary.sudahTotal)}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">
            {summary.sudahCount} kasbon lunas di slip gaji
          </div>
        </div>

        <div className="p-4 rounded-xl border app-surface space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Sisa Kuota ({targetStaff.Nama_Lengkap.split(' ')[0]})
          </div>
          <div
            className={`text-lg font-bold font-mono tabular-nums ${
              sisaKuotaForTarget !== null && sisaKuotaForTarget === 0
                ? 'text-red-500'
                : 'text-sky-600 dark:text-sky-400'
            }`}
          >
            {sisaKuotaForTarget !== null ? formatRupiah(sisaKuotaForTarget) : 'Bebas'}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">
            Kasbon aktif: {formatRupiah(activeTotalForTarget)}
          </div>
        </div>
      </div>

      {/* Pengaturan Batas Maksimal Kasbon (Khusus Admin) */}
      {isAdmin && (
        <form
          onSubmit={handleSaveMaxKasbon}
          className="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/5 flex flex-col sm:flex-row sm:items-end justify-between gap-3"
        >
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Pengaturan Batas Maksimal Kasbon (Khusus Admin)</span>
            </div>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Atur batas maksimal total kasbon aktif (yang belum dipotong gaji) per karyawan. Isi{' '}
              <strong>0</strong> jika tanpa batas maksimal.
            </p>
          </div>
          <div className="flex items-end gap-2 shrink-0">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                Maksimal Kasbon (Rp)
              </label>
              <input
                type="number"
                min={0}
                step={10000}
                value={maxDraft}
                onChange={(e) => setMaxDraft(e.target.value)}
                placeholder="500000"
                className="w-44 px-3 py-2 rounded-lg border app-surface text-xs font-mono font-bold"
              />
            </div>
            <button
              type="submit"
              disabled={savingMax}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingMax ? 'Menyimpan...' : 'Simpan Batas'}</span>
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Form Input Kasbon (Semua Role) */}
        <form
          onSubmit={handleSubmitKasbon}
          className="lg:col-span-4 p-5 rounded-xl border app-surface space-y-3.5 h-fit"
        >
          <div>
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Banknote className="w-4 h-4 text-emerald-500" />
              <span>Catat / Ajukan Kasbon</span>
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Otomatis tercatat di Keuangan / Laporan sebagai <strong>Uang Keluar</strong> (Kasbon Karyawan) &amp; bisa dipotong/dicicil di slip gaji.
            </p>
          </div>

          <div className="text-xs space-y-3">
            <div>
              <label className="block font-medium mb-1">Karyawan</label>
              {isAdmin ? (
                <select
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                >
                  {sortedStaff.map((u) => (
                    <option key={u.ID_User} value={u.ID_User}>
                      {u.Nama_Lengkap} ({u.Role})
                    </option>
                  ))}
                  {sortedStaff.every((u) => u.ID_User !== currentUser.ID_User) && (
                    <option value={currentUser.ID_User}>
                      {currentUser.Nama_Lengkap} ({currentUser.Role})
                    </option>
                  )}
                </select>
              ) : (
                <div className="w-full px-3 py-2 rounded-lg border app-surface-muted font-semibold">
                  {currentUser.Nama_Lengkap} ({currentUser.Role})
                </div>
              )}
            </div>

            <div>
              <label className="block font-medium mb-1">Tanggal Kasbon</label>
              <input
                type="date"
                value={tanggal}
                onChange={(e) => setTanggal(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block font-medium">Nominal Kasbon (Rp)</label>
                {sisaKuotaForTarget !== null && (
                  <span className="text-[11px] font-mono text-[var(--text-muted)]">
                    Sisa: {formatRupiah(sisaKuotaForTarget)}
                  </span>
                )}
              </div>
              <input
                type="number"
                min={1}
                step={1000}
                value={nominalStr}
                onChange={(e) => setNominalStr(e.target.value)}
                required
                placeholder="Contoh: 100000"
                className={`w-full px-3 py-2 rounded-lg border app-surface-muted font-mono font-bold ${
                  exceedsLimit ? 'border-red-500 ring-1 ring-red-500/40' : ''
                }`}
              />
              {exceedsLimit && (
                <p className="mt-1 text-[11px] text-red-500 font-medium">
                  Melebihi sisa kuota ({formatRupiah(sisaKuotaForTarget || 0)} dari batas{' '}
                  {formatRupiah(maxKasbon)}).
                </p>
              )}
            </div>

            <div>
              <label className="block font-medium mb-1">Keterangan / Keperluan</label>
              <input
                type="text"
                maxLength={240}
                value={keterangan}
                onChange={(e) => setKeterangan(e.target.value)}
                placeholder="Contoh: Keperluan mendadak / bensin operasional"
                className="w-full px-3 py-2 rounded-lg border app-surface-muted"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || nominalNum <= 0 || exceedsLimit}
              className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Plus className="w-4 h-4" />
              <span>{submitting ? 'Menyimpan...' : 'Simpan Kasbon'}</span>
            </button>
          </div>
        </form>

        {/* Riwayat Kasbon */}
        <div className="lg:col-span-8 p-5 rounded-xl border app-surface space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold">
                {isAdmin ? 'Riwayat Kasbon Semua Karyawan' : 'Riwayat Kasbon Saya'}
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Menampilkan {filteredKasbon.length} dari {scopedKasbon.length} catatan kasbon
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg border app-surface-muted text-xs w-fit">
              {(['ALL', 'Belum Dipotong', 'Dicicil', 'Sudah Dipotong'] as KasbonStatusFilter[]).map(
                (st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer whitespace-nowrap ${
                      statusFilter === st
                        ? 'bg-emerald-600 text-white'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {st === 'ALL' ? 'Semua' : st}
                  </button>
                )
              )}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari ID kasbon, nama karyawan, keterangan, atau no. slip..."
                className="w-full pl-8 pr-3 py-2 rounded-lg border app-surface-muted text-xs"
              />
            </div>

            {isAdmin && (
              <select
                value={staffFilter}
                onChange={(e) => setStaffFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border app-surface-muted text-xs sm:w-52"
              >
                <option value="ALL">Semua Karyawan</option>
                {sortedStaff.map((u) => (
                  <option key={u.ID_User} value={u.ID_User}>
                    {u.Nama_Lengkap} ({u.Role})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                  <th className="py-2.5 pr-3 font-medium">Tanggal &amp; ID</th>
                  <th className="py-2.5 px-3 font-medium">Karyawan</th>
                  <th className="py-2.5 px-3 font-medium">Keterangan</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Nominal</th>
                  <th className="py-2.5 pl-3 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredKasbon.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                      Belum ada catatan kasbon pada filter ini.
                    </td>
                  </tr>
                )}
                {filteredKasbon.map((item) => {
                  const sisa = getRemainingKasbon(item);
                  const deducted = getDeductedKasbon(item);
                  const canDelete =
                    item.Status === 'Belum Dipotong' &&
                    (isAdmin || item.ID_User === currentUser.ID_User);
                  return (
                    <tr key={item.ID_Kasbon} className="hover:bg-[var(--bg-surface-muted)]/50">
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <div className="font-mono font-semibold">{item.ID_Kasbon}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {formatShortDateId(item.Tanggal)}
                        </div>
                        {item.ID_Pengeluaran && (
                          <div className="text-[10px] font-mono text-[var(--text-muted)]">
                            EXP: {item.ID_Pengeluaran}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-semibold">{item.Nama_Karyawan}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{item.Role}</div>
                      </td>
                      <td className="py-2.5 px-3 max-w-[220px]">
                        <div className="truncate">{item.Keterangan || '-'}</div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {item.Status === 'Sudah Dipotong' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Sudah Dipotong
                              {item.ID_Slip_Potongan ? ` (${item.ID_Slip_Potongan})` : ''}
                            </span>
                          </span>
                        ) : item.Status === 'Dicicil' ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 font-semibold text-sky-600 dark:text-sky-400">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              <span>Dicicil</span>
                            </span>
                            <div className="text-[10px] text-[var(--text-muted)] font-mono">
                              Terpotong: {formatRupiah(deducted)}
                              {item.ID_Slip_Potongan ? ` · ${item.ID_Slip_Potongan}` : ''}
                            </div>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            <span>Belum Dipotong</span>
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {item.Status === 'Dicicil' ? (
                          <div>
                            <div className="font-bold text-amber-600 dark:text-amber-400">
                              {formatRupiah(sisa)}
                            </div>
                            <div className="text-[10px] text-[var(--text-muted)]">
                              Total: {formatRupiah(item.Nominal)}
                            </div>
                          </div>
                        ) : (
                          <div className="font-bold">{formatRupiah(item.Nominal)}</div>
                        )}
                      </td>
                      <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                        {canDelete ? (
                          <button
                            type="button"
                            onClick={() => void handleDeleteKasbon(item)}
                            disabled={deletingId === item.ID_Kasbon}
                            title="Hapus Kasbon"
                            className="p-1.5 rounded-lg border app-surface-muted text-red-500 hover:opacity-80 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <span className="text-[11px] text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
