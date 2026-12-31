import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Banknote,
  BarChart3,
  BookOpen,
  Camera,
  CheckCircle2,
  CreditCard,
  LayoutDashboard,
  MessageCircle,
  Search,
  Settings,
  UserCog,
  Users,
  Wallet,
} from 'lucide-react';
import type { UserRole } from '../types.ts';

export type PanduanTargetKey =
  | 'dashboard'
  | 'pembayaran'
  | 'tagihan'
  | 'pelanggan'
  | 'absensi'
  | 'gaji'
  | 'petugas'
  | 'keuangan'
  | 'laporan'
  | 'pengaturan';

interface PanduanViewProps {
  userRole: UserRole;
  ispNama: string;
  allowedNavKeys: string[];
  onNavigate: (key: PanduanTargetKey) => void;
}

interface GuideStep {
  title: string;
  detail: string;
}

interface GuideSection {
  id: string;
  title: string;
  summary: string;
  roles: UserRole[];
  targetKey: PanduanTargetKey;
  targetLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  steps: GuideStep[];
  tips: string[];
}

interface WorkflowItem {
  step: string;
  title: string;
  desc: string;
  targetKey: PanduanTargetKey;
}

const WORKFLOW_BY_ROLE: Record<UserRole, WorkflowItem[]> = {
  Admin: [
    {
      step: '01',
      title: 'Profil, Rekening & Lokasi',
      desc: 'Atur nama ISP, rekening bank, QRIS, printer thermal, serta titik GPS kantor absensi.',
      targetKey: 'pengaturan',
    },
    {
      step: '02',
      title: 'Kelola Data Pelanggan',
      desc: 'Tambah atau impor pelanggan, paket internet, tanggal jatuh tempo, dan tautan Google Maps.',
      targetKey: 'pelanggan',
    },
    {
      step: '03',
      title: 'Tagih WA & Terima Bayar',
      desc: 'Kirim tagihan WhatsApp 1-klik, catat janji bayar, input pelunasan, dan cetak struk.',
      targetKey: 'tagihan',
    },
    {
      step: '04',
      title: 'Keuangan, Kasbon, Gaji & Laporan',
      desc: 'Kelola kasbon, arus kas & bank tujuan, bayar gaji harian beserta cicilan kasbon, dan audit setoran.',
      targetKey: 'keuangan',
    },
  ],
  Kasir: [
    {
      step: '01',
      title: 'Absen Masuk & Lokasi GPS',
      desc: 'Buka menu Absensi di awal shift, ambil foto kamera, dan pastikan GPS di area kantor.',
      targetKey: 'absensi',
    },
    {
      step: '02',
      title: 'Pantau Jatuh Tempo',
      desc: 'Cek daftar pelanggan belum bayar atau menunggak di Dashboard pada periode aktif.',
      targetKey: 'dashboard',
    },
    {
      step: '03',
      title: 'Kirim Tagihan WhatsApp',
      desc: 'Filter status Belum Lunas, catat janji bayar bila ada kelonggaran, dan kirim pesan WA.',
      targetKey: 'tagihan',
    },
    {
      step: '04',
      title: 'Catat Bayar, Kasbon & Pulang',
      desc: 'Input pelunasan Tunai/Transfer/QRIS, cetak struk thermal, ajukan kasbon bila perlu, lalu absen pulang sebelum 23:59.',
      targetKey: 'pembayaran',
    },
  ],
  Teknisi: [
    {
      step: '01',
      title: 'Absen Masuk & GPS',
      desc: 'Lakukan absen masuk dengan foto kamera dan GPS aktif agar tercatat memenuhi syarat kerja.',
      targetKey: 'absensi',
    },
    {
      step: '02',
      title: 'Cek Status Pelanggan',
      desc: 'Pantau daftar pelanggan berstatus Aktif, Isolir, atau Nonaktif serta pencarian nama/alamat.',
      targetKey: 'pelanggan',
    },
    {
      step: '03',
      title: 'Buka Peta & Rute Lokasi',
      desc: 'Klik ikon pin peta untuk navigasi Google Maps ke rumah pelanggan atau bagikan lokasi via WA.',
      targetKey: 'pelanggan',
    },
    {
      step: '04',
      title: 'Absen Pulang, Kasbon & Gaji',
      desc: 'Lakukan absen pulang sebelum 23:59, ajukan/cek kasbon di Absensi, dan pantau slip gaji pribadi Anda.',
      targetKey: 'gaji',
    },
  ],
};

