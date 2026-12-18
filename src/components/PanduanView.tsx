import React, { useMemo, useState } from 'react';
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
  order: string;
  title: string;
  summary: string;
  roles: UserRole[];
  targetKey: PanduanTargetKey;
  targetLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  steps: GuideStep[];
  tips: string[];
}

const QUICK_WORKFLOW: Array<{
  step: string;
  title: string;
  desc: string;
  targetKey: PanduanTargetKey;
}> = [
  {
    step: '01',
    title: 'Lengkapi Profil & Rekening',
    desc: 'Atur nama ISP, rekening transfer, QRIS, dan printer thermal di Pengaturan.',
    targetKey: 'pengaturan',
  },
  {
    step: '02',
    title: 'Input Data Pelanggan',
    desc: 'Tambahkan nama, alamat lengkap, nomor WA, paket, dan tanggal jatuh tempo.',
    targetKey: 'pelanggan',
  },
  {
    step: '03',
    title: 'Kirim Tagihan WhatsApp',
    desc: 'Filter pelanggan belum lunas lalu kirim tagihan 1-klik beserta link invoice.',
    targetKey: 'tagihan',
  },
  {
    step: '04',
    title: 'Catat Bayar & Cetak Struk',
    desc: 'Input pelunasan tunai/transfer/QRIS, cetak struk thermal, atau kirim bukti WA.',
    targetKey: 'pembayaran',
  },
];

