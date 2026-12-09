import React, { useEffect, useState } from 'react';
import { Bluetooth, MessageCircle, Printer, X } from 'lucide-react';
import { syncPublicInvoiceSnapshot } from '../services/firestoreService.ts';
import {
  compileWaTemplate,
  formatBulanLabel,
  formatMultiBulanLabel,
  formatRupiah,
  normalizeWaNumber,
} from '../utils/format.ts';
import {
  buildEscPosReceiptBytes,
  isWebBluetoothSupported,
  printEscPosToBluetooth,
  subscribePrinterState,
  type BluetoothPrinterInfo,
} from '../utils/thermalPrinter.ts';
import type { Pelanggan, Pembayaran, SettingsMap } from '../types.ts';

interface ThermalReceiptModalProps {
  pembayaran: Pembayaran;
  transactions?: Pembayaran[];
  pelanggan?: Pelanggan;
  settings: Partial<SettingsMap>;
  ownerUid?: string;
  onClose: () => void;
}

export const ThermalReceiptModal: React.FC<ThermalReceiptModalProps> = ({
  pembayaran,
  transactions,
  pelanggan,
  settings,
  ownerUid,
  onClose,
}) => {
  const [printerInfo, setPrinterInfo] = useState<BluetoothPrinterInfo | null>(null);
  const [btPrinting, setBtPrinting] = useState(false);
  const [btStatus, setBtStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    return subscribePrinterState(setPrinterInfo);
  }, []);

  const paperWidth = settings.THERMAL_PAPER_WIDTH === '80mm' ? '80mm' : '58mm';
  const footerText =
    settings.THERMAL_FOOTER ||
    'Terima kasih atas kepercayaan Anda. Simpan struk ini sebagai bukti sah.';

  const items = transactions && transactions.length > 0 ? transactions : [pembayaran];
  const sortedItems = [...items].sort((a, b) => a.Bulan_Tagihan.localeCompare(b.Bulan_Tagihan));
  const primary = sortedItems[0];
  const latestItem = sortedItems[sortedItems.length - 1];
  const isMulti = sortedItems.length > 1;
  const totalBayar = sortedItems.reduce((acc, item) => acc + Number(item.Nominal_Bayar || 0), 0);
  const coveredMonths = sortedItems.map((item) => item.Bulan_Tagihan);
  const periodeLabel = formatMultiBulanLabel(coveredMonths);
  const trxSummary = isMulti
    ? `${primary.ID_Transaksi} s/d ${latestItem.ID_Transaksi}`
    : primary.ID_Transaksi;

  const dummyCustomer: Pelanggan = pelanggan || {
    ID_Pelanggan: primary.ID_Pelanggan,
    Nama: primary.Nama_Pelanggan,
    Alamat: '-',
    No_WA: '',
    Paket_Internet: 'Layanan Internet',
    Harga_Langganan: primary.Nominal_Bayar,
    Tanggal_Jatuh_Tempo: 10,
    Status_Layanan: 'Aktif',
  };

  useEffect(() => {
    if (!ownerUid || !isMulti) return;
    const unitHarga = Math.max(
      0,
      Math.round(Number(latestItem.Nominal_Bayar) || totalBayar / sortedItems.length)
    );
    void Promise.all(
      sortedItems.map((item) =>
        syncPublicInvoiceSnapshot(
          ownerUid,
          dummyCustomer,
          item.Bulan_Tagihan,
          item,
          settings,
          {
            months: coveredMonths,
            totalNominal: totalBayar,
            unitHarga,
          }
        ).catch(() => {})
      )
    );
  }, [ownerUid, isMulti, primary.ID_Transaksi, latestItem.ID_Transaksi, latestItem.Bulan_Tagihan, totalBayar]);

  const waText = compileWaTemplate(
    settings.TEMPLATE_LUNAS_WA ||
      'Terima kasih *{nama}*, pembayaran periode *{bulan}* sebesar *{nominal}* telah diterima ({trx}).',
    dummyCustomer,
    latestItem.Bulan_Tagihan,
    settings,
    latestItem,
    ownerUid,
    {
      bulanLabel: isMulti ? periodeLabel : undefined,
      nominal: totalBayar,
      trxText: trxSummary,
      months: coveredMonths,
    }
  );
  const waNum = normalizeWaNumber(dummyCustomer.No_WA);
  const waHref = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent(waText)}` : '';

  const handlePrintBluetooth = async () => {
    setBtPrinting(true);
    setBtStatus(null);
    try {
      const bytes = buildEscPosReceiptBytes(sortedItems, dummyCustomer, settings, paperWidth);
      const connected = await printEscPosToBluetooth(bytes, settings.THERMAL_BT_DEVICE_ID);
      setBtStatus({
        type: 'success',
        text: `Struk berhasil dikirim ke printer Bluetooth "${connected.name}" (${paperWidth}).`,
      });
    } catch (err) {
      setBtStatus({
        type: 'error',
        text: (err as Error).message || 'Gagal mencetak via Bluetooth.',
      });
    } finally {
      setBtPrinting(false);
    }
  };

  const btSupported = isWebBluetoothSupported();
  const activePrinterLabel = printerInfo?.connected
    ? `${printerInfo.name} (Tersambung)`
    : settings.THERMAL_BT_DEVICE_NAME
    ? `${settings.THERMAL_BT_DEVICE_NAME} (Tersimpan)`
    : 'Belum ada printer Bluetooth';

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-sm p-3 sm:p-4">
      <div className="min-h-full flex items-center justify-center">
      <div className="w-full max-w-lg rounded-xl border app-surface overflow-hidden my-4">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)] no-print">
          <div>
            <h3 className="text-sm font-bold">
              {isMulti ? `Struk Pembayaran (${sortedItems.length} Bulan)` : 'Struk Pembayaran Thermal'}
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              Ukuran {paperWidth} · {activePrinterLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer"
            aria-label="Tutup modal struk"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {btStatus && (
          <div
            className={`mx-5 mt-3 p-3 rounded-lg border text-xs no-print ${
              btStatus.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'border-red-500/40 bg-red-500/10 text-red-500'
            }`}
          >
            {btStatus.text}
          </div>
        )}

        <div className="p-6 flex justify-center bg-[var(--bg-surface-muted)] max-h-[62vh] overflow-y-auto">
          <div
            className={`print-area print-thermal ${
              paperWidth === '58mm' ? 'max-w-[260px] print-thermal-58' : 'max-w-[330px] print-thermal-80'
            } w-full bg-white text-slate-900 p-5 rounded-lg border border-slate-200 font-mono text-xs leading-relaxed`}
          >
            <div className="text-center border-b border-dashed border-slate-400 pb-3 mb-3">
              <div className="font-bold text-sm uppercase">{settings.NAMA_ISP || 'NetBill Pro ISP'}</div>
              {settings.ALAMAT_ISP && <div className="text-[11px] text-slate-600">{settings.ALAMAT_ISP}</div>}
              {settings.KONTAK_ISP && <div className="text-[11px] text-slate-600">CS: {settings.KONTAK_ISP}</div>}
            </div>

            <div className="space-y-1 border-b border-dashed border-slate-400 pb-3 mb-3">
              <div className="flex justify-between gap-2">
                <span>No. TRX</span>
                <span className="font-semibold text-right">
                  {isMulti ? `${primary.ID_Transaksi} (+${items.length - 1})` : primary.ID_Transaksi}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Tanggal</span>
                <span>{primary.Tanggal_Bayar}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Petugas</span>
                <span className="text-right">{primary.Petugas_Penerima}</span>
              </div>
            </div>

            <div className="space-y-1 border-b border-dashed border-slate-400 pb-3 mb-3">
              <div className="flex justify-between gap-2">
                <span>ID Pelanggan</span>
                <span>{primary.ID_Pelanggan}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Nama</span>
                <span className="font-semibold text-right">{primary.Nama_Pelanggan}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Paket</span>
                <span className="text-right">{dummyCustomer.Paket_Internet}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Periode</span>
                <span className="text-right">{periodeLabel}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Metode</span>
                <span className="text-right">
                  {primary.Metode_Bayar}
                  {primary.Bank_Tujuan ? ` (${primary.Bank_Tujuan})` : ''}
                </span>
              </div>
            </div>

            {isMulti && (
              <div className="space-y-1 border-b border-dashed border-slate-400 pb-3 mb-3">
                <div className="text-[11px] font-bold text-slate-700">Rincian {sortedItems.length} Bulan:</div>
                {sortedItems.map((item) => (
                  <div key={item.ID_Transaksi} className="flex justify-between gap-2 text-[11px]">
                    <span className="truncate">{formatBulanLabel(item.Bulan_Tagihan)}</span>
                    <span className="font-semibold shrink-0">{formatRupiah(item.Nominal_Bayar)}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-between items-center text-sm font-bold border-b border-dashed border-slate-400 pb-3 mb-3">
              <span>TOTAL BAYAR</span>
              <span>{formatRupiah(totalBayar)}</span>
            </div>

            <div className="text-center text-[11px] text-slate-600 space-y-1">
              <div className="font-bold text-slate-900">STATUS: LUNAS</div>
              <div>{footerText}</div>
              <div className="pt-1 text-[10px] text-slate-500">
                Powered by Achmadyunus979@gmail.com
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--border-hairline)] no-print">
          {waHref && (
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border app-surface text-xs font-semibold hover:opacity-90 whitespace-nowrap"
            >
              <MessageCircle className="w-3.5 h-3.5 text-emerald-500" />
              <span>Kirim WA</span>
            </a>
          )}
          <button
            type="button"
            onClick={() => void handlePrintBluetooth()}
            disabled={btPrinting || !btSupported}
            title={
              btSupported
                ? 'Cetak langsung ke printer thermal Bluetooth'
                : 'Browser ini tidak mendukung Web Bluetooth'
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20 text-xs font-semibold cursor-pointer disabled:opacity-45 whitespace-nowrap"
          >
            <Bluetooth className="w-3.5 h-3.5" />
            <span>{btPrinting ? 'Mencetak...' : 'Print Bluetooth'}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Thermal ({paperWidth})</span>
          </button>
        </div>
      </div>
      </div>
    </div>
  );
};
