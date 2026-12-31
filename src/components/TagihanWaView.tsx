import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CalendarRange,
  Check,
  Copy,
  ExternalLink,
  MessageCircle,
  RotateCcw,
  Save,
  Search,
  X,
} from 'lucide-react';
import {
  syncPublicInvoiceSnapshot,
  updatePelangganJanjiBayar,
  updatePengaturanDocs,
} from '../services/firestoreService.ts';
import {
  buildCustomerVoiceText,
  markCustomerPending,
  speakCustomerAnnouncement,
  unmarkCustomerPending,
  unlockAudioPlayback,
} from '../utils/aiVoice.ts';
import {
  addMonthsToYm,
  buildPublicInvoiceUrl,
  clampDateRangeToMonths,
  compileWaTemplate,
  formatBulanLabel,
  formatInvoicePeriodLabel,
  formatRupiah,
  formatShortDateId,
  getCurrentMonth,
  getEarliestTransactionMonth,
  getMonthEndDate,
  getMonthsBetweenDates,
  getMonthStartDate,
  getTodayDate,
  isCustomerBillableInMonth,
  normalizeWaNumber,
} from '../utils/format.ts';
import type { Pelanggan, Pembayaran, SettingsMap, UserRole } from '../types.ts';

interface TagihanWaViewProps {
  ownerUid: string;
  bulan: string;
  onBulanChange: (bulan: string) => void;
  customers: Pelanggan[];
  allTransactions: Pembayaran[];
  settings: Partial<SettingsMap>;
  userRole: UserRole;
  onOpenPublicInvoice: (customerId: string, bulan: string, trxId?: string) => void;
}

interface CustomBillingRange {
  startDate: string;
  endDate: string;
  selectedUnpaidMonths?: string[];
}

const VARIABLE_TOKENS = [
  '{nama}',
  '{alamat}',
  '{wa}',
  '{bulan}',
  '{masa_aktif}',
  '{periode_tanggal}',
  '{paket}',
  '{harga_bulanan}',
  '{nominal}',
  '{jatuh_tempo}',
  '{rekening}',
  '{trx}',
  '{metode}',
  '{link_invoice}',
];

const RECOMMENDED_TEMPLATE_TAGIHAN =
  'Yth. Bapak / Ibu\n{nama} • {alamat}\n{wa}\n\nPEMBERITAHUAN\nTagihan Bulan : {bulan}\nJenis Paket : {paket}\nBiaya Perbulan : {harga_bulanan}\nPPN 0% : Rp. 0\nBesar Tagihan : {nominal}\n\nMasa aktif s/d {masa_aktif}\nKet : *BELUM TERBAYAR*\n\nLihat rincian & QRIS di Invoice Online Anda:\n{link_invoice}';

const RECOMMENDED_TEMPLATE_LUNAS =
  'Yth. Bapak / Ibu\n{nama} • {alamat}\n{wa}\n\nPEMBERITAHUAN\nTagihan Bulan : {bulan}\nJenis Paket : {paket}\nBiaya Perbulan : {harga_bulanan}\nPPN 0% : Rp. 0\nBesar Tagihan : {nominal}\n\nMasa aktif s/d {masa_aktif}\nKet : *SUDAH TERBAYAR* ({metode} · {trx})\n\nLihat rincian & QRIS di Invoice Online Anda:\n{link_invoice}';

function normalizeDatePair(startDate: string, endDate: string, fallbackBulan: string): [string, string] {
  const s = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : getMonthStartDate(fallbackBulan);
  const e = /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : getMonthEndDate(fallbackBulan);
  return s <= e ? [s, e] : [e, s];
}

