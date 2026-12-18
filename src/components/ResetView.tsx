import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { resetWorkspaceToFreshDoc } from '../services/firestoreService.ts';

interface ResetViewProps {
  ownerUid: string;
  currentStaffId: string;
  pelangganCount: number;
  pembayaranCount: number;
  pengeluaranCount: number;
  pemasukanCount?: number;
  gajiCount?: number;
  staffCount: number;
  onResetComplete: (deletedAllStaff: boolean) => void;
  onBackToSettings?: () => void;
}

const MAX_ATTEMPTS = 5;
const LOCK_DURATION_SEC = 60;

export const ResetView: React.FC<ResetViewProps> = ({
  ownerUid,
  currentStaffId,
  pelangganCount,
  pembayaranCount,
  pengeluaranCount,
  pemasukanCount = 0,
  gajiCount = 0,
  staffCount,
  onResetComplete,
  onBackToSettings,
}) => {
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [resetSettings, setResetSettings] = useState(true);
  const [staffMode, setStaffMode] = useState<'keep_current' | 'keep_all' | 'delete_all'>('keep_current');
  const [resetting, setResetting] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockSeconds, setLockSeconds] = useState(0);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (lockSeconds <= 0) return;
    const timer = setInterval(() => {
      setLockSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [lockSeconds]);

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetting || lockSeconds > 0) return;
    setNotice(null);

    if (passcode.trim() !== 'RESET') {
      const nextFails = failedAttempts + 1;
      setFailedAttempts(nextFails);
      if (nextFails >= MAX_ATTEMPTS) {
        setLockSeconds(LOCK_DURATION_SEC);
        setFailedAttempts(0);
        setNotice({
          type: 'error',
          text: `Aksi reset terkunci sementara selama ${LOCK_DURATION_SEC} detik karena ${MAX_ATTEMPTS} kali salah sandi.`,
        });
      } else {
        setNotice({
          type: 'error',
          text: `Sandi reset salah. Sisa percobaan: ${MAX_ATTEMPTS - nextFails}x.`,
        });
      }
      return;
    }

    setResetting(true);
    try {
      const res = await resetWorkspaceToFreshDoc(ownerUid, passcode, {
        staffMode,
        currentStaffId,
        resetSettings,
      });
      setFailedAttempts(0);
      setPasscode('');
      setNotice({
        type: 'success',
        text: `Reset berhasil! ${res.deletedPelanggan} pelanggan, ${res.deletedPembayaran} pembayaran, ${res.deletedPemasukan} uang masuk, ${res.deletedPengeluaran} pengeluaran, ${res.deletedGaji} slip gaji, dan ${res.deletedStaff} akun petugas dihapus. Aplikasi kini kosong dan siap digunakan dari awal.`,
      });
      onResetComplete(staffMode === 'delete_all');
    } catch (err) {
      setNotice({
        type: 'error',
        text: (err as Error).message || 'Gagal mereset data aplikasi.',
      });
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <RotateCcw className="w-5 h-5 text-red-500" />
            <span>Reset Aplikasi ke Kosong / Baru</span>
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Kosongkan seluruh data operasional agar aplikasi kembali bersih seperti instalasi baru tanpa memicu data contoh ulang.
          </p>
        </div>
        {onBackToSettings && (
          <button
            type="button"
            onClick={onBackToSettings}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-85 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Kembali ke Pengaturan</span>
          </button>
        )}
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-lg border text-xs flex items-start gap-2 ${
            notice.type === 'success'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400'
          }`}
        >
          {notice.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      <div className="p-5 rounded-xl border border-red-500/35 bg-red-500/5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-red-500/15 text-red-500 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1 text-xs">
            <div className="font-bold text-red-600 dark:text-red-400">
              Peringatan: Penghapusan Data Permanen
            </div>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              Tindakan ini akan menghapus seluruh data pelanggan, riwayat transaksi pembayaran, catatan uang masuk &amp; pengeluaran, slip &amp; tarif gaji, absensi, dan snapshot publik di ruang kerja aktif secara permanen.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <div className="p-3 rounded-lg border app-surface">
            <div className="text-[11px] text-[var(--text-muted)]">Pelanggan</div>
            <div className="text-base font-bold font-mono mt-0.5">{pelangganCount}</div>
          </div>
          <div className="p-3 rounded-lg border app-surface">
            <div className="text-[11px] text-[var(--text-muted)]">Pembayaran</div>
            <div className="text-base font-bold font-mono mt-0.5">{pembayaranCount}</div>
          </div>
          <div className="p-3 rounded-lg border app-surface">
            <div className="text-[11px] text-[var(--text-muted)]">Uang Masuk</div>
            <div className="text-base font-bold font-mono mt-0.5">{pemasukanCount}</div>
          </div>
          <div className="p-3 rounded-lg border app-surface">
            <div className="text-[11px] text-[var(--text-muted)]">Pengeluaran</div>
            <div className="text-base font-bold font-mono mt-0.5">{pengeluaranCount}</div>
          </div>
          <div className="p-3 rounded-lg border app-surface">
            <div className="text-[11px] text-[var(--text-muted)]">Slip Gaji</div>
            <div className="text-base font-bold font-mono mt-0.5">{gajiCount}</div>
          </div>
          <div className="p-3 rounded-lg border app-surface">
            <div className="text-[11px] text-[var(--text-muted)]">Akun Petugas</div>
            <div className="text-base font-bold font-mono mt-0.5">{staffCount}</div>
          </div>
        </div>
      </div>

      <form onSubmit={handleResetSubmit} className="p-5 rounded-xl border app-surface space-y-5 text-xs">
        <div className="space-y-3">
          <h3 className="text-sm font-bold">Opsi Reset</h3>

          <label className="flex items-start gap-2.5 p-3 rounded-lg border app-surface-muted cursor-pointer">
            <input
              type="checkbox"
              checked={resetSettings}
              onChange={(e) => setResetSettings(e.target.checked)}
              className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500"
            />
            <div>
              <div className="font-semibold">Reset profil ISP, rekening bank, QRIS &amp; pengaturan printer</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Mengembalikan nama ISP, alamat, kontak, daftar rekening bank, QRIS, dan pengaturan printer ke kondisi awal kosong.
              </div>
            </div>
          </label>

          <div className="space-y-2">
            <div className="font-semibold">Pengaturan Akun Petugas saat Reset</div>
            <div className="grid grid-cols-1 gap-2">
              {[
                {
                  id: 'keep_current' as const,
                  title: 'Sisakan hanya Admin yang sedang login (Direkomendasikan)',
                  desc: 'Menghapus akun petugas lain dan langsung masuk ke dashboard kosong yang siap diisi.',
                },
                {
                  id: 'keep_all' as const,
                  title: 'Pertahankan semua akun petugas yang ada',
                  desc: 'Hanya mengosongkan data pelanggan, pembayaran, pengeluaran, dan invoice.',
                },
                {
                  id: 'delete_all' as const,
                  title: 'Hapus seluruh akun petugas (Mulai Setup Awal)',
                  desc: 'Menghapus semua username petugas dan mengembalikan aplikasi ke layar pembuatan Admin pertama.',
                },
              ].map((opt) => (
                <label
                  key={opt.id}
                  className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                    staffMode === opt.id
                      ? 'border-red-500/50 bg-red-500/10'
                      : 'app-surface-muted'
                  }`}
                >
                  <input
                    type="radio"
                    name="staffResetMode"
                    checked={staffMode === opt.id}
                    onChange={() => setStaffMode(opt.id)}
                    className="mt-0.5 text-red-600 focus:ring-red-500"
                  />
                  <div>
                    <div className="font-semibold">{opt.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{opt.desc}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
          <div>
            <label className="font-bold flex items-center gap-1.5 mb-1.5">
              <KeyRound className="w-3.5 h-3.5 text-red-500" />
              <span>Sandi Reset Aplikasi</span>
            </label>
            <div className="relative">
              <input
                type={showPasscode ? 'text' : 'password'}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                required
                autoComplete="off"
                disabled={lockSeconds > 0 || resetting}
                placeholder="Masukkan sandi reset aplikasi"
                className="w-full pl-3 pr-10 py-2.5 rounded-lg border app-surface-muted font-mono"
              />
              <button
                type="button"
                onClick={() => setShowPasscode((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label={showPasscode ? 'Sembunyikan sandi reset' : 'Tampilkan sandi reset'}
              >
                {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] mt-1">
              Masukkan sandi khusus reset untuk memastikan penghapusan data tidak dilakukan secara tidak sengaja.
            </p>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={resetting || lockSeconds > 0 || passcode.trim().length === 0}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              <span>
                {lockSeconds > 0
                  ? `Terkunci (${lockSeconds}s)`
                  : resetting
                  ? 'Mereset Aplikasi...'
                  : 'Reset Aplikasi Sekarang'}
              </span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
