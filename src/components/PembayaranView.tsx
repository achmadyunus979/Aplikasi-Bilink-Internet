import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bluetooth,
  CalendarClock,
  CheckCircle2,
  Clock,
  Printer,
  QrCode,
  Search,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import {
  buildPaymentVoiceText,
  markCustomerPending,
  markCustomerVoiceHandled,
  markPaymentCustomerPending,
  markPaymentVoiceHandled,
  speakAiText,
  unmarkPaymentCustomerPending,
  unlockAudioPlayback,
} from '../utils/aiVoice.ts';
import {
  createMultiMonthPembayaranDoc,
  deletePembayaranDoc,
  updatePengaturanDocs,
} from '../services/firestoreService.ts';
import {
  formatBulanLabel,
  formatMultiBulanLabel,
  formatRupiah,
  formatShortDateId,
  formatUserFriendlyError,
  getCurrentMonth,
  getEarliestTransactionMonth,
  getMonthRange,
  getTodayDate,
  isCustomerBillableInMonth,
  parseBankList,
} from '../utils/format.ts';
import {
  autoReconnectSavedBluetoothPrinter,
  buildEscPosReceiptBytes,
  isWebBluetoothSupported,
  printEscPosToBluetooth,
  scanAndConnectBluetoothPrinter,
  subscribePrinterState,
  type BluetoothPrinterInfo,
} from '../utils/thermalPrinter.ts';
import { ThermalReceiptModal } from './ThermalReceiptModal.tsx';
import type { PaymentMethod, Pelanggan, Pembayaran, SettingsMap, UserRole } from '../types.ts';

interface PembayaranViewProps {
  ownerUid: string;
  petugasName: string;
  bulan: string;
  onBulanChange: (bulan: string) => void;
  customers: Pelanggan[];
  allTransactions: Pembayaran[];
  settings: Partial<SettingsMap>;
  userRole: UserRole;
  preselectedCustomer: Pelanggan | null;
  onClearPreselected: () => void;
}

const MONTH_PRESETS = [1, 2, 3, 6, 12] as const;
type PaymentStatusTab = 'ALL' | 'BELUM_LUNAS' | 'LUNAS';

