import { formatBulanLabel, formatMultiBulanLabel, formatRupiah } from './format.ts';
import type { Pelanggan, Pembayaran, SettingsMap, ThermalPaperWidth } from '../types.ts';

// Common GATT services used by 58mm & 80mm Bluetooth ESC/POS thermal printers
export const THERMAL_BLUETOOTH_SERVICES: string[] = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '00001800-0000-1000-8000-00805f9b34fb',
  '0000180a-0000-1000-8000-00805f9b34fb',
];

const PREFERRED_WRITE_CHAR_UUIDS = [
  '00002af1-0000-1000-8000-00805f9b34fb',
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
  '49535343-8841-43f4-a8d4-ecbe34729bb3',
  '0000ff02-0000-1000-8000-00805f9b34fb',
  '0000ffe1-0000-1000-8000-00805f9b34fb',
  '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
  '0000ae01-0000-1000-8000-00805f9b34fb',
];

interface BluetoothRemoteGATTCharacteristicLike {
  uuid: string;
  properties: {
    write: boolean;
    writeWithoutResponse: boolean;
  };
  writeValueWithResponse?: (value: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue?: (value: BufferSource) => Promise<void>;
}

interface BluetoothRemoteGATTServiceLike {
  uuid: string;
  getCharacteristics: () => Promise<BluetoothRemoteGATTCharacteristicLike[]>;
}

interface BluetoothRemoteGATTServerLike {
  connected: boolean;
  connect: () => Promise<BluetoothRemoteGATTServerLike>;
  disconnect: () => void;
  getPrimaryServices: () => Promise<BluetoothRemoteGATTServiceLike[]>;
}

interface BluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: BluetoothRemoteGATTServerLike;
  addEventListener?: (type: string, listener: () => void) => void;
}

interface NavigatorBluetoothLike {
  requestDevice: (options: {
    acceptAllDevices?: boolean;
    filters?: Array<{ services?: string[]; namePrefix?: string }>;
    optionalServices?: string[];
  }) => Promise<BluetoothDeviceLike>;
  getDevices?: () => Promise<BluetoothDeviceLike[]>;
}

export interface BluetoothPrinterInfo {
  id: string;
  name: string;
  serviceUuid: string;
  charUuid: string;
  connected: boolean;
}

export interface NearbyBluetoothDevice {
  id: string;
  name: string;
  connected: boolean;
  device: BluetoothDeviceLike;
}

type PrinterListener = (info: BluetoothPrinterInfo | null) => void;

let activeDevice: BluetoothDeviceLike | null = null;
let activeChar: BluetoothRemoteGATTCharacteristicLike | null = null;
let activeServiceUuid = '';
let activeCharUuid = '';
const listeners = new Set<PrinterListener>();

function getBluetoothApi(): NavigatorBluetoothLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as unknown as { bluetooth?: NavigatorBluetoothLike };
  return nav.bluetooth || null;
}

export function isWebBluetoothSupported(): boolean {
  return Boolean(getBluetoothApi());
}

function notifyListeners() {
  const info = getConnectedPrinterInfo();
  for (const cb of listeners) {
    cb(info);
  }
}

export function subscribePrinterState(cb: PrinterListener): () => void {
  listeners.add(cb);
  cb(getConnectedPrinterInfo());
  return () => {
    listeners.delete(cb);
  };
}

export function getConnectedPrinterInfo(): BluetoothPrinterInfo | null {
  if (!activeDevice) return null;
  return {
    id: activeDevice.id,
    name: activeDevice.name || 'Printer Bluetooth',
    serviceUuid: activeServiceUuid,
    charUuid: activeCharUuid,
    connected: Boolean(activeDevice.gatt?.connected && activeChar),
  };
}

function formatBluetoothError(err: unknown): string {
  const e = err as { name?: string; message?: string };
  const name = e?.name || '';
  const msg = e?.message || '';
  if (name === 'NotFoundError') {
    return 'Pencarian perangkat Bluetooth dibatalkan atau tidak ada perangkat dipilih.';
  }
  if (name === 'SecurityError' || msg.toLowerCase().includes('permissions policy')) {
    return 'Akses Bluetooth dibatasi oleh browser/iframe pratinjau. Buka URL aplikasi di tab baru Chrome/Edge (HTTPS) atau gunakan mode Cetak Browser / USB.';
  }
  if (name === 'NotSupportedError' || msg.toLowerCase().includes('not supported')) {
    return 'Browser/perangkat ini belum mendukung Web Bluetooth. Gunakan Google Chrome/Edge di Android/Desktop atau pakai Cetak Browser.';
  }
  if (name === 'NetworkError') {
    return 'Gagal terhubung ke printer Bluetooth. Pastikan printer dalam keadaan menyala, berada di dekat perangkat, dan belum terhubung ke HP lain.';
  }
  return msg || 'Terjadi kendala saat menghubungkan ke printer Bluetooth.';
}

