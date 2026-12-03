import * as XLSX from 'xlsx';
import type { Pelanggan, Pembayaran, Pengeluaran } from '../types.ts';

export interface FiveSheetPayload {
  Users: Array<Record<string, unknown>>;
  Pelanggan: Array<Record<string, unknown>>;
  Pembayaran: Array<Record<string, unknown>>;
  Pengeluaran: Array<Record<string, unknown>>;
  Pengaturan: Array<Record<string, unknown>>;
}

export function exportAllSheetsToExcel(data: FiveSheetPayload, filenamePrefix = 'NetBill_Pro_Backup'): void {
  const wb = XLSX.utils.book_new();
  const sheetNames: Array<keyof FiveSheetPayload> = [
    'Pelanggan',
    'Pembayaran',
    'Pengeluaran',
    'Pengaturan',
    'Users',
  ];

  for (const name of sheetNames) {
    const rows = data[name] || [];
    const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{}]);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }

  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `${filenamePrefix}_${stamp}.xlsx`);
}

export function exportSingleTable(
  rows: Array<Record<string, unknown>>,
  sheetName: string,
  format: 'xlsx' | 'csv' = 'xlsx'
): void {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{}]);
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
      Status_Layanan: 'Aktif',
    },
  ];
  exportSingleTable(sample as unknown as Array<Record<string, unknown>>, 'Template_Pelanggan', 'xlsx');
}

export function exportLaporanRekapExcel(
  bulan: string,
  perPetugas: Array<{ petugas: string; jumlah_trx: number; total: number }>,
  perMetode: Array<{ metode: string; jumlah_trx: number; total: number }>,
  transaksi: Pembayaran[],
  pengeluaran: Pengeluaran[]
): void {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(perPetugas), 'Rekap_Petugas');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(perMetode), 'Rekap_Metode');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(transaksi), 'Detail_Pembayaran');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pengeluaran), 'Detail_Pengeluaran');
  XLSX.writeFile(wb, `Laporan_NetBill_${bulan}.xlsx`);
}

export async function parseExcelOrCsvFile(file: File): Promise<Partial<FiveSheetPayload>> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const payload: Partial<FiveSheetPayload> = {};

  const sheetKeys: Array<keyof FiveSheetPayload> = [
    'Users',
    'Pelanggan',
    'Pembayaran',
    'Pengeluaran',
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
      else if ('ID_Pengeluaran' in first && 'Kategori' in first) payload.Pengeluaran = rows;
      else if ('Key' in first && 'Value' in first) payload.Pengaturan = rows;
      else if ('Username' in first && 'Role' in first) payload.Users = rows;
    }
  }

  return payload;
}
