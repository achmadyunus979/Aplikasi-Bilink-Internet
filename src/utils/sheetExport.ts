import * as XLSX from 'xlsx';
import type { AbsensiRecord, Pelanggan, Pembayaran, Pemasukan, Pengeluaran } from '../types.ts';

export interface FiveSheetPayload {
  Users: Array<Record<string, unknown>>;
  Pelanggan: Array<Record<string, unknown>>;
  Pembayaran: Array<Record<string, unknown>>;
  Pemasukan?: Array<Record<string, unknown>>;
  Pengeluaran: Array<Record<string, unknown>>;
  Pengaturan: Array<Record<string, unknown>>;
  Absensi?: Array<Record<string, unknown>>;
  TarifGaji?: Array<Record<string, unknown>>;
  Gaji?: Array<Record<string, unknown>>;
}

export interface FullAppBackupPayload {
  version: number;
  appName: string;
  exportedAt: string;
  sourceWorkspaceUid?: string;
  sourceNamaIsp?: string;
  Pelanggan: Array<Record<string, unknown>>;
  Pembayaran: Array<Record<string, unknown>>;
  Pemasukan?: Array<Record<string, unknown>>;
  Pengeluaran: Array<Record<string, unknown>>;
  Absensi: Array<Record<string, unknown>>;
  TarifGaji?: Array<Record<string, unknown>>;
  Gaji?: Array<Record<string, unknown>>;
  Pengaturan: Array<Record<string, unknown>>;
  Users: Array<Record<string, unknown>>;
}

const EXCEL_MAX_CELL_CHARS = 32000;

function sanitizeRowsForExcel(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(row)) {
      if (typeof val === 'string' && val.length > EXCEL_MAX_CELL_CHARS) {
        clean[key] = '[DATA_BESAR_GUNAKAN_BACKUP_JSON]';
      } else {
        clean[key] = val;
      }
    }
    return clean;
  });
}

export function exportAllSheetsToExcel(data: FiveSheetPayload, filenamePrefix = 'Bilink_Pro_Backup'): void {
  const wb = XLSX.utils.book_new();
  const sheetNames: Array<keyof FiveSheetPayload> = [
    'Pelanggan',
    'Pembayaran',
    'Pemasukan',
    'Pengeluaran',
    'Absensi',
    'TarifGaji',
    'Gaji',
    'Pengaturan',
    'Users',
  ];

  for (const name of sheetNames) {
    const rawRows = data[name] || [];
    if (
      (name === 'Absensi' || name === 'Pemasukan' || name === 'TarifGaji' || name === 'Gaji') &&
      !data[name]
    ) {
      continue;
    }
    const rows = sanitizeRowsForExcel(rawRows);
    const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{}]);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }

  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `${filenamePrefix}_${stamp}.xlsx`);
}

export function downloadFullAppBackupJson(
  payload: FullAppBackupPayload,
  namaIsp = 'Bilink_Pro'
): string {
  const safeIsp = String(namaIsp || 'Bilink_Pro')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'Bilink_Pro';
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(
    now.getHours()
  )}-${pad(now.getMinutes())}`;
  const filename = `Backup_Lengkap_${safeIsp}_${stamp}.json`;

  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return filename;
}

export function exportSingleTable(
  rows: Array<Record<string, unknown>>,
  sheetName: string,
  format: 'xlsx' | 'csv' = 'xlsx'
): void {
  const wb = XLSX.utils.book_new();
  const safeRows = format === 'xlsx' ? sanitizeRowsForExcel(rows) : rows;
  const ws = XLSX.utils.json_to_sheet(safeRows.length > 0 ? safeRows : [{}]);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'csv') {
    XLSX.writeFile(wb, `${sheetName}_${stamp}.csv`, { bookType: 'csv' });
  } else {
    XLSX.writeFile(wb, `${sheetName}_${stamp}.xlsx`);
  }
}

export function exportPelangganTemplate(): void {
  const sample: Pelanggan[] = [
    {
      ID_Pelanggan: 'PLG-011',
      Nama: 'Contoh Pelanggan',
      Alamat: 'Jl. Anggrek No. 10',
      No_WA: '6281234567890',
      Paket_Internet: 'Home 20 Mbps',
      Harga_Langganan: 150000,
      Tanggal_Jatuh_Tempo: 10,
      Tanggal_Pemasangan: '2026-12-01',
      Status_Layanan: 'Aktif',
      Janji_Bayar: '2026-12-20',
      Catatan_Janji_Bayar: 'Opsional: format YYYY-MM-DD jika ada janji bayar',
      Maps_Url: 'https://www.google.com/maps?q=-6.208800,106.845600',
      Lat: -6.2088,
      Lng: 106.8456,
    },
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sample as unknown as Array<Record<string, unknown>>);
  ws['!cols'] = [
    { wch: 14 },
    { wch: 22 },
    { wch: 28 },
    { wch: 16 },
    { wch: 18 },
    { wch: 16 },
    { wch: 20 },
    { wch: 20 },
    { wch: 15 },
    { wch: 14 },
    { wch: 44 },
    { wch: 48 },
    { wch: 12 },
    { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Template_Pelanggan');
  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Template_Pelanggan_${stamp}.xlsx`);
}

