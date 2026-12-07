import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Edit3,
  FileSpreadsheet,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  deletePelangganDoc,
  importAllSheetsToFirestore,
  savePelangganDoc,
} from '../services/firestoreService.ts';
import {
  buildCustomerVoiceText,
  markCustomerPending,
  speakCustomerAnnouncement,
  unmarkCustomerPending,
  unlockAudioPlayback,
} from '../utils/aiVoice.ts';
import { formatRupiah, formatShortDateId, normalizeWaNumber } from '../utils/format.ts';
import {
  exportAllSheetsToExcel,
  exportPelangganTemplate,
  exportSingleTable,
  parseAnyBackupFile,
} from '../utils/sheetExport.ts';
import type {
  Pelanggan,
  Pembayaran,
  Pengeluaran,
  ServiceStatus,
  SettingsMap,
  UserAccount,
  UserRole,
} from '../types.ts';

interface PelangganViewProps {
  ownerUid: string;
  customers: Pelanggan[];
  pembayaranList: Pembayaran[];
  pengeluaranList: Pengeluaran[];
  staffList: UserAccount[];
  settings: Partial<SettingsMap>;
  userRole: UserRole;
}

const EMPTY_FORM: Omit<Pelanggan, 'ID_Pelanggan'> & { ID_Pelanggan?: string } = {
  ID_Pelanggan: '',
  Nama: '',
  Alamat: '',
  No_WA: '',
  Paket_Internet: 'Home 20 Mbps',
  Harga_Langganan: 150000,
  Tanggal_Jatuh_Tempo: 10,
  Status_Layanan: 'Aktif',
  Janji_Bayar: '',
  Catatan_Janji_Bayar: '',
};

