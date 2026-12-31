import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  Plus,
  Search,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  deletePelangganDoc,
  importAllSheetsToFirestore,
  savePelangganDoc,
  syncPublicLocationSnapshot,
} from '../services/firestoreService.ts';
import {
  buildCustomerVoiceText,
  markCustomerPending,
  speakCustomerAnnouncement,
  unmarkCustomerPending,
  unlockAudioPlayback,
} from '../utils/aiVoice.ts';
import { apiFetch } from '../utils/api.ts';
import {
  buildGoogleMapsDirectionsUrl,
  buildPublicLocationUrl,
  buildShortLocationCode,
  formatRupiah,
  formatShortDateId,
  formatUserFriendlyError,
  getTodayDate,
  isShortGoogleMapsUrl,
  isValidCoordPair,
  normalizeWaNumber,
  parseGoogleMapsCoords,
} from '../utils/format.ts';
import {
  exportAllSheetsToExcel,
  exportPelangganTemplate,
  exportSingleTable,
  parseAnyBackupFile,
} from '../utils/sheetExport.ts';
import { CustomerLocationMap } from './CustomerLocationMap.tsx';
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
  onOpenPublicLocation?: (locationId: string) => void;
}

const EMPTY_FORM: Omit<Pelanggan, 'ID_Pelanggan'> & { ID_Pelanggan?: string } = {
  ID_Pelanggan: '',
  Nama: '',
  Alamat: '',
  No_WA: '',
  Paket_Internet: 'Home 20 Mbps',
  Harga_Langganan: 150000,
  Tanggal_Jatuh_Tempo: 10,
  Tanggal_Pemasangan: '',
  Status_Layanan: 'Aktif',
  Janji_Bayar: '',
  Catatan_Janji_Bayar: '',
  Maps_Url: '',
  Lat: null,
  Lng: null,
};

