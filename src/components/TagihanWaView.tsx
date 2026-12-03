import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Check, Copy, ExternalLink, MessageCircle, Save, Search, X } from 'lucide-react';
import {
  syncPublicInvoiceSnapshot,
  updatePelangganJanjiBayar,
  updatePengaturanDocs,
} from '../services/firestoreService.ts';
import {
  buildPublicInvoiceUrl,
  compileWaTemplate,
  formatBulanLabel,
  formatRupiah,
  formatShortDateId,
  getTodayDate,
  normalizeWaNumber,
} from '../utils/format.ts';
import type { Pelanggan, Pembayaran, SettingsMap, UserRole } from '../types.ts';

interface TagihanWaViewProps {
  ownerUid: string;
  bulan: string;
  onBulanChange: (bulan: string) => void;
  customers: Pelanggan[];
  allTransactions: Pembayaran[];
  settings: Partial<SettingsMap>;
  userRole: UserRole;
  onOpenPublicInvoice: (customerId: string, bulan: string, trxId?: string) => void;
}

const VARIABLE_TOKENS = [
  '{nama}',
  '{alamat}',
  '{wa}',
  '{bulan}',
  '{paket}',
  '{nominal}',
  '{jatuh_tempo}',
  '{rekening}',
  '{trx}',
  '{metode}',
  '{link_invoice}',
];