export const PembayaranView: React.FC<PembayaranViewProps> = ({
  ownerUid,
  petugasName,
  bulan,
  onBulanChange,
  customers,
  allTransactions,
  settings,
  userRole,
  preselectedCustomer,
  onClearPreselected,
}) => {
  const [customerSearch, setCustomerSearch] = useState('');
  const [leftStatusFilter, setLeftStatusFilter] = useState<PaymentStatusTab>('ALL');
  const [selectedId, setSelectedId] = useState('');
  const [payMonth, setPayMonth] = useState(bulan);
  const [monthCount, setMonthCount] = useState(1);
  const [tanggalBayar, setTanggalBayar] = useState(getTodayDate());
  const [nominal, setNominal] = useState(0);
  const [metode, setMetode] = useState<PaymentMethod>('Tunai');
  const [bankTujuan, setBankTujuan] = useState('');
  const [catatan, setCatatan] = useState('Pembayaran langganan internet');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [receiptItems, setReceiptItems] = useState<Pembayaran[] | null>(null);
  const [showQrisFullscreen, setShowQrisFullscreen] = useState(false);
  const [trxSearch, setTrxSearch] = useState('');
  const [rightStatusTab, setRightStatusTab] = useState<PaymentStatusTab>('ALL');

  const [printerInfo, setPrinterInfo] = useState<BluetoothPrinterInfo | null>(null);
  const [connectingBt, setConnectingBt] = useState(false);
  const [directPrintingId, setDirectPrintingId] = useState<string | null>(null);

  const paperWidth = settings.THERMAL_PAPER_WIDTH === '80mm' ? '80mm' : '58mm';
  const qrisEnabled = settings.QRIS_DISPLAY_ENABLED !== 'false';
  const banks = useMemo(() => parseBankList(settings.DAFTAR_BANK), [settings.DAFTAR_BANK]);

  useEffect(() => {
    if (!qrisEnabled && metode === 'QRIS') {
      setMetode('Tunai');
      setShowQrisFullscreen(false);
    }
  }, [qrisEnabled, metode]);

  useEffect(() => {
    const unsub = subscribePrinterState(setPrinterInfo);
    if (settings.THERMAL_BT_DEVICE_ID) {
      void autoReconnectSavedBluetoothPrinter(settings.THERMAL_BT_DEVICE_ID);
    }
    return unsub;
  }, [settings.THERMAL_BT_DEVICE_ID]);

  const transactions = useMemo(
    () => allTransactions.filter((t) => t.Bulan_Tagihan === bulan),
    [allTransactions, bulan]
  );

  const paidCustomerMapForBulan = useMemo(() => {
    const map = new Map<string, Pembayaran>();
    for (const t of transactions) {
      map.set(t.ID_Pelanggan, t);
    }
    return map;
  }, [transactions]);

  const paidCustomerIdsForPayMonth = useMemo(() => {
    const set = new Set<string>();
    for (const t of allTransactions) {
      if (t.Bulan_Tagihan === payMonth) set.add(t.ID_Pelanggan);
    }
    return set;
  }, [allTransactions, payMonth]);

  useEffect(() => {
    setPayMonth(bulan);
  }, [bulan]);

  useEffect(() => {
    if (preselectedCustomer) {
      setSelectedId(preselectedCustomer.ID_Pelanggan);
      setNominal(preselectedCustomer.Harga_Langganan);
      setCustomerSearch(
        preselectedCustomer.Alamat?.trim()
          ? `${preselectedCustomer.Nama} • ${preselectedCustomer.Alamat.trim()}`
          : preselectedCustomer.Nama
      );
      setMonthCount(1);
      onClearPreselected();
    }
  }, [preselectedCustomer]);

  useEffect(() => {
    if (banks.length > 0 && !bankTujuan) {
      setBankTujuan(`${banks[0].bank} - ${banks[0].noRek}`);
    }
  }, [banks]);

  const customerByIdMap = useMemo(() => {
    const map = new Map<string, Pelanggan>();
    for (const c of customers) {
      map.set(c.ID_Pelanggan, c);
    }
    return map;
  }, [customers]);

  const selectedCustomer = useMemo(
    () => customerByIdMap.get(selectedId) || null,
    [customerByIdMap, selectedId]
  );

  const currentRealMonth = getCurrentMonth();

  const earliestTxMonth = useMemo(
    () => getEarliestTransactionMonth(allTransactions),
    [allTransactions]
  );

  const leftCounts = useMemo(() => {
    let lunas = 0;
    let belum = 0;
    for (const c of customers) {
      if (paidCustomerIdsForPayMonth.has(c.ID_Pelanggan)) lunas++;
      else if (
        c.Status_Layanan !== 'Nonaktif' &&
        isCustomerBillableInMonth(c, payMonth, earliestTxMonth, currentRealMonth)
      ) {
        belum++;
      }
    }
    return { lunas, belum };
  }, [customers, paidCustomerIdsForPayMonth, payMonth, earliestTxMonth, currentRealMonth]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    return customers.filter((c) => {
      const isPaid = paidCustomerIdsForPayMonth.has(c.ID_Pelanggan);
      const isBillable = isCustomerBillableInMonth(c, payMonth, earliestTxMonth, currentRealMonth);
      if (!isPaid && !isBillable) return false;
      if (leftStatusFilter === 'LUNAS' && !isPaid) return false;
      if (leftStatusFilter === 'BELUM_LUNAS' && (isPaid || c.Status_Layanan === 'Nonaktif')) {
        return false;
      }
      if (!q) return true;
      const trimmedAddress = c.Alamat?.trim() || '';
      const nameWithAddress = trimmedAddress
        ? `${c.Nama} • ${trimmedAddress}`.toLowerCase()
        : c.Nama.toLowerCase();
      return (
        c.Nama.toLowerCase().includes(q) ||
        c.ID_Pelanggan.toLowerCase().includes(q) ||
        trimmedAddress.toLowerCase().includes(q) ||
        nameWithAddress.includes(q)
      );
    });
  }, [customers, customerSearch, leftStatusFilter, paidCustomerIdsForPayMonth, payMonth, earliestTxMonth, currentRealMonth]);

  const targetMonths = useMemo(() => getMonthRange(payMonth, monthCount), [payMonth, monthCount]);

  const paidConflicts = useMemo(() => {
    if (!selectedId || targetMonths.length === 0) return [];
    return targetMonths
      .map((m) => ({
        bulan: m,
        trx: allTransactions.find((t) => t.ID_Pelanggan === selectedId && t.Bulan_Tagihan === m),
      }))
      .filter((item): item is { bulan: string; trx: Pembayaran } => Boolean(item.trx));
  }, [allTransactions, selectedId, targetMonths]);

  const totalNominal = useMemo(
    () => Math.max(0, nominal) * targetMonths.length,
    [nominal, targetMonths.length]
  );

  const unpaidCustomersForBulan = useMemo(() => {
    return customers.filter(
      (c) =>
        c.Status_Layanan !== 'Nonaktif' &&
        !paidCustomerMapForBulan.has(c.ID_Pelanggan) &&
        isCustomerBillableInMonth(c, bulan, earliestTxMonth, currentRealMonth)
    );
  }, [customers, paidCustomerMapForBulan, bulan, earliestTxMonth, currentRealMonth]);

  const summaryStats = useMemo(() => {
    const paidTotal = transactions.reduce((sum, t) => sum + Number(t.Nominal_Bayar || 0), 0);
    const unpaidTotal = unpaidCustomersForBulan.reduce(
      (sum, c) => sum + Number(c.Harga_Langganan || 0),
      0
    );
    return {
      paidCount: transactions.length,
      paidTotal,
      unpaidCount: unpaidCustomersForBulan.length,
      unpaidTotal,
    };
  }, [transactions, unpaidCustomersForBulan]);

  const filteredUnpaidCustomers = useMemo(() => {
    const q = trxSearch.trim().toLowerCase();
    if (!q) return unpaidCustomersForBulan;
    return unpaidCustomersForBulan.filter(
      (c) =>
        c.Nama.toLowerCase().includes(q) ||
        (c.Alamat || '').toLowerCase().includes(q) ||
        c.ID_Pelanggan.toLowerCase().includes(q) ||
        c.Paket_Internet.toLowerCase().includes(q)
    );
  }, [unpaidCustomersForBulan, trxSearch]);

  const filteredTransactions = useMemo(() => {
    const q = trxSearch.trim().toLowerCase();
    if (!q) return transactions;
    return transactions.filter((t) => {
      const custAlamat = customerByIdMap.get(t.ID_Pelanggan)?.Alamat || '';
      return (
        t.ID_Transaksi.toLowerCase().includes(q) ||
        t.Nama_Pelanggan.toLowerCase().includes(q) ||
        custAlamat.toLowerCase().includes(q) ||
        t.ID_Pelanggan.toLowerCase().includes(q)
      );
    });
  }, [transactions, trxSearch, customerByIdMap]);

  useEffect(() => {
    if (!selectedId) return;
    const cust = customerByIdMap.get(selectedId);
    if (!cust) return;
    const isPaid = paidCustomerMapForBulan.has(selectedId);
    if (!isPaid && !isCustomerBillableInMonth(cust, bulan, earliestTxMonth, currentRealMonth)) {
      setSelectedId('');
      setNominal(0);
    }
  }, [bulan, customerByIdMap, earliestTxMonth, currentRealMonth]);

  // Auto-select single matching customer when searching (prevents nominal staying 0 on 1-result search)
  useEffect(() => {
    const q = customerSearch.trim();
    if (q.length < 2 || filteredCustomers.length !== 1) return;
    const onlyMatch = filteredCustomers[0];
    if (onlyMatch.ID_Pelanggan !== selectedId) {
      setSelectedId(onlyMatch.ID_Pelanggan);
      setNominal(Math.max(0, Number(onlyMatch.Harga_Langganan) || 0));
      setFeedback(null);
    }
  }, [customerSearch, filteredCustomers, selectedId]);

  const handleSelectCustomer = (cust: Pelanggan) => {
    const switchingCustomer = Boolean(selectedId && selectedId !== cust.ID_Pelanggan);
    setSelectedId(cust.ID_Pelanggan);
    setNominal(Math.max(0, Number(cust.Harga_Langganan) || 0));
    if (switchingCustomer) {
      setPayMonth(bulan);
      setMonthCount(1);
    }
    setFeedback(null);
  };

  const handleQuickConnectBluetooth = async () => {
    setConnectingBt(true);
    setFeedback(null);
    try {
      const info = await scanAndConnectBluetoothPrinter();
      await updatePengaturanDocs(ownerUid, {
        THERMAL_PRINT_MODE: 'bluetooth',
        THERMAL_BT_DEVICE_ID: info.id,
        THERMAL_BT_DEVICE_NAME: info.name,
        THERMAL_BT_SERVICE_UUID: info.serviceUuid,
        THERMAL_BT_CHAR_UUID: info.charUuid,
      });
      setFeedback({
        type: 'success',
        text: `Printer Bluetooth "${info.name}" berhasil terhubung & pengaturannya disimpan.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: (err as Error).message || 'Gagal menghubungkan printer Bluetooth.',
      });
    } finally {
      setConnectingBt(false);
    }
  };

  const resolveReceiptGroup = (trx: Pembayaran): Pembayaran[] => {
    const multiMatch = trx.Catatan?.match(/\((\d+)\/(\d+)\s+bln\)$/);
    if (!multiMatch) return [trx];
    const totalBln = Number(multiMatch[2]);
    if (!Number.isFinite(totalBln) || totalBln <= 1) return [trx];
    const group = allTransactions
      .filter(
        (p) =>
          p.ID_Pelanggan === trx.ID_Pelanggan &&
          p.Tanggal_Bayar === trx.Tanggal_Bayar &&
          p.Metode_Bayar === trx.Metode_Bayar &&
          Boolean(p.Catatan?.endsWith(`/${totalBln} bln)`))
      )
      .sort((a, b) => a.Bulan_Tagihan.localeCompare(b.Bulan_Tagihan));
    return group.length > 1 ? group : [trx];
  };

  const handleDirectThermalPrint = async (trx: Pembayaran) => {
    setFeedback(null);
    const group = resolveReceiptGroup(trx);
    const cust = customers.find((c) => c.ID_Pelanggan === trx.ID_Pelanggan);
    const isBtMode = settings.THERMAL_PRINT_MODE !== 'browser';
    if (isBtMode && isWebBluetoothSupported() && (printerInfo?.connected || settings.THERMAL_BT_DEVICE_ID)) {
      setDirectPrintingId(trx.ID_Transaksi);
      try {
        const bytes = buildEscPosReceiptBytes(group, cust, settings, paperWidth);
        const info = await printEscPosToBluetooth(bytes, settings.THERMAL_BT_DEVICE_ID);
        setFeedback({
          type: 'success',
          text: `Struk ${trx.ID_Transaksi} berhasil dicetak ke printer Bluetooth "${info.name}".`,
        });
        setDirectPrintingId(null);
        return;
      } catch {
        setDirectPrintingId(null);
        // Fall through to modal preview so user can retry Bluetooth or use browser print
      }
    }
    setReceiptItems(group);
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer || paidConflicts.length > 0 || submitting) return;
    unlockAudioPlayback();
    markPaymentCustomerPending(selectedCustomer.ID_Pelanggan, tanggalBayar);
    if (selectedCustomer.Status_Layanan === 'Isolir' || selectedCustomer.Janji_Bayar) {
      markCustomerPending(selectedCustomer.ID_Pelanggan);
      markCustomerVoiceHandled(selectedCustomer.ID_Pelanggan);
    }
    setSubmitting(true);
    setFeedback(null);

    try {
      const res = await createMultiMonthPembayaranDoc(
        ownerUid,
        selectedCustomer,
        allTransactions,
        settings,
        petugasName,
        {
          Months: targetMonths,
          Tanggal_Bayar: tanggalBayar,
          Nominal_Per_Bulan: nominal,
          Metode_Bayar: metode,
          Bank_Tujuan: metode === 'Transfer Bank' ? bankTujuan : '',
          Catatan: catatan,
        }
      );

      markPaymentVoiceHandled(res.transactions.map((t) => t.ID_Transaksi));
      unmarkPaymentCustomerPending(selectedCustomer.ID_Pelanggan, tanggalBayar);

      const firstTrx = res.transactions[0];
      const lastTrx = res.transactions[res.transactions.length - 1];
      const trxLabel =
        res.transactions.length > 1
          ? `${res.transactions.length} transaksi (${firstTrx.ID_Transaksi} s/d ${lastTrx.ID_Transaksi})`
          : firstTrx.ID_Transaksi;

      const recoveredText = res.statusAutoRecovered
        ? ' Status layanan otomatis dipulihkan dari Isolir menjadi Aktif.'
        : '';
      const janjiText = res.janjiCleared ? ' Jadwal janji bayar otomatis diselesaikan.' : '';

      let autoPrintText = '';
      if (
        settings.THERMAL_AUTO_PRINT === 'true' &&
        settings.THERMAL_PRINT_MODE !== 'browser' &&
        printerInfo?.connected
      ) {
        try {
          const bytes = buildEscPosReceiptBytes(
            res.transactions,
            selectedCustomer,
            settings,
            paperWidth
          );
          const info = await printEscPosToBluetooth(bytes, settings.THERMAL_BT_DEVICE_ID);
          autoPrintText = ` Struk otomatis tercetak ke ${info.name}.`;
        } catch {
          // Modal still opens below
        }
      }

      setFeedback({
        type: 'success',
        text: `Pembayaran ${trxLabel} sebesar ${formatRupiah(res.totalNominal)} tercatat Lunas.${recoveredText}${janjiText}${autoPrintText}`,
      });
      setReceiptItems(res.transactions);
      setMonthCount(1);

      if (settings.AI_VOICE_ENABLED !== 'false') {
        const voiceMsg = buildPaymentVoiceText({
          namaPelanggan: firstTrx.Nama_Pelanggan,
          totalNominal: res.totalNominal,
          metodeBayar: firstTrx.Metode_Bayar,
          monthCount: res.transactions.length,
          autoRecovered: res.statusAutoRecovered,
          isRemote: false,
        });
        const preferredEngine = settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';
        speakAiText(
          voiceMsg,
          settings.AI_VOICE_NAME || 'Kore',
          undefined,
          preferredEngine
        ).catch(async (voiceErr) => {
          const errMsg = (voiceErr as Error).message;
          if (preferredEngine === 'gemini') {
            try {
              await speakAiText(voiceMsg, settings.AI_VOICE_NAME || 'Kore', undefined, 'browser');
              setFeedback({
                type: 'success',
                text: `Pembayaran ${trxLabel} sebesar ${formatRupiah(res.totalNominal)} tercatat Lunas.${recoveredText}${janjiText}${autoPrintText} (${errMsg} Diputar dengan Suara Browser id-ID.)`,
              });
              return;
            } catch {
              // Fall through to feedback below
            }
          }
          setFeedback({
            type: 'success',
            text: `Pembayaran ${trxLabel} berhasil disimpan.${recoveredText}${janjiText} (Suara AI belum aktif: ${errMsg})`,
          });
        });
      }
    } catch (err) {
      unmarkPaymentCustomerPending(selectedCustomer.ID_Pelanggan, tanggalBayar);
      setFeedback({ type: 'error', text: formatUserFriendlyError(err) });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTrx = async (trxId: string) => {
    try {
      await deletePembayaranDoc(ownerUid, trxId);
    } catch (err) {
      setFeedback({ type: 'error', text: formatUserFriendlyError(err) });
    }
  };

  const showUnpaidSection = rightStatusTab === 'ALL' || rightStatusTab === 'BELUM_LUNAS';
  const showPaidSection = rightStatusTab === 'ALL' || rightStatusTab === 'LUNAS';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Pembayaran (Lunas &amp; Belum Lunas)</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Pisahkan tagihan belum lunas vs sudah lunas, bayar multi-bulan, dan cetak struk thermal
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isWebBluetoothSupported() && (
            <button
              type="button"
              onClick={() => void handleQuickConnectBluetooth()}
              disabled={connectingBt}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer whitespace-nowrap ${
                printerInfo?.connected
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'app-surface hover:opacity-85'
              }`}
              title="Cari printer thermal Bluetooth di lokasi dan simpan pengaturannya"
            >
              <Bluetooth className="w-3.5 h-3.5 shrink-0" />
              <span>
                {connectingBt
                  ? 'Mencari Bluetooth...'
                  : printerInfo?.connected
                  ? `Thermal: ${printerInfo.name}`
                  : settings.THERMAL_BT_DEVICE_NAME
                  ? `Sambungkan ${settings.THERMAL_BT_DEVICE_NAME}`
                  : 'Scan Printer Thermal'}
              </span>
            </button>
          )}

          <input
            type="month"
            value={bulan}
            onChange={(e) => onBulanChange(e.target.value)}
            aria-label="Filter bulan transaksi"
            className="px-3 py-2 rounded-lg border app-surface text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          {bulan !== currentRealMonth && (
            <button
              type="button"
              onClick={() => onBulanChange(currentRealMonth)}
              className="px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 text-xs font-semibold hover:bg-amber-500/20 cursor-pointer whitespace-nowrap"
            >
              Ke Bulan Ini ({formatBulanLabel(currentRealMonth)})
            </button>
          )}
        </div>
      </div>

      {/* Ringkasan Lunas vs Belum Lunas & Printer Thermal */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => setRightStatusTab('LUNAS')}
          className={`p-4 rounded-xl border text-left transition-colors cursor-pointer ${
            rightStatusTab === 'LUNAS'
              ? 'border-emerald-500/60 bg-emerald-500/10'
              : 'app-surface hover:bg-[var(--bg-surface-muted)]/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Sudah Lunas ({formatBulanLabel(bulan)})</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatRupiah(summaryStats.paidTotal)}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
            {summaryStats.paidCount} pelanggan lunas · Klik untuk filter
          </div>
        </button>

        <button
          type="button"
          onClick={() => setRightStatusTab('BELUM_LUNAS')}
          className={`p-4 rounded-xl border text-left transition-colors cursor-pointer ${
            rightStatusTab === 'BELUM_LUNAS'
              ? 'border-amber-500/60 bg-amber-500/10'
              : 'app-surface hover:bg-[var(--bg-surface-muted)]/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Belum Lunas ({formatBulanLabel(bulan)})</span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {formatRupiah(summaryStats.unpaidTotal)}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
            {summaryStats.unpaidCount === 0 && summaryStats.paidCount === 0
              ? 'Tidak ada tagihan pada periode ini'
              : `${summaryStats.unpaidCount} pelanggan belum bayar · Klik untuk filter`}
          </div>
        </button>

        <div className="p-4 rounded-xl border app-surface flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-[var(--text-muted)]">Print Thermal Aktif</div>
            <div className="mt-1 text-sm font-bold truncate">
              {printerInfo?.connected
                ? printerInfo.name
                : settings.THERMAL_BT_DEVICE_NAME || 'Mode Browser / USB'}
            </div>
            <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
              Kertas {paperWidth} ·{' '}
              {settings.THERMAL_PRINT_MODE === 'browser' ? 'Browser/USB' : 'Bluetooth ESC/POS'}
            </div>
          </div>
          {transactions.length > 0 && (
            <button
              type="button"
              onClick={() => setReceiptItems([transactions[0]])}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Thermal</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-lg border text-sm ${
            feedback.type === 'success'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              : 'border-red-500/40 bg-red-500/10 text-red-500'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 p-5 rounded-xl border app-surface space-y-4">
          <h3 className="text-sm font-bold">Input Pembayaran Baru</h3>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Pilih Pelanggan ({formatBulanLabel(payMonth)})
              </label>
              <div className="flex items-center gap-1 p-0.5 rounded-lg border app-surface-muted text-[11px]">
                {([
                  { key: 'ALL', label: 'Semua' },
                  { key: 'BELUM_LUNAS', label: `Belum (${leftCounts.belum})` },
                  { key: 'LUNAS', label: `Lunas (${leftCounts.lunas})` },
                ] as const).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setLeftStatusFilter(tab.key)}
                    className={`px-2 py-1 rounded-md font-semibold cursor-pointer whitespace-nowrap ${
                      leftStatusFilter === tab.key
                        ? 'bg-emerald-600 text-white'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Ketik nama, ID (PLG-001), atau alamat..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border app-surface-muted text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="max-h-44 overflow-y-auto rounded-lg border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
              {filteredCustomers.length === 0 && (
                <div className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                  Belum ada pelanggan terpasang pada periode {formatBulanLabel(payMonth)}.
                </div>
              )}
              {filteredCustomers.map((c) => {
                const active = c.ID_Pelanggan === selectedId;
                const isPaid = paidCustomerIdsForPayMonth.has(c.ID_Pelanggan);
                return (
                  <button
                    key={c.ID_Pelanggan}
                    type="button"
                    onClick={() => handleSelectCustomer(c)}
                    className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      active ? 'bg-emerald-600 text-white' : 'hover:bg-[var(--bg-surface-muted)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">
                        {c.Nama}
                        {c.Alamat?.trim() ? ` • ${c.Alamat.trim()}` : ''}
                      </div>
                      <div className={`truncate ${active ? 'text-emerald-100' : 'text-[var(--text-muted)]'}`}>
                        {c.ID_Pelanggan} · {c.Paket_Internet} ·{' '}
                        <span
                          className={
                            active
                              ? 'text-white font-semibold'
                              : isPaid
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : c.Status_Layanan === 'Nonaktif'
                              ? 'text-[var(--text-muted)]'
                              : 'text-amber-600 dark:text-amber-400 font-semibold'
                          }
                        >
                          {isPaid
                            ? 'Lunas'
                            : c.Status_Layanan === 'Nonaktif'
                            ? 'Nonaktif'
                            : 'Belum Lunas'}
                        </span>
                      </div>
                    </div>
                    <span className="font-mono font-semibold shrink-0">{formatRupiah(c.Harga_Langganan)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <form onSubmit={handleSubmitPayment} className="space-y-3.5">
            {!selectedCustomer && (
              <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
                Klik nama pelanggan pada daftar di atas agar nominal dan periode tagihan terisi otomatis.
              </div>
            )}

            {selectedCustomer && (
              <div className="p-3 rounded-lg border app-surface-muted text-xs space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-muted)]">Pelanggan Terpilih</span>
                  <span className="font-bold text-right">
                    {selectedCustomer.Nama}
                    {selectedCustomer.Alamat?.trim() ? ` • ${selectedCustomer.Alamat.trim()}` : ''}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-muted)]">Status Layanan</span>
                  <span
                    className={`font-semibold text-right ${
                      selectedCustomer.Status_Layanan === 'Isolir' ? 'text-amber-500' : 'text-emerald-500'
                    }`}
                  >
                    {selectedCustomer.Status_Layanan}
                    {selectedCustomer.Status_Layanan === 'Isolir' && ' (Akan aktif otomatis)'}
                  </span>
                </div>
                {selectedCustomer.Tanggal_Pemasangan && (
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Tanggal Pemasangan</span>
                    <span className="font-semibold text-right">
                      {formatShortDateId(selectedCustomer.Tanggal_Pemasangan)}
                    </span>
                  </div>
                )}
                {selectedCustomer.Janji_Bayar && (
                  <div className="flex items-start justify-between gap-2 pt-1 text-sky-600 dark:text-sky-400">
                    <span className="inline-flex items-center gap-1 shrink-0">
                      <CalendarClock className="w-3.5 h-3.5" />
                      <span>Janji Bayar</span>
                    </span>
                    <span className="font-semibold text-right">
                      {formatShortDateId(selectedCustomer.Janji_Bayar)}
                      {selectedCustomer.Catatan_Janji_Bayar
                        ? ` · ${selectedCustomer.Catatan_Janji_Bayar}`
                        : ''}
                    </span>
                  </div>
                )}
              </div>
            )}

            {paidConflicts.length > 0 && (
              <div className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300 space-y-2">
                <div className="font-semibold">
                  Periode berikut sudah tercatat LUNAS:
                </div>
                <div>
                  {paidConflicts
                    .map((c) => `${formatBulanLabel(c.bulan)} (${c.trx.ID_Transaksi})`)
                    .join(', ')}
                  . Pilih bulan lain untuk bayar di muka, atau cetak ulang struk thermal.
                </div>
                <button
                  type="button"
                  onClick={() => setReceiptItems(paidConflicts.map((c) => c.trx))}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Thermal Struk Lunas</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    Mulai Bulan Tagihan
                  </label>
                  {payMonth !== currentRealMonth && (
                    <button
                      type="button"
                      onClick={() => setPayMonth(currentRealMonth)}
                      className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      Ke Bulan Ini
                    </button>
                  )}
                </div>
                <input
                  type="month"
                  value={payMonth}
                  onChange={(e) => setPayMonth(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted text-base sm:text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Tanggal Bayar
                </label>
                <input
                  type="date"
                  value={tanggalBayar}
                  onChange={(e) => setTanggalBayar(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted text-base sm:text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  Jumlah Bulan Dibayar
                </label>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Bayar sekalian di muka (1–12 bln)
                </span>
              </div>
              <div className="grid grid-cols-6 gap-1.5">
                {MONTH_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setMonthCount(n)}
                    className={`py-2 px-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                      monthCount === n
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'app-surface-muted hover:opacity-80'
                    }`}
                  >
                    {n} Bln
                  </button>
                ))}
                <select
                  aria-label="Pilih jumlah bulan kustom"
                  value={monthCount}
                  onChange={(e) => setMonthCount(Number(e.target.value))}
                  className="py-2 px-1 rounded-lg border app-surface-muted text-xs font-mono text-center"
                >
                  {Array.from({ length: 12 }, (_, idx) => idx + 1).map((n) => (
                    <option key={n} value={n}>
                      {n}x
                    </option>
                  ))}
                </select>
              </div>
              {monthCount > 1 && (
                <div className="mt-2 p-2.5 rounded-lg border app-surface-muted text-xs flex items-center justify-between gap-2">
                  <span className="text-[var(--text-secondary)] truncate">
                    Periode: <span className="font-semibold">{formatMultiBulanLabel(targetMonths)}</span>
                  </span>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                    {formatRupiah(totalNominal)}
                  </span>
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  Nominal per Bulan (Rp)
                </label>
                {monthCount > 1 && (
                  <span className="text-[11px] font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    Total {monthCount} bln: {formatRupiah(totalNominal)}
                  </span>
                )}
              </div>
              <input
                type="number"
                value={nominal > 0 ? String(nominal) : ''}
                onChange={(e) => setNominal(Math.max(0, Number(e.target.value) || 0))}
                placeholder="0"
                min={0}
                required
                className="w-full px-3 py-2 rounded-lg border app-surface-muted text-base sm:text-sm font-mono font-bold"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Metode Pembayaran
              </label>
              <div className={`grid gap-2 ${qrisEnabled ? 'grid-cols-3' : 'grid-cols-2'}`}>
                {(qrisEnabled
                  ? (['Tunai', 'Transfer Bank', 'QRIS'] as PaymentMethod[])
                  : (['Tunai', 'Transfer Bank'] as PaymentMethod[])
                ).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMetode(m)}
                    className={`py-2 px-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                      metode === m
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'app-surface-muted hover:opacity-80'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            {metode === 'Transfer Bank' && (
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Pilih Rekening Bank Tujuan
                </label>
                <select
                  value={bankTujuan}
                  onChange={(e) => setBankTujuan(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted text-xs"
                >
                  {banks.length === 0 && <option value="Transfer Bank">Rekening Utama ISP</option>}
                  {banks.map((b, i) => (
                    <option key={i} value={`${b.bank} - ${b.noRek}`}>
                      {b.bank} · {b.noRek} (a.n {b.atasNama})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {metode === 'QRIS' && (
              <div className="p-3 rounded-lg border app-surface-muted flex items-center justify-between gap-3">
                <div className="text-xs text-[var(--text-secondary)]">
                  Tampilkan QRIS layar penuh agar pelanggan mudah scan.
                </div>
                <button
                  type="button"
                  onClick={() => setShowQrisFullscreen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Buka QRIS</span>
                </button>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Catatan
              </label>
              <input
                type="text"
                value={catatan}
                onChange={(e) => setCatatan(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border app-surface-muted text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={!selectedCustomer || paidConflicts.length > 0 || submitting}
              className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {!selectedCustomer
                  ? 'Pilih Pelanggan Terlebih Dahulu'
                  : submitting
                  ? 'Memproses...'
                  : monthCount > 1
                  ? `Simpan ${monthCount} Bulan (${formatRupiah(totalNominal)})`
                  : 'Simpan Pembayaran & Print Thermal'}
              </span>
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 p-5 rounded-xl border app-surface flex flex-col space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg border app-surface-muted w-fit">
              {([
                { key: 'ALL', label: `Semua (${unpaidCustomersForBulan.length + transactions.length})` },
                { key: 'BELUM_LUNAS', label: `Belum Lunas (${unpaidCustomersForBulan.length})` },
                { key: 'LUNAS', label: `Lunas (${transactions.length})` },
              ] as const).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setRightStatusTab(tab.key)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    rightStatusTab === tab.key
                      ? 'bg-emerald-600 text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={trxSearch}
                onChange={(e) => setTrxSearch(e.target.value)}
                placeholder="Cari nama, alamat, ID, atau TRX..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border app-surface-muted text-xs"
              />
            </div>
          </div>

          {/* Bagian BELUM LUNAS */}
          {showUnpaidSection && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>Belum Lunas — {formatBulanLabel(bulan)} ({filteredUnpaidCustomers.length})</span>
                </h3>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
                      <th className="py-2 pr-3 font-medium">Pelanggan</th>
                      <th className="py-2 px-3 font-medium">Paket &amp; Tempo</th>
                      <th className="py-2 px-3 font-medium">Status</th>
                      <th className="py-2 px-3 font-medium text-right">Tagihan</th>
                      <th className="py-2 pl-3 font-medium text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                    {filteredUnpaidCustomers.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-[var(--text-muted)]">
                          {trxSearch.trim()
                            ? 'Tidak ada tagihan belum lunas yang cocok dengan pencarian.'
                            : unpaidCustomersForBulan.length === 0 && transactions.length === 0
                            ? `Belum ada tagihan atau pelanggan terpasang pada periode ${formatBulanLabel(bulan)}.`
                            : `Semua pelanggan aktif sudah lunas pada periode ${formatBulanLabel(bulan)}.`}
                        </td>
                      </tr>
                    )}
                    {filteredUnpaidCustomers.map((cust) => (
                      <tr key={cust.ID_Pelanggan} className="hover:bg-[var(--bg-surface-muted)]/60">
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold">{cust.Nama}</div>
                          {cust.Alamat && (
                            <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                              {cust.Alamat}
                            </div>
                          )}
                          <div className="text-[11px] font-mono text-[var(--text-muted)] mt-0.5">
                            {cust.ID_Pelanggan}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div>{cust.Paket_Internet}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            Jatuh tempo tgl {cust.Tanggal_Jatuh_Tempo}
                            {cust.Janji_Bayar ? ` · Janji ${formatShortDateId(cust.Janji_Bayar)}` : ''}
                          </div>
                          {cust.Tanggal_Pemasangan && (
                            <div className="text-[11px] text-[var(--text-muted)]">
                              Pasang: {formatShortDateId(cust.Tanggal_Pemasangan)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 font-semibold ${
                              cust.Status_Layanan === 'Isolir'
                                ? 'text-red-500'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            <Clock className="w-3 h-3" />
                            <span>
                              {cust.Status_Layanan === 'Isolir' ? 'Belum Lunas (Isolir)' : 'Belum Lunas'}
                            </span>
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap text-amber-600 dark:text-amber-400">
                          {formatRupiah(cust.Harga_Langganan)}
                        </td>
                        <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSelectCustomer(cust)}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Bayar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Bagian LUNAS */}
          {showPaidSection && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Sudah Lunas — {formatBulanLabel(bulan)} ({filteredTransactions.length})</span>
                </h3>
              </div>

              <div className="overflow-x-auto flex-1">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
                      <th className="py-2 pr-3 font-medium">ID Transaksi</th>
                      <th className="py-2 px-3 font-medium">Pelanggan</th>
                      <th className="py-2 px-3 font-medium">Metode &amp; Status</th>
                      <th className="py-2 px-3 font-medium text-right">Nominal</th>
                      <th className="py-2 pl-3 font-medium text-right">Print Thermal / Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                    {filteredTransactions.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                          Belum ada transaksi pembayaran lunas pada periode ini.
                        </td>
                      </tr>
                    )}
                    {filteredTransactions.map((trx) => {
                      const custAlamat = customerByIdMap.get(trx.ID_Pelanggan)?.Alamat;
                      return (
                      <tr key={trx.ID_Transaksi} className="hover:bg-[var(--bg-surface-muted)]/60">
                        <td className="py-3 pr-3 font-mono whitespace-nowrap">
                          <div className="font-semibold">{trx.ID_Transaksi}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{trx.Tanggal_Bayar}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold">{trx.Nama_Pelanggan}</div>
                          {custAlamat && (
                            <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                              {custAlamat}
                            </div>
                          )}
                          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                            {trx.ID_Pelanggan} · {trx.Petugas_Penerima}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Lunas</span>
                            <span className="text-[var(--text-muted)] font-normal">· {trx.Metode_Bayar}</span>
                          </div>
                          {trx.Bank_Tujuan && (
                            <div className="text-[11px] text-[var(--text-muted)]">{trx.Bank_Tujuan}</div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap text-emerald-600 dark:text-emerald-400">
                          {formatRupiah(trx.Nominal_Bayar)}
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDirectThermalPrint(trx)}
                              disabled={directPrintingId === trx.ID_Transaksi}
                              title="Cetak Struk Thermal"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border app-surface-muted hover:opacity-80 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span>
                                {directPrintingId === trx.ID_Transaksi ? 'Mencetak...' : 'Thermal'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setReceiptItems(resolveReceiptGroup(trx))}
                              title="Pratinjau Struk & Kirim WA"
                              className="p-1.5 rounded-lg border app-surface-muted hover:opacity-80 cursor-pointer"
                            >
                              <QrCode className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                unlockAudioPlayback();
                                speakAiText(
                                  `Pembayaran dari ${trx.Nama_Pelanggan} sebesar ${trx.Nominal_Bayar} rupiah telah lunas.`,
                                  settings.AI_VOICE_NAME || 'Kore',
                                  undefined,
                                  settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini'
                                ).catch((voiceErr) => {
                                  setFeedback({
                                    type: 'error',
                                    text: `Suara AI gagal diputar: ${(voiceErr as Error).message}`,
                                  });
                                });
                              }}
                              title="Bacakan Konfirmasi Suara AI"
                              className="p-1.5 rounded-lg border app-surface-muted text-emerald-600 dark:text-emerald-400 hover:opacity-80 cursor-pointer"
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                            </button>
                            {userRole === 'Admin' && (
                              <button
                                type="button"
                                onClick={() => handleDeleteTrx(trx.ID_Transaksi)}
                                title="Hapus Transaksi"
                                className="p-1.5 rounded-lg border app-surface-muted text-red-500 hover:opacity-80 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {showQrisFullscreen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/80 backdrop-blur-md">
          <div className="w-full max-w-md rounded-2xl border app-surface p-6 text-center space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Scan QRIS Pembayaran</h3>
              <button
                type="button"
                onClick={() => setShowQrisFullscreen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-xs text-[var(--text-muted)]">
              {settings.NAMA_ISP || 'NetBill Pro'} · Total ({monthCount} bln):{' '}
              <span className="font-mono font-bold text-emerald-500">{formatRupiah(totalNominal)}</span>
            </div>

            {qrisEnabled && settings.QRIS_IMAGE ? (
              <div className="bg-white p-4 rounded-xl inline-block mx-auto">
                <img
                  src={settings.QRIS_IMAGE}
                  alt="QRIS ISP Fullscreen"
                  referrerPolicy="no-referrer"
                  className="w-64 h-64 object-contain"
                />
              </div>
            ) : (
              <div className="py-12 px-4 rounded-xl border border-dashed border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
                {!qrisEnabled
                  ? 'QRIS sedang dinonaktifkan (Disable) di menu Pengaturan.'
                  : 'Gambar QRIS belum diunggah. Admin dapat mengunggah gambar QRIS di menu Pengaturan.'}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowQrisFullscreen(false)}
              className="w-full py-2.5 rounded-lg bg-emerald-600 text-white text-sm font-semibold cursor-pointer"
            >
              Selesai Scan / Tutup
            </button>
          </div>
        </div>
      )}

      {receiptItems && receiptItems.length > 0 && (
        <ThermalReceiptModal
          pembayaran={receiptItems[0]}
          transactions={receiptItems}
          pelanggan={customers.find((c) => c.ID_Pelanggan === receiptItems[0].ID_Pelanggan)}
          settings={settings}
          ownerUid={ownerUid}
          onClose={() => setReceiptItems(null)}
        />
      )}
    </div>
  );
};
