import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'netbill.db');
export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function normalizeWa(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('62')) return digits;
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('8')) return '62' + digits;
  return digits;
}

export function initSchemaAndSeed(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id_user TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      nama_lengkap TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('Admin', 'Kasir', 'Teknisi')),
      status TEXT NOT NULL CHECK(status IN ('Aktif', 'Nonaktif')) DEFAULT 'Aktif',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pelanggan (
      id_pelanggan TEXT PRIMARY KEY,
      nama TEXT NOT NULL,
      alamat TEXT NOT NULL,
      no_wa TEXT NOT NULL,
      paket_internet TEXT NOT NULL,
      harga_langganan INTEGER NOT NULL,
      tanggal_jatuh_tempo INTEGER NOT NULL CHECK(tanggal_jatuh_tempo BETWEEN 1 AND 28),
      status_layanan TEXT NOT NULL CHECK(status_layanan IN ('Aktif', 'Isolir', 'Nonaktif')) DEFAULT 'Aktif',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pembayaran (
      id_transaksi TEXT PRIMARY KEY,
      tanggal_bayar TEXT NOT NULL,
      bulan_tagihan TEXT NOT NULL,
      id_pelanggan TEXT NOT NULL,
      nama_pelanggan TEXT NOT NULL,
      nominal_bayar INTEGER NOT NULL,
      metode_bayar TEXT NOT NULL CHECK(metode_bayar IN ('Tunai', 'Transfer Bank', 'QRIS')),
      bank_tujuan TEXT DEFAULT '',
      petugas_penerima TEXT NOT NULL,
      catatan TEXT DEFAULT '',
      UNIQUE(id_pelanggan, bulan_tagihan)
    );

    CREATE TABLE IF NOT EXISTS pengeluaran (
      id_pengeluaran TEXT PRIMARY KEY,
      tanggal TEXT NOT NULL,
      kategori TEXT NOT NULL,
      keterangan TEXT NOT NULL,
      nominal INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pengaturan (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const settingCount = db.prepare('SELECT COUNT(*) as c FROM pengaturan').get() as { c: number };
  if (settingCount.c === 0) {
    const defaultBanks = JSON.stringify([
      { bank: 'BCA', noRek: '8820194421', atasNama: 'PT Nusantara Fiber Net' },
      { bank: 'BRI', noRek: '004101098211503', atasNama: 'PT Nusantara Fiber Net' },
      { bank: 'Mandiri', noRek: '1370019284712', atasNama: 'PT Nusantara Fiber Net' },
    ]);

    const defaultSettings: Array<[string, string]> = [
      ['NAMA_ISP', 'Nusantara Fiber Net'],
      ['ALAMAT_ISP', 'Jl. Merdeka Raya No. 45, Kec. Sukamaju'],
      ['KONTAK_ISP', '6281234567890'],
      ['DAFTAR_BANK', defaultBanks],
      ['QRIS_IMAGE', ''],
      ['LINK_INVOICE_BASE', ''],
      ['INFO_REKENING', 'Sertakan ID Pelanggan di berita transfer untuk verifikasi instan.'],
      [
        'TEMPLATE_TAGIHAN_WA',
        'Halo Bapak/Ibu *{nama}*,\n\nKami informasikan tagihan internet *{paket}* untuk periode *{bulan}* sebesar *{nominal}* (jatuh tempo {jatuh_tempo}).\n\nPembayaran dapat dilakukan melalui:\n{rekening}\n\nLihat rincian & QRIS di Invoice Online Anda:\n{link_invoice}\n\nTerima kasih telah berlangganan.',
      ],
      [
        'TEMPLATE_LUNAS_WA',
        'Terima kasih Bapak/Ibu *{nama}*!\n\nPembayaran tagihan internet periode *{bulan}* sebesar *{nominal}* via *{metode}* telah kami terima.\nNo. Transaksi: *{trx}*\n\nCetak/unduh struk invoice Anda di:\n{link_invoice}\n\nLayanan internet Anda tetap aktif lancar.',
      ],
      ['THEME_MODE', 'dark'],
      ['AI_VOICE_ENABLED', 'true'],
      ['AI_VOICE_NAME', 'Kore'],
      ['AI_VOICE_ENGINE', 'gemini'],
    ];

    const insertSetting = db.prepare('INSERT OR IGNORE INTO pengaturan (key, value) VALUES (?, ?)');
    const tx = db.transaction(() => {
      for (const [k, v] of defaultSettings) {
        insertSetting.run(k, v);
      }
    });
    tx();
  }

  const pelangganCount = db.prepare('SELECT COUNT(*) as c FROM pelanggan').get() as { c: number };
  if (pelangganCount.c === 0) {
    const now = new Date();
    const ym = (offset: number): string => {
      const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    };
    const dateInMonth = (offset: number, day: number): string => {
      const d = new Date(now.getFullYear(), now.getMonth() + offset, day);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    const seedCustomers = [
      ['PLG-001', 'Budi Santoso', 'Jl. Melati No. 12, RT 02/04', '6281211112201', 'Home 20 Mbps', 150000, 5, 'Aktif'],
      ['PLG-002', 'Siti Aminah', 'Perum Griya Asri Blok B3', '6281211112202', 'Home 30 Mbps', 200000, 10, 'Aktif'],
      ['PLG-003', 'Hendra Wijaya', 'Jl. Kenanga No. 88', '6281211112203', 'Gamer 50 Mbps', 300000, 10, 'Isolir'],
      ['PLG-004', 'Rina Kusuma', 'Komplek Permata Hijau C12', '6281211112204', 'Home 20 Mbps', 150000, 15, 'Aktif'],
      ['PLG-005', 'Agus Pratama', 'Jl. Ahmad Yani Gg. 3 No. 7', '6281211112205', 'Bisnis 100 Mbps', 450000, 5, 'Aktif'],
      ['PLG-006', 'Dewi Lestari', 'Perum Taman Sari D9', '6281211112206', 'Home 30 Mbps', 200000, 20, 'Isolir'],
      ['PLG-007', 'Eko Saputra', 'Jl. Diponegoro No. 19', '6281211112207', 'Home 20 Mbps', 150000, 25, 'Aktif'],
      ['PLG-008', 'Nurul Hidayah', 'Desa Sukamaju RT 05/01', '6281211112208', 'Lite 10 Mbps', 110000, 12, 'Aktif'],
      ['PLG-009', 'Fajar Nugroho', 'Jl. Kartini No. 34', '6281211112209', 'Gamer 50 Mbps', 300000, 8, 'Aktif'],
      ['PLG-010', 'Yuniarti Putri', 'Perum Citra Indah E4', '6281211112210', 'Home 30 Mbps', 200000, 18, 'Nonaktif'],
    ] as const;

    const insertPelanggan = db.prepare(`
      INSERT INTO pelanggan (id_pelanggan, nama, alamat, no_wa, paket_internet, harga_langganan, tanggal_jatuh_tempo, status_layanan, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertPembayaran = db.prepare(`
      INSERT OR IGNORE INTO pembayaran (id_transaksi, tanggal_bayar, bulan_tagihan, id_pelanggan, nama_pelanggan, nominal_bayar, metode_bayar, bank_tujuan, petugas_penerima, catatan)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertPengeluaran = db.prepare(`
      INSERT INTO pengeluaran (id_pengeluaran, tanggal, kategori, keterangan, nominal)
      VALUES (?, ?, ?, ?, ?)
    `);

    const tx = db.transaction(() => {
      for (const c of seedCustomers) {
        insertPelanggan.run(c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7], dateInMonth(-5, 1));
      }

      let trxSeq = 1;
      const methods = ['Tunai', 'Transfer Bank', 'QRIS'] as const;
      const banks = ['', 'BCA', ''];
      // Seed 5 past months fully/mostly paid + current month partially paid so dashboard has realistic overdue & paid data
      for (let mOffset = -5; mOffset <= 0; mOffset++) {
        const bulanTagihan = ym(mOffset);
        const maxIdx = mOffset === 0 ? 5 : 9; // current month: first 5 paid, others pending/overdue
        for (let i = 0; i < maxIdx; i++) {
          const cust = seedCustomers[i];
          if (cust[7] === 'Nonaktif') continue;
          const mIdx = (i + Math.abs(mOffset)) % 3;
          const tgl = dateInMonth(mOffset, Math.min(cust[6], 25));
          const compactDate = tgl.replace(/-/g, '');
          const trxId = `TRX-${compactDate}-${String(trxSeq++).padStart(3, '0')}`;
          insertPembayaran.run(
            trxId,
            tgl,
            bulanTagihan,
            cust[0],
            cust[1],
            cust[5],
            methods[mIdx],
            banks[mIdx],
            i % 2 === 0 ? 'Admin Utama' : 'Kasir Lapangan',
            'Pembayaran langganan bulanan'
          );
        }
      }

      // Seed 6 months of operational expenses
      let expSeq = 1;
      for (let mOffset = -5; mOffset <= 0; mOffset++) {
        insertPengeluaran.run(
          `EXP-${String(expSeq++).padStart(3, '0')}`,
          dateInMonth(mOffset, 5),
          'Bandwidth Upstream',
          'Sewa Dedicated Metro-E 1 Gbps',
          650000
        );
        insertPengeluaran.run(
          `EXP-${String(expSeq++).padStart(3, '0')}`,
          dateInMonth(mOffset, 14),
          'Maintenance Kabel',
          'Pembelian dropcore, ODP & konektor FO',
          185000
        );
      }
    });
    tx();
  }
}
