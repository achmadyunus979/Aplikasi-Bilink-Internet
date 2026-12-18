import React, { useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  Banknote,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Lock,
  MessageCircle,
  Printer,
  Save,
  Search,
  Settings2,
  Trash2,
  UserCheck,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  createGajiSlipDoc,
  deleteGajiSlipDoc,
  evaluateAbsensiPayrollEligibility,
  saveTarifGajiDoc,
  syncPublicGajiSlipSnapshot,
} from '../services/firestoreService.ts';
import {
  buildPublicGajiUrl,
  formatRupiah,
  formatShortDateId,
  formatUserFriendlyError,
  getCurrentMonth,
  getMonthStartDate,
  getTodayDate,
  normalizeWaNumber,
  parseBankList,
} from '../utils/format.ts';
import type {
  AbsensiRecord,
  GajiSlip,
  PaymentMethod,
  Pengeluaran,
  SettingsMap,
  TarifGaji,
  UserAccount,
} from '../types.ts';

interface GajiViewProps {
  workspaceUid: string;
  currentUser: UserAccount;
  staffList: UserAccount[];
  absensiList: AbsensiRecord[];
  tarifList: TarifGaji[];
  gajiList: GajiSlip[];
  allExpenses: Pengeluaran[];
  settings: SettingsMap;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onGoToPengeluaran?: () => void;
}

type AdminTab = 'bayar' | 'tarif' | 'riwayat';