const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: 'pengaturan-awal',
    title: 'Pengaturan Awal, Bank, QRIS, Thermal & Ruang Kerja',
    summary:
      'Siapkan identitas ISP, rekening transfer, QRIS, printer thermal Bluetooth, backup data, dan akses berbagi tim.',
    roles: ['Admin'],
    targetKey: 'pengaturan',
    targetLabel: 'Buka Pengaturan',
    icon: Settings,
    steps: [
      {
        title: 'Isi Profil ISP & Tautan Invoice',
        detail:
          'Buka menu Pengaturan, lalu lengkapi Nama ISP, Alamat ISP, dan Kontak WA CS. Kosongkan URL Dasar Invoice agar sistem memakai tautan singkat otomatis (/n/xxxxxxxxxx) pada nota online.',
      },
      {
        title: 'Tambahkan Rekening Bank & Gambar QRIS',
        detail:
          'Masukkan daftar bank penerima (Bank, No. Rekening, Atas Nama) dan unggah gambar QRIS. Gunakan kotak centang Aktifkan Tampilan QRIS (Enable / Disable) untuk memunculkan atau menyembunyikan QRIS di Nota Online dan menu Pembayaran.',
      },
      {
        title: 'Hubungkan Printer Thermal & Bluetooth',
        detail:
          'Pilih metode cetak (Bluetooth ESC/POS atau Browser / USB) dan lebar kertas (58mm atau 80mm). Klik Cari Bluetooth di Lokasi atau Deteksi Ulang, uji dengan Tes Print Thermal, lalu klik Simpan Pengaturan Thermal.',
      },
      {
        title: 'Kelola Sinkron Email, Sandi Masuk Berbagi, Backup & Reset',
        detail:
          'Pada bagian Sinkron Akun Google, Admin pemilik ruang kerja dapat melihat sandi berbagi yang terpasang, menggantinya lewat menu Ganti Sandi Masuk Berbagi, atau memberi akses ke email Google tim lain. Gunakan Backup & Restore untuk ekspor/impor file Excel (.xlsx/.xls/.csv/.json), atau Buka Menu Reset jika ingin mengosongkan data.',
      },
    ],
    tips: [
      'Kasir dan Teknisi tetap dapat membuka menu Pengaturan secara terbatas untuk mengganti tema tampilan, mengatur Asisten Suara AI, menghubungkan printer Bluetooth, atau berpindah ruang kerja menggunakan Sandi Masuk Berbagi.',
      'Simpan file Backup Excel secara berkala sebelum melakukan impor data massal atau reset aplikasi.',
    ],
  },
  {
    id: 'pengaturan-staf',
    title: 'Pengaturan Tampilan, Suara AI, Printer & Ruang Kerja',
    summary:
      'Sesuaikan tema pencahayaan, asisten suara AI, koneksi printer Bluetooth, dan akses ruang kerja bersama.',
    roles: ['Kasir', 'Teknisi'],
    targetKey: 'pengaturan',
    targetLabel: 'Buka Pengaturan',
    icon: Settings,
    steps: [
      {
        title: 'Pilih Mode Tampilan Pencahayaan',
        detail:
          'Di menu Pengaturan atau bilah bawah sidebar, pilih tema Gelap, Cerah, atau Liquid Glass sesuai kenyamanan mata saat bertugas di kantor maupun di lapangan.',
      },
      {
        title: 'Atur Asisten Suara AI',
        detail:
          'Pilih mesin suara Gemini AI TTS atau Suara Browser (id-ID) yang dapat langsung dipakai tanpa API key, lalu klik Tes Suara untuk memastikan volume dan audio perangkat berjalan normal.',
      },
      {
        title: 'Hubungkan Printer Thermal & Ruang Kerja Bersama',
        detail:
          'Jika bertugas mencetak struk, pilih ukuran kertas (58mm/80mm) dan klik Cari Bluetooth di Lokasi untuk menyambungkan printer. Bila perlu berpindah ke database ISP lain yang dibagikan Admin, pilih ruang kerja di bagian Sinkron Akun Google dan masukkan Sandi Masuk Berbagi.',
      },
    ],
    tips: [
      'Pengaturan sensitif seperti Profil ISP, Rekening Bank, QRIS, Backup/Restore, dan Reset Aplikasi hanya tersedia untuk akun Admin.',
    ],
  },
  {
    id: 'pelanggan-admin',
    title: 'Mengelola Data, Impor Excel & Status Pelanggan',
    summary:
      'Tambah atau impor data pelanggan, atur jatuh tempo, kelola status layanan, serta bagikan rute Google Maps ke teknisi.',
    roles: ['Admin'],
    targetKey: 'pelanggan',
    targetLabel: 'Buka Pelanggan',
    icon: Users,
    steps: [
      {
        title: 'Tambah Satuan, Tanggal Pemasangan atau Impor Excel/CSV',
        detail:
          'Masuk ke menu Pelanggan lalu klik Tambah Pelanggan untuk input manual (Nama, No. WA otomatis dinormalisasi ke 628xxx, Alamat lengkap, Paket Internet, Harga, Tanggal Pemasangan, dan Tanggal Jatuh Tempo), atau gunakan Template Excel dan Impor Excel/CSV untuk input massal. Tanggal Pemasangan memastikan bulan sebelum pemasangan tidak terbaca belum bayar atau Isolir.',
      },
      {
        title: 'Simpan Titik Lokasi / Link Google Maps',
        detail:
          'Tempel tautan Google Maps (termasuk link pendek maps.app.goo.gl) atau isi koordinat Lat/Lng pelanggan agar fitur Lihat Peta & Rute dan Bagikan Lokasi WA (/l/...) siap dipakai oleh teknisi di lapangan.',
      },
      {
        title: 'Pantau Isolir Otomatis & Ubah Status Manual',
        detail:
          'Pelanggan Aktif yang melewati tanggal jatuh tempo dan belum membayar tanpa Janji Bayar aktif akan otomatis berubah menjadi Isolir (mulai bulan pemasangannya), lalu otomatis kembali Aktif setelah pelunasan dicatat. Admin juga dapat mengubah status langsung (Aktif, Isolir, Nonaktif) atau mengedit/menghapus data.',
      },
    ],
    tips: [
      'Pastikan kolom Alamat diisi jelas (RT/RW/Dusun/Patokan) karena pencarian di menu Pelanggan, Tagihan WA, dan Pembayaran mendukung pencarian berdasarkan alamat.',
      'Isi Tanggal Pemasangan dengan benar agar pelanggan baru tidak muncul sebagai tagihan belum lunas/isolir pada bulan sebelum tanggal pemasangan.',
    ],
  },
  {
    id: 'pelanggan-teknisi',
    title: 'Melihat Data Pelanggan, Peta Rute & Bagikan Lokasi',
    summary:
      'Cari data pelanggan di lapangan, cek status Aktif atau Isolir, buka navigasi Google Maps, dan bagikan rute via WhatsApp.',
    roles: ['Teknisi'],
    targetKey: 'pelanggan',
    targetLabel: 'Buka Pelanggan',
    icon: Users,
    steps: [
      {
        title: 'Filter Status & Cari Alamat Pelanggan',
        detail:
          'Buka menu Pelanggan lalu gunakan tab Semua, Aktif, Isolir, atau Nonaktif. Ketik ID pelanggan, nama, nomor WA, atau nama jalan/dusun di kolom pencarian untuk menemukan rumah pelanggan dengan cepat.',
      },
      {
        title: 'Buka Peta & Rute Navigasi Rumah Pelanggan',
        detail:
          'Pada kolom Aksi di sisi kanan baris pelanggan, klik ikon pin peta biru (Lihat Peta & Rute Pelanggan) untuk melihat titik koordinat dan membuka rute langsung menuju lokasi pelanggan di Google Maps.',
      },
      {
        title: 'Bagikan Lokasi & Rute via WhatsApp',
        detail:
          'Klik ikon WhatsApp hijau (Bagikan Lokasi & Rute via WhatsApp) untuk mengirim tautan lokasi publik (/l/...) kepada rekan tim atau keperluan koordinasi lapangan.',
      },
    ],
    tips: [
      'Sesuai hak akses role Teknisi, menu Pelanggan hanya menyediakan aksi Lihat Peta & Bagikan Lokasi WA. Teknisi tidak dapat menambah, mengedit, menghapus data, ataupun mengubah status layanan pelanggan.',
      'Jika menemukan status pelanggan belum berubah atau alamat/titik koordinat perlu diperbarui, laporkan ke Admin untuk diperbaiki.',
    ],
  },
  {
    id: 'tagihan-wa',
    title: 'Menagih Bulanan, Janji Bayar & Kirim WhatsApp 1-Klik',
    summary:
      'Cek tagihan jatuh tempo maupun tunggakan multi-bulan, catat janji bayar, dan kirim pesan WhatsApp berisi link invoice online.',
    roles: ['Admin', 'Kasir'],
    targetKey: 'tagihan',
    targetLabel: 'Buka Tagihan WA',
    icon: MessageCircle,
    steps: [
      {
        title: 'Pilih Periode Bulan & Hitung Tunggakan',
        detail:
          'Pilih bulan tagihan di bagian atas halaman. Jika pelanggan menunggak lebih dari satu bulan, gunakan pilihan rentang bulan atau tombol periode tunggakan per pelanggan agar total tagihan yang dikirim ikut mengakumulasi bulan yang belum dibayar.',
      },
      {
        title: 'Filter Tab & Cari Pelanggan',
        detail:
          'Gunakan tab Semua, Belum Lunas, Janji Bayar, atau Lunas serta kolom pencarian (nama, alamat, ID pelanggan, atau nomor WA) untuk menyaring daftar penagihan.',
      },
      {
        title: 'Kirim Tagih WA atau Kirim Bukti WA',
        detail:
          'Klik tombol Tagih WA pada pelanggan belum bayar untuk membuka WhatsApp dengan isi pesan dan tautan invoice publik (/n/...). Untuk pelanggan yang sudah lunas, tombol otomatis berubah menjadi Kirim Bukti WA.',
      },
      {
        title: 'Catat Janji Bayar & Tinjau Template WA',
        detail:
          'Bila pelanggan meminta kelonggaran tanggal bayar, klik ikon Catat / Ubah Janji Bayar agar statusnya tidak otomatis terisolir selama tanggal janji masih berlaku. Pada tab Template WA, Admin dapat menyunting dan menyimpan format pesan, sedangkan Kasir dapat melihat pratinjau format pesan yang berlaku.',
      },
    ],
    tips: [
      'Gunakan tombol pratinjau invoice online di baris pelanggan sebelum mengirim pesan WA untuk memastikan rincian tagihan dan masa aktif sudah tepat.',
    ],
  },
  {
    id: 'input-pembayaran',
    title: 'Mencatat Pembayaran & Cetak Struk Thermal',
    summary:
      'Proses pelunasan tagihan satu atau beberapa bulan sekaligus, tampilkan QRIS loket, lalu cetak struk atau kirim bukti WA.',
    roles: ['Admin', 'Kasir'],
    targetKey: 'pembayaran',
    targetLabel: 'Buka Pembayaran',
    icon: CreditCard,
    steps: [
      {
        title: 'Pilih Pelanggan pada Panel Input Pembayaran',
        detail:
          'Masuk ke menu Pembayaran, lalu cari pelanggan berdasarkan nama, ID (misal PLG-001), atau alamat pada kolom pencarian di form Input Pembayaran Baru.',
      },
      {
        title: 'Pilih Bulan Tagihan & Metode Pembayaran',
        detail:
          'Centang satu atau beberapa bulan tagihan yang dilunasi, pilih metode Tunai, Transfer (pilih rekening bank tujuan), atau QRIS. Jika pelanggan ingin scan QRIS di tempat, buka tampilan Scan QRIS Pembayaran.',
      },
      {
        title: 'Simpan, Cetak Struk & Kirim Bukti WA',
        detail:
          'Klik Simpan Pembayaran untuk menerbitkan kode transaksi TRX resmi. Setelah tersimpan, cetak struk lewat printer thermal Bluetooth/Browser, putar konfirmasi suara AI, atau kirim bukti bayar via WhatsApp. Pelanggan berstatus Isolir otomatis aktif kembali setelah lunas.',
      },
    ],
    tips: [
      'Pelanggan baru hanya dimunculkan pada daftar tagihan mulai bulan pemasangannya, sehingga bulan sebelum pemasangan tidak tercatat sebagai belum bayar.',
      'Penghapusan riwayat transaksi yang sudah tersimpan hanya dapat dilakukan oleh Admin; jika Kasir keliru menginput data, segera hubungi Admin untuk penghapusan transaksi.',
    ],
  },
  {
    id: 'dashboard-pantau',
    title: 'Memantau Dashboard, Arus Kas & Jatuh Tempo',
    summary:
      'Pantau ringkasan pelanggan aktif/isolir, pemasukan periode, tunggakan, laba bersih, grafik 6 bulan, dan ringkasan suara AI.',
    roles: ['Admin', 'Kasir', 'Teknisi'],
    targetKey: 'dashboard',
    targetLabel: 'Buka Dashboard',
    icon: LayoutDashboard,
    steps: [
      {
        title: 'Pilih Bulan Pantauan & Cek Kartu Ringkasan',
        detail:
          'Ubah filter bulan di kanan atas Dashboard untuk meninjau Total Pelanggan (Aktif, Isolir, Nonaktif), Pemasukan Periode (gabungan tagihan lunas & uang masuk tambahan), Total Tunggakan, serta Laba / Hasil Bersih.',
      },
      {
        title: 'Pantau Daftar Jatuh Tempo & Menunggak',
        detail:
          'Di panel Jatuh Tempo & Menunggak, lihat daftar pelanggan yang belum melunasi tagihan beserta jumlah bulan dan status Isolir/Janji Bayar. Klik ikon invoice publik untuk melihat nota online; khusus Admin dan Kasir juga tersedia tombol cepat Bayar dan kirim WA.',
      },
      {
        title: 'Putar Ringkasan Suara AI & Grafik 6 Bulan',
        detail:
          'Klik tombol Dengarkan Ringkasan Suara AI di kanan atas untuk mendengarkan laporan singkat operasional secara audio, serta pantau grafik Arus Kas 6 Bulan Terakhir di bagian kiri.',
      },
    ],
    tips: [
      'Untuk tagihan bulan berjalan, daftar jatuh tempo bulan aktif mulai ditampilkan setelah melewati tanggal 10 sesuai aturan tampilan Dashboard.',
    ],
  },
  {
    id: 'absensi-petugas',
    title: 'Absensi Foto Kamera, GPS, Auto-Off 23:59 & Pengingat AI',
    summary:
      'Catat kehadiran masuk dan pulang dengan foto kamera serta lokasi GPS agar memenuhi syarat kerja dan penggajian harian.',
    roles: ['Admin', 'Kasir', 'Teknisi'],
    targetKey: 'absensi',
    targetLabel: 'Buka Absensi',
    icon: Camera,
    steps: [
      {
        title: 'Aktifkan Izin Kamera & Lokasi GPS Browser',
        detail:
          'Saat membuka tab Absen Hari Ini di menu Absensi, izinkan akses kamera dan GPS akurasi tinggi pada perangkat agar sistem memotret bukti kehadiran sekaligus mengukur jarak dari titik lokasi yang ditentukan Admin.',
      },
      {
        title: 'Pilih Status & Lakukan Absen Masuk / Pulang',
        detail:
          'Pilih pilihan kehadiran: Masuk Kerja, Tugas Luar, Izin, atau Sakit, tambahkan catatan bila perlu, lalu klik Absen Masuk saat mulai shift dan Absen Pulang setelah selesai bekerja.',
      },
      {
        title: 'Auto-Off Pukul 23:59 & Notifikasi AI Pengingat Pulang',
        detail:
          'Jika petugas lupa melakukan absen pulang setelah jam kerja berakhir, aplikasi memunculkan pengingat notifikasi dan suara AI sebelum jam pulang (sesuai durasi yang diatur Admin), dan sistem otomatis mencatat Auto-Off pada pukul 23:59 bila belum diabsen pulang.',
      },
      {
        title: 'Riwayat Kehadiran & Pengaturan Lokasi (Admin)',
        detail:
          'Kasir dan Teknisi dapat melihat catatan kehadirannya di tab Riwayat Saya. Khusus Admin memiliki tab Riwayat & Rekap seluruh tim (termasuk edit/hapus data) serta tab Lokasi & Jam Kerja untuk mengatur koordinat kantor, radius toleransi, jam masuk/pulang, dan pengingat AI.',
      },
    ],
    tips: [
      'Agar absensi dihitung memenuhi syarat perhitungan gaji harian, pastikan Anda melakukan Absen Masuk dan berada pada lokasi yang sesuai ketentuan Admin.',
    ],
  },
  {
    id: 'kasbon-karyawan',
    title: 'Kasbon Karyawan, Batas Maksimal & Sinkron Keuangan',
    summary:
      'Semua role bisa mencatat/mengajukan kasbon, Admin mengatur batas maksimal, dan nominal otomatis tersinkron ke Keuangan serta slip gaji.',
    roles: ['Admin', 'Kasir', 'Teknisi'],
    targetKey: 'absensi',
    targetLabel: 'Buka Absensi (Kasbon)',
    icon: Banknote,
    steps: [
      {
        title: 'Ajukan atau Catat Kasbon di Tab Kasbon',
        detail:
          'Buka menu Absensi lalu pilih tab Kasbon. Semua role (Admin, Kasir, Teknisi) dapat mengisi tanggal, nominal, dan keperluan kasbon. Khusus Admin dapat memilih karyawan mana pun, sedangkan Kasir/Teknisi mencatat untuk akunnya sendiri.',
      },
      {
        title: 'Atur Batas Maksimal Kasbon (Khusus Admin)',
        detail:
          'Admin dapat menetapkan batas maksimal total kasbon aktif per karyawan (jumlah sisa kasbon yang belum lunas). Isi 0 jika tidak ingin membatasi nominal kasbon.',
      },
      {
        title: 'Otomatis Tercatat di Keuangan / Laporan',
        detail:
          'Setiap kasbon yang disimpan otomatis tercatat di Keuangan / Laporan sebagai Uang Keluar (kategori Kasbon Karyawan) lengkap dengan nama karyawan dan kode ID kasbon (EXP). Menghapus kasbon berstatus Belum Dipotong otomatis ikut menghapus catatan Uang Keluar terkait.',
      },
      {
        title: 'Pantau Status Belum Dipotong, Dicicil & Sudah Dipotong',
        detail:
          'Status kasbon otomatis berubah menjadi Dicicil bila dipotong sebagian pada slip gaji (sisa otomatis tampil dan lanjut ke slip berikutnya), atau Sudah Dipotong bila sudah lunas seluruhnya.',
      },
    ],
    tips: [
      'Hanya kasbon berstatus Belum Dipotong (belum pernah dicicil) yang dapat dihapus langsung dari tab Kasbon.',
      'Nominal sisa kuota kasbon selalu dihitung dari sisa saldo kasbon aktif yang belum terpotong gaji.',
    ],
  },
  {
    id: 'gaji-admin',
    title: 'Tarif Gaji, Cicilan Kasbon Otomatis & Nota Online',
    summary:
      'Tetapkan tarif harian per karyawan, hitung absensi valid, ubah nominal cicilan kasbon, dan terbitkan slip gaji tersinkron Keuangan.',
    roles: ['Admin'],
    targetKey: 'gaji',
    targetLabel: 'Buka Menu Gaji',
    icon: Banknote,
    steps: [
      {
        title: 'Atur Tarif Harian Petugas (Khusus Admin)',
        detail:
          'Buka tab Tarif Harian Petugas pada menu Gaji untuk mengisi nominal gaji harian dan nomor WhatsApp penerima masing-masing karyawan/petugas, lalu simpan perubahan tarif.',
      },
      {
        title: 'Pilih Karyawan & Rentang Periode Gaji',
        detail:
          'Di tab Hitung & Bayar Gaji, pilih petugas serta tanggal mulai–selesai periode. Sistem otomatis menyaring tanggal absensi yang memenuhi syarat (absen masuk valid dan lokasi sesuai ketentuan Admin) serta belum pernah dibayarkan sebelumnya.',
      },
      {
        title: 'Atur Potongan atau Ubah Nominal Cicilan Kasbon',
        detail:
          'Seluruh kasbon aktif (Belum Dipotong maupun sisa Dicicil) tampil otomatis di bagian Potongan / Cicilan Kasbon. Admin dapat mencentang/melepas atau mengubah nominal pada kolom Potong Cicilan (Rp). Bila nominal cicilan lebih kecil dari sisa kasbon, status berubah menjadi Dicicil dan sisanya otomatis muncul di slip gaji berikutnya.',
      },
      {
        title: 'Klik Bayar Gaji, Nota Online & Sinkronisasi Keuangan',
        detail:
          'Saat gaji dibayarkan dengan potongan kasbon, sistem otomatis mencatat Uang Keluar (Gaji & Operasional sebesar gaji sebelum potongan kasbon) sekaligus Uang Masuk (Pengembalian Kasbon) agar arus kas bersih tetap akurat tanpa terhitung ganda. Nota Pembayaran Gaji Online (/g/...) siap dicetak atau dikirim via WhatsApp.',
      },
    ],
    tips: [
      'Tanggal absensi yang sudah dibayarkan otomatis ditandai lunas sehingga tidak akan terhitung ganda pada pembayaran gaji periode berikutnya.',
      'Jika slip gaji dihapus, saldo cicilan kasbon otomatis dikembalikan dan catatan Uang Masuk Pengembalian Kasbon terkait ikut terhapus.',
    ],
  },
  {
    id: 'gaji-staf',
    title: 'Melihat & Mengunduh Slip Gaji Saya',
    summary:
      'Pantau riwayat pembayaran gaji pribadi, jumlah hari kerja yang memenuhi syarat, potongan/cicilan kasbon, dan nota online.',
    roles: ['Kasir', 'Teknisi'],
    targetKey: 'gaji',
    targetLabel: 'Buka Slip Gaji Saya',
    icon: Banknote,
    steps: [
      {
        title: 'Buka Menu Gaji (Slip Gaji Saya)',
        detail:
          'Masuk ke menu Gaji untuk melihat daftar seluruh slip gaji yang sudah dibayarkan Admin khusus untuk akun Anda. Demi privasi, sistem hanya menampilkan slip milik Anda dan tidak mengizinkan melihat slip gaji petugas lain.',
      },
      {
        title: 'Periksa Rincian Hari Memenuhi Syarat & Potongan Kasbon',
        detail:
          'Pada setiap baris atau kartu riwayat slip gaji, cek periode tanggal kerja, jumlah hari absensi yang memenuhi syarat, tarif harian yang diterapkan, bonus, potongan/cicilan kasbon bila ada, serta total nominal bersih yang diterima.',
      },
      {
        title: 'Buka atau Cetak Nota Pembayaran Gaji Online',
        detail:
          'Klik tombol Lihat Nota / Slip Online untuk membuka tampilan nota pembayaran resmi (/g/...) atau mencetak bukti slip gaji pribadi Anda.',
      },
    ],
    tips: [
      'Jika ada hari kerja yang tidak masuk hitungan gaji, periksa status lokasi dan jam masuk Anda pada tab Riwayat Saya di menu Absensi.',
      'Sisa kasbon yang masih dicicil dapat dipantau kapan saja di menu Absensi → tab Kasbon.',
    ],
  },
  {
    id: 'kelola-petugas',
    title: 'Mengatur Username & Hak Akses Petugas',
    summary:
      'Buat akun login terpisah untuk Admin, Kasir, dan Teknisi sesuai pembagian tugas operasional ISP.',
    roles: ['Admin'],
    targetKey: 'petugas',
    targetLabel: 'Buka Username Petugas',
    icon: UserCog,
    steps: [
      {
        title: 'Buat Akun Username Petugas Baru',
        detail:
          'Buka menu Username Petugas, isi Username (minimal 3 karakter huruf/angka), Nama Lengkap, Password (minimal 6 karakter), lalu pilih Role: Admin, Kasir, atau Teknisi.',
      },
      {
        title: 'Pahami Batasan Hak Akses Masing-Masing Role',
        detail:
          'Admin memiliki akses penuh termasuk Keuangan, Laporan, Username Petugas, Pengaturan ISP, tarif/pembayaran Gaji, dan ubah/hapus pelanggan. Kasir fokus pada Pembayaran, Tagihan WA, Absensi, dan melihat slip gajinya sendiri. Teknisi fokus pada Pelanggan (lihat peta & bagikan lokasi WA tanpa edit/hapus/ubah status), Absensi, dan melihat slip gajinya sendiri.',
      },
      {
        title: 'Edit Nama Lengkap, Lihat/Ganti Sandi, atau Hapus Akun',
        detail:
          'Admin dapat mengedit Nama Lengkap petugas langsung pada daftar akun, menggunakan tombol lihat sandi atau Ganti Sandi bila petugas lupa kata sandi, dan menghapus akun jika petugas sudah tidak aktif bertugas.',
      },
    ],
    tips: [
      'Petugas cukup login menggunakan Username & Password tersebut setelah perangkat terhubung ke ruang kerja ISP via akun Google.',
    ],
  },
  {
    id: 'keuangan-kelola',
    title: 'Mencatat Uang Masuk, Uang Keluar & Mutasi Kas',
    summary:
      'Kelola pemasukan tambahan, pengeluaran operasional, pembayaran gaji otomatis, dan buku mutasi kas ISP.',
    roles: ['Admin'],
    targetKey: 'keuangan',
    targetLabel: 'Buka Keuangan',
    icon: Wallet,
    steps: [
      {
        title: 'Catat Uang Masuk & Uang Keluar beserta Bank Tujuan',
        detail:
          'Buka menu Keuangan, pilih tab Uang Masuk (biaya pasang baru PSB, penjualan perangkat, tambah modal, atau Pengembalian Kasbon) atau Uang Keluar (sewa upstream, kabel, listrik, gaji, atau Kasbon Karyawan). Pilih tombol metode penerimaan (Tunai, Transfer Bank beserta dropdown Pilih Rekening Bank Tujuan, atau QRIS), isi nominal, lalu simpan ke Buku Kas.',
      },
      {
        title: 'Pantau Ringkasan Saldo & Buku Kas Kronologis',
        detail:
          'Pilih periode bulan di bagian atas untuk melihat total Pemasukan Tagihan, Uang Masuk Tambahan, Total Uang Keluar, dan Saldo Kas Bersih. Gunakan filter Semua, Kas Masuk, atau Uang Keluar serta kolom pencarian untuk meninjau mutasi termasuk keterangan rekening bank dan referensi kasbon/slip gaji.',
      },
      {
        title: 'Ekspor Laporan Keuangan ke Excel',
        detail:
          'Gunakan tombol ekspor pada halaman Keuangan jika membutuhkan arsip buku kas bulanan dalam format Excel untuk pembukuan internal ISP.',
      },
    ],
    tips: [
      'Kasbon baru otomatis tercatat sebagai Uang Keluar (Kasbon Karyawan), sedangkan potongan/cicilan kasbon saat penggajian otomatis menambah Uang Masuk (Pengembalian Kasbon) bersama pencatatan gaji (Gaji & Operasional) sehingga saldo bersih tetap tepat tanpa terhitung ganda.',
    ],
  },
  {
    id: 'laporan-detail',
    title: 'Audit Setoran Kasir & Rincian Rekening di Laporan',
    summary:
      'Cocokkan uang tunai yang dibawa petugas dengan mutasi transfer bank serta transaksi QRIS per bulan.',
    roles: ['Admin'],
    targetKey: 'laporan',
    targetLabel: 'Buka Laporan',
    icon: BarChart3,
    steps: [
      {
        title: 'Buka Menu Laporan & Pilih Bulan Audit',
        detail:
          'Masuk ke menu Laporan lalu tentukan bulan yang ingin diperiksa pada pemilih periode di bagian atas halaman.',
      },
      {
        title: 'Periksa Rekap Setoran per Petugas',
        detail:
          'Tinjau jumlah transaksi dan nominal yang diterima masing-masing petugas (Tunai, Transfer, QRIS) untuk mencocokkan uang tunai fisik saat serah terima setoran kasir.',
      },
      {
        title: 'Cocokkan Rincian per Metode & Rekening Bank',
        detail:
          'Bandingkan total Transfer per rekening bank serta QRIS dengan mutasi rekening bank ISP Anda sebelum melakukan tutup buku bulanan.',
      },
    ],
    tips: [
      'Bila ditemukan salah input nominal atau metode bayar oleh petugas, Admin dapat mengecek dan menghapus transaksi keliru di menu Pembayaran lalu menginput ulang.',
    ],
  },
];