const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: 'pengaturan-awal',
    order: '01',
    title: 'Pengaturan Awal, Bank, QRIS & Printer Thermal',
    summary: 'Wajib disiapkan pertama kali agar nama ISP, rekening, QRIS, dan struk cetak tampil benar.',
    roles: ['Admin'],
    targetKey: 'pengaturan',
    targetLabel: 'Buka Pengaturan',
    icon: Settings,
    steps: [
      {
        title: 'Isi Profil ISP & Tautan Invoice',
        detail:
          'Buka menu Pengaturan, lalu lengkapi Nama ISP, Alamat, dan Kontak WA. Data ini otomatis muncul di header invoice online dan struk pembayaran pelanggan.',
      },
      {
        title: 'Tambahkan Rekening Bank & Gambar QRIS',
        detail:
          'Masukkan daftar bank penerima (Nama Bank, No. Rekening, Atas Nama) dan unggah foto QRIS jika menerima pembayaran scan QR. Aktifkan opsi tampilkan QRIS lalu klik Simpan.',
      },
      {
        title: 'Hubungkan Printer Thermal Bluetooth',
        detail:
          'Pilih ukuran kertas (58mm atau 80mm), nyalakan Bluetooth laptop/HP, klik Cari & Hubungkan Printer, lalu jalankan Tes Print Thermal untuk memastikan hasil cetak rapi.',
      },
      {
        title: 'Cadangkan Data Secara Berkala',
        detail:
          'Gunakan bagian Backup & Restore Data untuk mengunduh file Excel (.xlsx) sebelum melakukan perubahan data besar.',
      },
    ],
    tips: [
      'Kasir dan Teknisi tetap dapat membuka menu Pengaturan untuk memilih tema tampilan (Terang, Gelap, atau Glass) serta mengatur suara briefing.',
      'Jika ingin tim lain mengakses database yang sama lewat akun Google berbeda, Admin dapat menambahkan email mereka pada menu Sinkron Email.',
    ],
  },
  {
    id: 'kelola-pelanggan',
    order: '02',
    title: 'Menambah & Mengelola Data Pelanggan',
    summary: 'Catat data pelanggan baru, paket internet, tanggal jatuh tempo, status layanan, dan lokasi rumah.',
    roles: ['Admin', 'Teknisi'],
    targetKey: 'pelanggan',
    targetLabel: 'Buka Pelanggan',
    icon: Users,
    steps: [
      {
        title: 'Tambah Pelanggan Baru',
        detail:
          'Masuk ke menu Pelanggan dan klik Tambah Pelanggan. Isi Nama, No. WhatsApp (format 08xx atau 628xx), Alamat lengkap (RT/RW/Dusun/Patokan), Paket Internet, Nominal Tagihan, dan Tanggal Jatuh Tempo.',
      },
      {
        title: 'Simpan Titik Lokasi / Link Maps',
        detail:
          'Tempel tautan Google Maps (termasuk link pendek maps.app.goo.gl) atau koordinat rumah pelanggan agar teknisi mudah menavigasi rute saat gangguan.',
      },
      {
        title: 'Perbarui Status Aktif, Isolir, atau Nonaktif',
        detail:
          'Pelanggan berstatus Aktif yang sudah memasuki atau melewati tanggal jatuh tempo dan belum membayar tanpa Janji Bayar aktif akan otomatis berubah menjadi Isolir tepat di tanggal tersebut, lalu otomatis kembali Aktif setelah pembayaran dicatat. Admin juga dapat mengubah status secara manual pada kolom Status atau tombol edit.',
      },
    ],
    tips: [
      'Pastikan kolom Alamat diisi cukup jelas karena di menu Tagihan WA dan Pembayaran, pencarian kini bisa menggunakan nama maupun alamat.',
      'Jika ingin menangguhkan isolir otomatis bagi pelanggan yang meminta kelonggaran waktu, catat tanggal Janji Bayar di menu Tagihan WA atau Pelanggan.',
    ],
  },
  {
    id: 'tagihan-wa',
    order: '03',
    title: 'Menagih Bulanan & Kirim WhatsApp 1-Klik',
    summary: 'Cek tagihan jatuh tempo, catat janji bayar, dan kirim pesan WhatsApp berisi link invoice online.',
    roles: ['Admin', 'Kasir'],
    targetKey: 'tagihan',
    targetLabel: 'Buka Tagihan WA',
    icon: MessageCircle,
    steps: [
      {
        title: 'Pilih Periode Bulan atau Rentang Tunggakan',
        detail:
          'Pilih bulan tagihan di kanan atas. Jika pelanggan menunggak lebih dari 1 bulan, gunakan tombol +1 Bulan Lalu atau +2 Bulan Lalu (atau ikon kalender khusus per pelanggan) agar akumulasi tunggakan ikut masuk ke nominal WA.',
      },
      {
        title: 'Cari Berdasarkan Nama, Alamat, ID, atau WA',
        detail:
          'Gunakan filter tab Semua, Belum Lunas, Janji Bayar, atau Lunas, lalu ketik nama atau alamat pelanggan pada kolom pencarian.',
      },
      {
        title: 'Kirim Tagihan WA atau Bukti Lunas',
        detail:
          'Klik Tagih WA pada pelanggan Belum Bayar untuk membuka WhatsApp dengan isi pesan dan link invoice otomatis. Jika sudah lunas, tombol berubah menjadi Kirim Bukti WA.',
      },
      {
        title: 'Catat Janji Bayar & Sesuaikan Template Pesan',
        detail:
          'Bila pelanggan mengabari akan membayar di tanggal tertentu, klik ikon kalender jam (Janji Bayar) untuk mencatat tanggal & catatan. Selama tanggal Janji Bayar masih berlaku, status layanan tidak akan terisolir otomatis (dan jika sebelumnya sudah Isolir, status otomatis kembali ke Aktif / Belum Bayar). Admin/Kasir juga bisa mengubah susunan kalimat pesan di tab Template WA.',
      },
    ],
    tips: [
      'Gunakan tombol salin pesan atau pratinjau invoice online di sisi kanan baris pelanggan sebelum mengirim pesan jika ingin memastikan isi tagihan.',
    ],
  },
  {
    id: 'input-pembayaran',
    order: '04',
    title: 'Mencatat Pembayaran & Cetak Struk',
    summary: 'Proses pelunasan tagihan satu atau beberapa bulan sekaligus, lalu cetak struk atau kirim nota.',
    roles: ['Admin', 'Kasir'],
    targetKey: 'pembayaran',
    targetLabel: 'Buka Pembayaran',
    icon: CreditCard,
    steps: [
      {
        title: 'Pilih Pelanggan yang Membayar',
        detail:
          'Di panel Input Pembayaran Baru pada menu Pembayaran, ketik nama, ID pelanggan (misal PLG-001), atau alamat pada kolom pencarian pelanggan.',
      },
      {
        title: 'Tentukan Bulan & Metode Pembayaran',
        detail:
          'Centang bulan tagihan yang dibayarkan (bisa lebih dari satu bulan untuk tunggakan), pilih metode Tunai, Transfer, atau QRIS, lalu periksa nominal bayar.',
      },
      {
        title: 'Simpan & Cetak Struk / Kirim Bukti WA',
        detail:
          'Klik Simpan Pembayaran. Transaksi langsung masuk ke daftar Lunas dengan kode TRX resmi, siap dicetak lewat printer thermal atau dikirim bukti pembayarannya ke WhatsApp pelanggan.',
      },
    ],
    tips: [
      'Jika pelanggan ingin scan QR langsung di loket, buka modal Scan QRIS Pembayaran agar QRIS ISP tampil jelas di layar.',
    ],
  },
  {
    id: 'dashboard-pantau',
    order: '05',
    title: 'Memantau Dashboard & Jatuh Tempo',
    summary: 'Pantau pemasukan periode, total tunggakan, grafik arus kas 6 bulan, dan daftar penagihan cepat.',
    roles: ['Admin', 'Kasir', 'Teknisi'],
    targetKey: 'dashboard',
    targetLabel: 'Buka Dashboard',
    icon: LayoutDashboard,
    steps: [
      {
        title: 'Pilih Bulan Pantauan',
        detail:
          'Ubah pemilih bulan di bagian atas Dashboard untuk melihat angka pelanggan aktif, status isolir, pemasukan terkumpul, dan total tunggakan periode tersebut.',
      },
      {
        title: 'Tindak Lanjut Daftar Jatuh Tempo & Menunggak',
        detail:
          'Di bagian bawah Dashboard terdapat daftar pelanggan yang belum bayar atau menunggak. Klik tombol aksi cepat untuk langsung mencatat pembayaran, kirim WA, atau membuka invoice online.',
      },
      {
        title: 'Putar Ringkasan Suara Operasional',
        detail:
          'Klik tombol Putar Ringkasan Suara di Dashboard jika ingin mendengarkan rekap pemasukan dan tunggakan periode berjalan secara audio.',
      },
    ],
    tips: [
      'Grafik Arus Kas 6 Bulan Terakhir membantu melihat tren pertumbuhan pemasukan dibandingkan pengeluaran operasional tiap bulan.',
    ],
  },
  {
    id: 'absensi-petugas',
    order: '06',
    title: 'Absensi Foto & Lokasi Petugas',
    summary: 'Catat kehadiran masuk dan pulang staf dengan kamera selfie dan titik koordinat GPS.',
    roles: ['Admin', 'Kasir', 'Teknisi'],
    targetKey: 'absensi',
    targetLabel: 'Buka Absensi',
    icon: Camera,
    steps: [
      {
        title: 'Izinkan Akses Kamera & GPS Browser',
        detail:
          'Saat membuka menu Absensi, pastikan izin kamera dan lokasi aktif agar sistem dapat memotret kehadiran dan membaca jarak dari kantor.',
      },
      {
        title: 'Lakukan Absen Masuk & Pulang',
        detail:
          'Pilih status kehadiran (Hadir, Izin, atau Sakit), isi catatan bila diperlukan, lalu klik tombol Absen Masuk di awal shift dan Absen Pulang setelah selesai bekerja.',
      },
      {
        title: 'Kelola Titik Kantor, Pengingat AI & Auto-Off 23:59',
        detail:
          'Admin dapat menetapkan koordinat kantor, radius toleransi absen, dan durasi Notifikasi AI pengingat jam pulang. Jika petugas sudah absen masuk namun lupa absen pulang hingga tengah malam, sistem otomatis mencatat Auto-Off pukul 23:59.',
      },
    ],
    tips: [
      'Gunakan koneksi internet yang stabil dan aktifkan GPS akurasi tinggi pada ponsel saat petugas absen di lapangan.',
      'Agar absensi dihitung memenuhi syarat penggajian harian, pastikan absen masuk dilakukan sesuai lokasi yang ditentukan Admin.',
    ],
  },
  {
    id: 'gaji-karyawan',
    order: '07',
    title: 'Pengaturan Tarif Gaji Harian & Slip Gaji Online',
    summary: 'Hitung gaji otomatis berdasarkan absensi yang memenuhi syarat dan terbitkan nota pembayaran gaji online.',
    roles: ['Admin', 'Kasir', 'Teknisi'],
    targetKey: 'gaji',
    targetLabel: 'Buka Menu Gaji',
    icon: Banknote,
    steps: [
      {
        title: 'Atur Tarif Gaji Harian (Khusus Admin)',
        detail:
          'Admin menentukan nominal gaji harian untuk masing-masing karyawan/petugas serta nomor WhatsApp penerima slip gaji pada tab Tarif Harian Petugas.',
      },
      {
        title: 'Hitung & Bayar Gaji Berdasarkan Absensi Valid',
        detail:
          'Pilih petugas dan rentang tanggal periode. Sistem otomatis menandai absensi yang memenuhi syarat (absen masuk valid dan lokasi sesuai ketentuan Admin) serta belum pernah dibayarkan sebelumnya.',
      },
      {
        title: 'Nota Pembayaran Gaji Online & Pencatatan Keuangan',
        detail:
          'Saat klik Bayar Gaji, slip gaji langsung tersimpan, muncul nota pembayaran online yang dapat dicetak atau dibagikan link-nya via WhatsApp, dan otomatis tercatat sebagai pengeluaran operasional di menu Keuangan.',
      },
    ],
    tips: [
      'Kasir dan Teknisi tetap dapat membuka menu Gaji untuk melihat slip gaji miliknya sendiri, namun tidak dapat membuka atau melihat slip gaji karyawan lain maupun mengubah tarif harian.',
    ],
  },
  {
    id: 'kelola-petugas',
    order: '08',
    title: 'Mengatur Username & Hak Akses Petugas',
    summary: 'Buat akun login terpisah untuk Admin, Kasir, dan Teknisi sesuai pembagian tugas.',
    roles: ['Admin'],
    targetKey: 'petugas',
    targetLabel: 'Buka Username Petugas',
    icon: UserCog,
    steps: [
      {
        title: 'Buat Akun Username Petugas',
        detail:
          'Buka menu Username Petugas, isi Username (minimal 3 huruf/angka), Nama Lengkap, Password (minimal 6 karakter), lalu pilih Role: Admin, Kasir, atau Teknisi.',
      },
      {
        title: 'Pahami Batasan Hak Akses Role',
        detail:
          'Admin memiliki akses penuh termasuk Keuangan, Laporan, Pengaturan ISP, tarif/pembayaran Gaji, serta ubah/hapus pelanggan. Kasir fokus pada Pembayaran, Tagihan WA, Absensi, dan melihat slip gajinya sendiri. Teknisi fokus pada Pelanggan (lihat peta & bagikan lokasi tanpa edit/hapus/ubah status), Absensi, dan melihat slip gajinya sendiri.',
      },
      {
        title: 'Ganti Sandi atau Hapus Akun Staf',
        detail:
          'Gunakan tombol ubah kata sandi pada daftar akun bila petugas lupa sandi, atau hapus akun jika petugas sudah tidak bertugas.',
      },
    ],
    tips: [
      'Petugas cukup login menggunakan Username & Password tersebut di halaman masuk setelah perangkat terhubung ke workspace ISP.',
    ],
  },
  {
    id: 'keuangan-laporan',
    order: '09',
    title: 'Mencatat Uang Masuk, Uang Keluar & Cek Laporan',
    summary: 'Kelola pemasukan tambahan, pengeluaran operasional, pembayaran gaji, dan mutasi kas ISP.',
    roles: ['Admin'],
    targetKey: 'keuangan',
    targetLabel: 'Buka Keuangan',
    icon: Wallet,
    steps: [
      {
        title: 'Catat Uang Masuk & Uang Keluar di Menu Keuangan',
        detail:
          'Masuk ke menu Keuangan, pilih tab Uang Masuk (misal pasang baru PSB, penjualan router/perangkat, tambah modal) atau Uang Keluar (sewa upstream, kabel, listrik, gaji), isi nominal dan metode pembayaran lalu simpan ke Buku Kas.',
      },
      {
        title: 'Pantau Buku Kas & Mutasi Keuangan',
        detail:
          'Gunakan filter Semua, Kas Masuk, atau Uang Keluar serta kolom pencarian mutasi untuk meninjau arus kas secara kronologis pada periode yang dipilih.',
      },
      {
        title: 'Periksa Rekap Setoran di Menu Laporan',
        detail:
          'Buka menu Laporan untuk melihat Rekap Setoran per Petugas (berguna saat kasir menyetor uang tunai tagihan) serta Rincian per Metode & Rekening Pembayaran.',
      },
    ],
    tips: [
      'Membiasakan input uang masuk dan uang keluar setiap hari membuat perhitungan saldo bersih di Dashboard dan Keuangan selalu akurat.',
    ],
  },
  {
    id: 'laporan-detail',
    order: '10',
    title: 'Audit Setoran Kasir & Rincian Rekening di Laporan',
    summary: 'Cocokkan uang tunai yang dibawa petugas dengan mutasi transfer bank serta QRIS.',
    roles: ['Admin'],
    targetKey: 'laporan',
    targetLabel: 'Buka Laporan',
    icon: BarChart3,
    steps: [
      {
        title: 'Buka Menu Laporan & Pilih Bulan',
        detail:
          'Pilih periode bulan yang ingin diaudit di bagian atas halaman Laporan.',
      },
      {
        title: 'Cek Rekap Setoran per Petugas',
        detail:
          'Lihat total transaksi yang diinput masing-masing petugas dan cocokkan nominal tunai yang diterima kasir dengan uang fisik saat tutup kas.',
      },
      {
        title: 'Cek Rincian per Metode & Rekening',
        detail:
          'Bandingkan total nominal Transfer per bank dan QRIS dengan mutasi rekening bank ISP Anda.',
      },
    ],
    tips: [
      'Jika ada kesalahan input pembayaran oleh kasir, Admin dapat meninjau detail transaksi di menu Pembayaran atau Buku Kas.',
    ],
  },
];

