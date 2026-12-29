import React, { useMemo, useState } from 'react';
import { Check, Eye, EyeOff, KeyRound, Pencil, RefreshCw, Search, Trash2, UserPlus, X } from 'lucide-react';
import {
  createStaffUserDoc,
  decryptStaffPassword,
  deleteStaffDoc,
  generateRandomStaffPassword,
  getDefaultPasswordForStaff,
  provisionMissingStaffPasswordsDoc,
  toggleStaffStatusDoc,
  updateStaffNameDoc,
  updateStaffPasswordDoc,
} from '../services/firestoreService.ts';
import type { UserAccount, UserRole } from '../types.ts';

interface PetugasViewProps {
  ownerUid: string;
  currentUserId: string;
  staffUsers: UserAccount[];
  userRole?: UserRole;
}

export const PetugasView: React.FC<PetugasViewProps> = ({
  ownerUid,
  currentUserId,
  staffUsers,
  userRole = 'Admin',
}) => {
  const isAdmin = userRole === 'Admin';
  const [roleFilter, setRoleFilter] = useState<'ALL' | UserRole>('ALL');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, string>>({});

  const [passwordModalUser, setPasswordModalUser] = useState<UserAccount | null>(null);
  const [newPasswordValue, setNewPasswordValue] = useState('');
  const [confirmPasswordValue, setConfirmPasswordValue] = useState('');
  const [showModalNewPassword, setShowModalNewPassword] = useState(false);
  const [showModalConfirmPassword, setShowModalConfirmPassword] = useState(false);
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [provisioningMissing, setProvisioningMissing] = useState(false);
  const [modalError, setModalError] = useState('');
  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [editingNameValue, setEditingNameValue] = useState('');
  const [savingName, setSavingName] = useState(false);

  const [newUser, setNewUser] = useState({
    Username: '',
    Password: getDefaultPasswordForStaff('Kasir'),
    Nama_Lengkap: '',
    Role: 'Kasir' as UserRole,
  });

  const missingCipherUsers = useMemo(
    () => staffUsers.filter((u) => !u.Password_Cipher),
    [staffUsers]
  );

  const stats = useMemo(() => {
    let admin = 0;
    let kasir = 0;
    let teknisi = 0;
    let aktif = 0;
    for (const u of staffUsers) {
      if (u.Role === 'Admin') admin++;
      else if (u.Role === 'Kasir') kasir++;
      else if (u.Role === 'Teknisi') teknisi++;
      if (u.Status === 'Aktif') aktif++;
    }
    return { total: staffUsers.length, admin, kasir, teknisi, aktif };
  }, [staffUsers]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staffUsers.filter((u) => {
      if (roleFilter !== 'ALL' && u.Role !== roleFilter) return false;
      if (
        q &&
        !u.Username.toLowerCase().includes(q) &&
        !u.Nama_Lengkap.toLowerCase().includes(q) &&
        !u.ID_User.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [staffUsers, roleFilter, search]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setNotice(null);
    setSaving(true);
    try {
      await createStaffUserDoc(ownerUid, staffUsers, newUser);
      setNewUser({
        Username: '',
        Password: getDefaultPasswordForStaff('Kasir'),
        Nama_Lengkap: '',
        Role: 'Kasir',
      });
      setShowNewPassword(false);
      setNotice({ type: 'success', text: 'Username petugas baru berhasil ditambahkan & tersinkron.' });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const handleProvisionMissingPasswords = async () => {
    if (!isAdmin || missingCipherUsers.length === 0 || provisioningMissing) return;
    setNotice(null);
    setProvisioningMissing(true);
    try {
      const assigned = await provisionMissingStaffPasswordsDoc(ownerUid, missingCipherUsers);
      setRevealedPasswords((prev) => {
        const next = { ...prev };
        for (const item of assigned) {
          next[item.idUser] = item.password;
        }
        return next;
      });
      const summary = assigned.map((a) => `@${a.username}: ${a.password}`).join(', ');
      setNotice({
        type: 'success',
        text: `Kata sandi bawaan berhasil dibuat & disimpan di aplikasi (${summary}).`,
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message || 'Gagal menyiapkan sandi bawaan.' });
    } finally {
      setProvisioningMissing(false);
    }
  };

  const handleToggleRevealPassword = async (u: UserAccount) => {
    if (!isAdmin) return;
    setNotice(null);
    if (revealedPasswords[u.ID_User] !== undefined) {
      setRevealedPasswords((prev) => {
        const next = { ...prev };
        delete next[u.ID_User];
        return next;
      });
      return;
    }
    if (!u.Password_Cipher) return;
    const plain = await decryptStaffPassword(ownerUid, u.Password_Cipher);
    if (!plain) {
      setNotice({
        type: 'error',
        text: `Kata sandi @${u.Username} tidak dapat ditampilkan. Gunakan tombol Ganti Sandi untuk mengatur ulang.`,
      });
      return;
    }
    setRevealedPasswords((prev) => ({ ...prev, [u.ID_User]: plain }));
  };

  const openPasswordModal = (u: UserAccount) => {
    if (!isAdmin) return;
    setNotice(null);
    setModalError('');
    setNewPasswordValue('');
    setConfirmPasswordValue('');
    setShowModalNewPassword(false);
    setShowModalConfirmPassword(false);
    setPasswordModalUser(u);
  };

  const closePasswordModal = () => {
    if (updatingPassword) return;
    setPasswordModalUser(null);
    setNewPasswordValue('');
    setConfirmPasswordValue('');
    setModalError('');
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordModalUser || !isAdmin) return;
    setModalError('');
    if (newPasswordValue.length < 6) {
      setModalError('Kata sandi baru minimal 6 karakter.');
      return;
    }
    if (newPasswordValue !== confirmPasswordValue) {
      setModalError('Konfirmasi kata sandi baru tidak cocok.');
      return;
    }
    setUpdatingPassword(true);
    try {
      await updateStaffPasswordDoc(ownerUid, passwordModalUser, newPasswordValue);
      const updatedId = passwordModalUser.ID_User;
      const updatedUsername = passwordModalUser.Username;
      setRevealedPasswords((prev) => {
        const next = { ...prev };
        delete next[updatedId];
        return next;
      });
      setPasswordModalUser(null);
      setNewPasswordValue('');
      setConfirmPasswordValue('');
      setNotice({
        type: 'success',
        text: `Kata sandi @${updatedUsername} berhasil diganti dan siap ditampilkan dengan ikon mata.`,
      });
    } catch (err) {
      setModalError((err as Error).message || 'Gagal memperbarui kata sandi.');
    } finally {
      setUpdatingPassword(false);
    }
  };

  const handleToggleUserStatus = async (u: UserAccount) => {
    if (!isAdmin) return;
    setNotice(null);
    if (u.ID_User === currentUserId && u.Status === 'Aktif') {
      setNotice({
        type: 'error',
        text: 'Anda tidak dapat menonaktifkan akun petugas yang sedang dipakai login.',
      });
      return;
    }
    try {
      await toggleStaffStatusDoc(ownerUid, u);
      setNotice({
        type: 'success',
        text: `Status @${u.Username} diubah menjadi ${u.Status === 'Aktif' ? 'Nonaktif' : 'Aktif'}.`,
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    }
  };

  const startEditName = (u: UserAccount) => {
    if (!isAdmin || savingName) return;
    setNotice(null);
    setEditingNameId(u.ID_User);
    setEditingNameValue(u.Nama_Lengkap);
  };

  const cancelEditName = () => {
    if (savingName) return;
    setEditingNameId(null);
    setEditingNameValue('');
  };

  const handleSaveName = async (u: UserAccount) => {
    if (!isAdmin || savingName) return;
    const trimmed = editingNameValue.trim();
    if (!trimmed) {
      setNotice({ type: 'error', text: 'Nama lengkap tidak boleh kosong.' });
      return;
    }
    if (trimmed === u.Nama_Lengkap) {
      cancelEditName();
      return;
    }
    setNotice(null);
    setSavingName(true);
    try {
      const savedName = await updateStaffNameDoc(ownerUid, u, trimmed);
      setEditingNameId(null);
      setEditingNameValue('');
      setNotice({
        type: 'success',
        text: `Nama lengkap @${u.Username} berhasil diperbarui menjadi "${savedName}".`,
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message || 'Gagal memperbarui nama lengkap.' });
    } finally {
      setSavingName(false);
    }
  };

  const handleDeleteUser = async (u: UserAccount) => {
    if (!isAdmin) return;
    setNotice(null);
    if (staffUsers.length <= 1) {
      setNotice({ type: 'error', text: 'Minimal harus ada 1 akun petugas di ruang kerja.' });
      return;
    }
    if (u.ID_User === currentUserId) {
      setNotice({
        type: 'error',
        text: 'Tidak dapat menghapus akun petugas yang sedang aktif digunakan.',
      });
      return;
    }
    try {
      await deleteStaffDoc(ownerUid, u.ID_User);
      setNotice({ type: 'success', text: `Akun petugas @${u.Username} berhasil dihapus.` });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight">
            Manajemen Username Petugas (Admin, Kasir, Teknisi)
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            {stats.total} akun terdaftar · {stats.aktif} Aktif · {stats.admin} Admin · {stats.kasir} Kasir ·{' '}
            {stats.teknisi} Teknisi
          </p>
        </div>
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-lg border text-xs ${
            notice.type === 'success'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              : 'border-red-500/40 bg-red-500/10 text-red-500'
          }`}
        >
          {notice.text}
        </div>
      )}

      {isAdmin && (
        <div className="p-5 rounded-xl border app-surface space-y-4">
          <h3 className="text-sm font-bold">Tambah Akun Username Petugas</h3>
          <form onSubmit={handleCreateUser} className="grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
            <input
              type="text"
              value={newUser.Username}
              onChange={(e) => setNewUser({ ...newUser, Username: e.target.value })}
              required
              placeholder="Username (min 3 huruf/angka)"
              className="px-3 py-2 rounded-lg border app-surface-muted font-mono"
            />
            <input
              type="text"
              value={newUser.Nama_Lengkap}
              onChange={(e) => setNewUser({ ...newUser, Nama_Lengkap: e.target.value })}
              required
              placeholder="Nama Lengkap"
              className="px-3 py-2 rounded-lg border app-surface-muted"
            />
            <div className="relative">
              <input
                type={showNewPassword ? 'text' : 'password'}
                value={newUser.Password}
                onChange={(e) => setNewUser({ ...newUser, Password: e.target.value })}
                required
                minLength={6}
                placeholder="Password (min 6 karakter)"
                className="w-full pl-3 pr-16 py-2 rounded-lg border app-surface-muted font-mono"
              />
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setNewUser((prev) => ({ ...prev, Password: generateRandomStaffPassword() }));
                    setShowNewPassword(true);
                  }}
                  aria-label="Buat kata sandi acak"
                  title="Buat kata sandi acak otomatis"
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer p-0.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewPassword((prev) => !prev)}
                  aria-label={showNewPassword ? 'Sembunyikan kata sandi' : 'Perlihatkan kata sandi'}
                  title={showNewPassword ? 'Sembunyikan kata sandi' : 'Perlihatkan kata sandi'}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer p-0.5"
                >
                  {showNewPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
            <select
              value={newUser.Role}
              onChange={(e) => {
                const nextRole = e.target.value as UserRole;
                const roleDefaults = ['achmadyunus979', 'admin123', 'kasir123', 'teknisi123', ''];
                setNewUser((prev) => ({
                  ...prev,
                  Role: nextRole,
                  Password: roleDefaults.includes(prev.Password)
                    ? getDefaultPasswordForStaff(nextRole)
                    : prev.Password,
                }));
              }}
              aria-label="Pilih role petugas"
              className="px-3 py-2 rounded-lg border app-surface-muted"
            >
              <option value="Admin">Admin (Akses Penuh)</option>
              <option value="Kasir">Kasir (Pembayaran &amp; Tagihan)</option>
              <option value="Teknisi">Teknisi (Pelanggan &amp; Lokasi)</option>
            </select>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{saving ? 'Menyimpan...' : 'Tambah Petugas'}</span>
            </button>
          </form>
        </div>
      )}

      {isAdmin && missingCipherUsers.length > 0 && (
        <div className="p-4 rounded-xl border border-amber-500/35 bg-amber-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 text-xs">
            <div className="font-bold text-amber-600 dark:text-amber-300">
              {missingCipherUsers.length} akun petugas lama belum memiliki salinan sandi untuk ditampilkan
            </div>
            <p className="text-[var(--text-secondary)]">
              Klik tombol di samping untuk otomatis mengisi sandi bawaan ke dalam aplikasi agar langsung bisa dilihat dengan ikon mata.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleProvisionMissingPasswords()}
            disabled={provisioningMissing}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>{provisioningMissing ? 'Menyiapkan Sandi...' : 'Buat Sandi Bawaan di Aplikasi'}</span>
          </button>
        </div>
      )}

      <div className="p-5 rounded-xl border app-surface space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg border app-surface-muted w-fit">
            {(['ALL', 'Admin', 'Kasir', 'Teknisi'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRoleFilter(r)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  roleFilter === r ? 'bg-emerald-600 text-white' : 'text-[var(--text-secondary)]'
                }`}
              >
                {r === 'ALL' ? 'Semua Role' : r}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari username atau nama..."
              className="w-full pl-8 pr-3 py-2 rounded-lg border app-surface-muted text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                <th className="py-2.5 pr-3 font-medium">ID</th>
                <th className="py-2.5 px-3 font-medium">Username</th>
                <th className="py-2.5 px-3 font-medium">Nama Lengkap</th>
                <th className="py-2.5 px-3 font-medium">Role</th>
                <th className="py-2.5 px-3 font-medium">Kata Sandi</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 pl-3 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[var(--text-muted)]">
                    Tidak ada akun petugas yang cocok dengan pencarian.
                  </td>
                </tr>
              )}
              {filteredUsers.map((u) => {
                const isSelf = u.ID_User === currentUserId;
                const revealed = revealedPasswords[u.ID_User];
                const isRevealed = revealed !== undefined;
                return (
                  <tr key={u.ID_User} className="hover:bg-[var(--bg-surface-muted)]/60">
                    <td className="py-3 pr-3 font-mono whitespace-nowrap">{u.ID_User}</td>
                    <td className="py-3 px-3 font-mono font-semibold whitespace-nowrap">
                      @{u.Username}
                      {isSelf && (
                        <span className="ml-2 text-[11px] font-sans font-normal text-[var(--text-muted)]">
                          (Sedang Login)
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      {isAdmin && editingNameId === u.ID_User ? (
                        <div className="flex items-center gap-1.5 min-w-[180px]">
                          <input
                            type="text"
                            value={editingNameValue}
                            onChange={(e) => setEditingNameValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveName(u);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                cancelEditName();
                              }
                            }}
                            maxLength={120}
                            autoFocus
                            disabled={savingName}
                            aria-label={`Edit nama lengkap @${u.Username}`}
                            className="w-full min-w-[120px] px-2 py-1 rounded-md border border-emerald-500/60 app-surface-muted text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500 disabled:opacity-50"
                          />
                          <button
                            type="button"
                            onClick={() => void handleSaveName(u)}
                            disabled={savingName}
                            aria-label={`Simpan nama lengkap @${u.Username}`}
                            title="Simpan"
                            className="p-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50 shrink-0"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={cancelEditName}
                            disabled={savingName}
                            aria-label={`Batal edit nama lengkap @${u.Username}`}
                            title="Batal"
                            className="p-1 rounded-md border app-surface-muted text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50 shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : isAdmin ? (
                        <div className="inline-flex items-center gap-1.5 group">
                          <span>{u.Nama_Lengkap}</span>
                          <button
                            type="button"
                            onClick={() => startEditName(u)}
                            aria-label={`Edit nama lengkap @${u.Username}`}
                            title={`Edit nama lengkap @${u.Username}`}
                            className="p-1 rounded-md text-[var(--text-muted)] hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-[var(--bg-surface-muted)] cursor-pointer transition-colors"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <span>{u.Nama_Lengkap}</span>
                      )}
                    </td>
                    <td className="py-3 px-3 font-medium">{u.Role}</td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      {isAdmin && u.Password_Cipher ? (
                        <div className="inline-flex items-center gap-2">
                          <span className="font-mono select-all">
                            {isRevealed ? revealed : '••••••••'}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleToggleRevealPassword(u)}
                            aria-label={
                              isRevealed
                                ? `Sembunyikan kata sandi @${u.Username}`
                                : `Perlihatkan kata sandi @${u.Username}`
                            }
                            title={isRevealed ? 'Sembunyikan kata sandi' : 'Perlihatkan kata sandi'}
                            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)] cursor-pointer"
                          >
                            {isRevealed ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ) : (
                        <span className="text-[var(--text-muted)]">
                          Terenkripsi (klik Ganti Sandi)
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <button
                        type="button"
                        onClick={() => void handleToggleUserStatus(u)}
                        disabled={!isAdmin}
                        title="Klik untuk ubah status Aktif / Nonaktif"
                        className={`font-semibold cursor-pointer hover:underline disabled:cursor-not-allowed ${
                          u.Status === 'Aktif'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-500'
                        }`}
                      >
                        {u.Status}
                      </button>
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => openPasswordModal(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border app-surface-muted text-xs font-medium text-[var(--text-primary)] hover:opacity-80 cursor-pointer whitespace-nowrap"
                            title={`Ganti kata sandi @${u.Username}`}
                          >
                            <KeyRound className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <span>Ganti Sandi</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteUser(u)}
                          disabled={!isAdmin || isSelf || staffUsers.length <= 1}
                          className="p-1.5 rounded-lg border app-surface-muted text-red-500 hover:opacity-80 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          title={isSelf ? 'Akun sedang login' : 'Hapus User'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {passwordModalUser && isAdmin && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-ganti-sandi-title"
        >
          <div className="w-full max-w-md rounded-2xl border app-surface shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="modal-ganti-sandi-title" className="text-base font-bold">
                  Ganti Kata Sandi Petugas
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  @{passwordModalUser.Username} · {passwordModalUser.Nama_Lengkap} ({passwordModalUser.Role})
                </p>
              </div>
              <button
                type="button"
                onClick={closePasswordModal}
                disabled={updatingPassword}
                aria-label="Tutup modal ganti sandi"
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted)] text-[var(--text-muted)] cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-500">
                {modalError}
              </div>
            )}

            <form onSubmit={handleUpdatePassword} className="space-y-4 text-xs">
              <div className="space-y-1.5">
                <label className="block font-semibold text-[var(--text-secondary)]">
                  Kata Sandi Baru
                </label>
                <div className="relative">
                  <input
                    type={showModalNewPassword ? 'text' : 'password'}
                    value={newPasswordValue}
                    onChange={(e) => setNewPasswordValue(e.target.value)}
                    required
                    minLength={6}
                    maxLength={128}
                    autoFocus
                    placeholder="Minimal 6 karakter"
                    className="w-full pl-3 pr-9 py-2.5 rounded-lg border app-surface-muted"
                  />
                  <button
                    type="button"
                    onClick={() => setShowModalNewPassword((prev) => !prev)}
                    aria-label={
                      showModalNewPassword ? 'Sembunyikan sandi baru' : 'Perlihatkan sandi baru'
                    }
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer p-0.5"
                  >
                    {showModalNewPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-semibold text-[var(--text-secondary)]">
                  Konfirmasi Kata Sandi Baru
                </label>
                <div className="relative">
                  <input
                    type={showModalConfirmPassword ? 'text' : 'password'}
                    value={confirmPasswordValue}
                    onChange={(e) => setConfirmPasswordValue(e.target.value)}
                    required
                    minLength={6}
                    maxLength={128}
                    placeholder="Ulangi kata sandi baru"
                    className="w-full pl-3 pr-9 py-2.5 rounded-lg border app-surface-muted"
                  />
                  <button
                    type="button"
                    onClick={() => setShowModalConfirmPassword((prev) => !prev)}
                    aria-label={
                      showModalConfirmPassword
                        ? 'Sembunyikan konfirmasi sandi'
                        : 'Perlihatkan konfirmasi sandi'
                    }
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer p-0.5"
                  >
                    {showModalConfirmPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closePasswordModal}
                  disabled={updatingPassword}
                  className="px-4 py-2 rounded-lg border app-surface-muted font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={updatingPassword}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {updatingPassword ? 'Menyimpan...' : 'Simpan Kata Sandi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
