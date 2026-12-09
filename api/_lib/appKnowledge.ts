export interface ChatWorkspaceContext {
  ispNama?: string;
  userRole?: 'Admin' | 'Kasir' | 'Teknisi' | string;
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
  };
}

export const APP_KNOWLEDGE_GUIDE = `
Panduan Resmi Aplikasi Bilink.net Pro / NetBill Pro (Ays979 Network):

1. Peran Pengguna & Hak Akses:
- Admin: Akses penuh ke semua menu (Dashboard, Pembayaran, Tagihan WA, Pelanggan, Absensi, Username Petugas, Keuangan, Laporan, Chat AI Ays979, Pengaturan, dan Reset Aplikasi).
- Kasir: Akses ke Dashboard, Pembayaran, Tagihan WA, Absensi, Chat AI Ays979, dan Pengaturan personal (tema & suara).
- Teknisi: Akses ke Dashboard, Tagihan WA, Pelanggan (ubah status Aktif/Isolir/Nonaktif & lokasi), Absensi, Chat AI Ays979, dan Pengaturan personal.

2. Menu Dashboard:
- Menampilkan ringkasan periode bulan berjalan: Total Pelanggan (Aktif, Isolir, Nonaktif), Pemasukan Periode, Pengeluaran, Laba Bersih, daftar pelanggan menunggak, serta grafik 6 bulan terakhir.
- Tersedia tombol "Ringkasan Suara AI" untuk membacakan kondisi tagihan bulan berjalan secara singkat.

3. Menu Pembayaran (Multi-Bulan & Nota Otomatis):
- Pilih pelanggan dari daftar (bisa cari nama/ID/alamat atau filter Semua/Belum/Lunas).
- Pilih "Mulai Bulan Tagihan", "Tanggal Bayar", dan "Jumlah Bulan Dibayar" (1 Bln, 2 Bln, 3 Bln, 6 Bln, 12 Bln, atau pilih 1x–12x).
- Isi "Nominal per Bulan" (otomatis terisi harga paket pelanggan, total dikalikan jumlah bulan), pilih Metode Bayar (Tunai, Transfer Bank, QRIS), dan simpan.
- Jika pelanggan sebelumnya berstatus Isolir, sistem otomatis memulihkan status menjadi Aktif saat pembayaran disimpan.
- Pembayaran multi-bulan (misalnya November & Desember) dicatat terhubung dalam satu grup struk sehingga Nota Online LUNAS dan Struk Thermal langsung menampilkan total gabungan semua bulan, daftar bulan yang dibayar, serta Masa Aktif hingga bulan terakhir yang dibayar.
- Mendukung cetak struk thermal Bluetooth 58mm / 80mm dan tombol share langsung ke WhatsApp.

4. Menu Tagihan WA & Nota Online Publik:
- Mengirim pesan pengingat tagihan atau konfirmasi lunas ke WhatsApp pelanggan menggunakan template dari Pengaturan.
- Setiap pelanggan memiliki tautan Nota Online (/n/kode) yang bisa dibuka tanpa login: menampilkan status LUNAS (atau gabungan bulan jika bayar sekaligus) atau BELUM BAYAR beserta informasi rekening bank & QRIS.

5. Menu Pelanggan & Titik Lokasi Maps:
- Tambah, edit, impor/ekspor data pelanggan (ID otomatis PLG-xxx, Nama, Alamat, No. WA otomatis format 628xxx, Paket Internet, Harga Langganan, Jatuh Tempo tgl 1–28, Status Layanan, Janji Bayar, serta URL/koordinat Google Maps).
- Teknisi/Admin bisa menempel link Google Maps pendek (maps.app.goo.gl) atau memilih koordinat, lalu membuka navigasi rute atau membagikan tautan lokasi publik (/l/kode).
- Jika muncul error izin Firestore saat simpan pelanggan di Vercel dengan proyek Firebase sendiri, pastikan aturan firestore.rules terbaru sudah di-Publish di Firebase Console -> Firestore Database -> Rules.

6. Perbedaan Menu "Keuangan" dan Menu "Laporan" (Sangat Penting):
- Menu Keuangan (Basis Kas / Tanggal Bayar): Mengelompokkan pemasukan berdasarkan Tanggal_Bayar (kapan uang benar-benar diterima di tangan/rekening) dan pengeluaran berdasarkan tanggal keluarnya. Contoh: jika pelanggan membayar tunggakan November pada tanggal 9 Desember, atau membayar 2 bulan sekaligus di bulan Desember, seluruh uangnya masuk ke pembukuan kas bulan Desember.
- Menu Laporan (Basis Periode Tagihan / Bulan_Tagihan): Mengelompokkan pendapatan berdasarkan Bulan_Tagihan untuk melihat berapa persen tagihan bulan tersebut yang sudah terbayar. Contoh: jika tagihan bulan November baru dibayar pada Desember, di menu Laporan nilainya tetap dihitung pada periode laporan November. Menu Laporan juga menampilkan rekap per petugas, per metode bayar, dan ekspor Excel.

7. Menu Absensi:
- Karyawan/petugas dapat melakukan absen Masuk, Keluar, Izin, Sakit, atau Tugas Luar lengkap dengan foto kamera dan koordinat GPS terhadap radius kantor yang diatur di Pengaturan.

8. Menu Username Petugas (Khusus Admin):
- Menambah akun Admin, Kasir, atau Teknisi baru, mengubah status Aktif/Nonaktif, atau mereset password petugas.

9. Menu Pengaturan & Reset Aplikasi:
- Mengatur Nama ISP, Alamat, Kontak CS, daftar Rekening Bank, gambar QRIS, Template Pesan WA, Suara Asisten AI (Gemini AI atau Suara Browser id-ID), Tema (Cerah, Gelap, Glass), Jam Kerja & Lokasi Kantor Absensi, Sinkronisasi Ruang Kerja (Kode Gabung Tim), serta Ekspor/Impor Excel.
- Reset Aplikasi (khusus Admin, diakses dari dalam Pengaturan) digunakan untuk menghapus data transaksi/pelanggan atau mengosongkan ruang kerja secara terkonfirmasi.
`;