export const PanduanView: React.FC<PanduanViewProps> = ({
  userRole,
  ispNama,
  allowedNavKeys,
  onNavigate,
}) => {
  const [roleFilter, setRoleFilter] = useState<'ALL' | UserRole>('ALL');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string>(GUIDE_SECTIONS[0].id);
  const [showAll, setShowAll] = useState(false);

  const filteredSections = useMemo(() => {
    const q = search.trim().toLowerCase();
    return GUIDE_SECTIONS.filter((sec) => {
      if (roleFilter !== 'ALL' && !sec.roles.includes(roleFilter)) {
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
  }, [roleFilter, search]);

  const activeSection = useMemo(() => {
    if (filteredSections.length === 0) return null;
    return filteredSections.find((s) => s.id === selectedId) || filteredSections[0];
  }, [filteredSections, selectedId]);

  const displayedSections = useMemo(() => {
    if (showAll || search.trim().length > 0) return filteredSections;
    return activeSection ? [activeSection] : [];
  }, [showAll, search, filteredSections, activeSection]);

  const canOpenTarget = (key: PanduanTargetKey) => allowedNavKeys.includes(key);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-balance">
            Panduan Penggunaan Aplikasi
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Langkah operasional {ispNama || 'Bilink.net Pro'} · Role aktif: {userRole} ·{' '}
            {filteredSections.length} topik panduan
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="px-3 py-2 rounded-lg border app-surface text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] transition-colors whitespace-nowrap shrink-0"
          >
            {showAll ? 'Tampilan Per Topik' : 'Tampilkan Semua Topik'}
          </button>
        </div>
      </div>

      {/* Quick 4-step workflow */}
      <section className="app-surface border rounded-xl p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-bold">Alur Kerja Harian Utama</h3>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Urutan singkat dari persiapan awal hingga penagihan dan cetak struk.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {QUICK_WORKFLOW.map((item) => {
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
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline w-fit mt-1 whitespace-nowrap shrink-0"
                  >
                    Buka menu <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Filter & Search bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-lg border app-surface-muted overflow-x-auto">
          {(['ALL', 'Admin', 'Kasir', 'Teknisi'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRoleFilter(r)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                roleFilter === r
                  ? 'bg-emerald-600 text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {r === 'ALL' ? 'Semua Role' : r}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-80">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari langkah (contoh: bluetooth, WA, isolir)..."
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
            Coba kata kunci lain atau ubah filter role ke Semua Role.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setRoleFilter('ALL');
            }}
            className="mt-4 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium transition-colors"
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
              {filteredSections.map((sec) => {
                const Icon = sec.icon;
                const isSelected = !showAll && !search.trim() && activeSection?.id === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(sec.id);
                      setShowAll(false);
                    }}
                    className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors ${
                      isSelected
                        ? 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-300'
                        : 'hover:bg-[var(--bg-surface-muted)]/60 text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon className="w-4 h-4 mt-0.5 shrink-0 text-[var(--text-muted)]" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                        <span>{sec.order}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans truncate">{sec.roles.join(', ')}</span>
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
              return (
                <article
                  key={sec.id}
                  className="app-surface border rounded-xl p-5 sm:p-6 space-y-5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                        <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                          Bagian {sec.order}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Akses: {sec.roles.join(' / ')}</span>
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
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 self-start"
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
