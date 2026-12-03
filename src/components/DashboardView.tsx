import React, { useMemo, useState } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';
import { Bar } from 'react-chartjs-2';
import { CreditCard, MessageCircle, Volume2, VolumeX, ExternalLink } from 'lucide-react';
import { apiFetch } from '../utils/api.ts';
import { playBase64Wav, speakWithBrowserSpeech, stopAiAudio, unlockAudioPlayback } from '../utils/aiVoice.ts';
import { computeDashboardSummary, syncPublicInvoiceSnapshot } from '../services/firestoreService.ts';
import {
  compileWaTemplate,
  formatBulanLabel,
  formatRupiah,
  formatShortDateId,
  normalizeWaNumber,
} from '../utils/format.ts';
import type {
  Pelanggan,
  Pembayaran,
  Pengeluaran,
  SettingsMap,
  ThemeMode,
  UserRole,
} from '../types.ts';

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend);

interface DashboardViewProps {
  ownerUid: string;
  bulan: string;
  onBulanChange: (bulan: string) => void;
  pelangganList: Pelanggan[];
  pembayaranList: Pembayaran[];
  pengeluaranList: Pengeluaran[];
  settings: Partial<SettingsMap>;
  themeMode: ThemeMode;
  userRole: UserRole;
  onQuickPay: (customer: Pelanggan) => void;
  onOpenPublicInvoice: (customerId: string, bulan: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  ownerUid,
  bulan,
  onBulanChange,
  pelangganList,
  pembayaranList,
  pengeluaranList,
  settings,
  themeMode,
  userRole,
  onQuickPay,
  onOpenPublicInvoice,
}) => {
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [aiScript, setAiScript] = useState('');
  const [aiError, setAiError] = useState('');

  const summary = useMemo(
    () => computeDashboardSummary(bulan, pelangganList, pembayaranList, pengeluaranList),
    [bulan, pelangganList, pembayaranList, pengeluaranList]
  );

  const buildBrowserSummaryScript = () =>
    `Ringkasan periode ${formatBulanLabel(bulan)}. Total pelanggan ${summary.totalPelanggan}, dengan ${summary.pelangganIsolir} berstatus isolir. Pemasukan terkumpul ${summary.pemasukanPeriode.toLocaleString('id-ID')} rupiah, dan sisa tunggakan ${summary.jumlahMenunggak} pelanggan sebesar ${summary.totalTunggakan.toLocaleString('id-ID')} rupiah.`;

  const handlePlayBrowserBriefing = async (scriptOverride?: string) => {
    unlockAudioPlayback();
    const scriptToSpeak = (scriptOverride || aiScript || buildBrowserSummaryScript()).trim();
    setAiScript(scriptToSpeak);
    setAiError('');
    setAiSpeaking(true);
    try {
      await speakWithBrowserSpeech(scriptToSpeak, () => setAiSpeaking(false));
    } catch (err) {
      setAiSpeaking(false);
      setAiError((err as Error).message);
    }
  };

  const handlePlayAiBriefing = async () => {
    if (aiSpeaking) {
      stopAiAudio();
      setAiSpeaking(false);
      return;
    }
    unlockAudioPlayback();
    setAiLoading(true);
    setAiError('');
    const engine = settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';

    if (engine === 'browser') {
      const browserScript = buildBrowserSummaryScript();
      setAiScript(browserScript);
      setAiSpeaking(true);
      setAiLoading(false);
      try {
        await speakWithBrowserSpeech(browserScript, () => setAiSpeaking(false));
      } catch (err) {
        setAiSpeaking(false);
        setAiError((err as Error).message);
      }
      return;
    }

    try {
      const res = await apiFetch<{
        text: string;
        audioBase64: string | null;
        mimeType?: string;
        audioError?: string;
      }>('/api/ai/briefing', {
        method: 'POST',
        body: JSON.stringify({
          bulan,
          voiceName: settings.AI_VOICE_NAME || 'Kore',
          includeAudio: true,
          summaryData: {
            totalPelanggan: summary.totalPelanggan,
            isolirCount: summary.pelangganIsolir,
            pemasukanTotal: summary.pemasukanPeriode,
            pemasukanCount: summary.jumlahTransaksiPeriode,
            pengeluaranTotal: summary.totalPengeluaranPeriode,
            tunggakanCount: summary.jumlahMenunggak,
            tunggakanTotal: summary.totalTunggakan,
            ispNama: settings.NAMA_ISP || 'NetBill Pro',
          },
        }),
      });
      setAiScript(res.text);
      if (res.audioBase64) {
        setAiSpeaking(true);
        await playBase64Wav(res.audioBase64, res.mimeType || 'audio/wav', () => setAiSpeaking(false));
      } else if (res.audioError) {
        setAiError(res.audioError);
      }
    } catch (err) {
      setAiSpeaking(false);
      setAiError((err as Error).message);
    } finally {
      setAiLoading(false);
    }
  };

  const isDarkSurface = themeMode === 'dark' || themeMode === 'glass';
  const gridColor = isDarkSurface ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';
  const tickColor = isDarkSurface ? '#94a3b8' : '#64748b';

  const chartData = {
    labels: summary.chart6Bulan.map((c) => c.label),
    datasets: [
      {
        label: 'Pemasukan',
        data: summary.chart6Bulan.map((c) => c.pemasukan),
        backgroundColor: '#10b981',
        borderRadius: 6,
        barPercentage: 0.6,
      },
      {
        label: 'Pengeluaran',
        data: summary.chart6Bulan.map((c) => c.pengeluaran),
        backgroundColor: isDarkSurface ? '#64748b' : '#cbd5e1',
        borderRadius: 6,
        barPercentage: 0.6,
      },
    ],
  };

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top' as const,
        align: 'end' as const,
        labels: {
          color: tickColor,
          boxWidth: 10,
          usePointStyle: true,
          font: { family: 'Plus Jakarta Sans', size: 12 },
        },
      },
      tooltip: {
        callbacks: {
          label: (ctx: { dataset: { label?: string }; parsed: { y: number | null } }) =>
            `${ctx.dataset.label || ''}: ${formatRupiah(ctx.parsed.y ?? 0)}`,
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { color: tickColor, font: { family: 'Plus Jakarta Sans', size: 12 } },
      },
      y: {
        grid: { color: gridColor },
        ticks: {
          color: tickColor,
          font: { family: 'JetBrains Mono', size: 11 },
          callback: (value: string | number) => `Rp ${(Number(value) / 1000).toFixed(0)}rb`,
        },
      },
    },
  };

  const canPay = userRole === 'Admin' || userRole === 'Kasir';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Ringkasan Operasional</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Periode {formatBulanLabel(bulan)} · {settings.NAMA_ISP || 'NetBill Pro'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="month"
            value={bulan}
            onChange={(e) => onBulanChange(e.target.value)}
            aria-label="Filter periode bulan"
            className="px-3 py-2 rounded-lg border app-surface text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />

          <button
            type="button"
            onClick={handlePlayAiBriefing}
            disabled={aiLoading}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {aiSpeaking ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            <span>
              {aiLoading
                ? 'Menyiapkan Suara AI...'
                : aiSpeaking
                ? 'Hentikan Suara AI'
                : 'Dengarkan Ringkasan Suara AI'}
            </span>
          </button>
        </div>
      </div>

      {(aiScript || aiError) && (
        <div className="p-4 rounded-xl border app-surface space-y-3">
          {aiScript && (
            <div className="space-y-1">
              <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                Ringkasan Suara AI ({settings.AI_VOICE_ENGINE === 'browser' ? 'Suara Browser id-ID' : settings.AI_VOICE_NAME || 'Kore'})
              </div>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{aiScript}</p>
            </div>
          )}
          {aiError && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-red-500">Suara Gemini AI Belum Tersedia</div>
              <div className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {aiError}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePlayBrowserBriefing(aiScript || undefined)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Putar dengan Suara Browser (id-ID)</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handlePlayAiBriefing()}
                  disabled={aiLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-85 cursor-pointer disabled:opacity-50"
                >
                  <span>{aiLoading ? 'Mencoba Ulang...' : 'Coba Lagi Gemini AI'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4 Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl border app-surface">
          <div className="text-xs font-medium text-[var(--text-muted)]">Total Pelanggan</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums">{summary.totalPelanggan}</div>
          <div className="mt-2 text-xs text-[var(--text-secondary)] flex items-center gap-1.5 flex-wrap">
            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
              {summary.pelangganAktif} Aktif
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-amber-600 dark:text-amber-400 font-medium">
              {summary.pelangganIsolir} Isolir
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-[var(--text-muted)]">{summary.pelangganNonaktif} Nonaktif</span>
          </div>
        </div>

        <div className="p-5 rounded-xl border app-surface">
          <div className="text-xs font-medium text-[var(--text-muted)]">Pemasukan Periode</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatRupiah(summary.pemasukanPeriode)}
          </div>
          <div className="mt-2 text-xs text-[var(--text-secondary)]">
            {summary.jumlahTransaksiPeriode} transaksi lunas
          </div>
        </div>

        <div className="p-5 rounded-xl border app-surface">
          <div className="text-xs font-medium text-[var(--text-muted)]">Total Tunggakan</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {formatRupiah(summary.totalTunggakan)}
          </div>
          <div className="mt-2 text-xs text-[var(--text-secondary)]">
            {summary.jumlahMenunggak} pelanggan belum bayar
          </div>
        </div>

        <div className="p-5 rounded-xl border app-surface">
          <div className="text-xs font-medium text-[var(--text-muted)]">Laba / Hasil Bersih</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums">
            {formatRupiah(summary.labaBersih)}
          </div>
          <div className="mt-2 text-xs text-[var(--text-secondary)]">
            Pengeluaran: <span className="font-mono">{formatRupiah(summary.totalPengeluaranPeriode)}</span>
          </div>
        </div>
      </div>

      {/* Main Content Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 p-5 rounded-xl border app-surface flex flex-col">
          <div className="mb-4">
            <h3 className="text-sm font-bold">Arus Kas 6 Bulan Terakhir</h3>
            <p className="text-xs text-[var(--text-muted)]">
              Perbandingan pemasukan tagihan dan pengeluaran operasional
            </p>
          </div>
          <div className="h-72 w-full">
            <Bar data={chartData} options={chartOptions} />
          </div>
        </div>

        <div className="lg:col-span-5 p-5 rounded-xl border app-surface flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold">Jatuh Tempo &amp; Menunggak</h3>
              <p className="text-xs text-[var(--text-muted)]">
                Pelanggan belum lunas periode {formatBulanLabel(bulan)}
              </p>
            </div>
            <span className="text-xs font-mono font-semibold text-amber-600 dark:text-amber-400">
              {summary.pelangganMenunggak.length} akun
            </span>
          </div>

          <div className="flex-1 overflow-y-auto max-h-72 divide-y divide-[var(--border-hairline)]">
            {summary.pelangganMenunggak.length === 0 && (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                Seluruh pelanggan aktif telah melunasi tagihan bulan ini.
              </div>
            )}

            {summary.pelangganMenunggak.map((cust) => {
              const waNum = normalizeWaNumber(cust.No_WA);
              const msg = compileWaTemplate(
                settings.TEMPLATE_TAGIHAN_WA || '',
                cust,
                bulan,
                settings,
                null,
                ownerUid
              );
              const waHref = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent(msg)}` : '';

              return (
                <div key={cust.ID_Pelanggan} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{cust.Nama}</div>
                    <div className="text-xs text-[var(--text-muted)] truncate">
                      {cust.Paket_Internet} · JT Tgl {cust.Tanggal_Jatuh_Tempo} ·{' '}
                      <span
                        className={
                          cust.Status_Layanan === 'Isolir'
                            ? 'text-red-500 font-semibold'
                            : 'text-[var(--text-secondary)]'
                        }
                      >
                        {cust.Status_Layanan}
                      </span>
                    </div>
                    {cust.Janji_Bayar && (
                      <div className="text-[11px] text-sky-600 dark:text-sky-400 truncate mt-0.5">
                        Janji bayar: {formatShortDateId(cust.Janji_Bayar)}
                        {cust.Catatan_Janji_Bayar ? ` · ${cust.Catatan_Janji_Bayar}` : ''}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right mr-1">
                      <div className="text-xs font-bold font-mono tabular-nums">
                        {formatRupiah(cust.Harga_Langganan)}
                      </div>
                    </div>

                    {waHref && (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          void syncPublicInvoiceSnapshot(ownerUid, cust, bulan, null, settings).catch(
                            () => {}
                          );
                        }}
                        title="Kirim Tagihan WhatsApp"
                        className="p-2 rounded-lg border app-surface-muted text-emerald-600 dark:text-emerald-400 hover:opacity-80"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={async () => {
                        await syncPublicInvoiceSnapshot(ownerUid, cust, bulan, null, settings).catch(
                          () => {}
                        );
                        onOpenPublicInvoice(cust.ID_Pelanggan, bulan);
                      }}
                      title="Buka Invoice Publik"
                      className="p-2 rounded-lg border app-surface-muted text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>

                    {canPay && (
                      <button
                        type="button"
                        onClick={() => onQuickPay(cust)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>Bayar</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