export function exportLaporanRekapExcel(
  bulan: string,
  perPetugas: Array<{ petugas: string; jumlah_trx: number; total: number }>,
  perMetode: Array<{ metode: string; jumlah_trx: number; total: number }>,
  transaksi: Pembayaran[],
  pengeluaran: Pengeluaran[],
  filePrefix = 'Laporan_NetBill',
  pemasukanTambahan: Pemasukan[] = []
): void {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(perPetugas), 'Rekap_Petugas');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(perMetode), 'Rekap_Metode');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(transaksi), 'Detail_Pembayaran');
  if (pemasukanTambahan.length > 0) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pemasukanTambahan), 'Detail_Uang_Masuk');
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pengeluaran), 'Detail_Pengeluaran');
  XLSX.writeFile(wb, `${filePrefix}_${bulan}.xlsx`);
}

export function exportAbsensiExcel(periodLabel: string, records: AbsensiRecord[]): void {
  const rows = records.map((r) => ({
    Tanggal: r.Tanggal,
    ID_User: r.ID_User,
    Nama_Karyawan: r.Nama_Karyawan,
    Jabatan: r.Role,
    Status_Kehadiran: r.Status_Kehadiran,
    Jam_Masuk: r.Jam_Masuk || '-',
    Terlambat_Menit: r.Terlambat_Menit,
    Mode_Lokasi: r.Lokasi_Mode_Masuk === 'wajib' ? 'Wajib Geofence' : 'Bebas Lokasi',
    Jarak_Masuk_Meter: r.Jarak_Masuk_Meter,
    Koordinat_Masuk: r.Lat_Masuk && r.Lng_Masuk ? `${r.Lat_Masuk},${r.Lng_Masuk}` : '-',
    Jam_Pulang: r.Jam_Pulang || '-',
    Jarak_Pulang_Meter: r.Jarak_Pulang_Meter,
    Koordinat_Pulang: r.Lat_Pulang && r.Lng_Pulang ? `${r.Lat_Pulang},${r.Lng_Pulang}` : '-',
    Catatan: r.Catatan || '-',
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Keterangan: 'Belum ada data absensi' }]),
    'Rekap_Absensi'
  );
  const safeLabel = (periodLabel || new Date().toISOString().slice(0, 7)).replace(/[^a-zA-Z0-9_\-]/g, '_');
  XLSX.writeFile(wb, `Rekap_Absensi_${safeLabel}.xlsx`);
}

export async function parseExcelOrCsvFile(file: File): Promise<Partial<FiveSheetPayload>> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const payload: Partial<FiveSheetPayload> = {};

  const sheetKeys: Array<keyof FiveSheetPayload> = [
    'Users',
    'Pelanggan',
    'Pembayaran',
    'Pemasukan',
    'Pengeluaran',
    'Absensi',
    'TarifGaji',
    'Gaji',
    'Pengaturan',
  ];

  for (const sheetName of wb.SheetNames) {
    const matched = sheetKeys.find((k) => k.toLowerCase() === sheetName.trim().toLowerCase());
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], {
      defval: '',
    });
    if (matched) {
      payload[matched] = rows;
    } else if (wb.SheetNames.length === 1 && rows.length > 0) {
      // Auto-detect single-sheet CSV/XLSX import by column headers
      const first = rows[0];
      if ('ID_Pelanggan' in first && 'Paket_Internet' in first) payload.Pelanggan = rows;
      else if ('ID_Transaksi' in first && 'Bulan_Tagihan' in first) payload.Pembayaran = rows;
      else if ('ID_Pemasukan' in first && 'Kategori' in first) payload.Pemasukan = rows;
      else if ('ID_Pengeluaran' in first && 'Kategori' in first) payload.Pengeluaran = rows;
      else if ('ID_Absensi' in first && 'Status_Kehadiran' in first) payload.Absensi = rows;
      else if ('ID_Slip' in first && 'Total_Gaji' in first) payload.Gaji = rows;
      else if ('ID_User' in first && 'Tarif_Harian' in first) payload.TarifGaji = rows;
      else if ('Key' in first && 'Value' in first) payload.Pengaturan = rows;
      else if ('Username' in first && 'Role' in first) payload.Users = rows;
    }
  }

  return payload;
}