export const PelangganView: React.FC<PelangganViewProps> = ({
  ownerUid,
  customers,
  pembayaranList,
  pengeluaranList,
  staffList,
  settings,
  userRole,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ServiceStatus>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Pelanggan | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isAdmin = userRole === 'Admin';
  const canEditStatus = userRole === 'Admin' || userRole === 'Teknisi';

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (statusFilter !== 'ALL' && c.Status_Layanan !== statusFilter) return false;
      if (
        q &&
        !c.Nama.toLowerCase().includes(q) &&
        !c.ID_Pelanggan.toLowerCase().includes(q) &&
        !c.Alamat.toLowerCase().includes(q) &&
        !c.No_WA.includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [customers, statusFilter, search]);

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEdit = (cust: Pelanggan) => {
    setEditingId(cust.ID_Pelanggan);
    setForm({
      ...cust,
      Janji_Bayar: cust.Janji_Bayar || '',
      Catatan_Janji_Bayar: cust.Catatan_Janji_Bayar || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    unlockAudioPlayback();
    const pendingKey = editingId ? editingId : `new:${form.Nama}`;
    markCustomerPending(pendingKey);
    setSaving(true);
    setNotice(null);
    try {
      const payload = {
        ...form,
        No_WA: normalizeWaNumber(form.No_WA),
      };
      const voiceEnabled = settings.AI_VOICE_ENABLED !== 'false';
      const voiceName = settings.AI_VOICE_NAME || 'Kore';
      const engine = settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';

      if (editingId) {
        const prevCust = customers.find((c) => c.ID_Pelanggan === editingId);
        await savePelangganDoc(ownerUid, customers, { ...payload, ID_Pelanggan: editingId }, true);
        setNotice({ type: 'success', text: `Data pelanggan ${editingId} berhasil diperbarui & tersinkron.` });
        if (voiceEnabled && prevCust) {
          if (payload.Status_Layanan && prevCust.Status_Layanan !== payload.Status_Layanan) {
            const text = buildCustomerVoiceText('status', {
              nama: payload.Nama || prevCust.Nama,
              status: payload.Status_Layanan,
              isRemote: false,
            });
            void speakCustomerAnnouncement(text, voiceName, engine);
          } else if (payload.Janji_Bayar && prevCust.Janji_Bayar !== payload.Janji_Bayar) {
            const text = buildCustomerVoiceText('janji', {
              nama: payload.Nama || prevCust.Nama,
              janjiBayar: payload.Janji_Bayar,
              isRemote: false,
            });
            void speakCustomerAnnouncement(text, voiceName, engine);
          }
        }
      } else {
        await savePelangganDoc(ownerUid, customers, payload, false);
        setNotice({ type: 'success', text: 'Pelanggan baru berhasil ditambahkan ke cloud.' });
        if (voiceEnabled) {
          const text = buildCustomerVoiceText('baru', {
            nama: payload.Nama,
            paket: payload.Paket_Internet,
            isRemote: false,
          });
          void speakCustomerAnnouncement(text, voiceName, engine);
        }
      }
      setModalOpen(false);
    } catch (err) {
      unmarkCustomerPending(pendingKey);
      setNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatus = async (cust: Pelanggan, nextStatus: ServiceStatus) => {
    if (cust.Status_Layanan === nextStatus) return;
    unlockAudioPlayback();
    markCustomerPending(cust.ID_Pelanggan);
    try {
      await savePelangganDoc(
        ownerUid,
        customers,
        { ID_Pelanggan: cust.ID_Pelanggan, Status_Layanan: nextStatus },
        true
      );
      if (settings.AI_VOICE_ENABLED !== 'false') {
        const text = buildCustomerVoiceText('status', {
          nama: cust.Nama,
          status: nextStatus,
          isRemote: false,
        });
        void speakCustomerAnnouncement(
          text,
          settings.AI_VOICE_NAME || 'Kore',
          settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini'
        );
      }
    } catch (err) {
      unmarkCustomerPending(cust.ID_Pelanggan);
      setNotice({ type: 'error', text: (err as Error).message });
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setNotice(null);
    try {
      await deletePelangganDoc(ownerUid, deleteTarget.ID_Pelanggan);
      setNotice({
        type: 'success',
        text: `Pelanggan ${deleteTarget.Nama} (${deleteTarget.ID_Pelanggan}) berhasil dihapus.`,
      });
      setDeleteTarget(null);
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setDeleting(false);
    }
  };

  const handleExportAll5Sheets = () => {
    try {
      const pengaturanRows = Object.entries(settings).map(([Key, Value]) => ({
        Key,
        Value: String(Value ?? ''),
      }));
      exportAllSheetsToExcel({
        Users: staffList.map((u) => ({
          ID_User: u.ID_User,
          Username: u.Username,
          Nama_Lengkap: u.Nama_Lengkap,
          Role: u.Role,
          Status: u.Status,
        })),
        Pelanggan: customers as unknown as Array<Record<string, unknown>>,
        Pembayaran: pembayaranList as unknown as Array<Record<string, unknown>>,
        Pengeluaran: pengeluaranList as unknown as Array<Record<string, unknown>>,
        Pengaturan: pengaturanRows,
      });
      setNotice({ type: 'success', text: 'Workbook 5-Sheet Excel berhasil diunduh.' });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { payload } = await parseAnyBackupFile(file);
      const imported = await importAllSheetsToFirestore(ownerUid, payload);
      setNotice({
        type: 'success',
        text: `Impor selesai: ${imported.pelanggan} pelanggan, ${imported.pembayaran} pembayaran, ${imported.pengeluaran} pengeluaran, ${imported.absensi} absensi, ${imported.pengaturan} pengaturan, ${imported.users} user.`,
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Data Pelanggan &amp; Impor/Ekspor Sheet</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Nomor WhatsApp otomatis dinormalisasi ke format 628xxx
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.xlsx,.xls,.csv"
                onChange={handleImportFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => exportPelangganTemplate()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface text-xs font-semibold hover:opacity-80 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Template Excel</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface text-xs font-semibold hover:opacity-80 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Impor Excel/CSV</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportSingleTable(
                    customers as unknown as Array<Record<string, unknown>>,
                    'Pelanggan',
                    'xlsx'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface text-xs font-semibold hover:opacity-80 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Ekspor Pelanggan</span>
              </button>
              <button
                type="button"
                onClick={handleExportAll5Sheets}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface text-xs font-semibold hover:opacity-80 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-emerald-500" />
                <span>Ekspor 5 Sheet</span>
              </button>
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Pelanggan</span>
              </button>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-lg border text-xs ${
            notice.type === 'success'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
              : 'border-red-500/40 bg-red-500/10 text-red-500'
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="p-5 rounded-xl border app-surface space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg border app-surface-muted w-fit">
            {(['ALL', 'Aktif', 'Isolir', 'Nonaktif'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  statusFilter === st ? 'bg-emerald-600 text-white' : 'text-[var(--text-secondary)]'
                }`}
              >
                {st === 'ALL' ? 'Semua' : st}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari ID, nama, WA, alamat..."
              className="w-full pl-8 pr-3 py-2 rounded-lg border app-surface-muted text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
                <th className="py-2.5 pr-3 font-medium">ID</th>
                <th className="py-2.5 px-3 font-medium">Nama &amp; Alamat</th>
                <th className="py-2.5 px-3 font-medium">No. WA</th>
                <th className="py-2.5 px-3 font-medium">Paket &amp; JT</th>
                <th className="py-2.5 px-3 font-medium text-right">Harga</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                {canEditStatus && <th className="py-2.5 pl-3 font-medium text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[var(--text-muted)]">
                    Tidak ada data pelanggan yang cocok.
                  </td>
                </tr>
              )}
              {filtered.map((c) => (
                <tr key={c.ID_Pelanggan} className="hover:bg-[var(--bg-surface-muted)]/60">
                  <td className="py-3 pr-3 font-mono font-semibold whitespace-nowrap">{c.ID_Pelanggan}</td>
                  <td className="py-3 px-3">
                    <div className="font-semibold">{c.Nama}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{c.Alamat}</div>
                  </td>
                  <td className="py-3 px-3 font-mono whitespace-nowrap">+{c.No_WA}</td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <div>{c.Paket_Internet}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Jatuh Tempo Tgl {c.Tanggal_Jatuh_Tempo}
                    </div>
                    {c.Janji_Bayar && (
                      <div className="text-[11px] text-sky-600 dark:text-sky-400">
                        Janji bayar: {formatShortDateId(c.Janji_Bayar)}
                        {c.Catatan_Janji_Bayar ? ` · ${c.Catatan_Janji_Bayar}` : ''}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                    {formatRupiah(c.Harga_Langganan)}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    {canEditStatus ? (
                      <select
                        value={c.Status_Layanan}
                        onChange={(e) => handleQuickStatus(c, e.target.value as ServiceStatus)}
                        aria-label={`Ubah status ${c.Nama}`}
                        className={`px-2 py-1 rounded-md border app-surface-muted text-xs font-semibold ${
                          c.Status_Layanan === 'Aktif'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : c.Status_Layanan === 'Isolir'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-red-500'
                        }`}
                      >
                        <option value="Aktif">Aktif</option>
                        <option value="Isolir">Isolir</option>
                        <option value="Nonaktif">Nonaktif</option>
                      </select>
                    ) : (
                      <span>{c.Status_Layanan}</span>
                    )}
                  </td>
                  {canEditStatus && (
                    <td className="py-3 pl-3 text-right whitespace-nowrap">
                      {isAdmin && (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            title="Edit Pelanggan"
                            className="p-1.5 rounded-lg border app-surface-muted hover:opacity-80 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(c)}
                            title="Hapus Pelanggan"
                            className="p-1.5 rounded-lg border app-surface-muted text-red-500 hover:opacity-80 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-xl border app-surface overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
              <h3 className="text-sm font-bold">
                {editingId ? `Edit Pelanggan ${editingId}` : 'Tambah Pelanggan Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">ID Pelanggan (opsional)</label>
                  <input
                    type="text"
                    value={form.ID_Pelanggan || ''}
                    onChange={(e) => setForm({ ...form, ID_Pelanggan: e.target.value })}
                    disabled={Boolean(editingId)}
                    placeholder="Otomatis (PLG-XXX)"
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Nama Lengkap</label>
                  <input
                    type="text"
                    value={form.Nama}
                    onChange={(e) => setForm({ ...form, Nama: e.target.value })}
                    required
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium mb-1">Alamat</label>
                <input
                  type="text"
                  value={form.Alamat}
                  onChange={(e) => setForm({ ...form, Alamat: e.target.value })}
                  required
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">No. WhatsApp (otomatis 628xxx)</label>
                  <input
                    type="text"
                    value={form.No_WA}
                    onChange={(e) => setForm({ ...form, No_WA: e.target.value })}
                    required
                    placeholder="081234567890"
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Paket Internet</label>
                  <input
                    type="text"
                    value={form.Paket_Internet}
                    onChange={(e) => setForm({ ...form, Paket_Internet: e.target.value })}
                    required
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium mb-1">Harga Langganan (Rp)</label>
                  <input
                    type="number"
                    value={form.Harga_Langganan}
                    onChange={(e) => setForm({ ...form, Harga_Langganan: Number(e.target.value) })}
                    required
                    min={0}
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Jatuh Tempo (1–28)</label>
                  <input
                    type="number"
                    value={form.Tanggal_Jatuh_Tempo}
                    onChange={(e) =>
                      setForm({ ...form, Tanggal_Jatuh_Tempo: Number(e.target.value) })
                    }
                    required
                    min={1}
                    max={28}
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Status Layanan</label>
                  <select
                    value={form.Status_Layanan}
                    onChange={(e) =>
                      setForm({ ...form, Status_Layanan: e.target.value as ServiceStatus })
                    }
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                  >
                    <option value="Aktif">Aktif</option>
                    <option value="Isolir">Isolir</option>
                    <option value="Nonaktif">Nonaktif</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-medium">Janji Bayar (Opsional)</label>
                    {form.Janji_Bayar && (
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, Janji_Bayar: '', Catatan_Janji_Bayar: '' })}
                        className="text-[11px] text-red-500 hover:underline cursor-pointer"
                      >
                        Hapus jadwal
                      </button>
                    )}
                  </div>
                  <input
                    type="date"
                    value={form.Janji_Bayar || ''}
                    onChange={(e) => setForm({ ...form, Janji_Bayar: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Catatan Janji Bayar</label>
                  <input
                    type="text"
                    value={form.Catatan_Janji_Bayar || ''}
                    onChange={(e) => setForm({ ...form, Catatan_Janji_Bayar: e.target.value })}
                    maxLength={200}
                    placeholder="Misal: Konfirmasi telat sampai tgl 25"
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border app-surface-muted font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Pelanggan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Customer Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-xl border app-surface overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
              <div className="flex items-center gap-2 text-red-500">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <h3 className="text-sm font-bold">Konfirmasi Hapus Pelanggan</h3>
              </div>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="p-1 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <p className="text-[var(--text-secondary)] leading-relaxed">
                Apakah Anda yakin ingin menghapus data pelanggan berikut? Data yang sudah dihapus tidak dapat dikembalikan.
              </p>

              <div className="p-3.5 rounded-lg border border-red-500/30 bg-red-500/5 space-y-1">
                <div className="font-bold text-sm">{deleteTarget.Nama}</div>
                <div className="font-mono text-[11px] text-[var(--text-muted)]">
                  ID: {deleteTarget.ID_Pelanggan} · {deleteTarget.Paket_Internet}
                </div>
                {deleteTarget.Alamat && (
                  <div className="text-[11px] text-[var(--text-muted)]">{deleteTarget.Alamat}</div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 rounded-lg border app-surface-muted font-semibold cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {deleting ? 'Menghapus...' : 'Ya, Hapus Pelanggan'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