export const PanduanView: React.FC<PanduanViewProps> = ({
  userRole,
  ispNama,
  allowedNavKeys,
  onNavigate,
}) => {
  const isAdmin = userRole === 'Admin';
  const [roleFilter, setRoleFilter] = useState<'ALL' | UserRole>(isAdmin ? 'ALL' : userRole);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');
  const [showAll, setShowAll] = useState(false);

  // Enforce strict role scoping for non-Admin users whenever role changes
  useEffect(() => {
    setRoleFilter(isAdmin ? 'ALL' : userRole);
  }, [isAdmin, userRole]);

  const roleAccessibleSections = useMemo(() => {
    if (isAdmin) return GUIDE_SECTIONS;
    return GUIDE_SECTIONS.filter((sec) => sec.roles.includes(userRole));
  }, [isAdmin, userRole]);

  const filteredSections = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roleAccessibleSections.filter((sec) => {
      if (isAdmin && roleFilter !== 'ALL' && !sec.roles.includes(roleFilter)) {
        return false;
      }
      if (!q) return true;
      const inTitle = sec.title.toLowerCase().includes(q) || sec.summary.toLowerCase().includes(q);
      const inSteps = sec.steps.some(
        (st) => st.title.toLowerCase().includes(q) || st.detail.toLowerCase().includes(q)
      );
      const inTips = sec.tips.some((t) => t.toLowerCase().includes(q));
      return inTitle || inSteps || inTips;
    });
  }, [roleAccessibleSections, isAdmin, roleFilter, search]);

  const activeSection = useMemo(() => {
    if (filteredSections.length === 0) return null;
    return filteredSections.find((s) => s.id === selectedId) || filteredSections[0];
  }, [filteredSections, selectedId]);

  const displayedSections = useMemo(() => {
    if (showAll || search.trim().length > 0) return filteredSections;
    return activeSection ? [activeSection] : [];
  }, [showAll, search, filteredSections, activeSection]);

  const workflowRole: UserRole =
    isAdmin && roleFilter !== 'ALL' ? roleFilter : userRole;
  const activeWorkflow = WORKFLOW_BY_ROLE[workflowRole];

  const canOpenTarget = (key: PanduanTargetKey) => allowedNavKeys.includes(key);

  const getOrderLabel = (idx: number) => String(idx + 1).padStart(2, '0');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-balance">
            {isAdmin ? 'Panduan Lengkap Penggunaan Aplikasi' : `Panduan Aplikasi Role ${userRole}`}
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            {isAdmin
              ? `Panduan lengkap seluruh fitur ${ispNama || 'Bilink.net Pro'} (Admin, Kasir & Teknisi)`
              : `Panduan operasional khusus ${userRole} · ${ispNama || 'Bilink.net Pro'}`}{' '}
            · {filteredSections.length} topik panduan
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="px-3 py-2 rounded-lg border app-surface text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showAll ? 'Tampilan Per Topik' : 'Tampilkan Semua Topik'}
          </button>
        </div>
      </div>

      {/* Quick 4-step workflow tailored to the active/selected role */}
      <section className="app-surface border rounded-xl p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-bold">
              {isAdmin && roleFilter === 'ALL'
                ? 'Alur Kerja Utama Aplikasi'
                : `Alur Kerja Harian ${workflowRole}`}
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              {workflowRole === 'Teknisi'
                ? 'Urutan tugas lapangan teknisi dari absen masuk, cek rute pelanggan, hingga slip gaji.'
                : workflowRole === 'Kasir'
                ? 'Urutan tugas kasir dari absen masuk, penagihan WhatsApp, hingga cetak struk dan absen pulang.'
                : 'Urutan singkat dari persiapan awal, kelola pelanggan, penagihan, hingga keuangan dan gaji.'}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {activeWorkflow.map((item) => {
            const accessible = canOpenTarget(item.targetKey);
            return (
              <div
                key={item.step}
                className="pt-3 border-t border-[var(--border-hairline)] flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] font-mono tabular-nums">
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      {item.step}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-sans font-semibold text-[var(--text-primary)]">
                      {item.title}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] mt-1.5 leading-relaxed">
                    {item.desc}
                  </p>
                </div>
                {accessible && (
                  <button
                    type="button"
                    onClick={() => onNavigate(item.targetKey)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline w-fit mt-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Buka menu <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Filter & Search bar (role filter shown ONLY to Admin) */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        {isAdmin ? (
          <div className="flex items-center gap-1 p-1 rounded-lg border app-surface-muted overflow-x-auto">
            {(['ALL', 'Admin', 'Kasir', 'Teknisi'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRoleFilter(r)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  roleFilter === r
                    ? 'bg-emerald-600 text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {r === 'ALL' ? 'Semua Role (Lengkap)' : `Role ${r}`}
              </button>
            ))}
          </div>
        ) : (
          <div className="text-xs font-medium text-[var(--text-secondary)]">
            Menampilkan panduan khusus menu <span className="font-bold text-[var(--text-primary)]">{userRole}</span>
          </div>
        )}

        <div className="relative w-full md:w-80">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              userRole === 'Teknisi'
                ? 'Cari langkah (contoh: peta, absensi, kasbon, slip gaji)...'
                : 'Cari langkah (contoh: kasbon, cicilan, WA, gaji, bank)...'
            }
            className="w-full pl-8 pr-3 py-2 rounded-lg border app-surface text-xs"
          />
        </div>
      </div>

      {/* Main Content: Topic Index + Step-by-Step Details */}
      {filteredSections.length === 0 ? (
        <div className="app-surface border rounded-xl p-8 text-center">
          <BookOpen className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2" />
          <h3 className="text-sm font-bold">Panduan tidak ditemukan</h3>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            {isAdmin
              ? 'Coba kata kunci lain atau ubah filter role ke Semua Role (Lengkap).'
              : `Coba kata kunci lain yang sesuai dengan menu role ${userRole}.`}
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              if (isAdmin) setRoleFilter('ALL');
            }}
            className="mt-4 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium transition-colors cursor-pointer"
          >
            Reset Pencarian
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Topic Index */}
          <aside className="lg:col-span-4 app-surface border rounded-xl overflow-hidden lg:sticky lg:top-20">
            <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between">
              <span className="text-xs font-bold">Daftar Topik</span>
              <span className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                {filteredSections.length} topik
              </span>
            </div>
            <nav className="divide-y divide-[var(--border-hairline)]">
              {filteredSections.map((sec, idx) => {
                const Icon = sec.icon;
                const orderLabel = getOrderLabel(idx);
                const isSelected = !showAll && !search.trim() && activeSection?.id === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(sec.id);
                      setShowAll(false);
                    }}
                    className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-300'
                        : 'hover:bg-[var(--bg-surface-muted)]/60 text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon className="w-4 h-4 mt-0.5 shrink-0 text-[var(--text-muted)]" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                        <span>{orderLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans truncate">
                          {isAdmin ? sec.roles.join(', ') : userRole}
                        </span>
                      </div>
                      <div className="text-xs font-semibold mt-0.5 leading-snug">{sec.title}</div>
                    </div>
                  </button>
                );
              })}
            </nav>
          </aside>

          {/* Step-by-Step Detail */}
          <div className="lg:col-span-8 space-y-5">
            {displayedSections.map((sec) => {
              const Icon = sec.icon;
              const accessible = canOpenTarget(sec.targetKey);
              const idxInList = filteredSections.findIndex((s) => s.id === sec.id);
              const orderLabel = getOrderLabel(idxInList >= 0 ? idxInList : 0);
              return (
                <article
                  key={sec.id}
                  className="app-surface border rounded-xl p-5 sm:p-6 space-y-5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                        <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                          Bagian {orderLabel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Akses: {isAdmin ? sec.roles.join(' / ') : userRole}</span>
                      </div>
                      <h3 className="text-base sm:text-lg font-bold flex items-center gap-2 text-balance">
                        <Icon className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>{sec.title}</span>
                      </h3>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {sec.summary}
                      </p>
                    </div>

                    {accessible && (
                      <button
                        type="button"
                        onClick={() => onNavigate(sec.targetKey)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 self-start cursor-pointer"
                      >
                        <span>{sec.targetLabel}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Numbered Steps */}
                  <ol className="divide-y divide-[var(--border-hairline)]">
                    {sec.steps.map((step, idx) => (
                      <li key={step.title} className="py-3.5 first:pt-0 last:pb-0 flex items-start gap-3.5">
                        <span className="w-6 h-6 rounded-md app-surface-muted border text-xs font-mono tabular-nums font-bold flex items-center justify-center shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                            {step.title}
                          </h4>
                          <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] mt-1 leading-relaxed">
                            {step.detail}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>

                  {/* Practical Notes */}
                  {sec.tips.length > 0 && (
                    <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2">
                      <div className="text-xs font-bold text-[var(--text-primary)]">
                        Catatan Praktis
                      </div>
                      <ul className="space-y-1.5">
                        {sec.tips.map((tip) => (
                          <li
                            key={tip}
                            className="flex items-start gap-2 text-xs text-[var(--text-secondary)] leading-relaxed"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                            <span>{tip}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