export const TagihanWaView: React.FC<TagihanWaViewProps> = ({
  ownerUid,
  bulan,
  onBulanChange,
  customers,
  allTransactions,
  settings,
  userRole,
  onOpenPublicInvoice,
}) => {
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'BELUM' | 'ISOLIR' | 'JANJI' | 'LUNAS'>('ALL');
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'list' | 'template'>('list');
  const [tplTagihan, setTplTagihan] = useState(settings.TEMPLATE_TAGIHAN_WA || '');
  const [tplLunas, setTplLunas] = useState(settings.TEMPLATE_LUNAS_WA || '');
  const [savingTpl, setSavingTpl] = useState(false);
  const [copiedId, setCopiedId] = useState('');
  const [saveNotice, setSaveNotice] = useState('');

  const [globalStartDate, setGlobalStartDate] = useState(() => getMonthStartDate(bulan));
  const [globalEndDate, setGlobalEndDate] = useState(() => getMonthEndDate(bulan));
  const [customRangeMap, setCustomRangeMap] = useState<Record<string, CustomBillingRange>>({});

  const [rangeModalCustomer, setRangeModalCustomer] = useState<Pelanggan | null>(null);
  const [modalStartDate, setModalStartDate] = useState('');
  const [modalEndDate, setModalEndDate] = useState('');
  const [modalSelectedMonths, setModalSelectedMonths] = useState<string[] | null>(null);
  const [modalCopied, setModalCopied] = useState(false);

  const [janjiModalCustomer, setJanjiModalCustomer] = useState<Pelanggan | null>(null);
  const [janjiDateInput, setJanjiDateInput] = useState('');
  const [janjiNoteInput, setJanjiNoteInput] = useState('');
  const [savingJanji, setSavingJanji] = useState(false);
  const [janjiError, setJanjiError] = useState('');

  useEffect(() => {
    setTplTagihan(settings.TEMPLATE_TAGIHAN_WA || '');
    setTplLunas(settings.TEMPLATE_LUNAS_WA || '');
  }, [settings.TEMPLATE_TAGIHAN_WA, settings.TEMPLATE_LUNAS_WA]);

  useEffect(() => {
    setGlobalStartDate(getMonthStartDate(bulan));
    setGlobalEndDate(getMonthEndDate(bulan));
    setCustomRangeMap({});
  }, [bulan]);

  const payments = useMemo(
    () => allTransactions.filter((p) => p.Bulan_Tagihan === bulan),
    [allTransactions, bulan]
  );

  const customerPayByMonthMap = useMemo(() => {
    const map = new Map<string, Map<string, Pembayaran>>();
    for (const p of allTransactions) {
      let inner = map.get(p.ID_Pelanggan);
      if (!inner) {
        inner = new Map<string, Pembayaran>();
        map.set(p.ID_Pelanggan, inner);
      }
      if (!inner.has(p.Bulan_Tagihan)) {
        inner.set(p.Bulan_Tagihan, p);
      }
    }
    return map;
  }, [allTransactions]);

  const applyGlobalPresetMonths = (monthCount: number) => {
    const offset = -(Math.max(1, monthCount) - 1);
    setGlobalStartDate(getMonthStartDate(addMonthsToYm(bulan, offset)));
    setGlobalEndDate(getMonthEndDate(bulan));
  };

  const isGlobalCustomPeriod =
    globalStartDate !== getMonthStartDate(bulan) || globalEndDate !== getMonthEndDate(bulan);

  const currentRealMonth = getCurrentMonth();

  const earliestTxMonth = useMemo(
    () => getEarliestTransactionMonth(allTransactions),
    [allTransactions]
  );

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();

    return customers
      .filter((c) => c.Status_Layanan !== 'Nonaktif')
      .map((c) => {
        const custPayMap = customerPayByMonthMap.get(c.ID_Pelanggan) || new Map<string, Pembayaran>();
        const customCfg = customRangeMap[c.ID_Pelanggan];
        const [rawStartDate, rawEndDate] = normalizeDatePair(
          customCfg?.startDate || globalStartDate,
          customCfg?.endDate || globalEndDate,
          bulan
        );
        const monthsInRange = getMonthsBetweenDates(rawStartDate, rawEndDate);
        const rawAllMonths = monthsInRange.length > 0 ? monthsInRange : [bulan];
        const allMonths = rawAllMonths.filter(
          (ym) =>
            custPayMap.has(ym) ||
            isCustomerBillableInMonth(c, ym, earliestTxMonth, currentRealMonth)
        );
        if (allMonths.length === 0) return null;
        const allUnpaidInRange = allMonths.filter((ym) => !custPayMap.has(ym));

        const unpaidMonths =
          customCfg?.selectedUnpaidMonths && allUnpaidInRange.length > 0
            ? allUnpaidInRange.filter((ym) => customCfg.selectedUnpaidMonths!.includes(ym))
            : allUnpaidInRange;

        const effectiveUnpaidMonths =
          customCfg?.selectedUnpaidMonths &&
          customCfg.selectedUnpaidMonths.length === 0 &&
          allUnpaidInRange.length > 0
            ? allUnpaidInRange
            : unpaidMonths;

        const paidMonthsInRange = allMonths.filter((ym) => custPayMap.has(ym));
        const paidInRange = paidMonthsInRange
          .map((ym) => custPayMap.get(ym))
          .filter((item): item is Pembayaran => Boolean(item));
        const statusTagihan = effectiveUnpaidMonths.length === 0 ? ('LUNAS' as const) : ('BELUM' as const);
        const clampedPeriod =
          statusTagihan === 'BELUM'
            ? clampDateRangeToMonths(rawStartDate, rawEndDate, effectiveUnpaidMonths)
            : clampDateRangeToMonths(rawStartDate, rawEndDate, allMonths);
        const startDate = clampedPeriod.startDate;
        const endDate = clampedPeriod.endDate;
        const invoiceBulan =
          statusTagihan === 'BELUM'
            ? effectiveUnpaidMonths[effectiveUnpaidMonths.length - 1] || bulan
            : allMonths[allMonths.length - 1] || bulan;
        const trx =
          effectiveUnpaidMonths.length === 0
            ? custPayMap.get(invoiceBulan) || paidInRange[paidInRange.length - 1] || null
            : null;
        const totalNominal =
          statusTagihan === 'LUNAS'
            ? paidInRange.reduce((acc, item) => acc + Number(item.Nominal_Bayar || 0), 0) ||
              Number(trx?.Nominal_Bayar || c.Harga_Langganan)
            : effectiveUnpaidMonths.length * Number(c.Harga_Langganan || 0);

        return {
          pelanggan: c,
          trx,
          statusTagihan,
          startDate,
          endDate,
          invoiceBulan,
          allMonths,
          paidMonthsInRange,
          unpaidMonths: effectiveUnpaidMonths,
          totalNominal,
          hasCustomRange: Boolean(customCfg),
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .filter((item) => {
        if (statusFilter === 'JANJI') {
          if (item.statusTagihan !== 'BELUM' || !item.pelanggan.Janji_Bayar) return false;
        } else if (statusFilter === 'ISOLIR') {
          if (item.statusTagihan !== 'BELUM' || item.pelanggan.Status_Layanan !== 'Isolir') return false;
        } else if (statusFilter !== 'ALL' && item.statusTagihan !== statusFilter) {
          return false;
        }
        if (
          q &&
          !item.pelanggan.Nama.toLowerCase().includes(q) &&
          !item.pelanggan.ID_Pelanggan.toLowerCase().includes(q) &&
          !item.pelanggan.Alamat.toLowerCase().includes(q) &&
          !item.pelanggan.No_WA.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });
  }, [customers, customerPayByMonthMap, customRangeMap, globalStartDate, globalEndDate, bulan, statusFilter, search, earliestTxMonth, currentRealMonth]);

  const canManageJanji = userRole === 'Admin' || userRole === 'Kasir';

  const openJanjiModal = (cust: Pelanggan) => {
    setJanjiModalCustomer(cust);
    setJanjiDateInput(cust.Janji_Bayar || getTodayDate());
    setJanjiNoteInput(cust.Catatan_Janji_Bayar || '');
    setJanjiError('');
  };

  const handleSaveJanji = async (clear = false) => {
    if (!janjiModalCustomer) return;
    unlockAudioPlayback();
    markCustomerPending(janjiModalCustomer.ID_Pelanggan);
    setSavingJanji(true);
    setJanjiError('');
    try {
      await updatePelangganJanjiBayar(
        ownerUid,
        janjiModalCustomer.ID_Pelanggan,
        clear ? '' : janjiDateInput,
        clear ? '' : janjiNoteInput,
        janjiModalCustomer.Status_Layanan
      );
      if (!clear && janjiDateInput && settings.AI_VOICE_ENABLED !== 'false') {
        const text = buildCustomerVoiceText('janji', {
          nama: janjiModalCustomer.Nama,
          janjiBayar: formatShortDateId(janjiDateInput) || janjiDateInput,
          isRemote: false,
        });
        void speakCustomerAnnouncement(
          text,
          settings.AI_VOICE_NAME || 'Kore',
          settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini'
        );
      }
      setJanjiModalCustomer(null);
    } catch (err) {
      unmarkCustomerPending(janjiModalCustomer.ID_Pelanggan);
      setJanjiError((err as Error).message);
    } finally {
      setSavingJanji(false);
    }
  };

  const openRangeModal = (cust: Pelanggan) => {
    const customCfg = customRangeMap[cust.ID_Pelanggan];
    const [s, e] = normalizeDatePair(
      customCfg?.startDate || globalStartDate,
      customCfg?.endDate || globalEndDate,
      bulan
    );
    setRangeModalCustomer(cust);
    setModalStartDate(s);
    setModalEndDate(e);
    setModalSelectedMonths(customCfg?.selectedUnpaidMonths ?? null);
    setModalCopied(false);
  };

  const modalRangePreview = useMemo(() => {
    if (!rangeModalCustomer) return null;
    const custPayMap =
      customerPayByMonthMap.get(rangeModalCustomer.ID_Pelanggan) || new Map<string, Pembayaran>();
    const [sDate, eDate] = normalizeDatePair(modalStartDate, modalEndDate, bulan);
    const monthsInRange = getMonthsBetweenDates(sDate, eDate);
    const rawAllMonths = monthsInRange.length > 0 ? monthsInRange : [bulan];
    const allMonths = rawAllMonths.filter(
      (ym) =>
        custPayMap.has(ym) ||
        isCustomerBillableInMonth(rangeModalCustomer, ym, earliestTxMonth, currentRealMonth)
    );
    const unpaidInRange = allMonths.filter((ym) => !custPayMap.has(ym));
    const activeUnpaid =
      modalSelectedMonths && unpaidInRange.length > 0
        ? unpaidInRange.filter((ym) => modalSelectedMonths.includes(ym))
        : unpaidInRange;
    const effectiveUnpaid =
      modalSelectedMonths && modalSelectedMonths.length === 0 && unpaidInRange.length > 0
        ? []
        : activeUnpaid;
    const clampedModalPeriod =
      effectiveUnpaid.length > 0
        ? clampDateRangeToMonths(sDate, eDate, effectiveUnpaid)
        : { startDate: sDate, endDate: eDate };
    const effectiveStartDate = clampedModalPeriod.startDate;
    const effectiveEndDate = clampedModalPeriod.endDate;
    const invoiceBulan =
      effectiveUnpaid.length > 0
        ? effectiveUnpaid[effectiveUnpaid.length - 1] || bulan
        : allMonths[allMonths.length - 1] || bulan;
    const paidInRange = allMonths
      .map((ym) => custPayMap.get(ym))
      .filter((item): item is Pembayaran => Boolean(item));
    const trx =
      effectiveUnpaid.length === 0
        ? custPayMap.get(invoiceBulan) || paidInRange[paidInRange.length - 1] || null
        : null;
    const totalNominal =
      effectiveUnpaid.length > 0
        ? effectiveUnpaid.length * Number(rangeModalCustomer.Harga_Langganan || 0)
        : paidInRange.reduce((acc, item) => acc + Number(item.Nominal_Bayar || 0), 0) ||
          Number(trx?.Nominal_Bayar || rangeModalCustomer.Harga_Langganan || 0);

    const waText = compileWaTemplate(
      effectiveUnpaid.length > 0 ? tplTagihan : tplLunas,
      rangeModalCustomer,
      invoiceBulan,
      settings,
      trx,
      ownerUid,
      effectiveUnpaid.length > 0
        ? {
            startDate: effectiveStartDate,
            endDate: effectiveEndDate,
            unpaidMonths: effectiveUnpaid,
            nominal: totalNominal,
          }
        : {
            bulanLabel: formatInvoicePeriodLabel(allMonths, sDate, eDate, invoiceBulan),
            nominal: totalNominal,
            startDate: sDate,
            endDate: eDate,
            months: allMonths,
          }
    );

    const invoiceUrl = buildPublicInvoiceUrl(
      settings.LINK_INVOICE_BASE,
      rangeModalCustomer.ID_Pelanggan,
      invoiceBulan,
      trx?.ID_Transaksi,
      ownerUid
    );

    return {
      rawStartDate: sDate,
      rawEndDate: eDate,
      startDate: effectiveStartDate,
      endDate: effectiveEndDate,
      allMonths,
      unpaidInRange,
      effectiveUnpaid,
      custPayMap,
      invoiceBulan,
      trx,
      totalNominal,
      waText,
      invoiceUrl,
    };
  }, [
    rangeModalCustomer,
    customerPayByMonthMap,
    modalStartDate,
    modalEndDate,
    modalSelectedMonths,
    bulan,
    earliestTxMonth,
    currentRealMonth,
    tplTagihan,
    tplLunas,
    settings,
    ownerUid,
  ]);

  const applyRangeModalToCustomer = () => {
    if (!rangeModalCustomer || !modalRangePreview) return;
    setCustomRangeMap((prev) => ({
      ...prev,
      [rangeModalCustomer.ID_Pelanggan]: {
        startDate: modalRangePreview.rawStartDate,
        endDate: modalRangePreview.rawEndDate,
        selectedUnpaidMonths: modalRangePreview.effectiveUnpaid,
      },
    }));
  };

  const previewSampleCustomer: Pelanggan = customers[0] || {
    ID_Pelanggan: 'PLG-001',
    Nama: 'Budi Santoso',
    Alamat: 'Jl. Melati No. 12',
    No_WA: '6281211112201',
    Paket_Internet: 'Home 20 Mbps',
    Harga_Langganan: 150000,
    Tanggal_Jatuh_Tempo: 10,
    Status_Layanan: 'Aktif',
  };

  const previewSampleTrx: Pembayaran = payments[0] || {
    ID_Transaksi: 'TRX-20261202-001',
    Tanggal_Bayar: '2026-12-02',
    Bulan_Tagihan: bulan,
    ID_Pelanggan: previewSampleCustomer.ID_Pelanggan,
    Nama_Pelanggan: previewSampleCustomer.Nama,
    Nominal_Bayar: previewSampleCustomer.Harga_Langganan,
    Metode_Bayar: 'QRIS',
    Petugas_Penerima: 'Admin',
    Catatan: '',
  };

  const handleSaveTemplates = async () => {
    setSavingTpl(true);
    setSaveNotice('');
    try {
      await updatePengaturanDocs(ownerUid, {
        TEMPLATE_TAGIHAN_WA: tplTagihan,
        TEMPLATE_LUNAS_WA: tplLunas,
      });
      setSaveNotice('Template WhatsApp berhasil disimpan & tersinkron ke cloud.');
    } catch (err) {
      setSaveNotice((err as Error).message);
    } finally {
      setSavingTpl(false);
    }
  };

  const syncRowInvoiceSnapshot = (row: (typeof rows)[number]) => {
    const targetMonths =
      row.statusTagihan === 'BELUM' ? row.unpaidMonths : row.allMonths;
    return syncPublicInvoiceSnapshot(
      ownerUid,
      row.pelanggan,
      row.invoiceBulan,
      row.trx,
      settings,
      row.statusTagihan === 'BELUM' || targetMonths.length > 1
        ? {
            startDate: row.startDate,
            endDate: row.endDate,
            months: targetMonths,
            totalNominal: row.totalNominal,
            unitHarga: row.pelanggan.Harga_Langganan,
          }
        : undefined
    );
  };

  const handleCopyInvoiceLink = (row: (typeof rows)[number]) => {
    void syncRowInvoiceSnapshot(row).catch(() => {});
    const url = buildPublicInvoiceUrl(
      settings.LINK_INVOICE_BASE,
      row.pelanggan.ID_Pelanggan,
      row.invoiceBulan,
      row.trx?.ID_Transaksi,
      ownerUid
    );
    navigator.clipboard.writeText(url).then(() => {
      setCopiedId(row.pelanggan.ID_Pelanggan);
      setTimeout(() => setCopiedId(''), 2000);
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Tagihan Bulanan &amp; WhatsApp 1-Klik</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Atur rentang tanggal tagihan agar tunggakan bulan sebelumnya otomatis masuk ke WA &amp; link nota online
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={bulan}
            onChange={(e) => onBulanChange(e.target.value)}
            aria-label="Pilih bulan tagihan"
            className="px-3 py-2 rounded-lg border app-surface text-xs font-mono"
          />
          {bulan !== getCurrentMonth() && (
            <button
              type="button"
              onClick={() => onBulanChange(getCurrentMonth())}
              className="px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 text-xs font-semibold hover:bg-amber-500/20 cursor-pointer whitespace-nowrap"
            >
              Ke Bulan Ini ({formatBulanLabel(getCurrentMonth())})
            </button>
          )}

          <div className="flex items-center p-1 rounded-lg border app-surface-muted">
            <button
              type="button"
              onClick={() => setActiveTab('list')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'list' ? 'bg-emerald-600 text-white' : 'text-[var(--text-secondary)]'
              }`}
            >
              Daftar Tagihan
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('template')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'template' ? 'bg-emerald-600 text-white' : 'text-[var(--text-secondary)]'
              }`}
            >
              Template WA
            </button>
          </div>
        </div>
      </div>

      {activeTab === 'list' ? (
        <div className="p-5 rounded-xl border app-surface space-y-4">
          {/* Global Billing Date Range Bar */}
          <div className="p-3.5 rounded-xl border app-surface-muted flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)] mr-1">
                <CalendarRange className="w-4 h-4 text-emerald-500" />
                <span>Rentang Tagihan:</span>
              </div>
              <div className="flex items-center gap-1.5">
                <label htmlFor="wa-start-date" className="text-[11px] text-[var(--text-muted)]">
                  Dari
                </label>
                <input
                  id="wa-start-date"
                  type="date"
                  value={globalStartDate}
                  onChange={(e) => setGlobalStartDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border app-surface text-xs font-mono"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <label htmlFor="wa-end-date" className="text-[11px] text-[var(--text-muted)]">
                  s/d
                </label>
                <input
                  id="wa-end-date"
                  type="date"
                  value={globalEndDate}
                  onChange={(e) => setGlobalEndDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border app-surface text-xs font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => applyGlobalPresetMonths(1)}
                className={`px-2.5 py-1.5 rounded-lg border font-medium transition-colors cursor-pointer ${
                  !isGlobalCustomPeriod
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'app-surface hover:opacity-85'
                }`}
              >
                Bulan Ini
              </button>
              <button
                type="button"
                onClick={() => applyGlobalPresetMonths(2)}
                className={`px-2.5 py-1.5 rounded-lg border font-medium transition-colors cursor-pointer ${
                  globalStartDate === getMonthStartDate(addMonthsToYm(bulan, -1)) &&
                  globalEndDate === getMonthEndDate(bulan)
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'app-surface hover:opacity-85'
                }`}
              >
                + 1 Bulan Lalu (2 Bln)
              </button>
              <button
                type="button"
                onClick={() => applyGlobalPresetMonths(3)}
                className={`px-2.5 py-1.5 rounded-lg border font-medium transition-colors cursor-pointer ${
                  globalStartDate === getMonthStartDate(addMonthsToYm(bulan, -2)) &&
                  globalEndDate === getMonthEndDate(bulan)
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'app-surface hover:opacity-85'
                }`}
              >
                + 2 Bulan Lalu (3 Bln)
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg border app-surface-muted w-fit">
              {(['ALL', 'BELUM', 'ISOLIR', 'JANJI', 'LUNAS'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    statusFilter === st ? 'bg-emerald-600 text-white' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {st === 'ALL'
                    ? 'Semua'
                    : st === 'BELUM'
                    ? 'Belum Lunas'
                    : st === 'ISOLIR'
                    ? 'Isolir'
                    : st === 'JANJI'
                    ? 'Janji Bayar'
                    : 'Lunas'}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama, alamat, ID, atau WA..."
                className="w-full pl-8 pr-3 py-2 rounded-lg border app-surface-muted text-xs"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
                  <th className="py-2.5 pr-3 font-medium">Pelanggan</th>
                  <th className="py-2.5 px-3 font-medium">Paket &amp; Periode</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Nominal Tagihan</th>
                  <th className="py-2.5 pl-3 font-medium text-right">Aksi 1-Klik</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                      {search.trim()
                        ? 'Tidak ada pelanggan yang cocok dengan pencarian pada periode ini.'
                        : `Belum ada tagihan atau pelanggan terpasang pada periode ${formatBulanLabel(bulan)}.`}
                    </td>
                  </tr>
                )}
                {rows.map((row) => {
                  const {
                    pelanggan,
                    trx,
                    statusTagihan,
                    startDate,
                    endDate,
                    invoiceBulan,
                    allMonths,
                    paidMonthsInRange,
                    unpaidMonths,
                    totalNominal,
                    hasCustomRange,
                  } = row;
                  const template = statusTagihan === 'LUNAS' ? tplLunas : tplTagihan;
                  const compiled = compileWaTemplate(
                    template,
                    pelanggan,
                    invoiceBulan,
                    settings,
                    trx,
                    ownerUid,
                    statusTagihan === 'BELUM'
                      ? {
                          startDate,
                          endDate,
                          unpaidMonths,
                          nominal: totalNominal,
                        }
                      : {
                          bulanLabel: formatInvoicePeriodLabel(allMonths, startDate, endDate, invoiceBulan),
                          nominal: totalNominal,
                          startDate,
                          endDate,
                          months: allMonths,
                        }
                  );
                  const waNum = normalizeWaNumber(pelanggan.No_WA);
                  const waHref = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent(compiled)}` : '#';

                  return (
                    <tr key={pelanggan.ID_Pelanggan} className="hover:bg-[var(--bg-surface-muted)]/60">
                      <td className="py-3 pr-3">
                        <div className="font-semibold">{pelanggan.Nama}</div>
                        {pelanggan.Alamat && (
                          <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                            {pelanggan.Alamat}
                          </div>
                        )}
                        <div className="text-[11px] text-[var(--text-muted)] font-mono mt-0.5">
                          {pelanggan.ID_Pelanggan} · +{waNum}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div>
                          {pelanggan.Paket_Internet}{' '}
                          <span className="text-[11px] text-[var(--text-muted)]">
                            (JT Tgl {pelanggan.Tanggal_Jatuh_Tempo})
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] font-mono mt-0.5">
                          {formatShortDateId(startDate)} s/d {formatShortDateId(endDate)}
                          {hasCustomRange && (
                            <span className="ml-1.5 text-emerald-600 dark:text-emerald-400 font-sans font-semibold">
                              · Khusus
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`font-semibold ${
                            statusTagihan === 'LUNAS'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : pelanggan.Status_Layanan === 'Isolir'
                              ? 'text-red-500'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {statusTagihan === 'LUNAS'
                            ? paidMonthsInRange.length > 1
                              ? `Lunas (${paidMonthsInRange.length} bulan)`
                              : `Lunas (${trx?.ID_Transaksi || formatBulanLabel(invoiceBulan)})`
                            : unpaidMonths.length > 1
                            ? `Belum Bayar (${unpaidMonths.length} bulan${pelanggan.Status_Layanan === 'Isolir' ? ' · Isolir' : ''})`
                            : allMonths.length > 1
                            ? `Belum Bayar (${formatBulanLabel(unpaidMonths[0])}${pelanggan.Status_Layanan === 'Isolir' ? ' · Isolir' : ''})`
                            : pelanggan.Status_Layanan === 'Isolir'
                            ? 'Belum Bayar (Isolir)'
                            : 'Belum Bayar'}
                        </span>
                        {statusTagihan === 'LUNAS' && paidMonthsInRange.length > 1 && (
                          <div className="text-[11px] text-emerald-600/90 dark:text-emerald-400/90 mt-0.5">
                            {paidMonthsInRange.map((ym) => formatBulanLabel(ym)).join(', ')}
                          </div>
                        )}
                        {statusTagihan === 'BELUM' && unpaidMonths.length > 1 && (
                          <div className="text-[11px] text-amber-600/90 dark:text-amber-400/90 mt-0.5">
                            {unpaidMonths.map((ym) => formatBulanLabel(ym)).join(', ')}
                          </div>
                        )}
                        {statusTagihan === 'BELUM' && paidMonthsInRange.length > 0 && (
                          <div className="text-[11px] text-emerald-600/90 dark:text-emerald-400/90 mt-0.5">
                            Sudah lunas: {paidMonthsInRange.map((ym) => formatBulanLabel(ym)).join(', ')}
                          </div>
                        )}
                        {statusTagihan === 'BELUM' && pelanggan.Janji_Bayar && (
                          <div className="text-[11px] text-sky-600 dark:text-sky-400 mt-0.5">
                            Janji bayar: {formatShortDateId(pelanggan.Janji_Bayar)}
                            {pelanggan.Catatan_Janji_Bayar ? ` · ${pelanggan.Catatan_Janji_Bayar}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold tabular-nums">
                        <div>{formatRupiah(totalNominal)}</div>
                        {(statusTagihan === 'BELUM' ? unpaidMonths.length : paidMonthsInRange.length) > 1 && (
                          <div className="text-[10px] font-normal text-[var(--text-muted)]">
                            {statusTagihan === 'BELUM' ? unpaidMonths.length : paidMonthsInRange.length} ×{' '}
                            {formatRupiah(pelanggan.Harga_Langganan)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openRangeModal(pelanggan)}
                            title="Atur Tanggal Tagihan & Cek Tunggakan sebelum kirim WA"
                            className={`p-2 rounded-lg border app-surface-muted hover:opacity-80 cursor-pointer ${
                              hasCustomRange || unpaidMonths.length > 1
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : ''
                            }`}
                          >
                            <CalendarRange className="w-3.5 h-3.5" />
                          </button>

                          {statusTagihan === 'BELUM' && canManageJanji && (
                            <button
                              type="button"
                              onClick={() => openJanjiModal(pelanggan)}
                              title="Catat / Ubah Janji Bayar"
                              className={`p-2 rounded-lg border app-surface-muted hover:opacity-80 cursor-pointer ${
                                pelanggan.Janji_Bayar ? 'text-sky-600 dark:text-sky-400' : ''
                              }`}
                            >
                              <CalendarClock className="w-3.5 h-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleCopyInvoiceLink(row)}
                            title="Salin Link Invoice Online"
                            className="p-2 rounded-lg border app-surface-muted hover:opacity-80 cursor-pointer"
                          >
                            {copiedId === pelanggan.ID_Pelanggan ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={async () => {
                              await syncRowInvoiceSnapshot(row).catch(() => {});
                              onOpenPublicInvoice(
                                pelanggan.ID_Pelanggan,
                                invoiceBulan,
                                trx?.ID_Transaksi
                              );
                            }}
                            title="Buka Invoice Online"
                            className="p-2 rounded-lg border app-surface-muted hover:opacity-80 cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>

                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                              void syncRowInvoiceSnapshot(row).catch(() => {});
                            }}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white transition-colors ${
                              statusTagihan === 'LUNAS'
                                ? 'bg-slate-700 hover:bg-slate-800'
                                : 'bg-emerald-600 hover:bg-emerald-700'
                            }`}
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>{statusTagihan === 'LUNAS' ? 'Kirim Bukti WA' : 'Tagih WA'}</span>
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-5 rounded-xl border app-surface space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold">Kustomisasi Template WhatsApp</h3>
              {userRole === 'Admin' && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTplTagihan(RECOMMENDED_TEMPLATE_TAGIHAN);
                      setTplLunas(RECOMMENDED_TEMPLATE_LUNAS);
                      setSaveNotice(
                        'Format chat baru (dengan {masa_aktif} & {harga_bulanan}) dimuat. Klik "Simpan Template" untuk menyimpan.'
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-85 cursor-pointer"
                  >
                    <span>Pakai Format Chat Baru</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveTemplates}
                    disabled={savingTpl}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingTpl ? 'Menyimpan...' : 'Simpan Template'}</span>
                  </button>
                </div>
              )}
            </div>

            {saveNotice && (
              <div className="p-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-500">
                {saveNotice}
              </div>
            )}

            <div className="text-xs text-[var(--text-muted)]">
              Variabel dinamis yang didukung:{' '}
              <span className="font-mono text-[var(--text-secondary)]">
                {VARIABLE_TOKENS.join(' · ')}
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Template Tagihan Belum Bayar (TEMPLATE_TAGIHAN_WA)
              </label>
              <textarea
                rows={7}
                value={tplTagihan}
                onChange={(e) => setTplTagihan(e.target.value)}
                readOnly={userRole !== 'Admin'}
                className="w-full p-3 rounded-lg border app-surface-muted text-xs font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Template Konfirmasi Lunas (TEMPLATE_LUNAS_WA)
              </label>
              <textarea
                rows={7}
                value={tplLunas}
                onChange={(e) => setTplLunas(e.target.value)}
                readOnly={userRole !== 'Admin'}
                className="w-full p-3 rounded-lg border app-surface-muted text-xs font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          <div className="p-5 rounded-xl border app-surface space-y-4">
            <div>
              <h3 className="text-sm font-bold">Live Preview Pesan WhatsApp</h3>
              <p className="text-xs text-[var(--text-muted)]">
                Contoh tampilan menggunakan data {previewSampleCustomer.Nama} ({formatBulanLabel(bulan)})
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <div className="text-xs font-semibold text-amber-500 mb-1.5">Preview Pesan Tagihan</div>
                <pre className="whitespace-pre-wrap p-4 rounded-xl border app-surface-muted text-xs font-sans leading-relaxed">
                  {compileWaTemplate(
                    tplTagihan,
                    previewSampleCustomer,
                    bulan,
                    settings,
                    null,
                    ownerUid
                  )}
                </pre>
              </div>

              <div>
                <div className="text-xs font-semibold text-emerald-500 mb-1.5">Preview Pesan Lunas</div>
                <pre className="whitespace-pre-wrap p-4 rounded-xl border app-surface-muted text-xs font-sans leading-relaxed">
                  {compileWaTemplate(
                    tplLunas,
                    previewSampleCustomer,
                    bulan,
                    settings,
                    previewSampleTrx,
                    ownerUid
                  )}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Atur Tanggal Tagihan & Akumulasi Tunggakan Per Pelanggan */}
      {rangeModalCustomer && modalRangePreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-xl border app-surface overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)] shrink-0">
              <div className="flex items-center gap-2">
                <CalendarRange className="w-4 h-4 text-emerald-500" />
                <h3 className="text-sm font-bold">Atur Tanggal Tagihan &amp; Tunggakan</h3>
              </div>
              <button
                type="button"
                onClick={() => setRangeModalCustomer(null)}
                className="p-1 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer"
                aria-label="Tutup modal tanggal tagihan"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs overflow-y-auto">
              <div className="p-3 rounded-lg border app-surface-muted flex items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-sm">{rangeModalCustomer.Nama}</div>
                  {rangeModalCustomer.Alamat && (
                    <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                      {rangeModalCustomer.Alamat}
                    </div>
                  )}
                  <div className="text-[var(--text-muted)] mt-0.5">
                    {rangeModalCustomer.ID_Pelanggan} · {rangeModalCustomer.Paket_Internet}
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="font-bold">{formatRupiah(rangeModalCustomer.Harga_Langganan)}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">per bulan</div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Dari Tanggal</label>
                  <input
                    type="date"
                    value={modalStartDate}
                    onChange={(e) => {
                      setModalStartDate(e.target.value);
                      setModalSelectedMonths(null);
                    }}
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Sampai Tanggal</label>
                  <input
                    type="date"
                    value={modalEndDate}
                    onChange={(e) => {
                      setModalEndDate(e.target.value);
                      setModalSelectedMonths(null);
                    }}
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[1, 2, 3, 6].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => {
                      setModalStartDate(getMonthStartDate(addMonthsToYm(bulan, -(cnt - 1))));
                      setModalEndDate(getMonthEndDate(bulan));
                      setModalSelectedMonths(null);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border app-surface-muted font-medium hover:opacity-85 cursor-pointer"
                  >
                    {cnt === 1 ? 'Bulan Ini (1 Bln)' : `${cnt} Bulan Terakhir`}
                  </button>
                ))}
              </div>

              <div className="space-y-1.5">
                <div className="font-semibold text-[var(--text-secondary)]">
                  Rincian Bulan dalam Rentang ({modalRangePreview.allMonths.length} bulan):
                </div>
                <div className="rounded-lg border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)] max-h-40 overflow-y-auto">
                  {modalRangePreview.allMonths.map((ym) => {
                    const paidTrx = modalRangePreview.custPayMap.get(ym);
                    const checked =
                      !paidTrx && modalRangePreview.effectiveUnpaid.includes(ym);
                    return (
                      <label
                        key={ym}
                        className={`flex items-center justify-between px-3 py-2 ${
                          paidTrx ? 'opacity-65' : 'cursor-pointer hover:bg-[var(--bg-surface-muted)]/50'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            disabled={Boolean(paidTrx)}
                            checked={checked}
                            onChange={(e) => {
                              const currentSet = new Set(modalRangePreview.effectiveUnpaid);
                              if (e.target.checked) {
                                currentSet.add(ym);
                              } else {
                                currentSet.delete(ym);
                              }
                              setModalSelectedMonths(
                                modalRangePreview.unpaidInRange.filter((m) => currentSet.has(m))
                              );
                            }}
                            className="accent-emerald-600"
                          />
                          <span className="font-medium">{formatBulanLabel(ym)}</span>
                        </div>
                        <span
                          className={`font-mono ${
                            paidTrx
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400 font-semibold'
                          }`}
                        >
                          {paidTrx
                            ? `Sudah Lunas (${paidTrx.ID_Transaksi})`
                            : `Belum Bayar · ${formatRupiah(rangeModalCustomer.Harga_Langganan)}`}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                    Total Masuk ke WhatsApp &amp; Link Online
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] font-mono">
                    {formatShortDateId(modalRangePreview.startDate)} s/d{' '}
                    {formatShortDateId(modalRangePreview.endDate)} ·{' '}
                    {modalRangePreview.effectiveUnpaid.length > 0
                      ? modalRangePreview.effectiveUnpaid.map((ym) => formatBulanLabel(ym)).join(', ')
                      : modalRangePreview.allMonths.length > 1
                      ? `Semua lunas (${modalRangePreview.allMonths.map((ym) => formatBulanLabel(ym)).join(', ')})`
                      : 'Semua lunas'}
                  </div>
                </div>
                <div className="text-base font-bold font-mono text-emerald-600 dark:text-emerald-400">
                  {formatRupiah(modalRangePreview.totalNominal)}
                </div>
              </div>

              <div>
                <div className="font-semibold mb-1 text-[var(--text-secondary)]">
                  Preview Pesan WhatsApp:
                </div>
                <pre className="whitespace-pre-wrap p-3 rounded-lg border app-surface-muted text-[11px] font-sans leading-relaxed max-h-36 overflow-y-auto">
                  {modalRangePreview.waText}
                </pre>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
              <div className="flex items-center gap-2">
                {customRangeMap[rangeModalCustomer.ID_Pelanggan] && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomRangeMap((prev) => {
                        const next = { ...prev };
                        delete next[rangeModalCustomer.ID_Pelanggan];
                        return next;
                      });
                      setModalStartDate(globalStartDate);
                      setModalEndDate(globalEndDate);
                      setModalSelectedMonths(null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border app-surface-muted font-medium hover:opacity-85 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    applyRangeModalToCustomer();
                    void syncPublicInvoiceSnapshot(
                      ownerUid,
                      rangeModalCustomer,
                      modalRangePreview.invoiceBulan,
                      modalRangePreview.trx,
                      settings,
                      modalRangePreview.effectiveUnpaid.length > 0
                        ? {
                            startDate: modalRangePreview.startDate,
                            endDate: modalRangePreview.endDate,
                            months: modalRangePreview.effectiveUnpaid,
                            totalNominal: modalRangePreview.totalNominal,
                            unitHarga: rangeModalCustomer.Harga_Langganan,
                          }
                        : modalRangePreview.allMonths.length > 1
                        ? {
                            startDate: modalRangePreview.startDate,
                            endDate: modalRangePreview.endDate,
                            months: modalRangePreview.allMonths,
                            totalNominal: modalRangePreview.totalNominal,
                            unitHarga: rangeModalCustomer.Harga_Langganan,
                          }
                        : undefined
                    ).catch(() => {});
                    navigator.clipboard.writeText(modalRangePreview.invoiceUrl).then(() => {
                      setModalCopied(true);
                      setTimeout(() => setModalCopied(false), 2000);
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface-muted font-semibold hover:opacity-85 cursor-pointer"
                >
                  {modalCopied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{modalCopied ? 'Link Disalin' : 'Salin Link'}</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    applyRangeModalToCustomer();
                    setRangeModalCustomer(null);
                  }}
                  className="px-3.5 py-2 rounded-lg border app-surface-muted font-semibold hover:opacity-85 cursor-pointer"
                >
                  Simpan Periode
                </button>
                {normalizeWaNumber(rangeModalCustomer.No_WA) && (
                  <a
                    href={`https://wa.me/${normalizeWaNumber(
                      rangeModalCustomer.No_WA
                    )}?text=${encodeURIComponent(modalRangePreview.waText)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      applyRangeModalToCustomer();
                      void syncPublicInvoiceSnapshot(
                        ownerUid,
                        rangeModalCustomer,
                        modalRangePreview.invoiceBulan,
                        modalRangePreview.trx,
                        settings,
                        modalRangePreview.effectiveUnpaid.length > 0
                          ? {
                              startDate: modalRangePreview.startDate,
                              endDate: modalRangePreview.endDate,
                              months: modalRangePreview.effectiveUnpaid,
                              totalNominal: modalRangePreview.totalNominal,
                              unitHarga: rangeModalCustomer.Harga_Langganan,
                            }
                          : modalRangePreview.allMonths.length > 1
                          ? {
                              startDate: modalRangePreview.startDate,
                              endDate: modalRangePreview.endDate,
                              months: modalRangePreview.allMonths,
                              totalNominal: modalRangePreview.totalNominal,
                              unitHarga: rangeModalCustomer.Harga_Langganan,
                            }
                          : undefined
                      ).catch(() => {});
                      setRangeModalCustomer(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition-colors"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Kirim WA</span>
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {janjiModalCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-xl border app-surface overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
              <h3 className="text-sm font-bold">Konfirmasi Telat / Janji Bayar</h3>
              <button
                type="button"
                onClick={() => setJanjiModalCustomer(null)}
                className="p-1 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer"
                aria-label="Tutup modal janji bayar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded-lg border app-surface-muted space-y-0.5">
                <div className="font-bold text-sm">{janjiModalCustomer.Nama}</div>
                <div className="text-[var(--text-muted)]">
                  {janjiModalCustomer.ID_Pelanggan} · {janjiModalCustomer.Paket_Internet} ·{' '}
                  {formatRupiah(janjiModalCustomer.Harga_Langganan)}
                </div>
              </div>

              {janjiError && (
                <div className="p-2.5 rounded-lg border border-red-500/40 bg-red-500/10 text-red-500">
                  {janjiError}
                </div>
              )}

              <div>
                <label className="block font-medium mb-1">Tanggal Janji Bayar</label>
                <input
                  type="date"
                  value={janjiDateInput}
                  onChange={(e) => setJanjiDateInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">Catatan Konfirmasi (Opsional)</label>
                <input
                  type="text"
                  value={janjiNoteInput}
                  onChange={(e) => setJanjiNoteInput(e.target.value)}
                  maxLength={200}
                  placeholder="Misal: Konfirmasi WA bayar setelah gajian tgl 25"
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
                {janjiModalCustomer.Janji_Bayar ? (
                  <button
                    type="button"
                    disabled={savingJanji}
                    onClick={() => handleSaveJanji(true)}
                    className="px-3 py-2 rounded-lg border border-red-500/40 text-red-500 font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Hapus Janji
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setJanjiModalCustomer(null)}
                    className="px-4 py-2 rounded-lg border app-surface-muted font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={savingJanji || !janjiDateInput}
                    onClick={() => handleSaveJanji(false)}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {savingJanji ? 'Menyimpan...' : 'Simpan Janji Bayar'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