async function resolveWritableCharacteristic(
  device: BluetoothDeviceLike
): Promise<{
  characteristic: BluetoothRemoteGATTCharacteristicLike;
  serviceUuid: string;
  charUuid: string;
}> {
  if (!device.gatt) {
    throw new Error('Perangkat Bluetooth ini tidak mendukung koneksi GATT (printer BLE).');
  }
  const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
  const services = await server.getPrimaryServices();

  let fallbackChar: BluetoothRemoteGATTCharacteristicLike | null = null;
  let fallbackServiceUuid = '';

  for (const svc of services) {
    try {
      const chars = await svc.getCharacteristics();
      for (const ch of chars) {
        if (!ch.properties.write && !ch.properties.writeWithoutResponse) continue;
        if (PREFERRED_WRITE_CHAR_UUIDS.includes(ch.uuid.toLowerCase())) {
          return {
            characteristic: ch,
            serviceUuid: svc.uuid,
            charUuid: ch.uuid,
          };
        }
        if (!fallbackChar) {
          fallbackChar = ch;
          fallbackServiceUuid = svc.uuid;
        }
      }
    } catch {
      // Ignore unreadable GATT service
    }
  }

  if (fallbackChar) {
    return {
      characteristic: fallbackChar,
      serviceUuid: fallbackServiceUuid,
      charUuid: fallbackChar.uuid,
    };
  }

  throw new Error(
    'Perangkat terpilih tidak memiliki layanan cetak thermal (BLE GATT writable). Pastikan memilih printer thermal yang mendukung BLE atau gunakan mode Cetak Browser.'
  );
}

async function bindConnectedDevice(device: BluetoothDeviceLike): Promise<BluetoothPrinterInfo> {
  const { characteristic, serviceUuid, charUuid } = await resolveWritableCharacteristic(device);
  activeDevice = device;
  activeChar = characteristic;
  activeServiceUuid = serviceUuid;
  activeCharUuid = charUuid;

  if (device.addEventListener) {
    device.addEventListener('gattserverdisconnected', () => {
      activeChar = null;
      notifyListeners();
    });
  }

  notifyListeners();
  return {
    id: device.id,
    name: device.name || 'Printer Thermal Bluetooth',
    serviceUuid,
    charUuid,
    connected: true,
  };
}

export async function listNearbyPairedBluetoothDevices(): Promise<NearbyBluetoothDevice[]> {
  const bt = getBluetoothApi();
  if (!bt || !bt.getDevices) return [];
  try {
    const devices = await bt.getDevices();
    return devices.map((d) => ({
      id: d.id,
      name: d.name || `Perangkat (${d.id.slice(0, 6)})`,
      connected: Boolean(d.gatt?.connected),
      device: d,
    }));
  } catch {
    return [];
  }
}

export async function scanAndConnectBluetoothPrinter(): Promise<BluetoothPrinterInfo> {
  const bt = getBluetoothApi();
  if (!bt) {
    throw new Error(
      'Web Bluetooth tidak tersedia di browser ini. Gunakan Chrome/Edge (HTTPS) atau gunakan mode Cetak Browser / USB.'
    );
  }
  try {
    const device = await bt.requestDevice({
      acceptAllDevices: true,
      optionalServices: THERMAL_BLUETOOTH_SERVICES,
    });
    return await bindConnectedDevice(device);
  } catch (err) {
    throw new Error(formatBluetoothError(err));
  }
}

export async function connectToKnownBluetoothDevice(
  device: BluetoothDeviceLike
): Promise<BluetoothPrinterInfo> {
  try {
    return await bindConnectedDevice(device);
  } catch (err) {
    throw new Error(formatBluetoothError(err));
  }
}

export async function autoReconnectSavedBluetoothPrinter(
  savedDeviceId?: string
): Promise<BluetoothPrinterInfo | null> {
  if (activeDevice?.gatt?.connected && activeChar) {
    return getConnectedPrinterInfo();
  }
  if (!savedDeviceId) return null;
  const known = await listNearbyPairedBluetoothDevices();
  const matched = known.find((d) => d.id === savedDeviceId);
  if (!matched) return null;
  try {
    return await bindConnectedDevice(matched.device);
  } catch {
    return null;
  }
}

