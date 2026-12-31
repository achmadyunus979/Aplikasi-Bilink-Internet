export type UserRole = 'Admin' | 'Kasir' | 'Teknisi';
export type UserStatus = 'Aktif' | 'Nonaktif';
export type ServiceStatus = 'Aktif' | 'Isolir' | 'Nonaktif';
export type PaymentMethod = 'Tunai' | 'Transfer Bank' | 'QRIS';
export type ThemeMode = 'dark' | 'light' | 'glass';
export type AiVoiceName = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';
export type ThermalPaperWidth = '58mm' | '80mm';
export type ThermalPrintMode = 'bluetooth' | 'browser';
export type AttendanceStatus = 'Hadir' | 'Terlambat' | 'Izin' | 'Sakit' | 'Tugas Luar';
export type AttendanceLocationMode = 'wajib' | 'bebas';

export interface UserAccount {
  ID_User: string;
  Username: string;
  Nama_Lengkap: string;
  Role: UserRole;
  Status: UserStatus;
  Password_Cipher?: string;
}

export interface WorkspaceSummary {
  ownerUid: string;
  ownerEmail: string;
  namaIsp: string;
  allowedEmails: string[];
  isOwner: boolean;
  hasSharePasscode?: boolean;
  sharePasscodeHash?: string;
}

export interface Pelanggan {
  ID_Pelanggan: string;
  Nama: string;
  Alamat: string;
  No_WA: string;
  Paket_Internet: string;
  Harga_Langganan: number;
  Tanggal_Jatuh_Tempo: number;
  Tanggal_Pemasangan?: string;
  Status_Layanan: ServiceStatus;
  Janji_Bayar?: string;
  Catatan_Janji_Bayar?: string;
  Maps_Url?: string;
  Lat?: number | null;
  Lng?: number | null;
}

export interface Pembayaran {
  ID_Transaksi: string;
  Tanggal_Bayar: string;
  Bulan_Tagihan: string;
  ID_Pelanggan: string;
  Nama_Pelanggan: string;
  Nominal_Bayar: number;
  Metode_Bayar: PaymentMethod;
  Bank_Tujuan?: string;
  Petugas_Penerima: string;
  Catatan: string;
}

export interface Pengeluaran {
  ID_Pengeluaran: string;
  Tanggal: string;
  Kategori: string;
  Keterangan: string;
  Nominal: number;
}

export interface Pemasukan {
  ID_Pemasukan: string;
  Tanggal: string;
  Kategori: string;
  Keterangan: string;
  Metode_Bayar: PaymentMethod;
  Nominal: number;
}

export interface TarifGaji {
  ID_User: string;
  Nama_Karyawan: string;
  Tarif_Harian: number;
  No_WA: string;
  Catatan: string;
  Updated_By?: string;
}

export interface GajiSlip {
  ID_Slip: string;
  Tanggal_Bayar: string;
  Periode_Mulai: string;
  Periode_Selesai: string;
  ID_User: string;
  Nama_Karyawan: string;
  Role: UserRole;
  No_WA: string;
  Tarif_Harian: number;
  Jumlah_Hari: number;
  Tanggal_Absensi: string[];
  Gaji_Pokok: number;
  Bonus: number;
  Keterangan_Bonus: string;
  Potongan: number;
  Keterangan_Potongan: string;
  Total_Gaji: number;
  Metode_Bayar: PaymentMethod;
  Bank_Tujuan: string;
  Catatan: string;
  ID_Pengeluaran: string;
  Dibayar_Oleh: string;
}

export type KasbonStatus = 'Belum Dipotong' | 'Dicicil' | 'Sudah Dipotong';

export interface KasbonRecord {
  ID_Kasbon: string;
  Tanggal: string;
  ID_User: string;
  Nama_Karyawan: string;
  Role: UserRole;
  Nominal: number;
  Sisa_Nominal?: number;
  Total_Dipotong?: number;
  ID_Pengeluaran?: string;
  Keterangan: string;
  Status: KasbonStatus;
  ID_Slip_Potongan: string;
  Tanggal_Potong: string;
  Dicatat_Oleh: string;
}

export interface PublicGajiSlipData {
  slipId: string;
  ownerUid: string;
  idSlip: string;
  tanggalBayar: string;
  periodeMulai: string;
  periodeSelesai: string;
  namaKaryawan: string;
  role: UserRole;
  tarifHarian: number;
  jumlahHari: number;
  daftarTanggal: string[];
  gajiPokok: number;
  bonus: number;
  keteranganBonus: string;
  potongan: number;
  keteranganPotongan: string;
  totalDiterima: number;
  metodeBayar: PaymentMethod;
  bankTujuan: string;
  catatan: string;
  dibayarOleh: string;
  ispNama: string;
  ispAlamat: string;
  ispKontak: string;
}

