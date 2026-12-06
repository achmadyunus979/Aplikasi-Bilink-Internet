import React, { useEffect, useState } from 'react';
import { signInWithPopup, signOut, type User as FirebaseUser } from 'firebase/auth';
import {
  Lock,
  ShieldCheck,
  User,
  Wifi,
  Eye,
  EyeOff,
  ArrowRight,
  Cloud,
  Copy,
  ExternalLink,
  RefreshCw,
  Users,
  KeyRound,
} from 'lucide-react';
import {
  activeFirebaseDatabaseId,
  activeFirebaseProjectId,
  auth,
  googleProvider,
} from '../firebase.ts';
import {
  createFirstAdminStaff,
  loginWithCustomUsername,
  verifyWorkspaceSharePasscode,
} from '../services/firestoreService.ts';
import type { ThemeMode, UserAccount, WorkspaceSummary } from '../types.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { unlockAudioPlayback } from '../utils/aiVoice.ts';

interface LoginViewProps {
  firebaseUser: FirebaseUser | null;
  workspaces: WorkspaceSummary[];
  selectedWorkspaceUid: string;
  onSelectWorkspace: (uid: string) => void;
  onRefreshWorkspaces: () => Promise<void>;
  isWorkspaceUnlocked: (ws: WorkspaceSummary | null) => boolean;
  onUnlockWorkspace: (ws: WorkspaceSummary) => void;
  hasStaff: boolean;
  workspaceLoading: boolean;
  workspaceError?: string;
  onRetryWorkspace?: () => Promise<void>;
  themeMode: ThemeMode;
  onThemeChange: (mode: ThemeMode) => void;
  onAuthenticated: (user: UserAccount) => void;
  onOpenSampleInvoice: () => void;
}

const MAX_ATTEMPTS = 5;
const LOCK_DURATION_SEC = 60;