export function disconnectBluetoothPrinter(): void {
  try {
    if (activeDevice?.gatt?.connected) {
      activeDevice.gatt.disconnect();
    }
  } catch {
    // Ignore disconnect errors
  }
  activeDevice = null;
  activeChar = null;
  activeServiceUuid = '';
  activeCharUuid = '';
  notifyListeners();
}

function sanitizeAscii(text: string): string {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[^\x20-\x7E\n]/g, '')
    .trim();
}

function padRow(left: string, right: string, width: number): string {
  const l = sanitizeAscii(left);
  const r = sanitizeAscii(right);
  if (l.length + r.length + 1 <= width) {
    return `${l}${' '.repeat(width - l.length - r.length)}${r}`;
  }
  const maxLeft = Math.max(4, width - r.length - 1);
  const trimmedLeft = l.slice(0, maxLeft);
  const gap = Math.max(1, width - trimmedLeft.length - r.length);
  return `${trimmedLeft}${' '.repeat(gap)}${r}`.slice(0, width);
}

function wrapCenterLines(text: string, width: number): string[] {
  const clean = sanitizeAscii(text);
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= width) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function buildEscPosReceiptBytes(
  items: Pembayaran[],
  pelanggan: Pelanggan | undefined,
  settings: Partial<SettingsMap>,
  paperWidth: ThermalPaperWidth = '58mm'
): Uint8Array {
  const cols = paperWidth === '80mm' ? 48 : 32;
  const divider = '-'.repeat(cols);
  const primary = items[0];
  const isMulti = items.length > 1;
  const totalBayar = items.reduce((acc, item) => acc + Number(item.Nominal_Bayar || 0), 0);
  const periodeLabel = formatMultiBulanLabel(items.map((item) => item.Bulan_Tagihan));

  const chunks: number[] = [];
  const encoder = new TextEncoder();
  const pushBytes = (...bytes: number[]) => chunks.push(...bytes);
  const pushLine = (line: string) => {
    const encoded = encoder.encode(`${line}\n`);
    for (const b of encoded) chunks.push(b);
  };

  // ESC @ (Init printer)
  pushBytes(0x1b, 0x40);

  // Center align header
  pushBytes(0x1b, 0x61, 0x01);
  // Bold ON
  pushBytes(0x1b, 0x45, 0x01);
  for (const line of wrapCenterLines(settings.NAMA_ISP || 'NetBill Pro ISP', cols)) {
    pushLine(line.toUpperCase());
  }
  // Bold OFF
  pushBytes(0x1b, 0x45, 0x00);

  if (settings.ALAMAT_ISP) {
    for (const line of wrapCenterLines(settings.ALAMAT_ISP, cols)) {
      pushLine(line);
    }
  }
  if (settings.KONTAK_ISP) {
    pushLine(`CS: ${sanitizeAscii(settings.KONTAK_ISP)}`);
  }

  // Left align body
  pushBytes(0x1b, 0x61, 0x00);
  pushLine(divider);
  pushLine(
    padRow(
      'No TRX',
      isMulti ? `${primary.ID_Transaksi} (+${items.length - 1})` : primary.ID_Transaksi,
      cols
    )
  );
  pushLine(padRow('Tanggal', primary.Tanggal_Bayar, cols));
  pushLine(padRow('Petugas', primary.Petugas_Penerima, cols));
  pushLine(divider);

  pushLine(padRow('ID Plg', primary.ID_Pelanggan, cols));
  pushLine(padRow('Nama', primary.Nama_Pelanggan, cols));
  pushLine(padRow('Paket', pelanggan?.Paket_Internet || 'Internet', cols));
  pushLine(padRow('Periode', periodeLabel, cols));
  pushLine(
    padRow(
      'Metode',
      primary.Bank_Tujuan ? `${primary.Metode_Bayar}` : primary.Metode_Bayar,
      cols
    )
  );
  if (primary.Bank_Tujuan) {
    pushLine(padRow('Rekening', primary.Bank_Tujuan, cols));
  }

  if (isMulti) {
    pushLine(divider);
    pushLine(`Rincian ${items.length} Bulan:`);
    for (const item of items) {
      pushLine(padRow(formatBulanLabel(item.Bulan_Tagihan), formatRupiah(item.Nominal_Bayar), cols));
    }
  }

  pushLine(divider);
  pushBytes(0x1b, 0x45, 0x01);
  pushLine(padRow('TOTAL BAYAR', formatRupiah(totalBayar), cols));
  pushBytes(0x1b, 0x45, 0x00);
  pushLine(divider);

  // Footer centered
  pushBytes(0x1b, 0x61, 0x01);
  pushBytes(0x1b, 0x45, 0x01);
  pushLine('STATUS: LUNAS');
  pushBytes(0x1b, 0x45, 0x00);

  const footerText =
    settings.THERMAL_FOOTER ||
    'Terima kasih atas kepercayaan Anda. Simpan struk ini sebagai bukti sah.';
  for (const line of wrapCenterLines(footerText, cols)) {
    pushLine(line);
  }
  for (const line of wrapCenterLines('Powered by Achmadyunus979@gmail.com', cols)) {
    pushLine(line);
  }

  // Feed 3 lines
  pushBytes(0x1b, 0x64, 0x03);
  if (paperWidth === '80mm') {
    // Partial cut for 80mm printers with auto-cutter
    pushBytes(0x1d, 0x56, 0x42, 0x00);
  }

  return new Uint8Array(chunks);
}

