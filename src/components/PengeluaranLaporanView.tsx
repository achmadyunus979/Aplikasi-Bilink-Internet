import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  Download,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  createPemasukanDoc,
  createPengeluaranDoc,
  deletePemasukanDoc,
  deletePengeluaranDoc,
} from '../services/firestoreService.ts';
import {
  buildExpenseVoiceText,
  buildPemasukanVoiceText,
  markExpensePending,
  markPemasukanPending,
  speakExpenseAnnouncement,
  speakPemasukanAnnouncement,
  unmarkExpensePending,
  unmarkPemasukanPending,
  unlockAudioPlayback,
} from '../utils/aiVoice.ts';
import {
  formatBulanLabel,
  formatRupiah,
  formatShortDateId,
  getTodayDate,
  parseBankList,
} from '../utils/format.ts';
import { exportLaporanRekapExcel } from '../utils/sheetExport.ts';
import type {
  PaymentMethod,
  Pelanggan,
  Pembayaran,
  Pemasukan,
  Pengeluaran,
  SettingsMap,
} from '../types.ts';

interface PengeluaranLaporanViewProps {
  ownerUid: string;
  mode: 'keuangan' | 'laporan';
  bulan: string;
  onBulanChange: (bulan: string) => void;
  allExpenses: Pengeluaran[];
  allTransactions: Pembayaran[];
  allPemasukan?: Pemasukan[];
  customers?: Pelanggan[];
  settings?: Partial<SettingsMap>;
}

const INCOME_CATEGORIES = [
  'Pasang Baru (PSB)',
  'Pengembalian Kasbon',
  'Penjualan Perangkat',
  'Tambah Modal',
  'Jasa Instalasi / Maintenance',
  'Pemasukan Lainnya',
] as const;

const EXPENSE_CATEGORIES = [
  'Bandwidth Upstream',
  'Maintenance Kabel',
  'Listrik & Tower',
  'Gaji & Operasional',
  'Kasbon Karyawan',
  'Lainnya',
] as const;

type LedgerFilter = 'ALL' | 'KELUAR' | 'MASUK';
type PeriodFilterMode = 'tanggal' | 'bulan' | 'tahun';
type CashEntryMode = 'masuk' | 'keluar';

interface PaymentChannelBreakdown {
  key: string;
  label: string;
  sublabel: string;
  kind: 'cash' | 'transfer' | 'qris' | 'extra';
  jumlah_trx: number;
  total: number;
  transactions: Pembayaran[];
  incomes: Pemasukan[];
}

function parseBankTujuanParts(raw: string): { bankName: string; accountInfo: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'transfer bank') {
    return { bankName: '', accountInfo: '' };
  }
  const idx = trimmed.indexOf(' - ');
  if (idx >= 0) {
    return {
      bankName: trimmed.slice(0, idx).trim(),
      accountInfo: trimmed.slice(idx + 3).trim(),
    };
  }
  return { bankName: trimmed, accountInfo: '' };
}

function extractBankFromKeterangan(
  keterangan: string,
  metode: string
): { cleanKeterangan: string; bankTujuan: string } {
  const raw = String(keterangan || '').trim();
  if (metode !== 'Transfer Bank') {
    return { cleanKeterangan: raw, bankTujuan: '' };
  }
  const match = raw.match(/^(.*?)\s*\[([^\[\]]+)\]\s*$/);
  if (!match) return { cleanKeterangan: raw, bankTujuan: '' };
  return {
    cleanKeterangan: match[1].trim() || raw,
    bankTujuan: match[2].trim(),
  };
}