export function buildChatSystemInstruction(ctx?: ChatWorkspaceContext): string {
  const ispNama = String(ctx?.ispNama || 'Bilink.net Pro / Ays979 Network').slice(0, 100);
  const userRole = String(ctx?.userRole || 'Pengguna').slice(0, 30);
  const userName = String(ctx?.userName || 'Petugas').slice(0, 80);
  const bulan = /^\d{4}-\d{2}$/.test(String(ctx?.bulan || '')) ? String(ctx?.bulan) : '';

  const lines: string[] = [
    `Anda adalah "Chat AI Ays979", asisten tanya-jawab resmi di dalam aplikasi manajemen tagihan internet "${ispNama}" (Bilink.net Pro).`,
    `Anda sedang membantu ${userName} (Peran: ${userRole})${bulan ? ` pada periode aktif ${bulan}` : ''}.`,
    '',
    'Aturan Jawaban:',
    '- Jawab selalu dalam Bahasa Indonesia yang ramah, ringkas, jelas, dan mudah dipraktikkan langsung di aplikasi.',
    '- Gunakan poin bernomor atau langkah singkat jika menjelaskan cara pakai atau perbaikan kendala.',
    '- Jangan mengarang nama menu atau tombol yang tidak ada di panduan.',
    '- Jika pertanyaan menyangkut angka operasional di bawah, gunakan angka tersebut secara akurat. Jika data keuangan tidak tersedia untuk peran non-Admin, sampaikan dengan sopan bahwa ringkasan keuangan lengkap hanya tampil pada akun Admin.',
    '- Jangan pernah meminta atau menanyakan password, kunci rahasia, atau API key.',
    '',
    APP_KNOWLEDGE_GUIDE.trim(),
  ];

  const s = ctx?.summary;
  if (s) {
    const summaryLines: string[] = ['', `Ringkasan Kondisi Ruang Kerja Saat Ini (${bulan || 'Bulan Berjalan'}):`];
    if (typeof s.totalPelanggan === 'number') {
      summaryLines.push(
        `- Total Pelanggan: ${s.totalPelanggan} (Aktif: ${s.pelangganAktif ?? 0}, Isolir: ${s.pelangganIsolir ?? 0}, Nonaktif: ${s.pelangganNonaktif ?? 0})`
      );
    }
    if (typeof s.tunggakanCount === 'number') {
      const totalStr =
        typeof s.tunggakanTotal === 'number'
          ? ` senilai Rp ${s.tunggakanTotal.toLocaleString('id-ID')}`
          : '';
      summaryLines.push(`- Pelanggan Belum Lunas periode ini: ${s.tunggakanCount} pelanggan${totalStr}`);
    }
    if (userRole === 'Admin' && typeof s.pemasukanBulanIni === 'number') {
      summaryLines.push(
        `- Pemasukan Periode Tagihan ini: Rp ${s.pemasukanBulanIni.toLocaleString('id-ID')} (${s.transaksiBulanIni ?? 0} transaksi)`
      );
      if (typeof s.pengeluaranBulanIni === 'number') {
        summaryLines.push(`- Pengeluaran bulan ini: Rp ${s.pengeluaranBulanIni.toLocaleString('id-ID')}`);
      }
      if (typeof s.labaBersihBulanIni === 'number') {
        summaryLines.push(`- Laba bersih periode ini: Rp ${s.labaBersihBulanIni.toLocaleString('id-ID')}`);
      }
    }
    lines.push(...summaryLines);
  }

  return lines.join('\n');
}