export function buildEscPosTestBytes(
  settings: Partial<SettingsMap>,
  printerName: string,
  paperWidth: ThermalPaperWidth = '58mm'
): Uint8Array {
  const cols = paperWidth === '80mm' ? 48 : 32;
  const divider = '-'.repeat(cols);
  const chunks: number[] = [];
  const encoder = new TextEncoder();
  const pushBytes = (...bytes: number[]) => chunks.push(...bytes);
  const pushLine = (line: string) => {
    const encoded = encoder.encode(`${line}\n`);
    for (const b of encoded) chunks.push(b);
  };

  pushBytes(0x1b, 0x40);
  pushBytes(0x1b, 0x61, 0x01);
  pushBytes(0x1b, 0x45, 0x01);
  pushLine(sanitizeAscii((settings.NAMA_ISP || 'NETBILL PRO').toUpperCase()));
  pushBytes(0x1b, 0x45, 0x00);
  pushLine('TES CETAK PRINTER THERMAL');
  pushBytes(0x1b, 0x61, 0x00);
  pushLine(divider);
  pushLine(padRow('Printer', printerName || 'Bluetooth', cols));
  pushLine(padRow('Kertas', paperWidth, cols));
  pushLine(padRow('Status', 'TERHUBUNG', cols));
  pushLine(divider);
  pushBytes(0x1b, 0x61, 0x01);
  pushLine('Cetak struk siap digunakan.');
  for (const line of wrapCenterLines('Powered by Achmadyunus979@gmail.com', cols)) {
    pushLine(line);
  }
  pushBytes(0x1b, 0x64, 0x03);

  return new Uint8Array(chunks);
}

async function writeBytesInChunks(
  characteristic: BluetoothRemoteGATTCharacteristicLike,
  data: Uint8Array
): Promise<void> {
  const chunkSize = 64;
  for (let offset = 0; offset < data.length; offset += chunkSize) {
    const slice = data.slice(offset, offset + chunkSize);
    if (characteristic.properties.writeWithoutResponse && characteristic.writeValueWithoutResponse) {
      await characteristic.writeValueWithoutResponse(slice);
    } else if (characteristic.writeValueWithResponse) {
      await characteristic.writeValueWithResponse(slice);
    } else if (characteristic.writeValue) {
      await characteristic.writeValue(slice);
    } else {
      throw new Error('Karakteristik Bluetooth printer tidak mendukung penulisan data.');
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export async function printEscPosToBluetooth(
  data: Uint8Array,
  savedDeviceId?: string
): Promise<BluetoothPrinterInfo> {
  let info = getConnectedPrinterInfo();
  if (!info || !info.connected || !activeChar) {
    const reconnected = await autoReconnectSavedBluetoothPrinter(savedDeviceId);
    if (reconnected && activeChar) {
      info = reconnected;
    } else {
      info = await scanAndConnectBluetoothPrinter();
    }
  }

  if (!activeChar) {
    throw new Error('Printer Bluetooth belum terhubung.');
  }

  try {
    await writeBytesInChunks(activeChar, data);
    return info;
  } catch (err) {
    throw new Error(formatBluetoothError(err));
  }
}
