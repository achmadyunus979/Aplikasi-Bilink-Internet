import type { UserRole } from '../types.ts';

export interface GuideSummaryContext {
  ispNama?: string;
  userRole?: UserRole;
  userName?: string;
  bulan?: string;
  summary?: {
    totalPelanggan?: number;
    pelangganAktif?: number;
    pelangganIsolir?: number;
    pelangganNonaktif?: number;
    tunggakanCount?: number;
    tunggakanTotal?: number;
    pemasukanBulanIni?: number;
    transaksiBulanIni?: number;
    pengeluaranBulanIni?: number;
    labaBersihBulanIni?: number;
    unpaidList?: Array<{ id: string; nama: string; nominal: number; jatuhTempo: number }>;
    isolirList?: string[];
    methodBreakdown?: Array<{ metode: string; count: number; total: number }>;
    recentPayments?: Array<{
      nama: string;
      bulan: string;
      nominal: number;
      metode: string;
      tanggal: string;
    }>;
  };
}

interface GuideEntry {
  id: string;
  keywords: string[];
  answer: (ctx?: GuideSummaryContext) => string;
}

const GUIDE_ENTRIES: GuideEntry[] = [
  {
    id: 'daftar-tunggakan',
    keywords: ['siapa', 'belum bayar', 'belum lunas', 'menunggak', 'tunggakan', 'isolir', 'daftar'],
    answer: (ctx) => {
      const s = ctx?.summary;
      if (!s) {
        return 'Data pelanggan belum termuat. Silakan buka Dashboard terlebih dahulu.';
      }
      const lines = [
        `Status Pelanggan & Tunggakan (${ctx?.bulan || 'Bulan Berjalan'}):`,
        `- Total Pelanggan: ${s.totalPelanggan ?? 0} (Aktif: ${s.pelangganAktif ?? 0}, Isolir: ${s.pelangganIsolir ?? 0}, Nonaktif: ${s.pelangganNonaktif ?? 0})`,
        `- Belum Lunas periode ini: ${s.tunggakanCount ?? 0} pelanggan`,
      ];
      if (s.unpaidList && s.unpaidList.length > 0) {
        lines.push('Daftar yang belum lunas:');
        s.unpaidList.slice(0, 10).forEach((u, idx) => {
          lines.push(
            `${idx + 1}. ${u.nama} (${u.id}) — Rp ${u.nominal.toLocaleString('id-ID')} (Jatuh tempo tgl ${u.jatuhTempo})`
          );
        });
        if (s.unpaidList.length > 10) {
          lines.push(`...dan ${s.unpaidList.length - 10} pelanggan lainnya di menu Dashboard / Tagihan WA.`);
        }
      }
      if (s.isolirList && s.isolirList.length > 0) {
        lines.push(`Status Isolir: ${s.isolirList.slice(0, 10).join(', ')}`);
      }
      return lines.join('\n');
    },
  },
  {
    id: 'keuangan-vs-laporan',
    keywords: ['keuangan', 'laporan', 'beda', 'perbedaan', 'rekap', 'kas', 'november', 'desember'],
    answer: () =>
      [
        'Perbedaan utama menu Keuangan dan menu Laporan:',
        '1. Menu Keuangan (Basis Kas / Tanggal Bayar): Menghitung uang berdasarkan kapan uang benar-benar masuk/dibayarkan. Misalnya pelanggan bayar tunggakan November pada bulan Desember atau bayar 2 bulan sekaligus di bulan Desember, seluruh nominal uang masuk ke catatan kas Desember.',
        '2. Menu Laporan (Basis Periode Tagihan / Bulan Tagihan): Menghitung pendapatan berdasarkan bulan tagihan pelanggan. Misalnya tagihan November dibayar di Desember, di menu Laporan tetap masuk ke periode tagihan November agar kelihatan persentase pelunasan tiap bulan, lengkap dengan rekap per petugas, metode bayar, dan ekspor Excel.',
      ].join('\n'),
  },
  {
    id: 'pembayaran-multi-bulan',
    keywords: [
      'bayar',
      'pembayaran',
      'multi',
      '2 bulan',
      '2bln',
      'sekali',
      'lunas',
      'masa aktif',
      'nominal',
    ],
    answer: () =>
      [
        'Cara input pembayaran 1 bulan atau beberapa bulan sekaligus:',
        '1. Buka menu Pembayaran lalu pilih pelanggan dari kolom pencarian (bisa filter Semua, Belum, atau Lunas).',
        '2. Pastikan "Mulai Bulan Tagihan" sudah sesuai bulan awal yang dibayar (misalnya November) dan "Tanggal Bayar" sesuai tanggal terima uang.',
        '3. Pilih "Jumlah Bulan Dibayar" (1 Bln, 2 Bln, 3 Bln, 6 Bln, 12 Bln, atau pilih 1x–12x). Pastikan "Nominal per Bulan" terisi harga paket per bulan, lalu lihat total di sebelah kanan.',
        '4. Pilih Metode Bayar (Tunai, Transfer Bank, atau QRIS) lalu klik Simpan.',
        '5. Pelanggan berstatus Isolir otomatis pulih ke Aktif, dan Nota Online / Struk Thermal langsung menggabungkan seluruh bulan yang dibayar beserta Masa Aktif hingga bulan terakhir.',
      ].join('\n'),
  },
  {
    id: 'nota-online-tagihan-wa',
    keywords: ['nota', 'invoice', 'wa', 'whatsapp', 'tagihan', 'share', 'kirim', 'link', 'masa aktiv'],
    answer: () =>
      [
        'Cara kerja Tagihan WA & Nota Online Publik:',
        '1. Buka menu Tagihan WA untuk mengirim pengingat tagihan atau bukti lunas langsung ke WhatsApp pelanggan.',
        '2. Tautan Nota Online (/n/kode) bisa dibuka pelanggan tanpa perlu login. Jika sudah lunas (termasuk pembayaran multi-bulan sekaligus), nota otomatis berstatus LUNAS dengan rincian semua bulan, total dibayar, dan masa aktif terbaru.',
        '3. Jika belum bayar, nota menampilkan status BELUM BAYAR beserta info rekening bank dan QRIS yang Anda atur di Pengaturan.',
      ].join('\n'),
  },
  {
    id: 'draf-pesan-wa',
    keywords: ['pesan', 'kata', 'template', 'contoh', 'buatkan', 'sopan', 'gangguan', 'telat', 'ingatkan'],
    answer: (ctx) =>
      [
        `Contoh draf pesan WhatsApp ramah (${ctx?.ispNama || 'Ays979 Network'}):`,
        '',
        '1) Pengingat Tagihan Sopan:',
        `"Halo Bapak/Ibu, kami dari ${ctx?.ispNama || 'Ays979 Network'} ingin mengingatkan tagihan layanan internet bulan ini. Pembayaran bisa dilakukan via transfer/QRIS atau langsung ke petugas kami. Terima kasih atas kepercayaannya."`,
        '',
        '2) Info Gangguan Sementara:',
        `"Selamat pagi/siang Bapak/Ibu. Mohon maaf atas ketidaknyamanannya, saat ini sedang ada perbaikan jaringan di area Anda agar koneksi kembali normal. Tim teknisi sedang menangani di lapangan. Terima kasih atas pengertiannya."`,
      ].join('\n'),
  },
  {
    id: 'jaringan-isp-troubleshoot',
    keywords: ['los', 'merah', 'modem', 'ont', 'router', 'mikrotik', 'pppoe', 'putus', 'lemot', 'wifi', 'jaringan'],
    answer: () =>
      [
        'Langkah cepat cek gangguan WiFi / modem pelanggan:',
        '1. Cek lampu indikator modem (ONT): jika lampu LOS berkedip merah, kemungkinan kabel fiber optik putus, tertekuk tajam, atau konektor/pigtail kotor/longgar.',
        '2. Cek lampu PON: jika berkedip hijau, modem belum sinkron ke OLT atau redaman terlalu tinggi (ideal biasanya -15 dBm s/d -25 dBm).',
        '3. Jika lampu PON normal tapi tidak bisa internet: cek PPPoE secret/profil di Mikrotik, cek status Isolir di aplikasi, dan coba restart modem/router pelanggan 30 detik.',
      ].join('\n'),
  },
  {
    id: 'pelanggan-maps-rules',
    keywords: ['pelanggan', 'maps', 'lokasi', 'koordinat', 'simpan', 'permissions', 'firestore', 'rules', 'rute'],
    answer: () =>
      [
        'Panduan menu Pelanggan, Link Maps, & Solusi Gagal Simpan:',
        '1. Di menu Pelanggan, Anda bisa menambah/mengedit pelanggan, menempel link Google Maps pendek (maps.app.goo.gl) atau mengisi koordinat lokasi rumah pelanggan, mengatur Janji Bayar, serta membagikan rute lokasi (/l/kode) ke teknisi.',
        '2. Peta interaktif dalam aplikasi membutuhkan kunci Google Maps berbilling, namun Anda tetap bisa menyimpan link/koordinat dan menekan "Buka Navigasi di Google Maps" secara gratis.',
        '3. Jika muncul error izin Firestore ditolak saat simpan pelanggan di Vercel dengan proyek Firebase sendiri: buka Firebase Console -> Firestore Database -> Rules, salin isi file firestore.rules terbaru dari proyek Anda, lalu klik Publish.',
      ].join('\n'),
  },
  {
    id: 'printer-thermal',
    keywords: ['printer', 'thermal', 'struk', 'cetak', 'bluetooth', '58mm', '80mm', 'print'],
    answer: () =>
      [
        'Cara mencetak Struk Thermal Bluetooth:',
        '1. Setelah menyimpan transaksi di Pembayaran atau membuka riwayat transaksi, klik tombol Cetak Struk / Struk Thermal.',
        '2. Pilih ukuran kertas (58mm atau 80mm) sesuai printer Anda.',
        '3. Untuk printer Bluetooth langsung dari HP/Chrome, aktifkan Bluetooth, hubungkan printer, lalu tekan tombol Cetak via Bluetooth (ESC/POS) atau gunakan Cetak Sistem/PDF.',
      ].join('\n'),
  },
  {
    id: 'absensi',
    keywords: ['absen', 'absensi', 'kamera', 'foto', 'gps', 'radius', 'masuk', 'pulang', 'izin', 'sakit'],
    answer: () =>
      [
        'Panduan menu Absensi Petugas:',
        '1. Buka menu Absensi, izinkan akses Kamera dan Lokasi (GPS) pada browser.',
        '2. Pilih jenis absen (Masuk, Keluar, Izin, Sakit, atau Tugas Luar), ambil foto selfie, lalu kirim absensi.',
        '3. Admin dapat mengatur jam masuk, jam pulang, titik koordinat kantor, serta radius toleransi absen di menu Pengaturan.',
      ].join('\n'),
  },
  {
    id: 'petugas-hak-akses',
    keywords: ['petugas', 'username', 'role', 'admin', 'kasir', 'teknisi', 'password', 'login', 'akun'],
    answer: () =>
      [
        'Pengelolaan Username Petugas & Hak Akses:',
        '1. Menu Username Petugas khusus dibuka oleh Admin untuk menambah akun baru, menonaktifkan akun, atau mereset password staf.',
        '2. Hak akses: Admin (semua menu), Kasir (Dashboard, Pembayaran, Tagihan WA, Absensi, Chat AI Ays979, Pengaturan personal), Teknisi (Dashboard, Tagihan WA, Pelanggan, Absensi, Chat AI Ays979, Pengaturan personal).',
      ].join('\n'),
  },
  {
    id: 'pengaturan-sync-reset',
    keywords: ['pengaturan', 'setting', 'bank', 'qris', 'rekening', 'tema', 'glass', 'suara', 'sync', 'gabung', 'reset', 'excel'],
    answer: () =>
      [
        'Panduan menu Pengaturan:',
        '1. Profil ISP & Rekening: Atur Nama ISP, Alamat, Nomor CS, daftar Rekening Bank, dan gambar QRIS agar tampil otomatis di Nota Online.',
        '2. Suara AI & Tema: Pilih tema (Cerah, Gelap, atau Glass) dan aktifkan/nonaktifkan Suara Asisten AI (Gemini AI atau Suara Browser id-ID).',
        '3. Ruang Kerja Bersama: Gunakan kode gabung ruang kerja agar Admin, Kasir, dan Teknisi sinkron real-time.',
        '4. Ekspor/Impor Excel & Reset Aplikasi: Admin dapat mencadangkan seluruh data ke file Excel atau membuka menu Reset Aplikasi di bagian bawah Pengaturan.',
      ].join('\n'),
  },
  {
    id: 'ringkasan-data',
    keywords: ['berapa', 'pemasukan', 'pengeluaran', 'laba', 'total', 'jumlah', 'status', 'bulan ini'],
    answer: (ctx) => {
      const s = ctx?.summary;
      if (!s) {
        return 'Data ringkasan bulan berjalan belum termuat. Silakan buka menu Dashboard terlebih dahulu untuk melihat angka lengkapnya.';
      }
      const lines = [
        `Ringkasan ${ctx?.ispNama || 'Ays979 Network'} (${ctx?.bulan || 'Bulan Berjalan'}):`,
        `- Total Pelanggan: ${s.totalPelanggan ?? 0} (Aktif: ${s.pelangganAktif ?? 0}, Isolir: ${s.pelangganIsolir ?? 0}, Nonaktif: ${s.pelangganNonaktif ?? 0})`,
        `- Belum Lunas periode ini: ${s.tunggakanCount ?? 0} pelanggan`,
      ];
      if (ctx?.userRole === 'Admin' && typeof s.pemasukanBulanIni === 'number') {
        lines.push(
          `- Pemasukan periode tagihan ini: Rp ${s.pemasukanBulanIni.toLocaleString('id-ID')} (${s.transaksiBulanIni ?? 0} transaksi)`,
          `- Pengeluaran bulan ini: Rp ${(s.pengeluaranBulanIni ?? 0).toLocaleString('id-ID')}`,
          `- Laba bersih periode ini: Rp ${(s.labaBersihBulanIni ?? 0).toLocaleString('id-ID')}`
        );
      }
      return lines.join('\n');
    },
  },
  {
    id: 'gemini-api-key',
    keywords: ['gemini', 'api key', 'ai', 'gratis', 'kuota', 'limit', 'vercel', 'error 429', '503'],
    answer: () =>
      [
        'Cara mengaktifkan Chat AI Gemini bebas (bisa jawab apa saja) secara gratis di Vercel:',
        '1. Buka Google AI Studio (aistudio.google.com) lalu login dengan akun Google Anda.',
        '2. Masuk ke menu API Keys -> klik Create API Key (Gratis Free Tier tanpa kartu kredit).',
        '3. Salin API Key tersebut, lalu buka proyek Anda di Vercel -> Settings -> Environment Variables.',
        '4. Tambahkan variabel bernama GEMINI_API_KEY dengan nilai key tadi, simpan, lalu Redeploy proyek Vercel Anda.',
        '5. Setelah aktif, Chat AI Ays979 bisa menjawab pertanyaan bebas seputar aplikasi maupun hal lainnya (jaringan ISP, draf WA, bisnis, dll).',
      ].join('\n'),
  },
];