export const TagihanWaView: React.FC<TagihanWaViewProps> = ({
  ownerUid,
  bulan,
  onBulanChange,
  customers,
  allTransactions,
  settings,
  userRole,
  onOpenPublicInvoice,
}) => {
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'BELUM' | 'JANJI' | 'LUNAS'>('ALL');
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'list' | 'template'>('list');
  const [tplTagihan, setTplTagihan] = useState(settings.TEMPLATE_TAGIHAN_WA || '');
  const [tplLunas, setTplLunas] = useState(settings.TEMPLATE_LUNAS_WA || '');
  const [savingTpl, setSavingTpl] = useState(false);
  const [copiedId, setCopiedId] = useState('');
  const [saveNotice, setSaveNotice] = useState('');
  const [janjiModalCustomer, setJanjiModalCustomer] = useState<Pelanggan | null>(null);
  const [janjiDateInput, setJanjiDateInput] = useState('');
  const [janjiNoteInput, setJanjiNoteInput] = useState('');
  const [savingJanji, setSavingJanji] = useState(false);
  const [janjiError, setJanjiError] = useState('');

  useEffect(() => {
    setTplTagihan(settings.TEMPLATE_TAGIHAN_WA || '');
    setTplLunas(settings.TEMPLATE_LUNAS_WA || '');
  }, [settings.TEMPLATE_TAGIHAN_WA, settings.TEMPLATE_LUNAS_WA]);

  const payments = useMemo(
    () => allTransactions.filter((p) => p.Bulan_Tagihan === bulan),
    [allTransactions, bulan]
  );

  const rows = useMemo(() => {
    const trxMap = new Map(payments.map((p) => [p.ID_Pelanggan, p]));
    const q = search.trim().toLowerCase();

    return customers
      .filter((c) => c.Status_Layanan !== 'Nonaktif')
      .map((c) => {
        const trx = trxMap.get(c.ID_Pelanggan) || null;
        return {
          pelanggan: c,
          trx,
          statusTagihan: trx ? ('LUNAS' as const) : ('BELUM' as const),
        };
      })
      .filter((item) => {
        if (statusFilter === 'JANJI') {
          if (item.statusTagihan !== 'BELUM' || !item.pelanggan.Janji_Bayar) return false;
        } else if (statusFilter !== 'ALL' && item.statusTagihan !== statusFilter) {
          return false;
        }
        if (
          q &&
          !item.pelanggan.Nama.toLowerCase().includes(q) &&
          !item.pelanggan.ID_Pelanggan.toLowerCase().includes(q) &&
          !item.pelanggan.Alamat.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });
  }, [customers, payments, statusFilter, search]);

  const canManageJanji = userRole === 'Admin' || userRole === 'Kasir';

  const openJanjiModal = (cust: Pelanggan) => {
    setJanjiModalCustomer(cust);
    setJanjiDateInput(cust.Janji_Bayar || getTodayDate());
    setJanjiNoteInput(cust.Catatan_Janji_Bayar || '');
    setJanjiError('');
  };

  const handleSaveJanji = async (clear = false) => {
    if (!janjiModalCustomer) return;
    setSavingJanji(true);
    setJanjiError('');
    try {
      await updatePelangganJanjiBayar(
        ownerUid,
        janjiModalCustomer.ID_Pelanggan,
        clear ? '' : janjiDateInput,
        clear ? '' : janjiNoteInput
      );
      setJanjiModalCustomer(null);
    } catch (err) {
      setJanjiError((err as Error).message);
    } finally {
      setSavingJanji(false);
    }
  };

  const previewSampleCustomer: Pelanggan = customers[0] || {
    ID_Pelanggan: 'PLG-001',
    Nama: 'Budi Santoso',
    Alamat: 'Jl. Melati No. 12',
    No_WA: '6281211112201',
    Paket_Internet: 'Home 20 Mbps',
    Harga_Langganan: 150000,
    Tanggal_Jatuh_Tempo: 10,
    Status_Layanan: 'Aktif',
  };

  const previewSampleTrx: Pembayaran = payments[0] || {
    ID_Transaksi: 'TRX-20261202-001',
    Tanggal_Bayar: '2026-12-02',
    Bulan_Tagihan: bulan,
    ID_Pelanggan: previewSampleCustomer.ID_Pelanggan,
    Nama_Pelanggan: previewSampleCustomer.Nama,
    Nominal_Bayar: previewSampleCustomer.Harga_Langganan,
    Metode_Bayar: 'QRIS',
    Petugas_Penerima: 'Admin',
    Catatan: '',
  };

  const handleSaveTemplates = async () => {
    setSavingTpl(true);
    setSaveNotice('');
    try {
      await updatePengaturanDocs(ownerUid, {
        TEMPLATE_TAGIHAN_WA: tplTagihan,
        TEMPLATE_LUNAS_WA: tplLunas,
      });
      setSaveNotice('Template WhatsApp berhasil disimpan & tersinkron ke cloud.');
    } catch (err) {
      setSaveNotice((err as Error).message);
    } finally {
      setSavingTpl(false);
    }
  };

  const handleCopyInvoiceLink = (pelanggan: Pelanggan, trx: Pembayaran | null) => {
    void syncPublicInvoiceSnapshot(ownerUid, pelanggan, bulan, trx, settings).catch(() => {});
    const url = buildPublicInvoiceUrl(
      settings.LINK_INVOICE_BASE,
      pelanggan.ID_Pelanggan,
      bulan,
      trx?.ID_Transaksi,
      ownerUid
    );
    navigator.clipboard.writeText(url).then(() => {
      setCopiedId(pelanggan.ID_Pelanggan);
      setTimeout(() => setCopiedId(''), 2000);
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Tagihan Bulanan &amp; WhatsApp 1-Klik</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Kirim tagihan atau struk lunas otomatis beserta tautan Invoice Online Publik
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="month"
            value={bulan}
            onChange={(e) => onBulanChange(e.target.value)}
            aria-label="Pilih bulan tagihan"
            className="px-3 py-2 rounded-lg border app-surface text-xs font-mono"
          />

          <div className="flex items-center p-1 rounded-lg border app-surface-muted">
            <button
              type="button"
              onClick={() => setActiveTab('list')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'list' ? 'bg-emerald-600 text-white' : 'text-[var(--text-secondary)]'
              }`}
            >
              Daftar Tagihan
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('template')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'template' ? 'bg-emerald-600 text-white' : 'text-[var(--text-secondary)]'
              }`}
            >
              Template WA
            </button>
          </div>
        </div>
      </div>

      {activeTab === 'list' ? (
        <div className="p-5 rounded-xl border app-surface space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg border app-surface-muted w-fit">
              {(['ALL', 'BELUM', 'JANJI', 'LUNAS'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    statusFilter === st ? 'bg-emerald-600 text-white' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {st === 'ALL'
                    ? 'Semua'
                    : st === 'BELUM'
                    ? 'Belum Lunas'
                    : st === 'JANJI'
                    ? 'Janji Bayar'
                    : 'Lunas'}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari pelanggan..."
                className="w-full pl-8 pr-3 py-2 rounded-lg border app-surface-muted text-xs"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
                  <th className="py-2.5 pr-3 font-medium">Pelanggan</th>
                  <th className="py-2.5 px-3 font-medium">Paket &amp; JT</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Nominal</th>
                  <th className="py-2.5 pl-3 font-medium text-right">Aksi 1-Klik</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                {rows.map(({ pelanggan, trx, statusTagihan }) => {
                  const template = statusTagihan === 'LUNAS' ? tplLunas : tplTagihan;
                  const compiled = compileWaTemplate(
                    template,
                    pelanggan,
                    bulan,
                    settings,
                    trx,
                    ownerUid
                  );
                  const waNum = normalizeWaNumber(pelanggan.No_WA);
                  const waHref = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent(compiled)}` : '#';

                  return (
                    <tr key={pelanggan.ID_Pelanggan} className="hover:bg-[var(--bg-surface-muted)]/60">
                      <td className="py-3 pr-3">
                        <div className="font-semibold">{pelanggan.Nama}</div>
                        <div className="text-[11px] text-[var(--text-muted)] font-mono">
                          {pelanggan.ID_Pelanggan} · +{waNum}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div>{pelanggan.Paket_Internet}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          Jatuh Tempo Tgl {pelanggan.Tanggal_Jatuh_Tempo}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`font-semibold ${
                            statusTagihan === 'LUNAS'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {statusTagihan === 'LUNAS' ? `Lunas (${trx?.ID_Transaksi})` : 'Belum Bayar'}
                        </span>
                        {statusTagihan === 'BELUM' && pelanggan.Janji_Bayar && (
                          <div className="text-[11px] text-sky-600 dark:text-sky-400 mt-0.5">
                            Janji bayar: {formatShortDateId(pelanggan.Janji_Bayar)}
                            {pelanggan.Catatan_Janji_Bayar ? ` · ${pelanggan.Catatan_Janji_Bayar}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold tabular-nums">
                        {formatRupiah(trx ? trx.Nominal_Bayar : pelanggan.Harga_Langganan)}
                      </td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {statusTagihan === 'BELUM' && canManageJanji && (
                            <button
                              type="button"
                              onClick={() => openJanjiModal(pelanggan)}
                              title="Catat / Ubah Janji Bayar"
                              className={`p-2 rounded-lg border app-surface-muted hover:opacity-80 cursor-pointer ${
                                pelanggan.Janji_Bayar ? 'text-sky-600 dark:text-sky-400' : ''
                              }`}
                            >
                              <CalendarClock className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCopyInvoiceLink(pelanggan, trx)}
                            title="Salin Link Invoice Online"
                            className="p-2 rounded-lg border app-surface-muted hover:opacity-80 cursor-pointer"
                          >
                            {copiedId === pelanggan.ID_Pelanggan ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={async () => {
                              await syncPublicInvoiceSnapshot(
                                ownerUid,
                                pelanggan,
                                bulan,
                                trx,
                                settings
                              ).catch(() => {});
                              onOpenPublicInvoice(pelanggan.ID_Pelanggan, bulan, trx?.ID_Transaksi);
                            }}
                            title="Buka Invoice Online"
                            className="p-2 rounded-lg border app-surface-muted hover:opacity-80 cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>

                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                              void syncPublicInvoiceSnapshot(
                                ownerUid,
                                pelanggan,
                                bulan,
                                trx,
                                settings
                              ).catch(() => {});
                            }}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white transition-colors ${
                              statusTagihan === 'LUNAS'
                                ? 'bg-slate-700 hover:bg-slate-800'
                                : 'bg-emerald-600 hover:bg-emerald-700'
                            }`}
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>{statusTagihan === 'LUNAS' ? 'Kirim Bukti WA' : 'Tagih WA'}</span>
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-5 rounded-xl border app-surface space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Kustomisasi Template WhatsApp</h3>
              {userRole === 'Admin' && (
                <button
                  type="button"
                  onClick={handleSaveTemplates}
                  disabled={savingTpl}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingTpl ? 'Menyimpan...' : 'Simpan Template'}</span>
                </button>
              )}
            </div>

            {saveNotice && (
              <div className="p-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-500">
                {saveNotice}
              </div>
            )}

            <div className="text-xs text-[var(--text-muted)]">
              Variabel dinamis yang didukung:{' '}
              <span className="font-mono text-[var(--text-secondary)]">
                {VARIABLE_TOKENS.join(' · ')}
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Template Tagihan Belum Bayar (TEMPLATE_TAGIHAN_WA)
              </label>
              <textarea
                rows={7}
                value={tplTagihan}
                onChange={(e) => setTplTagihan(e.target.value)}
                readOnly={userRole !== 'Admin'}
                className="w-full p-3 rounded-lg border app-surface-muted text-xs font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Template Konfirmasi Lunas (TEMPLATE_LUNAS_WA)
              </label>
              <textarea
                rows={7}
                value={tplLunas}
                onChange={(e) => setTplLunas(e.target.value)}
                readOnly={userRole !== 'Admin'}
                className="w-full p-3 rounded-lg border app-surface-muted text-xs font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          <div className="p-5 rounded-xl border app-surface space-y-4">
            <div>
              <h3 className="text-sm font-bold">Live Preview Pesan WhatsApp</h3>
              <p className="text-xs text-[var(--text-muted)]">
                Contoh tampilan menggunakan data {previewSampleCustomer.Nama} ({formatBulanLabel(bulan)})
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <div className="text-xs font-semibold text-amber-500 mb-1.5">Preview Pesan Tagihan</div>
                <pre className="whitespace-pre-wrap p-4 rounded-xl border app-surface-muted text-xs font-sans leading-relaxed">
                  {compileWaTemplate(
                    tplTagihan,
                    previewSampleCustomer,
                    bulan,
                    settings,
                    null,
                    ownerUid
                  )}
                </pre>
              </div>

              <div>
                <div className="text-xs font-semibold text-emerald-500 mb-1.5">Preview Pesan Lunas</div>
                <pre className="whitespace-pre-wrap p-4 rounded-xl border app-surface-muted text-xs font-sans leading-relaxed">
                  {compileWaTemplate(
                    tplLunas,
                    previewSampleCustomer,
                    bulan,
                    settings,
                    previewSampleTrx,
                    ownerUid
                  )}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {janjiModalCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-xl border app-surface overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
              <h3 className="text-sm font-bold">Konfirmasi Telat / Janji Bayar</h3>
              <button
                type="button"
                onClick={() => setJanjiModalCustomer(null)}
                className="p-1 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer"
                aria-label="Tutup modal janji bayar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded-lg border app-surface-muted space-y-0.5">
                <div className="font-bold text-sm">{janjiModalCustomer.Nama}</div>
                <div className="text-[var(--text-muted)]">
                  {janjiModalCustomer.ID_Pelanggan} · {janjiModalCustomer.Paket_Internet} ·{' '}
                  {formatRupiah(janjiModalCustomer.Harga_Langganan)}
                </div>
              </div>

              {janjiError && (
                <div className="p-2.5 rounded-lg border border-red-500/40 bg-red-500/10 text-red-500">
                  {janjiError}
                </div>
              )}

              <div>
                <label className="block font-medium mb-1">Tanggal Janji Bayar</label>
                <input
                  type="date"
                  value={janjiDateInput}
                  onChange={(e) => setJanjiDateInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">Catatan Konfirmasi (Opsional)</label>
                <input
                  type="text"
                  value={janjiNoteInput}
                  onChange={(e) => setJanjiNoteInput(e.target.value)}
                  maxLength={200}
                  placeholder="Misal: Konfirmasi WA bayar setelah gajian tgl 25"
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
                {janjiModalCustomer.Janji_Bayar ? (
                  <button
                    type="button"
                    disabled={savingJanji}
                    onClick={() => handleSaveJanji(true)}
                    className="px-3 py-2 rounded-lg border border-red-500/40 text-red-500 font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Hapus Janji
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setJanjiModalCustomer(null)}
                    className="px-4 py-2 rounded-lg border app-surface-muted font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={savingJanji || !janjiDateInput}
                    onClick={() => handleSaveJanji(false)}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {savingJanji ? 'Menyimpan...' : 'Simpan Janji Bayar'}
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