export interface BankAccount {
  bank: string;
  noRek: string;
  atasNama: string;
}

export interface SettingsMap {
  NAMA_ISP: string;
  ALAMAT_ISP: string;
  KONTAK_ISP: string;
  DAFTAR_BANK: string;
  QRIS_IMAGE: string;
  QRIS_DISPLAY_ENABLED: string;
  LINK_INVOICE_BASE: string;
  INFO_REKENING: string;
  TEMPLATE_TAGIHAN_WA: string;
  TEMPLATE_LUNAS_WA: string;
  THEME_MODE: ThemeMode;
  AI_VOICE_ENABLED: string;
  AI_VOICE_NAME: AiVoiceName;
  AI_VOICE_ENGINE: 'gemini' | 'browser';
  THERMAL_PRINT_MODE: ThermalPrintMode;
  THERMAL_PAPER_WIDTH: ThermalPaperWidth;
  THERMAL_BT_DEVICE_ID: string;
  THERMAL_BT_DEVICE_NAME: string;
  THERMAL_BT_SERVICE_UUID: string;
  THERMAL_BT_CHAR_UUID: string;
  THERMAL_AUTO_PRINT: string;
  THERMAL_FOOTER: string;
  ABSENSI_JAM_MASUK: string;
  ABSENSI_JAM_PULANG: string;
  ABSENSI_TOLERANSI_MENIT: string;
  ABSENSI_LOKASI_MODE: string;
  ABSENSI_LOKASI_NAMA: string;
  ABSENSI_LOKASI_LAT: string;
  ABSENSI_LOKASI_LNG: string;
  ABSENSI_RADIUS_METER: string;
  ABSENSI_BEBAS_LOKASI_USERS: string;
  ABSENSI_PENGINGAT_PULANG_MENIT: string;
  KASBON_MAX_NOMINAL: string;
  [key: string]: string;
}

export interface AbsensiRecord {
  ID_Absensi: string;
  Tanggal: string;
  ID_User: string;
  Nama_Karyawan: string;
  Role: UserRole;
  Status_Kehadiran: AttendanceStatus;
  Jam_Masuk: string;
  Foto_Masuk: string;
  Lat_Masuk: number;
  Lng_Masuk: number;
  Jarak_Masuk_Meter: number;
  Lokasi_Mode_Masuk: AttendanceLocationMode;
  Terlambat_Menit: number;
  Jam_Pulang: string;
  Foto_Pulang: string;
  Lat_Pulang: number;
  Lng_Pulang: number;
  Jarak_Pulang_Meter: number;
  Catatan: string;
}

export interface DashboardOverdueItem {
  pelanggan: Pelanggan;
  unpaidMonths: string[];
  totalTunggakan: number;
}

export interface DashboardSummary {
  bulan: string;
  totalPelanggan: number;
  pelangganAktif: number;
  pelangganIsolir: number;
  pelangganNonaktif: number;
  pemasukanPeriode: number;
  pemasukanTagihanPeriode?: number;
  pemasukanTambahanPeriode?: number;
  jumlahTransaksiPeriode: number;
  totalPengeluaranPeriode: number;
  totalTunggakan: number;
  jumlahMenunggak: number;
  labaBersih: number;
  pelangganMenunggak: Pelanggan[];
  tunggakanItems: DashboardOverdueItem[];
  chart6Bulan: Array<{
    bulan: string;
    label: string;
    pemasukan: number;
    pengeluaran: number;
  }>;
}

export interface PublicInvoiceBillingPeriod {
  startDate: string;
  endDate: string;
  months: string[];
  unitHarga: number;
}

export interface PublicInvoiceData {
  pelanggan: Pelanggan;
  bulan: string;
  pembayaran: Pembayaran | null;
  status: 'LUNAS' | 'BELUM BAYAR';
  periodeTagihan?: PublicInvoiceBillingPeriod;
  isp: {
    nama: string;
    alamat: string;
    kontak: string;
    infoRekening: string;
    daftarBank: BankAccount[];
    qrisImage: string;
    linkInvoiceBase: string;
  };
}

export interface PublicLocationData {
  locationId: string;
  ownerUid: string;
  idPelanggan: string;
  namaPelanggan: string;
  alamat: string;
  noWa: string;
  paketInternet: string;
  statusLayanan: ServiceStatus;
  mapsUrl: string;
  lat: number | null;
  lng: number | null;
  ispNama: string;
  ispKontak: string;
}