export const PelangganView: React.FC<PelangganViewProps> = ({
  ownerUid,
  customers,
  pembayaranList,
  pengeluaranList,
  staffList,
  settings,
  userRole,
  onOpenPublicLocation,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ServiceStatus>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [resolvingMapsUrl, setResolvingMapsUrl] = useState(false);
  const [mapsResolveNote, setMapsResolveNote] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Pelanggan | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [mapViewerTarget, setMapViewerTarget] = useState<Pelanggan | null>(null);
  const [shareTarget, setShareTarget] = useState<{
    customer: Pelanggan;
    locationId: string;
    publicUrl: string;
    gmapsUrl: string;
    syncing: boolean;
    syncError: string;
  } | null>(null);
  const [techWaInput, setTechWaInput] = useState('');
  const [copiedShareLink, setCopiedShareLink] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isAdmin = userRole === 'Admin';
  const canEditStatus = isAdmin;
  const canViewActions = isAdmin || userRole === 'Teknisi';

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

  const resolveShortMapsLink = async (
    rawUrl: string,
    quiet = false
  ): Promise<{ lat: number; lng: number; resolvedUrl: string } | null> => {
    const clean = rawUrl.trim();
    if (!isShortGoogleMapsUrl(clean)) return null;
    setResolvingMapsUrl(true);
    if (!quiet) setMapsResolveNote('');
    try {
      const res = await apiFetch<{ resolvedUrl?: string; lat?: number | null; lng?: number | null }>(
        '/api/maps/resolve',
        {
          method: 'POST',
          body: JSON.stringify({ url: clean }),
        }
      );
      if (isValidCoordPair(res.lat, res.lng)) {
        const lat = Number(res.lat);
        const lng = Number(res.lng);
        setForm((prev) =>
          prev.Maps_Url?.trim() === clean
            ? { ...prev, Lat: lat, Lng: lng }
            : prev
        );
        setMapsResolveNote('Koordinat titik otomatis terbaca dari link pendek Google Maps.');
        return { lat, lng, resolvedUrl: res.resolvedUrl || clean };
      }
      if (!quiet) {
        setMapsResolveNote(
          'Link pendek valid, namun belum memuat koordinat titik. Anda bisa memilih titik di peta atau langsung Simpan.'
        );
      }
      return null;
    } catch {
      if (!quiet) {
        setMapsResolveNote(
          'Koordinat otomatis tidak tersedia; link Google Maps tetap dapat disimpan langsung.'
        );
      }
      return null;
    } finally {
      setResolvingMapsUrl(false);
    }
  };

  const openCreate = () => {
    if (!isAdmin) return;
    setEditingId(null);
    setForm({ ...EMPTY_FORM, Tanggal_Pemasangan: getTodayDate() });
    setShowMapPicker(false);
    setSaveError('');
    setMapsResolveNote('');
    setResolvingMapsUrl(false);
    setModalOpen(true);
  };

  const openEdit = (cust: Pelanggan) => {
    if (!isAdmin) return;
    setEditingId(cust.ID_Pelanggan);
    setSaveError('');
    setMapsResolveNote('');
    setResolvingMapsUrl(false);
    const parsedFromUrl =
      !isValidCoordPair(cust.Lat, cust.Lng) && cust.Maps_Url
        ? parseGoogleMapsCoords(cust.Maps_Url)
        : null;
    const initialLat = isValidCoordPair(cust.Lat, cust.Lng)
      ? Number(cust.Lat)
      : parsedFromUrl?.lat ?? null;
    const initialLng = isValidCoordPair(cust.Lat, cust.Lng)
      ? Number(cust.Lng)
      : parsedFromUrl?.lng ?? null;

    setForm({
      ...cust,
      Tanggal_Pemasangan: cust.Tanggal_Pemasangan || '',
      Janji_Bayar: cust.Janji_Bayar || '',
      Catatan_Janji_Bayar: cust.Catatan_Janji_Bayar || '',
      Maps_Url: cust.Maps_Url || '',
      Lat: initialLat,
      Lng: initialLng,
    });
    setShowMapPicker(Boolean(cust.Maps_Url || isValidCoordPair(initialLat, initialLng)));
    setModalOpen(true);
    if (!isValidCoordPair(initialLat, initialLng) && cust.Maps_Url && isShortGoogleMapsUrl(cust.Maps_Url)) {
      void resolveShortMapsLink(cust.Maps_Url, true);
    }
  };

  const handleOpenShareWa = async (cust: Pelanggan) => {
    const locationId = buildShortLocationCode(ownerUid, cust.ID_Pelanggan);
    const publicUrl = buildPublicLocationUrl(
      settings.LINK_INVOICE_BASE,
      cust.ID_Pelanggan,
      ownerUid
    );
    const gmapsUrl = buildGoogleMapsDirectionsUrl({
      lat: cust.Lat,
      lng: cust.Lng,
      mapsUrl: cust.Maps_Url,
      address: cust.Alamat,
    });
    setCopiedShareLink(false);
    setShareTarget({
      customer: cust,
      locationId,
      publicUrl,
      gmapsUrl,
      syncing: true,
      syncError: '',
    });

    try {
      await syncPublicLocationSnapshot(ownerUid, cust, settings);
      setShareTarget((prev) =>
        prev && prev.customer.ID_Pelanggan === cust.ID_Pelanggan
          ? { ...prev, syncing: false }
          : prev
      );
    } catch (err) {
      setShareTarget((prev) =>
        prev && prev.customer.ID_Pelanggan === cust.ID_Pelanggan
          ? {
              ...prev,
              syncing: false,
              syncError:
                formatUserFriendlyError(err) ||
                'Gagal menyinkronkan kartu lokasi online. Gunakan link Google Maps langsung.',
            }
          : prev
      );
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    unlockAudioPlayback();
    const pendingKey = editingId ? editingId : `new:${form.Nama}`;
    markCustomerPending(pendingKey);
    setSaving(true);
    setSaveError('');
    setNotice(null);
    try {
      let resolvedLat = form.Lat ?? null;
      let resolvedLng = form.Lng ?? null;
      const trimmedMapsUrl = (form.Maps_Url || '').trim();
      if (trimmedMapsUrl && !isValidCoordPair(resolvedLat, resolvedLng) && isShortGoogleMapsUrl(trimmedMapsUrl)) {
        const resolved = await resolveShortMapsLink(trimmedMapsUrl, true);
        if (resolved) {
          resolvedLat = resolved.lat;
          resolvedLng = resolved.lng;
        }
      }

      const payload = {
        ...form,
        Maps_Url: trimmedMapsUrl,
        Lat: resolvedLat,
        Lng: resolvedLng,
        No_WA: normalizeWaNumber(form.No_WA),
      };
      const voiceEnabled = settings.AI_VOICE_ENABLED !== 'false';
      const voiceName = settings.AI_VOICE_NAME || 'Kore';
      const engine = settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';

      if (editingId) {
        const prevCust = customers.find((c) => c.ID_Pelanggan === editingId);
        const nextCust = { ...payload, ID_Pelanggan: editingId };
        await savePelangganDoc(ownerUid, customers, nextCust, true);
        if (nextCust.Maps_Url || isValidCoordPair(nextCust.Lat, nextCust.Lng)) {
          void syncPublicLocationSnapshot(ownerUid, nextCust as Pelanggan, settings).catch(() => {});
        }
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
      const friendly = formatUserFriendlyError(err);
      setSaveError(friendly);
      setNotice({ type: 'error', text: friendly });
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatus = async (cust: Pelanggan, nextStatus: ServiceStatus) => {
    if (!canEditStatus || cust.Status_Layanan === nextStatus) return;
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
      setNotice({ type: 'error', text: formatUserFriendlyError(err) });
    }
  };

  const handleConfirmDelete = async () => {
    if (!isAdmin || !deleteTarget || deleting) return;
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
      setNotice({ type: 'error', text: formatUserFriendlyError(err) });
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
      setNotice({ type: 'error', text: formatUserFriendlyError(err) });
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
          className={`p-3.5 rounded-lg border text-xs break-words overflow-hidden ${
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
                {canViewActions && <th className="py-2.5 pl-3 font-medium text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={canViewActions ? 7 : 6} className="py-10 text-center text-[var(--text-muted)]">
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
                    {c.Tanggal_Pemasangan && (
                      <div className="text-[11px] text-[var(--text-muted)]">
                        Pasang: {formatShortDateId(c.Tanggal_Pemasangan)}
                      </div>
                    )}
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
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md border app-surface-muted text-xs font-semibold ${
                          c.Status_Layanan === 'Aktif'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : c.Status_Layanan === 'Isolir'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-red-500'
                        }`}
                      >
                        {c.Status_Layanan}
                      </span>
                    )}
                  </td>
                  {canViewActions && (
                    <td className="py-3 pl-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setMapViewerTarget(c)}
                          title="Lihat Peta & Rute Pelanggan"
                          aria-label={`Peta lokasi ${c.Nama}`}
                          className={`p-1.5 rounded-lg border cursor-pointer transition-colors ${
                            isValidCoordPair(c.Lat, c.Lng) || Boolean(c.Maps_Url)
                              ? 'border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20'
                              : 'app-surface-muted text-[var(--text-muted)] hover:opacity-80'
                          }`}
                        >
                          <MapPin className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleOpenShareWa(c)}
                          title="Bagikan Lokasi & Rute via WhatsApp"
                          aria-label={`Bagikan lokasi ${c.Nama} ke WhatsApp`}
                          className="p-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 cursor-pointer transition-colors"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </button>
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(c)}
                              title="Edit Pelanggan"
                              aria-label={`Edit ${c.Nama}`}
                              className="p-1.5 rounded-lg border app-surface-muted hover:opacity-80 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(c)}
                              title="Hapus Pelanggan"
                              aria-label={`Hapus ${c.Nama}`}
                              className="p-1.5 rounded-lg border app-surface-muted text-red-500 hover:opacity-80 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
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
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-sm">
          <div className="min-h-full w-full flex items-center justify-center p-3 sm:p-4">
            <div className="w-full max-w-xl max-h-[90dvh] my-auto flex flex-col rounded-xl border app-surface overflow-hidden shadow-2xl">
              <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-[var(--border-hairline)] shrink-0">
                <h3 className="text-sm font-bold truncate">
                  {editingId ? `Edit Pelanggan ${editingId}` : 'Tambah Pelanggan Baru'}
                </h3>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="p-1 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSave} className="p-4 sm:p-5 space-y-3.5 text-xs overflow-y-auto">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium mb-1">ID Pelanggan (opsional)</label>
                    <input
                      type="text"
                      value={form.ID_Pelanggan || ''}
                      onChange={(e) => setForm({ ...form, ID_Pelanggan: e.target.value })}
                      disabled={Boolean(editingId)}
                      placeholder="Otomatis (PLG-XXX)"
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono text-base sm:text-xs disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Nama Lengkap</label>
                    <input
                      type="text"
                      value={form.Nama}
                      onChange={(e) => setForm({ ...form, Nama: e.target.value })}
                      required
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted text-base sm:text-xs"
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
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted text-base sm:text-xs"
                  />
                </div>

                {/* Lokasi Google Maps & Koordinat */}
                <div className="p-3 rounded-xl border app-surface-muted space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="font-semibold flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>URL / Titik Lokasi Google Maps (Opsional)</span>
                    </label>
                    <div className="flex items-center gap-2">
                      {(form.Maps_Url || isValidCoordPair(form.Lat, form.Lng)) && (
                        <button
                          type="button"
                          onClick={() => {
                            setMapsResolveNote('');
                            setForm({ ...form, Maps_Url: '', Lat: null, Lng: null });
                          }}
                          className="text-[11px] text-red-500 hover:underline cursor-pointer"
                        >
                          Hapus Pin
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowMapPicker((prev) => !prev)}
                        className="text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        {showMapPicker ? 'Sembunyikan Peta' : 'Pilih Titik di Peta'}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={form.Maps_Url || ''}
                      onChange={(e) => {
                        const nextUrl = e.target.value;
                        const parsed = parseGoogleMapsCoords(nextUrl);
                        setMapsResolveNote('');
                        setForm((prev) => ({
                          ...prev,
                          Maps_Url: nextUrl,
                          ...(parsed ? { Lat: parsed.lat, Lng: parsed.lng } : {}),
                        }));
                        if (!parsed && isShortGoogleMapsUrl(nextUrl)) {
                          void resolveShortMapsLink(nextUrl);
                        }
                      }}
                      maxLength={500}
                      placeholder="Tempel link Google Maps atau koordinat (-6.2088, 106.8456)"
                      className="w-full px-3 py-2 rounded-lg border app-surface font-mono text-base sm:text-[11px]"
                    />
                    {form.Maps_Url && isShortGoogleMapsUrl(form.Maps_Url) && !isValidCoordPair(form.Lat, form.Lng) && (
                      <button
                        type="button"
                        disabled={resolvingMapsUrl}
                        onClick={() => void resolveShortMapsLink(form.Maps_Url || '')}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 text-[11px] font-semibold shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        {resolvingMapsUrl && <Loader2 className="w-3 h-3 animate-spin" />}
                        <span>{resolvingMapsUrl ? 'Mendeteksi...' : 'Deteksi Titik'}</span>
                      </button>
                    )}
                  </div>

                  {resolvingMapsUrl && (
                    <div className="flex items-center gap-1.5 text-[11px] text-sky-600 dark:text-sky-400">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Membaca koordinat dari tautan pendek Google Maps...</span>
                    </div>
                  )}

                  {!resolvingMapsUrl && mapsResolveNote && (
                    <div className="text-[11px] text-[var(--text-muted)] break-words">
                      {mapsResolveNote}
                    </div>
                  )}

                  {isValidCoordPair(form.Lat, form.Lng) && (
                    <div className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                      Koordinat pin tersimpan: {Number(form.Lat).toFixed(6)}, {Number(form.Lng).toFixed(6)}
                    </div>
                  )}

                  {showMapPicker && (
                    <div className="pt-1">
                      <CustomerLocationMap
                        mode="picker"
                        customerLat={form.Lat}
                        customerLng={form.Lng}
                        customerName={form.Nama || 'Titik Rumah Pelanggan'}
                        heightClass="h-52 sm:h-60"
                        onSelectLocation={(lat, lng) => {
                          setMapsResolveNote('');
                          setForm((prev) => ({
                            ...prev,
                            Lat: lat,
                            Lng: lng,
                            Maps_Url: `https://www.google.com/maps?q=${lat},${lng}`,
                          }));
                        }}
                      />
                    </div>
                  )}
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
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono text-base sm:text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Paket Internet</label>
                    <input
                      type="text"
                      value={form.Paket_Internet}
                      onChange={(e) => setForm({ ...form, Paket_Internet: e.target.value })}
                      required
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted text-base sm:text-xs"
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
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono text-base sm:text-xs"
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
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono text-base sm:text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Status Layanan</label>
                    <select
                      value={form.Status_Layanan}
                      onChange={(e) =>
                        setForm({ ...form, Status_Layanan: e.target.value as ServiceStatus })
                      }
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted text-base sm:text-xs"
                    >
                      <option value="Aktif">Aktif</option>
                      <option value="Isolir">Isolir</option>
                      <option value="Nonaktif">Nonaktif</option>
                    </select>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-medium">
                      Tanggal Pemasangan (Tgl / Bln / Thn)
                    </label>
                    {form.Tanggal_Pemasangan && (
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, Tanggal_Pemasangan: '' })}
                        className="text-[11px] text-red-500 hover:underline cursor-pointer"
                      >
                        Hapus tanggal
                      </button>
                    )}
                  </div>
                  <input
                    type="date"
                    value={form.Tanggal_Pemasangan || ''}
                    onChange={(e) => setForm({ ...form, Tanggal_Pemasangan: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono text-base sm:text-xs"
                  />
                  <p className="text-[11px] text-[var(--text-muted)] mt-1">
                    Tagihan bulan sebelum pemasangan tidak terbaca isolir atau tunggakan.
                  </p>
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
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono text-base sm:text-xs"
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
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted text-base sm:text-xs"
                    />
                  </div>
                </div>

                {saveError && (
                  <div className="p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-300 text-xs leading-relaxed break-words">
                    {saveError}
                  </div>
                )}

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
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {saving ? 'Menyimpan...' : 'Simpan Pelanggan'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Map & Route Viewer Modal */}
      {mapViewerTarget && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-sm"
          onClick={() => setMapViewerTarget(null)}
        >
          <div className="min-h-full w-full flex items-center justify-center p-3 sm:p-4">
            <div
              className="w-full max-w-2xl max-h-[90dvh] my-auto flex flex-col rounded-xl border app-surface overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-[var(--border-hairline)] shrink-0">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold truncate flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-sky-500 shrink-0" />
                    <span>Peta &amp; Rute · {mapViewerTarget.Nama}</span>
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)] truncate">
                    {mapViewerTarget.ID_Pelanggan} · {mapViewerTarget.Alamat}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMapViewerTarget(null)}
                  className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer shrink-0"
                  aria-label="Tutup peta lokasi"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto text-xs">
                <CustomerLocationMap
                  mode="route"
                  customerLat={mapViewerTarget.Lat}
                  customerLng={mapViewerTarget.Lng}
                  customerName={mapViewerTarget.Nama}
                  customerAddress={mapViewerTarget.Alamat}
                  mapsUrl={mapViewerTarget.Maps_Url}
                  heightClass="h-64 sm:h-80"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-hairline)]">
                  <div className="text-[11px] text-[var(--text-muted)]">
                    WA Pelanggan: <span className="font-mono">+{mapViewerTarget.No_WA}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const target = mapViewerTarget;
                        setMapViewerTarget(null);
                        void handleOpenShareWa(target);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold hover:bg-emerald-500/20 cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Bagikan ke WA Teknisi</span>
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = mapViewerTarget;
                          setMapViewerTarget(null);
                          openEdit(target);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border app-surface-muted font-semibold hover:opacity-85 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Ubah Titik Peta</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Share Location & Route via WhatsApp Modal */}
      {shareTarget && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-sm"
          onClick={() => setShareTarget(null)}
        >
          <div className="min-h-full w-full flex items-center justify-center p-3 sm:p-4">
            <div
              className="w-full max-w-lg max-h-[90dvh] my-auto flex flex-col rounded-xl border app-surface overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-[var(--border-hairline)] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Share2 className="w-4 h-4 text-emerald-500 shrink-0" />
                <h3 className="text-sm font-bold truncate">
                  Bagikan Lokasi Teknisi · {shareTarget.customer.Nama}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShareTarget(null)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer shrink-0"
                aria-label="Tutup bagikan WhatsApp"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const cust = shareTarget.customer;
              const linkToShare = shareTarget.syncError
                ? shareTarget.gmapsUrl
                : shareTarget.publicUrl;
              const waLines = [
                `*TUGAS TEKNISI / LOKASI PELANGGAN*`,
                `Nama: ${cust.Nama} (${cust.ID_Pelanggan})`,
                `Paket: ${cust.Paket_Internet} · Status: ${cust.Status_Layanan}`,
                `No. WA Pelanggan: +${normalizeWaNumber(cust.No_WA)}`,
                `Alamat: ${cust.Alamat || '-'}`,
                '',
                `Buka Peta, Rute & Kontak Online (Tanpa Login):`,
                shareTarget.publicUrl,
                ...(shareTarget.gmapsUrl && shareTarget.gmapsUrl !== shareTarget.publicUrl
                  ? ['', `Navigasi Langsung Google Maps:`, shareTarget.gmapsUrl]
                  : []),
              ];
              const waText = waLines.join('\n');
              const targetWa = normalizeWaNumber(techWaInput);
              const waHref = targetWa
                ? `https://wa.me/${targetWa}?text=${encodeURIComponent(waText)}`
                : `https://api.whatsapp.com/send?text=${encodeURIComponent(waText)}`;

              return (
                <div className="p-4 sm:p-5 space-y-4 text-xs overflow-y-auto">
                  {shareTarget.syncing ? (
                    <div className="p-2.5 rounded-lg border app-surface-muted text-[var(--text-muted)]">
                      Menyiapkan link kartu peta &amp; rute online...
                    </div>
                  ) : shareTarget.syncError ? (
                    <div className="p-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 break-words">
                      {shareTarget.syncError}
                    </div>
                  ) : (
                    <div className="p-3 rounded-lg border border-emerald-500/35 bg-emerald-500/10 space-y-1.5">
                      <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                        Link Kartu Peta &amp; Rute Online Siap Dibagikan
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] truncate text-[var(--text-primary)]">
                          {shareTarget.publicUrl}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(linkToShare);
                              setCopiedShareLink(true);
                              window.setTimeout(() => setCopiedShareLink(false), 2000);
                            } catch {
                              // ignore clipboard restrictions
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border app-surface text-[11px] font-semibold shrink-0 cursor-pointer"
                        >
                          {copiedShareLink ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-500" />
                              <span>Tersalin</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Salin</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block font-medium mb-1">
                      Nomor WA Teknisi (opsional — kosongkan untuk pilih kontak di WhatsApp)
                    </label>
                    <input
                      type="text"
                      value={techWaInput}
                      onChange={(e) => setTechWaInput(e.target.value)}
                      placeholder="Contoh: 081234567890"
                      className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono text-base sm:text-xs"
                    />
                  </div>

                  <div>
                    <div className="font-medium mb-1 text-[var(--text-muted)]">Pratinjau Pesan WhatsApp</div>
                    <pre className="p-3 rounded-lg border app-surface-muted text-[11px] whitespace-pre-wrap break-words font-sans leading-relaxed max-h-44 overflow-y-auto">
                      {waText}
                    </pre>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
                    <div className="flex flex-wrap items-center gap-2">
                      {onOpenPublicLocation && !shareTarget.syncing && !shareTarget.syncError && (
                        <button
                          type="button"
                          onClick={() => {
                            const locId = shareTarget.locationId;
                            setShareTarget(null);
                            onOpenPublicLocation(locId);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface-muted font-semibold hover:opacity-85 cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-sky-500" />
                          <span>Pratinjau Link</span>
                        </button>
                      )}
                      {shareTarget.gmapsUrl && (
                        <a
                          href={shareTarget.gmapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface-muted font-semibold hover:opacity-85"
                        >
                          <Navigation className="w-3.5 h-3.5 text-sky-500" />
                          <span>Google Maps</span>
                        </a>
                      )}
                    </div>

                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>{targetWa ? 'Kirim ke Teknisi' : 'Pilih Kontak & Kirim WA'}</span>
                    </a>
                  </div>
                </div>
              );
            })()}
            </div>
          </div>
        </div>
      )}

      {/* Delete Customer Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-sm">
          <div className="min-h-full w-full flex items-center justify-center p-3 sm:p-4">
            <div className="w-full max-w-md my-auto rounded-xl border app-surface overflow-hidden shadow-2xl">
              <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-[var(--border-hairline)]">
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

              <div className="p-4 sm:p-5 space-y-4 text-xs">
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
        </div>
      )}
    </div>
  );
};