function asRecordArray(val: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(val)) return [];
  return val.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
}

export async function parseAnyBackupFile(file: File): Promise<{
  format: 'json' | 'excel';
  payload: FullAppBackupPayload;
}> {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.json') || file.type === 'application/json') {
    const rawText = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error('File JSON backup tidak valid atau rusak.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Format isi file backup JSON tidak dikenali.');
    }
    const obj = parsed as Record<string, unknown>;
    const payload: FullAppBackupPayload = {
      version: Number(obj.version) || 1,
      appName: String(obj.appName || 'Bilink Pro'),
      exportedAt: String(obj.exportedAt || ''),
      sourceWorkspaceUid: typeof obj.sourceWorkspaceUid === 'string' ? obj.sourceWorkspaceUid : undefined,
      sourceNamaIsp: typeof obj.sourceNamaIsp === 'string' ? obj.sourceNamaIsp : undefined,
      Pelanggan: asRecordArray(obj.Pelanggan ?? obj.pelanggan),
      Pembayaran: asRecordArray(obj.Pembayaran ?? obj.pembayaran),
      Pemasukan: asRecordArray(obj.Pemasukan ?? obj.pemasukan),
      Pengeluaran: asRecordArray(obj.Pengeluaran ?? obj.pengeluaran),
      Absensi: asRecordArray(obj.Absensi ?? obj.absensi),
      TarifGaji: asRecordArray(obj.TarifGaji ?? obj.tarifGaji),
      Gaji: asRecordArray(obj.Gaji ?? obj.gaji),
      Pengaturan: asRecordArray(obj.Pengaturan ?? obj.pengaturan),
      Users: asRecordArray(obj.Users ?? obj.users ?? obj.Staff ?? obj.staff),
    };
    const total =
      payload.Pelanggan.length +
      payload.Pembayaran.length +
      (payload.Pemasukan?.length || 0) +
      payload.Pengeluaran.length +
      payload.Absensi.length +
      (payload.TarifGaji?.length || 0) +
      (payload.Gaji?.length || 0) +
      payload.Pengaturan.length +
      payload.Users.length;
    if (total === 0) {
      throw new Error('File backup JSON kosong atau tidak berisi data aplikasi.');
    }
    return { format: 'json', payload };
  }

  const parsedExcel = await parseExcelOrCsvFile(file);
  const payload: FullAppBackupPayload = {
    version: 1,
    appName: 'Bilink Pro',
    exportedAt: '',
    Pelanggan: asRecordArray(parsedExcel.Pelanggan),
    Pembayaran: asRecordArray(parsedExcel.Pembayaran),
    Pemasukan: asRecordArray(parsedExcel.Pemasukan),
    Pengeluaran: asRecordArray(parsedExcel.Pengeluaran),
    Absensi: asRecordArray(parsedExcel.Absensi),
    TarifGaji: asRecordArray(parsedExcel.TarifGaji),
    Gaji: asRecordArray(parsedExcel.Gaji),
    Pengaturan: asRecordArray(parsedExcel.Pengaturan),
    Users: asRecordArray(parsedExcel.Users),
  };
  const total =
    payload.Pelanggan.length +
    payload.Pembayaran.length +
    (payload.Pemasukan?.length || 0) +
    payload.Pengeluaran.length +
    payload.Absensi.length +
    (payload.TarifGaji?.length || 0) +
    (payload.Gaji?.length || 0) +
    payload.Pengaturan.length +
    payload.Users.length;
  if (total === 0) {
    throw new Error('File Excel/CSV tidak berisi sheet atau kolom data yang dikenali.');
  }
  return { format: 'excel', payload };
}