export const GajiView: React.FC<GajiViewProps> = ({
  workspaceUid,
  currentUser,
  staffList,
  absensiList,
  tarifList,
  gajiList,
  allExpenses,
  settings,
  onNotify,
  onGoToPengeluaran,
}) => {
  const isAdmin = currentUser.Role === 'Admin';
  const [adminTab, setAdminTab] = useState<AdminTab>('bayar');

  // Payroll Calculation & Payment Form State (Admin Only)
  const [selectedStaffId, setSelectedStaffId] = useState<string>('');
  const [periodeMulai, setPeriodeMulai] = useState<string>(() => getMonthStartDate(getCurrentMonth()));
  const [periodeSelesai, setPeriodeSelesai] = useState<string>(() => getTodayDate());
  const [tanggalBayar, setTanggalBayar] = useState<string>(() => getTodayDate());
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [bonusStr, setBonusStr] = useState<string>('0');
  const [ketBonus, setKetBonus] = useState<string>('');
  const [potonganStr, setPotonganStr] = useState<string>('0');
  const [ketPotongan, setKetPotongan] = useState<string>('');
  const [metodeBayar, setMetodeBayar] = useState<PaymentMethod>('Tunai');
  const [bankTujuan, setBankTujuan] = useState<string>('');
  const [catatanSlip, setCatatanSlip] = useState<string>('');
  const [catatKeKeuangan, setCatatKeKeuangan] = useState<boolean>(true);
  const [paying, setPaying] = useState<boolean>(false);

  // Daily Rate Editor State (Admin Only)
  const [rateDrafts, setRateDrafts] = useState<
    Record<string, { tarif: string; noWa: string; catatan: string }>
  >({});
  const [savingRateId, setSavingRateId] = useState<string>('');

  // History Search & Filter
  const [searchHistory, setSearchHistory] = useState<string>('');
  const [filterStaffHistory, setFilterStaffHistory] = useState<string>('all');
  const [deletingSlipId, setDeletingSlipId] = useState<string>('');

  // Online Receipt Modal State
  const [receiptModalSlip, setReceiptModalSlip] = useState<GajiSlip | null>(null);
  const [copiedSlipLink, setCopiedSlipLink] = useState<boolean>(false);
  const [syncingReceipt, setSyncingReceipt] = useState<boolean>(false);

  const bankList = useMemo(() => parseBankList(settings.DAFTAR_BANK), [settings.DAFTAR_BANK]);

  const tarifMap = useMemo(() => {
    const map = new Map<string, TarifGaji>();
    for (const t of tarifList) map.set(t.ID_User, t);
    return map;
  }, [tarifList]);

  const activeOrAllStaff = useMemo(() => {
    return [...staffList].sort((a, b) => a.Nama_Lengkap.localeCompare(b.Nama_Lengkap));
  }, [staffList]);

  useEffect(() => {
    if (!isAdmin) return;
    if (!selectedStaffId && activeOrAllStaff.length > 0) {
      const preferred =
        activeOrAllStaff.find((u) => u.Status === 'Aktif' && u.Role !== 'Admin') ||
        activeOrAllStaff.find((u) => u.Status === 'Aktif') ||
        activeOrAllStaff[0];
      if (preferred) setSelectedStaffId(preferred.ID_User);
    }
  }, [isAdmin, activeOrAllStaff, selectedStaffId]);

  useEffect(() => {
    if (!isAdmin) return;
    const nextDrafts: Record<string, { tarif: string; noWa: string; catatan: string }> = {};
    for (const u of activeOrAllStaff) {
      const existing = tarifMap.get(u.ID_User);
      nextDrafts[u.ID_User] = {
        tarif: existing ? String(existing.Tarif_Harian) : '0',
        noWa: existing?.No_WA || '',
        catatan: existing?.Catatan || '',
      };
    }
    setRateDrafts(nextDrafts);
  }, [isAdmin, activeOrAllStaff, tarifMap]);

  useEffect(() => {
    if (metodeBayar === 'Transfer Bank' && !bankTujuan && bankList.length > 0) {
      setBankTujuan(`${bankList[0].bank} - ${bankList[0].noRek}`);
    }
  }, [metodeBayar, bankTujuan, bankList]);

  const selectedStaff = useMemo(
    () => activeOrAllStaff.find((u) => u.ID_User === selectedStaffId) || null,
    [activeOrAllStaff, selectedStaffId]
  );

  const selectedStaffTarif = useMemo(() => {
    if (!selectedStaffId) return null;
    return tarifMap.get(selectedStaffId) || null;
  }, [selectedStaffId, tarifMap]);

  const evaluations = useMemo(() => {
    if (!isAdmin || !selectedStaffId) return [];
    return evaluateAbsensiPayrollEligibility({
      absensiList,
      gajiList,
      settings,
      idUser: selectedStaffId,
      periodeMulai,
      periodeSelesai,
    });
  }, [isAdmin, selectedStaffId, absensiList, gajiList, settings, periodeMulai, periodeSelesai]);

  const eligibleEvaluationsKey = useMemo(
    () =>
      evaluations
        .filter((e) => e.eligible)
        .map((e) => e.record.Tanggal)
        .join(','),
    [evaluations]
  );

  useEffect(() => {
    if (!eligibleEvaluationsKey) {
      setSelectedDates([]);
      return;
    }
    setSelectedDates(eligibleEvaluationsKey.split(',').filter(Boolean));
  }, [eligibleEvaluationsKey]);

  const toggleSelectedDate = (tgl: string) => {
    setSelectedDates((prev) =>
      prev.includes(tgl) ? prev.filter((d) => d !== tgl) : [...prev, tgl].sort()
    );
  };

  const tarifHarianNum = Math.max(0, Number(selectedStaffTarif?.Tarif_Harian) || 0);
  const jumlahHariDipilih = selectedDates.length;
  const gajiPokok = tarifHarianNum * jumlahHariDipilih;
  const bonusNum = Math.max(0, Number(bonusStr) || 0);
  const potonganNum = Math.max(0, Number(potonganStr) || 0);
  const totalGajiBersih = Math.max(0, gajiPokok + bonusNum - potonganNum);

  const eligibleCount = evaluations.filter((e) => e.eligible).length;
  const alreadyPaidCount = evaluations.filter((e) => e.alreadyPaid).length;
  const ineligibleCount = evaluations.filter((e) => !e.eligible && !e.alreadyPaid).length;

  // STRICT ROLE ACCESS ISOLATION:
  // Non-admin roles can ONLY view their own salary slips.
  const visibleSlips = useMemo(() => {
    const q = searchHistory.trim().toLowerCase();
    const scoped = isAdmin
      ? gajiList.filter((s) => filterStaffHistory === 'all' || s.ID_User === filterStaffHistory)
      : gajiList.filter((s) => s.ID_User === currentUser.ID_User);

    if (!q) return scoped;
    return scoped.filter(
      (s) =>
        s.ID_Slip.toLowerCase().includes(q) ||
        s.Nama_Karyawan.toLowerCase().includes(q) ||
        s.Tanggal_Bayar.includes(q) ||
        s.Periode_Mulai.includes(q) ||
        s.Periode_Selesai.includes(q)
    );
  }, [isAdmin, gajiList, filterStaffHistory, currentUser.ID_User, searchHistory]);

  const totalVisibleDisbursed = useMemo(
    () => visibleSlips.reduce((sum, s) => sum + Number(s.Total_Gaji || 0), 0),
    [visibleSlips]
  );

  const handleSaveTarif = async (user: UserAccount) => {
    if (!isAdmin) return;
    const draft = rateDrafts[user.ID_User] || { tarif: '0', noWa: '', catatan: '' };
    const numericTarif = Math.max(0, Math.round(Number(draft.tarif) || 0));
    setSavingRateId(user.ID_User);
    try {
      await saveTarifGajiDoc(workspaceUid, {
        ID_User: user.ID_User,
        Nama_Karyawan: user.Nama_Lengkap,
        Tarif_Harian: numericTarif,
        No_WA: draft.noWa,
        Catatan: draft.catatan,
        Updated_By: currentUser.Nama_Lengkap,
      });
      onNotify(`Tarif gaji harian ${user.Nama_Lengkap} disimpan (${formatRupiah(numericTarif)}/hari).`, 'success');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingRateId('');
    }
  };

  const handlePayGaji = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !selectedStaff) return;

    if (tarifHarianNum <= 0 && selectedDates.length > 0 && bonusNum <= 0) {
      onNotify(
        `Tarif harian untuk ${selectedStaff.Nama_Lengkap} masih Rp 0. Atur nominal tarif harian terlebih dahulu di tab Tarif Harian Petugas.`,
        'error'
      );
      return;
    }

    if (selectedDates.length === 0 && bonusNum <= 0) {
      onNotify('Tidak ada tanggal absensi memenuhi syarat yang dipilih untuk dibayarkan.', 'error');
      return;
    }

    setPaying(true);
    try {
      const { slip, expenseId } = await createGajiSlipDoc(
        workspaceUid,
        gajiList,
        allExpenses,
        settings,
        {
          Tanggal_Bayar: tanggalBayar,
          Periode_Mulai: periodeMulai,
          Periode_Selesai: periodeSelesai,
          ID_User: selectedStaff.ID_User,
          Nama_Karyawan: selectedStaff.Nama_Lengkap,
          Role: selectedStaff.Role,
          No_WA: selectedStaffTarif?.No_WA || '',
          Tarif_Harian: tarifHarianNum,
          Tanggal_Absensi: selectedDates,
          Bonus: bonusNum,
          Keterangan_Bonus: ketBonus,
          Potongan: potonganNum,
          Keterangan_Potongan: ketPotongan,
          Metode_Bayar: metodeBayar,
          Bank_Tujuan: bankTujuan,
          Catatan: catatanSlip,
          Dibayar_Oleh: currentUser.Nama_Lengkap,
          Catat_Ke_Pengeluaran: catatKeKeuangan,
        }
      );

      setBonusStr('0');
      setKetBonus('');
      setPotonganStr('0');
      setKetPotongan('');
      setCatatanSlip('');
      setReceiptModalSlip(slip);
      setCopiedSlipLink(false);

      onNotify(
        expenseId
          ? `Gaji ${slip.Nama_Karyawan} sebesar ${formatRupiah(slip.Total_Gaji)} berhasil dibayar & dicatat ke Pengeluaran (${expenseId}).`
          : `Gaji ${slip.Nama_Karyawan} sebesar ${formatRupiah(slip.Total_Gaji)} berhasil dibayar.`,
        'success'
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setPaying(false);
    }
  };

  const handleOpenReceiptModal = async (slip: GajiSlip) => {
    setReceiptModalSlip(slip);
    setCopiedSlipLink(false);
    // Keep public slip snapshot up-to-date silently if user is viewing/sharing
    if (isAdmin) {
      setSyncingReceipt(true);
      try {
        await syncPublicGajiSlipSnapshot(workspaceUid, slip, settings);
      } catch {
        // ignore silent background sync errors
      } finally {
        setSyncingReceipt(false);
      }
    }
  };

  const handleCopySlipLink = async (slip: GajiSlip) => {
    const url = buildPublicGajiUrl(settings.LINK_INVOICE_BASE, slip.ID_Slip, workspaceUid);
    try {
      await syncPublicGajiSlipSnapshot(workspaceUid, slip, settings);
    } catch {
      // proceed even if already synced
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopiedSlipLink(true);
      onNotify('Link nota gaji online berhasil disalin.', 'success');
      setTimeout(() => setCopiedSlipLink(false), 2500);
    } catch {
      onNotify(`Salin link berikut: ${url}`, 'success');
    }
  };

  const handleSendWhatsAppSlip = async (slip: GajiSlip) => {
    try {
      await syncPublicGajiSlipSnapshot(workspaceUid, slip, settings);
    } catch {
      // proceed with existing link
    }
    const url = buildPublicGajiUrl(settings.LINK_INVOICE_BASE, slip.ID_Slip, workspaceUid);
    const staffWa = normalizeWaNumber(
      slip.No_WA || tarifMap.get(slip.ID_User)?.No_WA || ''
    );
    const message = [
      `*SLIP PEMBAYARAN GAJI - ${settings.NAMA_ISP || 'Bilink.net Pro'}*`,
      `No. Slip: ${slip.ID_Slip}`,
      `Nama: ${slip.Nama_Karyawan} (${slip.Role})`,
      `Periode: ${formatShortDateId(slip.Periode_Mulai)} s/d ${formatShortDateId(slip.Periode_Selesai)}`,
      `Kehadiran Sah: ${slip.Jumlah_Hari} hari × ${formatRupiah(slip.Tarif_Harian)} = ${formatRupiah(slip.Gaji_Pokok)}`,
      slip.Bonus > 0 ? `Bonus: +${formatRupiah(slip.Bonus)}` : '',
      slip.Potongan > 0 ? `Potongan: -${formatRupiah(slip.Potongan)}` : '',
      `*Total Diterima: ${formatRupiah(slip.Total_Gaji)}* (${slip.Metode_Bayar})`,
      `Tanggal Bayar: ${formatShortDateId(slip.Tanggal_Bayar)}`,
      '',
      `Lihat Nota Pembayaran Gaji Online:`,
      url,
    ]
      .filter(Boolean)
      .join('\n');

    const waUrl = staffWa
      ? `https://wa.me/${staffWa}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  const handleDeleteSlip = async (slip: GajiSlip) => {
    if (!isAdmin) return;
    setDeletingSlipId(slip.ID_Slip);
    try {
      await deleteGajiSlipDoc(workspaceUid, slip.ID_Slip);
      onNotify(
        `Slip gaji ${slip.ID_Slip} dihapus. Jika dicatat ke Pengeluaran (${slip.ID_Pengeluaran || '-'}), hapus manual di menu Keuangan bila perlu.`,
        'success'
      );
      if (receiptModalSlip?.ID_Slip === slip.ID_Slip) {
        setReceiptModalSlip(null);
      }
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setDeletingSlipId('');
    }
  };

  const locationPolicyText =
    settings.ABSENSI_LOKASI_MODE === 'wajib'
      ? `Wajib Lokasi (${settings.ABSENSI_LOKASI_NAMA || 'Kantor'} · radius ${
          settings.ABSENSI_RADIUS_METER || 100
        }m)`
      : 'Bebas Lokasi (Absen Masuk Sah)';

  return (
    <div className="space-y-6">
      {/* Header & Role Notice */}
      <div className="rounded-xl border app-surface p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-lg font-bold tracking-tight flex items-center gap-2">
            <Banknote className="w-5 h-5 text-emerald-500" />
            <span>{isAdmin ? 'Gaji Karyawan & Slip Online' : 'Slip Gaji Saya'}</span>
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            {isAdmin
              ? 'Atur tarif gaji harian per petugas, hitung otomatis dari absensi memenuhi syarat, bayar gaji & terbitkan nota pembayaran online.'
              : `Akses slip gaji pribadi untuk ${currentUser.Nama_Lengkap}. Demi privasi, Anda hanya dapat melihat slip gaji milik Anda sendiri.`}
          </p>
        </div>

        {isAdmin ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setAdminTab('bayar')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                adminTab === 'bayar'
                  ? 'bg-emerald-600 text-white'
                  : 'border app-surface-muted text-[var(--text-secondary)] hover:opacity-90'
              }`}
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>Hitung & Bayar Gaji</span>
            </button>
            <button
              type="button"
              onClick={() => setAdminTab('tarif')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                adminTab === 'tarif'
                  ? 'bg-emerald-600 text-white'
                  : 'border app-surface-muted text-[var(--text-secondary)] hover:opacity-90'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Tarif Harian Petugas</span>
            </button>
            <button
              type="button"
              onClick={() => setAdminTab('riwayat')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                adminTab === 'riwayat'
                  ? 'bg-emerald-600 text-white'
                  : 'border app-surface-muted text-[var(--text-secondary)] hover:opacity-90'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Riwayat Slip ({gajiList.length})</span>
            </button>
          </div>
        ) : (
          <div className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border app-surface-muted text-xs text-[var(--text-secondary)]">
            <Lock className="w-3.5 h-3.5 text-emerald-500" />
            <span>Privasi Terkunci · Khusus Slip Pribadi</span>
          </div>
        )}
      </div>

      {/* ADMIN TAB 1: HITUNG & BAYAR GAJI */}
      {isAdmin && adminTab === 'bayar' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 no-print">
          {/* Left: Period Selection & Attendance Audit */}
          <div className="xl:col-span-7 space-y-4">
            <div className="rounded-xl border app-surface p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-emerald-500" />
                  <span>1. Pilih Petugas & Periode Absensi</span>
                </h3>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Aturan lokasi aktif: <strong className="text-[var(--text-secondary)]">{locationPolicyText}</strong>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-[var(--text-muted)] mb-1">
                    Karyawan / Petugas
                  </label>
                  <select
                    value={selectedStaffId}
                    onChange={(e) => setSelectedStaffId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border app-input text-sm"
                  >
                    {activeOrAllStaff.map((u) => {
                      const t = tarifMap.get(u.ID_User);
                      return (
                        <option key={u.ID_User} value={u.ID_User}>
                          {u.Nama_Lengkap} ({u.Role}) —{' '}
                          {t ? `${formatRupiah(t.Tarif_Harian)}/hr` : 'Tarif belum diatur'}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-muted)] mb-1">
                    Periode Mulai
                  </label>
                  <input
                    type="date"
                    value={periodeMulai}
                    onChange={(e) => setPeriodeMulai(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border app-input text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-muted)] mb-1">
                    Periode Selesai
                  </label>
                  <input
                    type="date"
                    value={periodeSelesai}
                    onChange={(e) => setPeriodeSelesai(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border app-input text-sm font-mono"
                  />
                </div>
              </div>

              {selectedStaff && tarifHarianNum <= 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <span className="text-amber-600 dark:text-amber-300">
                    Tarif harian untuk <strong>{selectedStaff.Nama_Lengkap}</strong> masih Rp 0.
                  </span>
                  <button
                    type="button"
                    onClick={() => setAdminTab('tarif')}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0 cursor-pointer"
                  >
                    Atur Tarif Sekarang
                  </button>
                </div>
              )}

              {/* Eligibility KPI Strip */}
              <div className="grid grid-cols-3 gap-3 pt-1">
                <div className="rounded-lg border app-surface-muted p-3">
                  <div className="text-[11px] text-[var(--text-muted)]">Memenuhi Syarat</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-emerald-500">
                    {eligibleCount} hari
                  </div>
                </div>
                <div className="rounded-lg border app-surface-muted p-3">
                  <div className="text-[11px] text-[var(--text-muted)]">Sudah Dibayar</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-[var(--text-secondary)]">
                    {alreadyPaidCount} hari
                  </div>
                </div>
                <div className="rounded-lg border app-surface-muted p-3">
                  <div className="text-[11px] text-[var(--text-muted)]">Tidak Sah / Izin</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-rose-500">
                    {ineligibleCount} hari
                  </div>
                </div>
              </div>
            </div>

            {/* Attendance Eligibility List */}
            <div className="rounded-xl border app-surface overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold">
                  Rincian Absensi Periode ({evaluations.length} catatan)
                </h3>
                {eligibleCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedDates(
                        selectedDates.length === eligibleCount
                          ? []
                          : evaluations.filter((e) => e.eligible).map((e) => e.record.Tanggal)
                      )
                    }
                    className="text-xs font-semibold text-emerald-500 hover:underline cursor-pointer"
                  >
                    {selectedDates.length === eligibleCount ? 'Kosongkan Pilihan' : 'Pilih Semua Sah'}
                  </button>
                )}
              </div>

              {evaluations.length === 0 ? (
                <div className="p-8 text-center text-sm text-[var(--text-muted)]">
                  Tidak ada catatan absensi untuk {selectedStaff?.Nama_Lengkap || 'petugas ini'} pada rentang tanggal tersebut.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                        <th className="py-2.5 px-3 w-10">Pilih</th>
                        <th className="py-2.5 px-3">Tanggal</th>
                        <th className="py-2.5 px-3">Jam Kerja</th>
                        <th className="py-2.5 px-3">Status & Lokasi</th>
                        <th className="py-2.5 px-3">Kelayakan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {evaluations.map(({ record, eligible, alreadyPaid, reason }) => {
                        const checked = selectedDates.includes(record.Tanggal);
                        const isAutoOff =
                          record.Jam_Pulang === '23:59' &&
                          record.Catatan.includes('Off otomatis sistem');
                        return (
                          <tr
                            key={record.ID_Absensi}
                            className={!eligible ? 'opacity-65' : 'hover:bg-[var(--bg-surface-muted)]/40'}
                          >
                            <td className="py-2.5 px-3">
                              <input
                                type="checkbox"
                                disabled={!eligible}
                                checked={eligible && checked}
                                onChange={() => toggleSelectedDate(record.Tanggal)}
                                className="w-4 h-4 accent-emerald-600 rounded cursor-pointer disabled:cursor-not-allowed"
                              />
                            </td>
                            <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                              {formatShortDateId(record.Tanggal)}
                            </td>
                            <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                              <div>
                                {record.Jam_Masuk || '-'} – {record.Jam_Pulang || 'Belum Off'}
                              </div>
                              {isAutoOff && (
                                <span className="text-[10px] text-amber-500">
                                  Auto-Off 23:59
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold">{record.Status_Kehadiran}</div>
                              <div className="text-[11px] text-[var(--text-muted)]">
                                {record.Lokasi_Mode_Masuk === 'wajib'
                                  ? `Geofence (${record.Jarak_Masuk_Meter}m)`
                                  : 'Bebas Lokasi'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="inline-flex items-start gap-1.5">
                                {eligible ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                                ) : alreadyPaid ? (
                                  <BadgeCheck className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-0.5" />
                                ) : (
                                  <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                                )}
                                <span
                                  className={
                                    eligible
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : alreadyPaid
                                      ? 'text-sky-600 dark:text-sky-400'
                                      : 'text-rose-500'
                                  }
                                >
                                  {reason}
                                </span>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Right: Salary Computation & Pay Form */}
          <form onSubmit={handlePayGaji} className="xl:col-span-5 space-y-4">
            <div className="rounded-xl border app-surface p-5 space-y-4">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Wallet className="w-4 h-4 text-emerald-500" />
                <span>2. Rincian & Bayar Gaji</span>
              </h3>

              <div className="rounded-lg border app-surface-muted p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Petugas Penerima</span>
                  <span className="font-semibold">
                    {selectedStaff ? `${selectedStaff.Nama_Lengkap} (${selectedStaff.Role})` : '-'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Tarif Harian</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatRupiah(tarifHarianNum)} / hari
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Absensi Memenuhi Syarat Dipilih</span>
                  <span className="font-mono font-semibold tabular-nums">{jumlahHariDipilih} hari</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-[var(--border-hairline)] text-sm">
                  <span className="font-semibold">Subtotal Gaji Pokok</span>
                  <span className="font-mono font-bold tabular-nums">{formatRupiah(gajiPokok)}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[var(--text-muted)] mb-1">
                    Bonus / Lembur (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={bonusStr}
                    onChange={(e) => setBonusStr(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border app-input text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-muted)] mb-1">
                    Keterangan Bonus
                  </label>
                  <input
                    type="text"
                    value={ketBonus}
                    onChange={(e) => setKetBonus(e.target.value)}
                    placeholder="Misal: Lembur pasang baru"
                    maxLength={160}
                    className="w-full px-3 py-2 rounded-lg border app-input text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[var(--text-muted)] mb-1">
                    Potongan / Kasbon (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={potonganStr}
                    onChange={(e) => setPotonganStr(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border app-input text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-muted)] mb-1">
                    Keterangan Potongan
                  </label>
                  <input
                    type="text"
                    value={ketPotongan}
                    onChange={(e) => setKetPotongan(e.target.value)}
                    placeholder="Misal: Cicilan kasbon"
                    maxLength={160}
                    className="w-full px-3 py-2 rounded-lg border app-input text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[var(--text-muted)] mb-1">
                    Tanggal Pembayaran
                  </label>
                  <input
                    type="date"
                    required
                    value={tanggalBayar}
                    onChange={(e) => setTanggalBayar(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border app-input text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-muted)] mb-1">
                    Metode Pembayaran
                  </label>
                  <select
                    value={metodeBayar}
                    onChange={(e) => setMetodeBayar(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 rounded-lg border app-input text-sm"
                  >
                    <option value="Tunai">Tunai</option>
                    <option value="Transfer Bank">Transfer Bank</option>
                    <option value="QRIS">QRIS</option>
                  </select>
                </div>
              </div>

              {metodeBayar === 'Transfer Bank' && (
                <div>
                  <label className="block text-xs text-[var(--text-muted)] mb-1">
                    Rekening Sumber / Tujuan
                  </label>
                  <input
                    type="text"
                    value={bankTujuan}
                    onChange={(e) => setBankTujuan(e.target.value)}
                    placeholder="Contoh: BCA 8820194421 / Rekening Petugas"
                    maxLength={120}
                    className="w-full px-3 py-2 rounded-lg border app-input text-sm"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs text-[var(--text-muted)] mb-1">
                  Catatan Slip Gaji (Opsional)
                </label>
                <input
                  type="text"
                  value={catatanSlip}
                  onChange={(e) => setCatatanSlip(e.target.value)}
                  placeholder="Catatan tambahan pada nota gaji online..."
                  maxLength={300}
                  className="w-full px-3 py-2 rounded-lg border app-input text-sm"
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border app-surface-muted text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={catatKeKeuangan}
                  onChange={(e) => setCatatKeKeuangan(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600 rounded mt-0.5"
                />
                <span>
                  <strong className="block text-[var(--text-primary)]">
                    Catat otomatis ke Keuangan (Uang Keluar)
                  </strong>
                  <span className="text-[var(--text-muted)]">
                    Menambahkan pengeluaran kategori &ldquo;Gaji &amp; Operasional&rdquo; agar arus kas dan laba bersih otomatis terpotong.
                  </span>
                </span>
              </label>

              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  Total Gaji Dibayarkan
                </span>
                <span className="text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatRupiah(totalGajiBersih)}
                </span>
              </div>

              <button
                type="submit"
                disabled={paying || !selectedStaff || (selectedDates.length === 0 && bonusNum <= 0)}
                className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
              >
                <Banknote className="w-4 h-4" />
                <span>{paying ? 'Memproses Pembayaran...' : 'Bayar Gaji & Terbitkan Nota Online'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ADMIN TAB 2: TARIF HARIAN PER KARYAWAN */}
      {isAdmin && adminTab === 'tarif' && (
        <div className="rounded-xl border app-surface overflow-hidden no-print">
          <div className="p-5 border-b border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold">Pengaturan Tarif Gaji Harian per Karyawan / Petugas</h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Hanya Administrator ISP yang dapat mengatur atau mengubah nominal gaji harian. Nomor WhatsApp opsional untuk mengirim nota gaji online langsung.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
                  <th className="py-3 px-4">Karyawan</th>
                  <th className="py-3 px-4">Tarif Harian (Rp / Hari)</th>
                  <th className="py-3 px-4">No. WhatsApp (Opsional)</th>
                  <th className="py-3 px-4">Catatan</th>
                  <th className="py-3 px-4 text-right">Simpan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {activeOrAllStaff.map((u) => {
                  const draft = rateDrafts[u.ID_User] || { tarif: '0', noWa: '', catatan: '' };
                  return (
                    <tr key={u.ID_User}>
                      <td className="py-3 px-4">
                        <div className="font-semibold">{u.Nama_Lengkap}</div>
                        <div className="text-xs text-[var(--text-muted)] font-mono">
                          {u.ID_User} · {u.Role} · {u.Status}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <input
                          type="number"
                          min={0}
                          step={5000}
                          value={draft.tarif}
                          onChange={(e) =>
                            setRateDrafts((prev) => ({
                              ...prev,
                              [u.ID_User]: { ...draft, tarif: e.target.value },
                            }))
                          }
                          className="w-40 px-3 py-1.5 rounded-lg border app-input text-sm font-mono tabular-nums"
                        />
                      </td>
                      <td className="py-3 px-4">
                        <input
                          type="text"
                          value={draft.noWa}
                          onChange={(e) =>
                            setRateDrafts((prev) => ({
                              ...prev,
                              [u.ID_User]: { ...draft, noWa: e.target.value },
                            }))
                          }
                          placeholder="62812..."
                          maxLength={24}
                          className="w-40 px-3 py-1.5 rounded-lg border app-input text-sm font-mono"
                        />
                      </td>
                      <td className="py-3 px-4">
                        <input
                          type="text"
                          value={draft.catatan}
                          onChange={(e) =>
                            setRateDrafts((prev) => ({
                              ...prev,
                              [u.ID_User]: { ...draft, catatan: e.target.value },
                            }))
                          }
                          placeholder="Uang makan / jabatan..."
                          maxLength={200}
                          className="w-full min-w-[180px] px-3 py-1.5 rounded-lg border app-input text-sm"
                        />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          disabled={savingRateId === u.ID_User}
                          onClick={() => void handleSaveTarif(u)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{savingRateId === u.ID_User ? 'Menyimpan...' : 'Simpan'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SALARY SLIP HISTORY (Admin sees all; Kasir/Teknisi ONLY see their own) */}
      {(!isAdmin || adminTab === 'riwayat' || adminTab === 'bayar') && (
        <div className="rounded-xl border app-surface overflow-hidden no-print">
          <div className="p-5 border-b border-[var(--border-hairline)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold">
                {isAdmin ? 'Riwayat Pembayaran & Slip Gaji Karyawan' : 'Riwayat Slip Gaji Saya'}
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                {visibleSlips.length} slip ditemukan · Total:{' '}
                <strong className="font-mono text-emerald-500">
                  {formatRupiah(totalVisibleDisbursed)}
                </strong>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <select
                  value={filterStaffHistory}
                  onChange={(e) => setFilterStaffHistory(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border app-input text-xs"
                >
                  <option value="all">Semua Karyawan</option>
                  {activeOrAllStaff.map((u) => (
                    <option key={u.ID_User} value={u.ID_User}>
                      {u.Nama_Lengkap} ({u.Role})
                    </option>
                  ))}
                </select>
              )}

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchHistory}
                  onChange={(e) => setSearchHistory(e.target.value)}
                  placeholder="Cari no. slip / tanggal..."
                  className="pl-8 pr-3 py-1.5 rounded-lg border app-input text-xs w-52"
                />
              </div>

              {isAdmin && onGoToPengeluaran && (
                <button
                  type="button"
                  onClick={onGoToPengeluaran}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-90 cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Buka Keuangan</span>
                </button>
              )}
            </div>
          </div>

          {visibleSlips.length === 0 ? (
            <div className="p-8 text-center text-sm text-[var(--text-muted)]">
              Belum ada slip gaji yang tercatat.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
                    <th className="py-3 px-4">No. Slip & Tgl Bayar</th>
                    <th className="py-3 px-4">Karyawan</th>
                    <th className="py-3 px-4">Periode & Kehadiran</th>
                    <th className="py-3 px-4">Metode</th>
                    <th className="py-3 px-4 text-right">Total Diterima</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {visibleSlips.map((slip) => (
                    <tr key={slip.ID_Slip} className="hover:bg-[var(--bg-surface-muted)]/40">
                      <td className="py-3 px-4">
                        <div className="font-mono text-xs font-bold">{slip.ID_Slip}</div>
                        <div className="text-xs text-[var(--text-muted)]">
                          {formatShortDateId(slip.Tanggal_Bayar)}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold">{slip.Nama_Karyawan}</div>
                        <div className="text-xs text-[var(--text-muted)]">{slip.Role}</div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div>
                          {formatShortDateId(slip.Periode_Mulai)} –{' '}
                          {formatShortDateId(slip.Periode_Selesai)}
                        </div>
                        <div className="text-[var(--text-muted)] font-mono">
                          {slip.Jumlah_Hari} hr × {formatRupiah(slip.Tarif_Harian)}
                          {slip.Bonus > 0 ? ` + Bonus ${formatRupiah(slip.Bonus)}` : ''}
                          {slip.Potongan > 0 ? ` - Pot ${formatRupiah(slip.Potongan)}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="font-medium">{slip.Metode_Bayar}</div>
                        {slip.ID_Pengeluaran && (
                          <div className="text-[11px] font-mono text-[var(--text-muted)]">
                            Keuangan: {slip.ID_Pengeluaran}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-emerald-500">
                        {formatRupiah(slip.Total_Gaji)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleOpenReceiptModal(slip)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Nota Online</span>
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              disabled={deletingSlipId === slip.ID_Slip}
                              onClick={() => void handleDeleteSlip(slip)}
                              className="p-1.5 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                              title="Hapus Slip Gaji"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ONLINE SALARY PAYMENT RECEIPT MODAL */}
      {receiptModalSlip && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm overflow-y-auto"
          onClick={() => setReceiptModalSlip(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Nota Pembayaran Gaji Online"
        >
          <div
            className="w-full max-w-2xl my-8 rounded-2xl border app-surface overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3 no-print">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                <span className="text-sm font-bold truncate">
                  Nota Pembayaran Gaji Online · {receiptModalSlip.ID_Slip}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setReceiptModalSlip(null)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer shrink-0"
                aria-label="Tutup modal nota gaji"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Printable Receipt Body */}
            <div className="print-area p-6 sm:p-7 space-y-5 max-h-[75vh] overflow-y-auto">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--border-hairline)]">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-emerald-600 flex items-center justify-center shrink-0">
                    <Building2 className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <div className="text-base font-bold">{settings.NAMA_ISP || 'NetBill Pro'}</div>
                    {settings.ALAMAT_ISP && (
                      <div className="text-xs text-[var(--text-muted)]">{settings.ALAMAT_ISP}</div>
                    )}
                  </div>
                </div>
                <div className="sm:text-right">
                  <div className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>DIBAYAR / LUNAS</span>
                  </div>
                  <div className="text-xs font-mono text-[var(--text-muted)]">
                    {receiptModalSlip.ID_Slip}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {formatShortDateId(receiptModalSlip.Tanggal_Bayar)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="space-y-1">
                  <div className="text-[var(--text-muted)]">Diterima Oleh</div>
                  <div className="text-base font-bold text-[var(--text-primary)]">
                    {receiptModalSlip.Nama_Karyawan}
                  </div>
                  <div className="text-[var(--text-secondary)]">
                    Jabatan: <strong>{receiptModalSlip.Role}</strong> ({receiptModalSlip.ID_User})
                  </div>
                  <div className="text-[var(--text-muted)] flex items-center gap-1.5 pt-0.5">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>
                      Periode: {formatShortDateId(receiptModalSlip.Periode_Mulai)} s/d{' '}
                      {formatShortDateId(receiptModalSlip.Periode_Selesai)}
                    </span>
                  </div>
                </div>
                <div className="space-y-1 sm:text-right">
                  <div className="text-[var(--text-muted)]">Metode Pembayaran</div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    {receiptModalSlip.Metode_Bayar}
                    {receiptModalSlip.Bank_Tujuan ? ` (${receiptModalSlip.Bank_Tujuan})` : ''}
                  </div>
                  <div className="text-[var(--text-secondary)]">
                    Dibayarkan oleh: {receiptModalSlip.Dibayar_Oleh}
                  </div>
                  {receiptModalSlip.ID_Pengeluaran && (
                    <div className="font-mono text-[11px] text-[var(--text-muted)]">
                      Ref Keuangan: {receiptModalSlip.ID_Pengeluaran}
                    </div>
                  )}
                </div>
              </div>

              <div className="border-t border-b border-[var(--border-hairline)] py-3.5 space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <div>
                    <div className="font-semibold">
                      Gaji Harian ({receiptModalSlip.Jumlah_Hari} hari memenuhi syarat)
                    </div>
                    <div className="text-xs font-mono text-[var(--text-muted)]">
                      {receiptModalSlip.Jumlah_Hari} hari ×{' '}
                      {formatRupiah(receiptModalSlip.Tarif_Harian)}
                    </div>
                  </div>
                  <div className="font-mono font-semibold tabular-nums">
                    {formatRupiah(receiptModalSlip.Gaji_Pokok)}
                  </div>
                </div>

                {receiptModalSlip.Bonus > 0 && (
                  <div className="flex justify-between gap-3">
                    <div>
                      <div className="font-medium text-emerald-500">Bonus / Lembur</div>
                      {receiptModalSlip.Keterangan_Bonus && (
                        <div className="text-xs text-[var(--text-muted)]">
                          {receiptModalSlip.Keterangan_Bonus}
                        </div>
                      )}
                    </div>
                    <div className="font-mono font-semibold tabular-nums text-emerald-500">
                      +{formatRupiah(receiptModalSlip.Bonus)}
                    </div>
                  </div>
                )}

                {receiptModalSlip.Potongan > 0 && (
                  <div className="flex justify-between gap-3">
                    <div>
                      <div className="font-medium text-rose-500">Potongan / Kasbon</div>
                      {receiptModalSlip.Keterangan_Potongan && (
                        <div className="text-xs text-[var(--text-muted)]">
                          {receiptModalSlip.Keterangan_Potongan}
                        </div>
                      )}
                    </div>
                    <div className="font-mono font-semibold tabular-nums text-rose-500">
                      -{formatRupiah(receiptModalSlip.Potongan)}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-[var(--text-secondary)]">
                  Total Gaji Diterima
                </span>
                <span className="text-2xl font-bold font-mono tabular-nums text-emerald-500">
                  {formatRupiah(receiptModalSlip.Total_Gaji)}
                </span>
              </div>

              {receiptModalSlip.Tanggal_Absensi.length > 0 && (
                <div className="rounded-lg border app-surface-muted p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-[var(--text-secondary)]">
                    Tanggal Absensi Sah ({receiptModalSlip.Tanggal_Absensi.length} hari)
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                    {receiptModalSlip.Tanggal_Absensi.map((tgl) => (
                      <span
                        key={tgl}
                        className="px-2 py-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                      >
                        {formatShortDateId(tgl)}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {receiptModalSlip.Catatan && (
                <div className="text-xs text-[var(--text-muted)]">
                  Catatan: <span className="text-[var(--text-secondary)]">{receiptModalSlip.Catatan}</span>
                </div>
              )}
            </div>

            {/* Modal Action Footer */}
            <div className="px-5 py-3.5 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-90 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak / PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopySlipLink(receiptModalSlip)}
                  disabled={syncingReceipt}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-90 cursor-pointer"
                >
                  {copiedSlipLink ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedSlipLink ? 'Tersalin!' : 'Salin Link Nota Online'}</span>
                </button>
                <a
                  href={buildPublicGajiUrl(
                    settings.LINK_INVOICE_BASE,
                    receiptModalSlip.ID_Slip,
                    workspaceUid
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-90"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Buka Nota Online</span>
                </a>
              </div>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => void handleSendWhatsAppSlip(receiptModalSlip)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Kirim ke WhatsApp</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