export const LoginView: React.FC<LoginViewProps> = ({
  firebaseUser,
  workspaces,
  selectedWorkspaceUid,
  onSelectWorkspace,
  onRefreshWorkspaces,
  isWorkspaceUnlocked,
  onUnlockWorkspace,
  hasStaff,
  workspaceLoading,
  workspaceError,
  onRetryWorkspace,
  themeMode,
  onThemeChange,
  onAuthenticated,
  onOpenSampleInvoice,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [sharePasscode, setSharePasscode] = useState('');
  const [showSharePasscode, setShowSharePasscode] = useState(false);
  const [unlockingShare, setUnlockingShare] = useState(false);
  const [namaLengkap, setNamaLengkap] = useState('Administrator ISP');
  const [createSampleStaff, setCreateSampleStaff] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [refreshingWs, setRefreshingWs] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [unauthorizedDomain, setUnauthorizedDomain] = useState('');
  const [copiedDomain, setCopiedDomain] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockSeconds, setLockSeconds] = useState(0);
  const [imgFailed, setImgFailed] = useState(false);

  const targetWorkspaceUid = selectedWorkspaceUid || firebaseUser?.uid || '';
  const targetWorkspace = workspaces.find((w) => w.ownerUid === targetWorkspaceUid) || null;
  const requiresShareUnlock = Boolean(targetWorkspace && !isWorkspaceUnlocked(targetWorkspace));
  const isSetup = Boolean(firebaseUser && !workspaceLoading && !workspaceError && !hasStaff);

  useEffect(() => {
    if (lockSeconds <= 0) return;
    const timer = setInterval(() => {
      setLockSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [lockSeconds]);

  const handleGoogleConnect = async () => {
    setErrorMsg('');
    setUnauthorizedDomain('');
    setCopiedDomain(false);
    setGoogleLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const rawMsg = (err as Error).message || 'Gagal menghubungkan akun Google.';
      if (code === 'auth/unauthorized-domain' || /unauthorized-domain/i.test(rawMsg)) {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setUnauthorizedDomain(host);
        setErrorMsg(
          `Domain "${host}" belum diizinkan di Firebase Authentication untuk project ${activeFirebaseProjectId}.`
        );
      } else if (code === 'auth/popup-blocked') {
        setErrorMsg(
          'Popup login Google diblokir oleh browser. Izinkan popup untuk situs ini lalu coba lagi.'
        );
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setErrorMsg('Login Google dibatalkan sebelum selesai. Silakan klik tombol di bawah untuk mencoba lagi.');
      } else {
        setErrorMsg(rawMsg);
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSwitchGoogle = async () => {
    setErrorMsg('');
    await signOut(auth);
  };

  const handleRefresh = async () => {
    setRefreshingWs(true);
    try {
      await onRefreshWorkspaces();
    } finally {
      setRefreshingWs(false);
    }
  };

  const handleUnlockSharedWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetWorkspace || lockSeconds > 0 || unlockingShare) return;
    setErrorMsg('');
    setUnlockingShare(true);
    try {
      const ok = await verifyWorkspaceSharePasscode(
        targetWorkspace.sharePasscodeHash || '',
        sharePasscode
      );
      if (!ok) {
        const nextFails = failedAttempts + 1;
        setFailedAttempts(nextFails);
        if (nextFails >= MAX_ATTEMPTS) {
          setLockSeconds(LOCK_DURATION_SEC);
          setFailedAttempts(0);
          setErrorMsg(
            `Akses terkunci sementara selama ${LOCK_DURATION_SEC} detik karena ${MAX_ATTEMPTS} kali salah sandi.`
          );
        } else {
          setErrorMsg(`Sandi masuk berbagi salah. Sisa percobaan: ${MAX_ATTEMPTS - nextFails}x.`);
        }
        return;
      }
      setFailedAttempts(0);
      setSharePasscode('');
      onUnlockWorkspace(targetWorkspace);
    } finally {
      setUnlockingShare(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !targetWorkspaceUid || workspaceError || lockSeconds > 0 || loading) return;
    unlockAudioPlayback();
    setErrorMsg('');
    setLoading(true);
    try {
      if (isSetup) {
        const adminUser = await createFirstAdminStaff(
          targetWorkspaceUid,
          username,
          password,
          namaLengkap,
          createSampleStaff
        );
        onAuthenticated(adminUser);
      } else {
        const staffUser = await loginWithCustomUsername(targetWorkspaceUid, username, password);
        setFailedAttempts(0);
        onAuthenticated(staffUser);
      }
    } catch (err) {
      const nextFails = failedAttempts + 1;
      setFailedAttempts(nextFails);
      if (!isSetup && nextFails >= MAX_ATTEMPTS) {
        setLockSeconds(LOCK_DURATION_SEC);
        setFailedAttempts(0);
        setErrorMsg(
          `Akun terkunci sementara selama ${LOCK_DURATION_SEC} detik karena ${MAX_ATTEMPTS} kali gagal login.`
        );
      } else {
        const rem = MAX_ATTEMPTS - nextFails;
        setErrorMsg(
          `${(err as Error).message || 'Gagal masuk.'}${!isSetup ? ` Sisa percobaan: ${rem}x.` : ''}`
        );
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-stretch bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Left Architectural Visual Panel */}
      <div className="hidden lg:flex lg:w-1/2 relative overflow-hidden bg-slate-950">
        {!imgFailed ? (
          <img
            src="/src/assets/images/network_glass_backdrop_1796214760321.jpg"
            alt="Infrastruktur jaringan serat optik NetBill Pro"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover opacity-85"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-slate-950 via-emerald-950/60 to-slate-900" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/40 to-slate-950/30" />
        <div className="relative z-10 flex flex-col justify-between p-12 w-full text-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-600 flex items-center justify-center">
              <Wifi className="w-5 h-5 text-white" />
            </div>
            <span className="text-xl font-bold tracking-tight">NetBill Pro</span>
          </div>

          <div className="max-w-lg space-y-4">
            <h1 className="text-3xl font-bold tracking-tight leading-tight text-balance">
              Sinkronisasi Antar Email &amp; Login Custom Username di Atas Firebase.
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Gunakan 1 email di banyak HP atau bagikan ruang kerja ke email Google lain melalui menu Pengaturan agar Admin, Kasir, dan Teknisi tersinkron real-time dengan username masing-masing.
            </p>
            <div className="pt-2 flex items-center gap-3 text-xs text-slate-300">
              <span>Sinkronisasi Cloud Firestore</span>
              <span aria-hidden="true">·</span>
              <span>Sinkron Antar Email</span>
              <span aria-hidden="true">·</span>
              <span>Invoice Publik Ringkas</span>
            </div>
          </div>

          <div className="text-xs text-slate-400">
            Sistem Operasional Penagihan ISP &amp; RT-RW Net
          </div>
        </div>
      </div>

      {/* Right Auth Form Panel */}
      <div className="w-full lg:w-1/2 flex flex-col justify-between p-6 sm:p-12">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 lg:hidden">
            <div className="w-8 h-8 rounded-lg bg-emerald-600 flex items-center justify-center">
              <Wifi className="w-4 h-4 text-white" />
            </div>
            <span className="text-lg font-bold tracking-tight">NetBill Pro</span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <PWAInstallButton compact />
            <div className="flex items-center gap-1 p-1 rounded-lg border app-surface-muted">
              {(['light', 'dark', 'glass'] as ThemeMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onThemeChange(m)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    themeMode === m
                      ? 'bg-emerald-600 text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {m === 'light' ? 'Cerah' : m === 'dark' ? 'Gelap' : 'Glass'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="w-full max-w-md mx-auto my-auto py-8">
          {!firebaseUser ? (
            <div className="space-y-6">
              <div className="space-y-2">
                <h2 className="text-2xl font-bold tracking-tight">Hubungkan Cloud Sync Firebase</h2>
                <p className="text-sm text-[var(--text-muted)]">
                  Pilih akun Google Anda untuk menyinkronkan data aplikasi antar HP atau antar email yang diundang. Setelah terhubung, Anda login memakai Username &amp; Password custom.
                </p>
              </div>

              {errorMsg && (
                <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-xs sm:text-sm text-red-500 space-y-2.5">
                  <div>{errorMsg}</div>
                  {unauthorizedDomain && (
                    <div className="pt-2 border-t border-red-500/25 space-y-2 text-xs text-[var(--text-secondary)]">
                      <p className="leading-relaxed">
                        <strong>Cara mengatasi di Vercel:</strong> Tambahkan domain ini ke{' '}
                        <strong>Firebase Console &rarr; Authentication &rarr; Settings &rarr; Authorized domains</strong>:
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="px-2 py-1 rounded border app-surface font-mono text-[11px] text-[var(--text-primary)]">
                          {unauthorizedDomain}
                        </code>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(unauthorizedDomain);
                            setCopiedDomain(true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border app-surface text-[11px] font-semibold hover:opacity-85 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedDomain ? 'Tersalin' : 'Salin Domain'}</span>
                        </button>
                        <a
                          href={`https://console.firebase.google.com/project/${activeFirebaseProjectId}/authentication/settings`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Buka Firebase Console</span>
                        </a>
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                        Jika project bawaan AI Studio tidak muncul atau tidak bisa diedit di Firebase Console akun Anda, buat project Firebase gratis milik Anda sendiri lalu isi variabel <code className="font-mono">VITE_FIREBASE_*</code> &amp; <code className="font-mono">FIREBASE_PROJECT_ID</code> di Vercel Environment Variables.
                      </p>
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={handleGoogleConnect}
                disabled={googleLoading}
                className="w-full py-3 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2.5 disabled:opacity-60 cursor-pointer"
              >
                <Cloud className="w-4 h-4" />
                <span>{googleLoading ? 'Menghubungkan...' : 'Hubungkan dengan Akun Google'}</span>
              </button>
            </div>
          ) : workspaceLoading ? (
            <div className="py-12 text-center text-sm text-[var(--text-muted)]">
              Menyiapkan sinkronisasi ruang kerja Firebase...
            </div>
          ) : (
            <div>
              {/* Connected Email Banner */}
              <div className="mb-4 p-3.5 rounded-xl border app-surface-muted flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] text-[var(--text-muted)]">Akun Google Terhubung</div>
                  <div className="text-xs font-semibold truncate">{firebaseUser.email}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleRefresh}
                    disabled={refreshingWs}
                    title="Cek undangan sinkronisasi dari email lain"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border app-surface text-[11px] font-semibold hover:opacity-85 whitespace-nowrap cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${refreshingWs ? 'animate-spin' : ''}`} />
                    <span>Cek Undangan</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSwitchGoogle}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400 text-[11px] font-semibold hover:bg-red-500/20 whitespace-nowrap cursor-pointer"
                  >
                    <span>Logout Google</span>
                  </button>
                </div>
              </div>

              {/* Workspace Selector when invited to other email workspaces */}
              {workspaces.length > 1 && (
                <div className="mb-5 p-3.5 rounded-xl border app-surface space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Users className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Pilih Ruang Kerja Sinkronisasi</span>
                  </div>
                  <select
                    value={targetWorkspaceUid}
                    onChange={(e) => {
                      setErrorMsg('');
                      setSharePasscode('');
                      onSelectWorkspace(e.target.value);
                    }}
                    aria-label="Pilih ruang kerja sinkronisasi"
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted text-xs"
                  >
                    {workspaces.map((ws) => (
                      <option key={ws.ownerUid} value={ws.ownerUid}>
                        {ws.isOwner
                          ? `Pribadi (${ws.ownerEmail}) — ${ws.namaIsp}`
                          : `Sinkron dari ${ws.ownerEmail} — ${ws.namaIsp}${
                              !isWorkspaceUnlocked(ws) ? ' (Terkunci Sandi)' : ''
                            }`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {workspaceError ? (
                <div className="mb-5 p-4 rounded-xl border border-red-500/40 bg-red-500/10 space-y-3">
                  <div className="text-sm font-semibold text-red-500">Gagal Memuat Ruang Kerja Firebase</div>
                  <p className="text-xs text-red-400 break-words">{workspaceError}</p>
                  {(workspaceError.includes('Missing or insufficient permissions') ||
                    workspaceError.includes('permission-denied')) && (
                    <div className="pt-2 border-t border-red-500/25 space-y-2 text-xs text-[var(--text-secondary)]">
                      <p className="leading-relaxed">
                        Project Firebase aktif:{' '}
                        <code className="px-1.5 py-0.5 rounded border app-surface font-mono text-[11px]">
                          {activeFirebaseProjectId}
                        </code>{' '}
                        (DB:{' '}
                        <code className="px-1.5 py-0.5 rounded border app-surface font-mono text-[11px]">
                          {activeFirebaseDatabaseId}
                        </code>
                        ). Pastikan seluruh isi file <code className="font-mono">firestore.rules</code>{' '}
                        dari aplikasi ini sudah di-<strong>Publish</strong> pada menu{' '}
                        <strong>Firestore Database &rarr; Rules</strong> (bukan hanya potongan atau mode terkunci).
                      </p>
                      <a
                        href={`https://console.firebase.google.com/project/${activeFirebaseProjectId}/firestore/rules`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border app-surface text-[11px] font-semibold hover:opacity-85"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Buka Firestore Rules di Firebase Console</span>
                      </a>
                    </div>
                  )}
                  {onRetryWorkspace && (
                    <button
                      type="button"
                      onClick={() => void onRetryWorkspace()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Coba Muat Ulang Ruang Kerja</span>
                    </button>
                  )}
                </div>
              ) : requiresShareUnlock ? (
                <>
                  <div className="space-y-2 mb-6">
                    <h2 className="text-2xl font-bold tracking-tight">Sandi Masuk Berbagi</h2>
                    <p className="text-sm text-[var(--text-muted)]">
                      Ruang kerja bersama milik <span className="font-semibold">{targetWorkspace?.ownerEmail}</span> dilindungi sandi berbagi. Masukkan sandi dari pemilik akun untuk melanjutkan.
                    </p>
                  </div>

                  {errorMsg && (
                    <div className="mb-5 p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-500">
                      {errorMsg}
                      {lockSeconds > 0 && (
                        <div className="mt-1 font-mono text-xs font-semibold">
                          Sisa waktu kunci: {lockSeconds} detik
                        </div>
                      )}
                    </div>
                  )}

                  <form onSubmit={handleUnlockSharedWorkspace} className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium mb-1.5 text-[var(--text-secondary)]">
                        Sandi Masuk Berbagi
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type={showSharePasscode ? 'text' : 'password'}
                          value={sharePasscode}
                          onChange={(e) => setSharePasscode(e.target.value)}
                          required
                          disabled={lockSeconds > 0}
                          autoComplete="off"
                          className="w-full pl-10 pr-10 py-2.5 rounded-lg border app-surface text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50"
                          placeholder="Masukkan sandi berbagi"
                        />
                        <button
                          type="button"
                          onClick={() => setShowSharePasscode((v) => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          aria-label="Tampilkan atau sembunyikan sandi berbagi"
                        >
                          {showSharePasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={unlockingShare || lockSeconds > 0}
                      className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      <span>
                        {unlockingShare
                          ? 'Memeriksa Sandi...'
                          : lockSeconds > 0
                          ? `Terkunci (${lockSeconds}d)`
                          : 'Buka Ruang Kerja Berbagi'}
                      </span>
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <div className="space-y-2 mb-6">
                    <h2 className="text-2xl font-bold tracking-tight">
                      {isSetup ? 'Buat Username Admin Pertama' : 'Login Custom Username'}
                    </h2>
                    <p className="text-sm text-[var(--text-muted)]">
                      {isSetup
                        ? 'Buat username & password custom pertama untuk ruang kerja ini.'
                        : targetWorkspace && !targetWorkspace.isOwner
                        ? `Masuk ke ruang kerja bersama milik ${targetWorkspace.ownerEmail}.`
                        : 'Masukkan username dan kata sandi petugas (Admin, Kasir, atau Teknisi).'}
                    </p>
                  </div>

                  {errorMsg && (
                    <div className="mb-5 p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-500">
                      {errorMsg}
                      {lockSeconds > 0 && (
                        <div className="mt-1 font-mono text-xs font-semibold">
                          Sisa waktu kunci: {lockSeconds} detik
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {!workspaceError && !requiresShareUnlock && (
              <form onSubmit={handleSubmit} className="space-y-4">
                {isSetup && (
                  <div>
                    <label className="block text-sm font-medium mb-1.5 text-[var(--text-secondary)]">
                      Nama Lengkap Admin
                    </label>
                    <input
                      type="text"
                      value={namaLengkap}
                      onChange={(e) => setNamaLengkap(e.target.value)}
                      required
                      className="w-full px-3.5 py-2.5 rounded-lg border app-surface text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      placeholder="Contoh: Ahmad Yunus"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-sm font-medium mb-1.5 text-[var(--text-secondary)]">
                    Username
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                      autoComplete="username"
                      disabled={lockSeconds > 0}
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border app-surface text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50"
                      placeholder="Masukkan username"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1.5 text-[var(--text-secondary)]">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={6}
                      autoComplete={isSetup ? 'new-password' : 'current-password'}
                      disabled={lockSeconds > 0}
                      className="w-full pl-10 pr-10 py-2.5 rounded-lg border app-surface text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50"
                      placeholder={isSetup ? 'Minimal 6 karakter' : 'Masukkan password'}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      aria-label="Tampilkan atau sembunyikan password"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {isSetup && (
                  <label className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)] pt-1 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={createSampleStaff}
                      onChange={(e) => setCreateSampleStaff(e.target.checked)}
                      className="mt-0.5 rounded border-slate-400 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>
                      Sekaligus buat akun staff contoh (<span className="font-mono">kasir</span> &amp;{' '}
                      <span className="font-mono">teknisi</span>) dengan password yang sama di Firebase.
                    </span>
                  </label>
                )}

                <button
                  type="submit"
                  disabled={loading || lockSeconds > 0}
                  className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {loading
                      ? 'Memverifikasi...'
                      : lockSeconds > 0
                      ? `Terkunci (${lockSeconds}d)`
                      : isSetup
                      ? 'Simpan Admin & Masuk'
                      : 'Masuk dengan Username'}
                  </span>
                </button>
              </form>
              )}
            </div>
          )}

          <div className="mt-8 pt-6 border-t border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-xs text-[var(--text-muted)]">Cek tagihan pelanggan tanpa login?</span>
            <button
              type="button"
              onClick={onOpenSampleInvoice}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Buka Contoh Invoice Publik</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="text-xs text-[var(--text-muted)] text-center lg:text-left">
          Proteksi lockout aktif otomatis setelah 5 kali percobaan gagal.
        </div>
      </div>
    </div>
  );
};