export const PengeluaranLaporanView: React.FC<PengeluaranLaporanViewProps> = ({
  ownerUid,
  mode,
  bulan,
  onBulanChange,
  allExpenses,
  allTransactions,
  allPemasukan = [],
  customers = [],
  settings,
}) => {
  const [cashEntryMode, setCashEntryMode] = useState<CashEntryMode>('masuk');
  const [tanggal, setTanggal] = useState(getTodayDate());
  const [kategori, setKategori] = useState<string>('Bandwidth Upstream');
  const [keterangan, setKeterangan] = useState('');
  const [nominal, setNominal] = useState(0);

  const [inTanggal, setInTanggal] = useState(getTodayDate());
  const [inKategori, setInKategori] = useState<string>(INCOME_CATEGORIES[0]);
  const [inMetode, setInMetode] = useState<PaymentMethod>('Tunai');
  const [inBankTujuan, setInBankTujuan] = useState('');
  const [inKeterangan, setInKeterangan] = useState('');
  const [inNominal, setInNominal] = useState(0);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>('ALL');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [expandedChannelKey, setExpandedChannelKey] = useState<string | null>(null);
  const [channelSearch, setChannelSearch] = useState('');

  const [periodMode, setPeriodMode] = useState<PeriodFilterMode>('bulan');
  const [filterDate, setFilterDate] = useState(() => getTodayDate());
  const [filterYear, setFilterYear] = useState(
    () => bulan.slice(0, 4) || getTodayDate().slice(0, 4)
  );

  const availableYears = useMemo(() => {
    const yearSet = new Set<string>([
      getTodayDate().slice(0, 4),
      bulan.slice(0, 4),
      filterYear,
    ]);
    for (const t of allTransactions) {
      if (/^\d{4}/.test(t.Bulan_Tagihan)) yearSet.add(t.Bulan_Tagihan.slice(0, 4));
      if (/^\d{4}/.test(t.Tanggal_Bayar)) yearSet.add(t.Tanggal_Bayar.slice(0, 4));
    }
    for (const e of allExpenses) {
      if (/^\d{4}/.test(e.Tanggal)) yearSet.add(e.Tanggal.slice(0, 4));
    }
    for (const inc of allPemasukan) {
      if (/^\d{4}/.test(inc.Tanggal)) yearSet.add(inc.Tanggal.slice(0, 4));
    }
    return Array.from(yearSet)
      .filter((y) => /^\d{4}$/.test(y))
      .sort((a, b) => b.localeCompare(a));
  }, [allTransactions, allExpenses, allPemasukan, bulan, filterYear]);

  const periodLabel = useMemo(() => {
    if (periodMode === 'tanggal') return formatShortDateId(filterDate) || filterDate;
    if (periodMode === 'tahun') return `Tahun ${filterYear}`;
    return formatBulanLabel(bulan);
  }, [periodMode, filterDate, filterYear, bulan]);

  const exportPeriodKey = useMemo(() => {
    if (periodMode === 'tanggal') return filterDate;
    if (periodMode === 'tahun') return filterYear;
    return bulan;
  }, [periodMode, filterDate, filterYear, bulan]);

  const expenses = useMemo(() => {
    if (periodMode === 'tanggal') {
      return allExpenses.filter((e) => e.Tanggal === filterDate);
    }
    if (periodMode === 'tahun') {
      return allExpenses.filter((e) => e.Tanggal.slice(0, 4) === filterYear);
    }
    return allExpenses.filter((e) => e.Tanggal.slice(0, 7) === bulan);
  }, [allExpenses, periodMode, filterDate, filterYear, bulan]);

  const pemasukanTambahan = useMemo(() => {
    if (periodMode === 'tanggal') {
      return allPemasukan.filter((m) => m.Tanggal === filterDate);
    }
    if (periodMode === 'tahun') {
      return allPemasukan.filter((m) => m.Tanggal.slice(0, 4) === filterYear);
    }
    return allPemasukan.filter((m) => m.Tanggal.slice(0, 7) === bulan);
  }, [allPemasukan, periodMode, filterDate, filterYear, bulan]);

  const transaksi = useMemo(() => {
    if (periodMode === 'tanggal') {
      return allTransactions.filter((t) => t.Tanggal_Bayar === filterDate);
    }
    if (mode === 'keuangan') {
      // Keuangan = arus kas aktual berdasarkan Tanggal_Bayar (waktu uang diterima)
      if (periodMode === 'tahun') {
        return allTransactions.filter((t) => t.Tanggal_Bayar.slice(0, 4) === filterYear);
      }
      return allTransactions.filter((t) => t.Tanggal_Bayar.slice(0, 7) === bulan);
    }
    // Laporan = rekap tagihan sesuai Bulan_Tagihan (tunggakan bulan lalu yang dibayar belakangan tetap masuk ke bulannya)
    if (periodMode === 'tahun') {
      return allTransactions.filter((t) => t.Bulan_Tagihan.slice(0, 4) === filterYear);
    }
    return allTransactions.filter((t) => t.Bulan_Tagihan === bulan);
  }, [allTransactions, mode, periodMode, filterDate, filterYear, bulan]);

  const crossMonthCount = useMemo(
    () =>
      transaksi.filter(
        (t) =>
          /^\d{4}-\d{2}/.test(t.Tanggal_Bayar) &&
          /^\d{4}-\d{2}$/.test(t.Bulan_Tagihan) &&
          t.Tanggal_Bayar.slice(0, 7) !== t.Bulan_Tagihan
      ).length,
    [transaksi]
  );

  const piutangBulan = periodMode === 'tanggal' && /^\d{4}-\d{2}/.test(filterDate)
    ? filterDate.slice(0, 7)
    : bulan;

  const piutangStats = useMemo(() => {
    const paidIds = new Set(
      allTransactions.filter((t) => t.Bulan_Tagihan === piutangBulan).map((t) => t.ID_Pelanggan)
    );
    let total = 0;
    let count = 0;
    for (const c of customers) {
      if (c.Status_Layanan !== 'Nonaktif' && !paidIds.has(c.ID_Pelanggan)) {
        total += Number(c.Harga_Langganan) || 0;
        count++;
      }
    }
    return { total, count };
  }, [customers, allTransactions, piutangBulan]);

  const qrisEnabled = settings?.QRIS_DISPLAY_ENABLED !== 'false';

  const configuredBanks = useMemo(
    () => parseBankList(settings?.DAFTAR_BANK),
    [settings?.DAFTAR_BANK]
  );

  useEffect(() => {
    if (!qrisEnabled && inMetode === 'QRIS') {
      setInMetode('Tunai');
    }
  }, [qrisEnabled, inMetode]);

  useEffect(() => {
    if (configuredBanks.length > 0 && !inBankTujuan) {
      setInBankTujuan(`${configuredBanks[0].bank} - ${configuredBanks[0].noRek}`);
    }
  }, [configuredBanks, inBankTujuan]);

  const laporan = useMemo(() => {
    const petugasMap = new Map<string, { petugas: string; jumlah_trx: number; total: number }>();
    const metodeMap = new Map<string, { metode: string; jumlah_trx: number; total: number }>();
    const channelMap = new Map<string, PaymentChannelBreakdown>();
    const kategoriMap = new Map<string, { kategori: string; count: number; total: number }>();

    const qrisEnabled = settings?.QRIS_DISPLAY_ENABLED !== 'false';

    channelMap.set('CASH', {
      key: 'CASH',
      label: 'Via Cash (Tunai)',
      sublabel: 'Pembayaran tunai langsung',
      kind: 'cash',
      jumlah_trx: 0,
      total: 0,
      transactions: [],
      incomes: [],
    });

    const bankNameCount = new Map<string, number>();
    for (const b of configuredBanks) {
      const bName = b.bank.trim();
      if (!bName) continue;
      bankNameCount.set(bName.toLowerCase(), (bankNameCount.get(bName.toLowerCase()) || 0) + 1);
    }

    for (const b of configuredBanks) {
      const bName = b.bank.trim();
      const bRek = b.noRek.trim();
      if (!bName) continue;
      const rawKey = bRek ? `${bName} - ${bRek}` : bName;
      const key = `BANK:${rawKey.toLowerCase()}`;
      channelMap.set(key, {
        key,
        label: `Via Transfer ${bName}`,
        sublabel: [bRek, b.atasNama ? `a.n ${b.atasNama}` : ''].filter(Boolean).join(' · '),
        kind: 'transfer',
        jumlah_trx: 0,
        total: 0,
        transactions: [],
        incomes: [],
      });
    }

    if (qrisEnabled) {
      channelMap.set('QRIS', {
        key: 'QRIS',
        label: 'Via QRIS',
        sublabel: 'Scan kode QRIS',
        kind: 'qris',
        jumlah_trx: 0,
        total: 0,
        transactions: [],
        incomes: [],
      });
    }

    let totalPemasukanTagihan = 0;
    let totalPemasukanTambahan = 0;

    for (const t of transaksi) {
      const nom = Number(t.Nominal_Bayar) || 0;
      totalPemasukanTagihan += nom;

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

      if (mKey === 'Tunai') {
        const entry = channelMap.get('CASH')!;
        entry.jumlah_trx += 1;
        entry.total += nom;
        entry.transactions.push(t);
      } else if (mKey === 'QRIS') {
        let entry = channelMap.get('QRIS');
        if (!entry) {
          entry = {
            key: 'QRIS',
            label: 'Via QRIS',
            sublabel: 'Scan kode QRIS',
            kind: 'qris',
            jumlah_trx: 0,
            total: 0,
            transactions: [],
            incomes: [],
          };
          channelMap.set('QRIS', entry);
        }
        entry.jumlah_trx += 1;
        entry.total += nom;
        entry.transactions.push(t);
      } else {
        const rawBank = (t.Bank_Tujuan || '').trim();
        const { bankName, accountInfo } = parseBankTujuanParts(rawBank);
        if (!bankName) {
          const otherKey = 'BANK:__OTHER__';
          let entry = channelMap.get(otherKey);
          if (!entry) {
            entry = {
              key: otherKey,
              label: 'Via Transfer Bank (Lainnya)',
              sublabel: 'Rekening tujuan belum tercatat',
              kind: 'transfer',
              jumlah_trx: 0,
              total: 0,
              transactions: [],
              incomes: [],
            };
            channelMap.set(otherKey, entry);
          }
          entry.jumlah_trx += 1;
          entry.total += nom;
          entry.transactions.push(t);
        } else {
          const exactKey = `BANK:${rawBank.toLowerCase()}`;
          let entry = channelMap.get(exactKey);
          if (!entry && !accountInfo && bankNameCount.get(bankName.toLowerCase()) === 1) {
            const matched = configuredBanks.find(
              (b) => b.bank.trim().toLowerCase() === bankName.toLowerCase()
            );
            if (matched) {
              const matchedRaw = matched.noRek.trim()
                ? `${matched.bank.trim()} - ${matched.noRek.trim()}`
                : matched.bank.trim();
              entry = channelMap.get(`BANK:${matchedRaw.toLowerCase()}`);
            }
          }
          if (!entry) {
            entry = {
              key: exactKey,
              label: `Via Transfer ${bankName}`,
              sublabel: accountInfo || 'Transfer rekening / e-wallet',
              kind: 'transfer',
              jumlah_trx: 0,
              total: 0,
              transactions: [],
              incomes: [],
            };
            channelMap.set(exactKey, entry);
          }
          entry.jumlah_trx += 1;
          entry.total += nom;
          entry.transactions.push(t);
        }
      }
    }

    if (pemasukanTambahan.length > 0) {
      const extraChannel: PaymentChannelBreakdown = {
        key: 'PEMASUKAN_TAMBAHAN',
        label: 'Uang Masuk Tambahan (Non-Tagihan)',
        sublabel: 'Pasang baru, penjualan perangkat, tambah modal, dll.',
        kind: 'extra',
        jumlah_trx: 0,
        total: 0,
        transactions: [],
        incomes: [],
      };
      for (const inc of pemasukanTambahan) {
        const nom = Number(inc.Nominal) || 0;
        totalPemasukanTambahan += nom;
        extraChannel.jumlah_trx += 1;
        extraChannel.total += nom;
        extraChannel.incomes.push(inc);

        const mKey = inc.Metode_Bayar || 'Tunai';
        const curM = metodeMap.get(mKey) || { metode: mKey, jumlah_trx: 0, total: 0 };
        curM.jumlah_trx += 1;
        curM.total += nom;
        metodeMap.set(mKey, curM);
      }
      extraChannel.incomes.sort(
        (a, b) => b.Tanggal.localeCompare(a.Tanggal) || b.ID_Pemasukan.localeCompare(a.ID_Pemasukan)
      );
      channelMap.set('PEMASUKAN_TAMBAHAN', extraChannel);
    }

    const totalPemasukan = totalPemasukanTagihan + totalPemasukanTambahan;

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

    for (const ch of channelMap.values()) {
      ch.transactions.sort(
        (a, b) =>
          b.Tanggal_Bayar.localeCompare(a.Tanggal_Bayar) ||
          a.Nama_Pelanggan.localeCompare(b.Nama_Pelanggan) ||
          b.ID_Transaksi.localeCompare(a.ID_Transaksi)
      );
    }

    const perChannel = Array.from(channelMap.values()).sort((a, b) => {
      if ((b.total > 0) !== (a.total > 0)) return b.total > 0 ? 1 : -1;
      if (b.total !== a.total) return b.total - a.total;
      if (b.jumlah_trx !== a.jumlah_trx) return b.jumlah_trx - a.jumlah_trx;
      return a.label.localeCompare(b.label);
    });

    return {
      bulan,
      perPetugas: Array.from(petugasMap.values()).sort((a, b) => b.total - a.total),
      perMetode: Array.from(metodeMap.values()).sort((a, b) => b.total - a.total),
      perChannel,
      perKategori: Array.from(kategoriMap.values()).sort((a, b) => b.total - a.total),
      totalPemasukan,
      totalPemasukanTagihan,
      totalPemasukanTambahan,
      totalPengeluaran,
      labaBersih: totalPemasukan - totalPengeluaran,
    };
  }, [bulan, transaksi, pemasukanTambahan, expenses, configuredBanks, settings?.QRIS_DISPLAY_ENABLED]);

  const ledgerRows = useMemo(() => {
    type LedgerEntry = {
      id: string;
      tanggal: string;
      jenis: 'MASUK' | 'KELUAR';
      entryType: 'pembayaran' | 'pemasukan' | 'pengeluaran';
      judul: string;
      subjudul: string;
      nominal: number;
      canDelete: boolean;
    };

    const items: LedgerEntry[] = [];

    if (ledgerFilter === 'ALL' || ledgerFilter === 'MASUK') {
      for (const t of transaksi) {
        const isCrossMonth =
          /^\d{4}-\d{2}/.test(t.Tanggal_Bayar) && t.Tanggal_Bayar.slice(0, 7) !== t.Bulan_Tagihan;
        items.push({
          id: t.ID_Transaksi,
          tanggal: t.Tanggal_Bayar,
          jenis: 'MASUK',
          entryType: 'pembayaran',
          judul: `Tagihan ${t.Nama_Pelanggan} · ${formatBulanLabel(t.Bulan_Tagihan)}`,
          subjudul: `${t.Metode_Bayar}${t.Bank_Tujuan ? ` (${t.Bank_Tujuan})` : ''} · Petugas: ${t.Petugas_Penerima}${isCrossMonth ? ' · Lintas bulan' : ''}`,
          nominal: Number(t.Nominal_Bayar) || 0,
          canDelete: false,
        });
      }

      for (const inc of pemasukanTambahan) {
        const { cleanKeterangan, bankTujuan } = extractBankFromKeterangan(
          inc.Keterangan,
          inc.Metode_Bayar
        );
        items.push({
          id: inc.ID_Pemasukan,
          tanggal: inc.Tanggal,
          jenis: 'MASUK',
          entryType: 'pemasukan',
          judul: inc.Kategori,
          subjudul: `${cleanKeterangan} · ${inc.Metode_Bayar}${bankTujuan ? ` (${bankTujuan})` : ''}`,
          nominal: Number(inc.Nominal) || 0,
          canDelete: true,
        });
      }
    }

    if (ledgerFilter === 'ALL' || ledgerFilter === 'KELUAR') {
      for (const exp of expenses) {
        items.push({
          id: exp.ID_Pengeluaran,
          tanggal: exp.Tanggal,
          jenis: 'KELUAR',
          entryType: 'pengeluaran',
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
  }, [transaksi, pemasukanTambahan, expenses, ledgerFilter, ledgerSearch]);

  const handleAddIncome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inKeterangan.trim() || inNominal <= 0) return;
    const cleanKet = inKeterangan.trim();
    unlockAudioPlayback();
    markPemasukanPending(inTanggal, inKategori, inNominal);
    setSaving(true);
    setError('');
    try {
      const bankSuffix =
        inMetode === 'Transfer Bank' && inBankTujuan.trim()
          ? ` [${inBankTujuan.trim()}]`
          : '';
      const maxBaseLen = Math.max(1, 300 - bankSuffix.length);
      const savedKeterangan = bankSuffix
        ? `${cleanKet.slice(0, maxBaseLen).trim()}${bankSuffix}`
        : cleanKet.slice(0, 300);
      await createPemasukanDoc(ownerUid, allPemasukan, {
        Tanggal: inTanggal,
        Kategori: inKategori,
        Keterangan: savedKeterangan,
        Metode_Bayar: inMetode,
        Nominal: inNominal,
      });
      if (settings?.AI_VOICE_ENABLED !== 'false') {
        const text = buildPemasukanVoiceText({
          kategori: inKategori,
          keterangan: cleanKet,
          nominal: inNominal,
          metodeBayar: inMetode,
          isRemote: false,
        });
        void speakPemasukanAnnouncement(
          text,
          settings?.AI_VOICE_NAME || 'Kore',
          settings?.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini'
        );
      }
      setInKeterangan('');
      setInNominal(0);
    } catch (err) {
      unmarkPemasukanPending(inTanggal, inKategori, inNominal);
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keterangan.trim() || nominal <= 0) return;
    const cleanKet = keterangan.trim();
    unlockAudioPlayback();
    markExpensePending(tanggal, kategori, nominal);
    setSaving(true);
    setError('');
    try {
      await createPengeluaranDoc(ownerUid, allExpenses, {
        Tanggal: tanggal,
        Kategori: kategori,
        Keterangan: cleanKet,
        Nominal: nominal,
      });
      if (settings?.AI_VOICE_ENABLED !== 'false') {
        const text = buildExpenseVoiceText({
          kategori,
          keterangan: cleanKet,
          nominal,
          isRemote: false,
        });
        void speakExpenseAnnouncement(
          text,
          settings?.AI_VOICE_NAME || 'Kore',
          settings?.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini'
        );
      }
      setKeterangan('');
      setNominal(0);
    } catch (err) {
      unmarkExpensePending(tanggal, kategori, nominal);
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLedgerRow = async (
    id: string,
    entryType: 'pembayaran' | 'pemasukan' | 'pengeluaran'
  ) => {
    setError('');
    try {
      if (entryType === 'pemasukan') {
        await deletePemasukanDoc(ownerUid, id);
      } else if (entryType === 'pengeluaran') {
        await deletePengeluaranDoc(ownerUid, id);
      }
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
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight">
            {mode === 'keuangan' ? 'Keuangan & Arus Kas' : 'Laporan & Rekap Bulan Tagihan'}
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            {mode === 'keuangan'
              ? `Arus kas aktual sesuai tanggal bayar (bayar multi-bulan atau pelunasan masuk ke bulan saat dibayar) · ${periodLabel}`
              : periodMode === 'tanggal'
              ? `Rekap setoran petugas & metode bayar berdasarkan tanggal bayar ${periodLabel}`
              : `Rekap pendapatan sesuai bulan tagihan (tunggakan bulan lalu yang dibayar di bulan lain tetap masuk ke bulannya) · ${periodLabel}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg border app-surface-muted text-xs">
            {(
              [
                { key: 'tanggal', label: 'Tanggal' },
                { key: 'bulan', label: 'Bulan' },
                { key: 'tahun', label: 'Tahun' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setPeriodMode(opt.key)}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  periodMode === opt.key
                    ? 'bg-emerald-600 text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {periodMode === 'tanggal' && (
            <input
              type="date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              aria-label="Filter tanggal keuangan"
              className="px-3 py-2 rounded-lg border app-surface text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          )}

          {periodMode === 'bulan' && (
            <input
              type="month"
              value={bulan}
              onChange={(e) => {
                onBulanChange(e.target.value);
                if (/^\d{4}/.test(e.target.value)) {
                  setFilterYear(e.target.value.slice(0, 4));
                }
              }}
              aria-label="Filter bulan keuangan"
              className="px-3 py-2 rounded-lg border app-surface text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          )}

          {periodMode === 'tahun' && (
            <select
              value={filterYear}
              onChange={(e) => setFilterYear(e.target.value)}
              aria-label="Filter tahun keuangan"
              className="px-3 py-2 rounded-lg border app-surface text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  Tahun {yr}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() =>
              exportLaporanRekapExcel(
                exportPeriodKey,
                laporan.perPetugas,
                laporan.perChannel.map((ch) => ({
                  metode: ch.sublabel ? `${ch.label} (${ch.sublabel})` : ch.label,
                  jumlah_trx: ch.jumlah_trx,
                  total: ch.total,
                })),
                transaksi,
                expenses,
                mode === 'keuangan' ? 'Keuangan_Kas' : 'Laporan_Tagihan',
                pemasukanTambahan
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
              <div className="text-xs font-medium text-[var(--text-muted)]">
                Uang Masuk (Tagihan &amp; Kas Masuk)
              </div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatRupiah(laporan.totalPemasukan)}
              </div>
              <div className="mt-2 text-xs text-[var(--text-secondary)]">
                {transaksi.length} tagihan
                {pemasukanTambahan.length > 0
                  ? ` + ${pemasukanTambahan.length} uang masuk`
                  : ''}
                {crossMonthCount > 0 ? ` (${crossMonthCount} lintas bulan)` : ''}
              </div>
            </div>

            <div className="p-5 rounded-xl border app-surface">
              <div className="text-xs font-medium text-[var(--text-muted)]">
                Uang Keluar (Pengeluaran &amp; Gaji)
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
                Piutang Belum Tertagih ({formatBulanLabel(piutangBulan)})
              </div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums">
                {formatRupiah(piutangStats.total)}
              </div>
              <div className="mt-2 text-xs text-[var(--text-secondary)]">
                {piutangStats.count} pelanggan aktif belum bayar
              </div>
            </div>
          </div>

          {/* Cash Breakdown by Payment Channel (Cash, BRI, DANA, QRIS, etc.) & Expense Category */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 p-5 rounded-xl border app-surface space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold">Detail Nominal Pembayaran</h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Rincian via Cash, Transfer Bank (BRI, BCA, dll), E-Wallet (DANA, dll) &amp; QRIS · {periodLabel}
                  </p>
                </div>
                <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                  {formatRupiah(laporan.totalPemasukan)}
                </span>
              </div>

              <div className="space-y-2.5">
                {laporan.perChannel.map((ch) => {
                  const pct =
                    laporan.totalPemasukan > 0
                      ? Math.round((ch.total / laporan.totalPemasukan) * 100)
                      : 0;
                  const barColor =
                    ch.kind === 'cash'
                      ? 'bg-emerald-500'
                      : ch.kind === 'qris'
                      ? 'bg-violet-500'
                      : ch.kind === 'extra'
                      ? 'bg-teal-500'
                      : 'bg-sky-500';
                  const isExpanded = expandedChannelKey === ch.key;
                  const q = channelSearch.trim().toLowerCase();
                  const filteredTx =
                    isExpanded && q
                      ? ch.transactions.filter(
                          (t) =>
                            t.Nama_Pelanggan.toLowerCase().includes(q) ||
                            t.ID_Transaksi.toLowerCase().includes(q) ||
                            t.Petugas_Penerima.toLowerCase().includes(q)
                        )
                      : ch.transactions;
                  const filteredIncomes =
                    isExpanded && q
                      ? ch.incomes.filter(
                          (inc) =>
                            inc.Kategori.toLowerCase().includes(q) ||
                            inc.Keterangan.toLowerCase().includes(q) ||
                            inc.ID_Pemasukan.toLowerCase().includes(q)
                        )
                      : ch.incomes;
                  const totalItemsInChannel = ch.transactions.length + ch.incomes.length;

                  return (
                    <div
                      key={ch.key}
                      className={`rounded-lg border transition-colors ${
                        isExpanded
                          ? 'border-[var(--border-hairline)] bg-[var(--bg-surface-muted)]/40'
                          : 'border-transparent hover:bg-[var(--bg-surface-muted)]/35'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedChannelKey((prev) => (prev === ch.key ? null : ch.key));
                          setChannelSearch('');
                        }}
                        aria-expanded={isExpanded}
                        className="w-full text-left p-2 -mx-0 space-y-1.5 cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-semibold flex items-center gap-1.5">
                              <span className="truncate">{ch.label}</span>
                              <ChevronDown
                                className={`w-3.5 h-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
                                  isExpanded ? 'rotate-180 text-sky-400' : ''
                                }`}
                              />
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] truncate">
                              {ch.sublabel ? `${ch.sublabel} · ` : ''}
                              {ch.jumlah_trx} transaksi ({pct}%)
                            </div>
                          </div>
                          <span className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                            {formatRupiah(ch.total)}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[var(--bg-surface-muted)] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${barColor} transition-all`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="px-2.5 pb-2.5 pt-1 space-y-2 border-t border-[var(--border-hairline)]">
                          {totalItemsInChannel > 5 && (
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                              <input
                                type="text"
                                value={channelSearch}
                                onChange={(e) => setChannelSearch(e.target.value)}
                                placeholder={`Cari di ${ch.label}...`}
                                className="w-full pl-8 pr-3 py-1.5 rounded-lg border app-surface text-[11px]"
                              />
                            </div>
                          )}

                          {filteredTx.length === 0 && filteredIncomes.length === 0 ? (
                            <div className="py-3 text-center text-[11px] text-[var(--text-muted)]">
                              {totalItemsInChannel === 0
                                ? 'Belum ada pemasukan melalui metode ini pada periode ini.'
                                : 'Tidak ada data yang cocok dengan pencarian.'}
                            </div>
                          ) : (
                            <div className="max-h-64 overflow-y-auto divide-y divide-[var(--border-hairline)]">
                              {filteredTx.map((t) => (
                                <div
                                  key={t.ID_Transaksi}
                                  className="py-2 flex items-start justify-between gap-3 text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold truncate">
                                      {t.Nama_Pelanggan}
                                    </div>
                                    <div className="text-[11px] text-[var(--text-muted)] truncate">
                                      {formatShortDateId(t.Tanggal_Bayar)} · Tagihan{' '}
                                      {formatBulanLabel(t.Bulan_Tagihan)} · {t.Petugas_Penerima}
                                    </div>
                                    {t.Catatan && (
                                      <div className="text-[10px] text-[var(--text-muted)] truncate">
                                        {t.Catatan}
                                      </div>
                                    )}
                                  </div>
                                  <div className="text-right shrink-0">
                                    <div className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                                      {formatRupiah(t.Nominal_Bayar)}
                                    </div>
                                    <div className="text-[10px] font-mono text-[var(--text-muted)]">
                                      {t.ID_Transaksi}
                                    </div>
                                  </div>
                                </div>
                              ))}
                              {filteredIncomes.map((inc) => {
                                const { cleanKeterangan, bankTujuan } = extractBankFromKeterangan(
                                  inc.Keterangan,
                                  inc.Metode_Bayar
                                );
                                return (
                                <div
                                  key={inc.ID_Pemasukan}
                                  className="py-2 flex items-start justify-between gap-3 text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold truncate">{inc.Kategori}</div>
                                    <div className="text-[11px] text-[var(--text-muted)] truncate">
                                      {formatShortDateId(inc.Tanggal)} · {inc.Metode_Bayar}
                                      {bankTujuan ? ` (${bankTujuan})` : ''} · {cleanKeterangan}
                                    </div>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <div className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                                      {formatRupiah(inc.Nominal)}
                                    </div>
                                    <div className="text-[10px] font-mono text-[var(--text-muted)]">
                                      {inc.ID_Pemasukan}
                                    </div>
                                  </div>
                                </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-[var(--border-hairline)] flex items-center justify-between text-xs">
                <span className="text-[var(--text-muted)]">
                  Total Pemasukan ({transaksi.length + pemasukanTambahan.length} transaksi)
                </span>
                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                  {formatRupiah(laporan.totalPemasukan)}
                </span>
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

          {/* Cashflow Entry Form (Uang Masuk & Uang Keluar) + Unified Cash Ledger */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 p-5 rounded-xl border app-surface space-y-4 h-fit">
              <div className="space-y-2.5">
                <div>
                  <h3 className="text-sm font-bold">Catat Arus Kas</h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Pilih Uang Masuk atau Uang Keluar untuk mencatat mutasi non-tagihan
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-1 p-1 rounded-lg border app-surface-muted text-xs">
                  <button
                    type="button"
                    onClick={() => setCashEntryMode('masuk')}
                    className={`py-1.5 px-2.5 rounded-md font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      cashEntryMode === 'masuk'
                        ? 'bg-emerald-600 text-white'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <ArrowDownLeft className="w-3.5 h-3.5" />
                    <span>Uang Masuk</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCashEntryMode('keluar')}
                    className={`py-1.5 px-2.5 rounded-md font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      cashEntryMode === 'keluar'
                        ? 'bg-amber-600 text-white'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    <span>Uang Keluar</span>
                  </button>
                </div>
              </div>

              {cashEntryMode === 'masuk' ? (
                <form onSubmit={handleAddIncome} className="text-xs space-y-3">
                  <div>
                    <label className="block font-medium mb-1">Tanggal</label>
                    <input
                      type="date"
                      value={inTanggal}
                      onChange={(e) => setInTanggal(e.target.value)}
                      required
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Kategori Uang Masuk</label>
                    <select
                      value={inKategori}
                      onChange={(e) => setInKategori(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                    >
                      {INCOME_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                      Metode Penerimaan
                    </label>
                    <div className={`grid gap-2 ${qrisEnabled ? 'grid-cols-3' : 'grid-cols-2'}`}>
                      {(qrisEnabled
                        ? (['Tunai', 'Transfer Bank', 'QRIS'] as PaymentMethod[])
                        : (['Tunai', 'Transfer Bank'] as PaymentMethod[])
                      ).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setInMetode(m)}
                          className={`py-2 px-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                            inMetode === m
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'app-surface-muted hover:opacity-80'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>
                  {inMetode === 'Transfer Bank' && (
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                        Pilih Rekening Bank Tujuan
                      </label>
                      <select
                        value={inBankTujuan}
                        onChange={(e) => setInBankTujuan(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border app-surface-muted text-xs"
                      >
                        {configuredBanks.length === 0 && (
                          <option value="Transfer Bank">Rekening Utama ISP</option>
                        )}
                        {configuredBanks.map((b, i) => (
                          <option key={i} value={`${b.bank} - ${b.noRek}`}>
                            {b.bank} · {b.noRek} (a.n {b.atasNama})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div>
                    <label className="block font-medium mb-1">Keterangan</label>
                    <input
                      type="text"
                      value={inKeterangan}
                      onChange={(e) => setInKeterangan(e.target.value)}
                      required
                      placeholder="Contoh: Biaya pasang baru rumah Pak Budi / Penjualan ONT"
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Nominal Masuk (Rp)</label>
                    <input
                      type="number"
                      value={inNominal || ''}
                      onChange={(e) => setInNominal(Number(e.target.value))}
                      required
                      min={1}
                      placeholder="250000"
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono font-bold"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{saving ? 'Menyimpan...' : 'Simpan Uang Masuk'}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleAddExpense} className="text-xs space-y-3">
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
                    <label className="block font-medium mb-1">Nominal Keluar (Rp)</label>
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
                    className="w-full py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{saving ? 'Menyimpan...' : 'Simpan Uang Keluar'}</span>
                  </button>
                </form>
              )}
            </div>

            <div className="lg:col-span-8 p-5 rounded-xl border app-surface space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold">Buku Kas &amp; Mutasi Keuangan</h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Menampilkan {ledgerRows.length} mutasi pada {periodLabel}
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
                        {f === 'ALL' ? 'Semua' : f === 'MASUK' ? 'Uang Masuk' : 'Uang Keluar'}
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
                              onClick={() => void handleDeleteLedgerRow(row.id, row.entryType)}
                              className="p-1.5 rounded-lg border app-surface-muted text-red-500 hover:opacity-80 cursor-pointer"
                              title={
                                row.entryType === 'pemasukan'
                                  ? 'Hapus Uang Masuk'
                                  : 'Hapus Uang Keluar'
                              }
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
              <div className="text-xs text-[var(--text-muted)]">
                {periodMode === 'tanggal' ? 'Total Uang Masuk Harian' : 'Total Pemasukan & Kas Masuk'}
              </div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-500">
                {formatRupiah(laporan.totalPemasukan)}
              </div>
              <div className="mt-2 text-xs text-[var(--text-secondary)]">
                {transaksi.length} tagihan lunas
                {pemasukanTambahan.length > 0
                  ? ` + ${pemasukanTambahan.length} uang masuk`
                  : ''}
                {periodMode !== 'tanggal' && crossMonthCount > 0
                  ? ` (${crossMonthCount} dibayar di bulan lain)`
                  : ''}
              </div>
            </div>
            <div className="p-5 rounded-xl border app-surface">
              <div className="text-xs text-[var(--text-muted)]">Total Pengeluaran</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-500">
                {formatRupiah(laporan.totalPengeluaran)}
              </div>
              <div className="mt-2 text-xs text-[var(--text-secondary)]">
                {expenses.length} catatan pengeluaran
              </div>
            </div>
            <div className="p-5 rounded-xl border app-surface">
              <div className="text-xs text-[var(--text-muted)]">Laba Bersih Periode</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums">
                {formatRupiah(laporan.labaBersih)}
              </div>
              <div className="mt-2 text-xs text-[var(--text-secondary)]">
                {laporan.labaBersih >= 0 ? 'Surplus' : 'Defisit'} · Margin {marginPercent}%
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
              <h3 className="text-sm font-bold">Rincian per Metode &amp; Rekening Pembayaran</h3>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                    <th className="py-2 font-medium">Channel Pembayaran</th>
                    <th className="py-2 font-medium text-right">Transaksi</th>
                    <th className="py-2 font-medium text-right">Total Nominal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {laporan.perChannel.length === 0 && (
                    <tr>
                      <td colSpan={3} className="py-8 text-center text-[var(--text-muted)]">
                        Belum ada data metode bayar.
                      </td>
                    </tr>
                  )}
                  {laporan.perChannel.map((row) => {
                    const isExpanded = expandedChannelKey === row.key;
                    return (
                      <React.Fragment key={row.key}>
                        <tr
                          onClick={() => {
                            setExpandedChannelKey((prev) => (prev === row.key ? null : row.key));
                            setChannelSearch('');
                          }}
                          className="cursor-pointer hover:bg-[var(--bg-surface-muted)]/50 transition-colors"
                        >
                          <td className="py-2.5">
                            <div className="font-semibold flex items-center gap-1.5">
                              <span>{row.label}</span>
                              <ChevronDown
                                className={`w-3.5 h-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
                                  isExpanded ? 'rotate-180 text-sky-400' : ''
                                }`}
                              />
                            </div>
                            {row.sublabel && (
                              <div className="text-[11px] text-[var(--text-muted)]">
                                {row.sublabel}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 text-right font-mono">{row.jumlah_trx}</td>
                          <td className="py-2.5 text-right font-mono font-bold text-emerald-500">
                            {formatRupiah(row.total)}
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr>
                            <td colSpan={3} className="pb-3 pt-1">
                              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-muted)]/40 px-3 py-2">
                                {row.transactions.length === 0 && row.incomes.length === 0 ? (
                                  <div className="py-2 text-center text-[11px] text-[var(--text-muted)]">
                                    Belum ada pemasukan melalui metode ini pada periode ini.
                                  </div>
                                ) : (
                                  <div className="max-h-56 overflow-y-auto divide-y divide-[var(--border-hairline)]">
                                    {row.transactions.map((t) => {
                                      const isCrossMonth =
                                        /^\d{4}-\d{2}/.test(t.Tanggal_Bayar) &&
                                        t.Tanggal_Bayar.slice(0, 7) !== t.Bulan_Tagihan;
                                      return (
                                        <div
                                          key={t.ID_Transaksi}
                                          className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                                        >
                                          <div className="min-w-0">
                                            <div className="font-semibold truncate">
                                              {t.Nama_Pelanggan}
                                            </div>
                                            <div className="text-[10px] text-[var(--text-muted)] truncate">
                                              Dibayar {formatShortDateId(t.Tanggal_Bayar)} · Tagihan{' '}
                                              {formatBulanLabel(t.Bulan_Tagihan)} · {t.Petugas_Penerima}
                                              {isCrossMonth ? ' · Lintas bulan' : ''}
                                            </div>
                                          </div>
                                          <span className="font-mono font-bold text-emerald-500 shrink-0">
                                            {formatRupiah(t.Nominal_Bayar)}
                                          </span>
                                        </div>
                                      );
                                    })}
                                    {row.incomes.map((inc) => (
                                      <div
                                        key={inc.ID_Pemasukan}
                                        className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                                      >
                                        <div className="min-w-0">
                                          <div className="font-semibold truncate">
                                            {inc.Kategori}
                                          </div>
                                          <div className="text-[10px] text-[var(--text-muted)] truncate">
                                            {formatShortDateId(inc.Tanggal)} · {inc.Metode_Bayar} ·{' '}
                                            {inc.Keterangan}
                                          </div>
                                        </div>
                                        <span className="font-mono font-bold text-emerald-500 shrink-0">
                                          {formatRupiah(inc.Nominal)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