export function findLocalGuideAnswer(question: string, ctx?: GuideSummaryContext): string {
  const q = question.toLowerCase();
  let bestEntry: GuideEntry | null = null;
  let bestScore = 0;

  for (const entry of GUIDE_ENTRIES) {
    let score = 0;
    for (const kw of entry.keywords) {
      if (q.includes(kw)) {
        score += kw.includes(' ') ? 3 : 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestEntry = entry;
    }
  }

  if (bestEntry && bestScore > 0) {
    return bestEntry.answer(ctx);
  }

  return [
    `Saat ini Chat AI Ays979 sedang berjalan di mode Panduan Lokal (topik bawaan), jadi saya baru bisa menjawab topik aplikasi, draf pesan WA, data tagihan bulan ini, dan cek gangguan dasar jaringan.`,
    'Untuk bisa menjawab pertanyaan bebas apa saja ("dll nya") secara cerdas, aktifkan mode Gemini AI gratis dengan memasang GEMINI_API_KEY dari Google AI Studio di Vercel Environment Variables.',
    '',
    'Topik yang langsung bisa saya jawab sekarang:',
    '1. Siapa saja pelanggan yang belum lunas / isolir bulan ini.',
    '2. Beda menu Keuangan vs Laporan & cara input Pembayaran multi-bulan.',
    '3. Contoh draf pesan WA tagihan/gangguan & cek lampu LOS merah modem.',
    '4. Panduan Nota Online, Pelanggan/Maps, Absensi, & Printer Bluetooth.',
  ].join('\n');
}
