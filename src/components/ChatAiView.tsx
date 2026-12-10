import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  RotateCcw,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { apiFetchRaw } from '../utils/api.ts';
import {
  getAiVoiceStatus,
  speakAiText,
  stopAiAudio,
  unlockAudioPlayback,
} from '../utils/aiVoice.ts';
import { findLocalGuideAnswer, type GuideSummaryContext } from '../utils/appGuide.ts';
import type {
  Pelanggan,
  Pembayaran,
  Pengeluaran,
  SettingsMap,
  UserRole,
} from '../types.ts';

interface ChatAiViewProps {
  ownerUid: string;
  bulan: string;
  pelangganList: Pelanggan[];
  pembayaranList: Pembayaran[];
  pengeluaranList: Pengeluaran[];
  settings: Partial<SettingsMap>;
  userRole: UserRole;
  userName: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  source?: 'gemini' | 'local';
  fallbackReason?: string;
}

type ChatEngineMode = 'auto' | 'local';

const QUICK_PROMPTS = [
  'Siapa saja pelanggan yang belum lunas bulan ini?',
  'Apa beda menu Keuangan dan menu Laporan?',
  'Bagaimana cara input pembayaran 2 bulan sekaligus?',
  'Buatkan pesan WA sopan untuk ingatkan tagihan pelanggan',
  'Tips cek modem pelanggan jika lampu LOS merah / putus',
  'Bagaimana solusi gagal simpan pelanggan dan tempel Maps?',
];

const CHAT_STORAGE_PREFIX = 'netbill_chat_ai_';

function formatTimeNow(): string {
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());
}

function loadStoredMessages(storageKey: string): ChatMessage[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is ChatMessage =>
          Boolean(m) &&
          typeof m === 'object' &&
          typeof (m as ChatMessage).id === 'string' &&
          ((m as ChatMessage).role === 'user' || (m as ChatMessage).role === 'model') &&
          typeof (m as ChatMessage).text === 'string'
      )
      .slice(-40);
  } catch {
    return [];
  }
}

export const ChatAiView: React.FC<ChatAiViewProps> = ({
  ownerUid,
  bulan,
  pelangganList,
  pembayaranList,
  pengeluaranList,
  settings,
  userRole,
  userName,
}) => {
  const storageKey = `${CHAT_STORAGE_PREFIX}${ownerUid || 'default'}`;
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadStoredMessages(storageKey));
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [engineMode, setEngineMode] = useState<ChatEngineMode>('auto');
  const [geminiReady, setGeminiReady] = useState<boolean | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setMessages(loadStoredMessages(storageKey));
  }, [storageKey]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(messages.slice(-40)));
    } catch {
      // ignore storage quota errors
    }
  }, [messages, storageKey]);

  useEffect(() => {
    let active = true;
    void getAiVoiceStatus().then((st) => {
      if (active) setGeminiReady(st.geminiConfigured);
    });
    return () => {
      active = false;
      stopAiAudio();
    };
  }, []);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, sending]);

  const workspaceContext: GuideSummaryContext = useMemo(() => {
    const paidBulan = pembayaranList.filter((p) => p.Bulan_Tagihan === bulan);
    const paidIds = new Set(paidBulan.map((p) => p.ID_Pelanggan));

    let aktif = 0;
    let isolir = 0;
    let nonaktif = 0;
    let tunggakanCount = 0;
    let tunggakanTotal = 0;
    const unpaidList: Array<{ id: string; nama: string; nominal: number; jatuhTempo: number }> = [];
    const isolirList: string[] = [];

    for (const c of pelangganList) {
      if (c.Status_Layanan === 'Aktif') aktif++;
      else if (c.Status_Layanan === 'Isolir') {
        isolir++;
        if (isolirList.length < 20) isolirList.push(c.Nama);
      } else nonaktif++;

      if (c.Status_Layanan !== 'Nonaktif' && !paidIds.has(c.ID_Pelanggan)) {
        const nom = Number(c.Harga_Langganan) || 0;
        tunggakanCount++;
        tunggakanTotal += nom;
        if (unpaidList.length < 20) {
          unpaidList.push({
            id: c.ID_Pelanggan,
            nama: c.Nama,
            nominal: nom,
            jatuhTempo: Number(c.Tanggal_Jatuh_Tempo) || 10,
          });
        }
      }
    }

    const pemasukanBulanIni = paidBulan.reduce((sum, p) => sum + (Number(p.Nominal_Bayar) || 0), 0);
    const pengeluaranBulanIni = pengeluaranList
      .filter((e) => e.Tanggal.slice(0, 7) === bulan)
      .reduce((sum, e) => sum + (Number(e.Nominal) || 0), 0);

    const methodMap = new Map<string, { count: number; total: number }>();
    for (const p of paidBulan) {
      const m = p.Metode_Bayar || 'Lainnya';
      const cur = methodMap.get(m) || { count: 0, total: 0 };
      cur.count += 1;
      cur.total += Number(p.Nominal_Bayar) || 0;
      methodMap.set(m, cur);
    }

    const methodBreakdown = Array.from(methodMap.entries()).map(([metode, v]) => ({
      metode,
      count: v.count,
      total: v.total,
    }));

    const recentPayments = [...pembayaranList]
      .sort((a, b) => b.Tanggal_Bayar.localeCompare(a.Tanggal_Bayar))
      .slice(0, 8)
      .map((p) => ({
        nama: p.Nama_Pelanggan,
        bulan: p.Bulan_Tagihan,
        nominal: Number(p.Nominal_Bayar) || 0,
        metode: p.Metode_Bayar,
        tanggal: p.Tanggal_Bayar,
      }));

    return {
      ispNama: settings.NAMA_ISP || 'Ays979 Network',
      userRole,
      userName,
      bulan,
      summary: {
        totalPelanggan: pelangganList.length,
        pelangganAktif: aktif,
        pelangganIsolir: isolir,
        pelangganNonaktif: nonaktif,
        tunggakanCount,
        tunggakanTotal: userRole === 'Admin' ? tunggakanTotal : undefined,
        pemasukanBulanIni: userRole === 'Admin' ? pemasukanBulanIni : undefined,
        transaksiBulanIni: userRole === 'Admin' ? paidBulan.length : undefined,
        pengeluaranBulanIni: userRole === 'Admin' ? pengeluaranBulanIni : undefined,
        labaBersihBulanIni: userRole === 'Admin' ? pemasukanBulanIni - pengeluaranBulanIni : undefined,
        unpaidList,
        isolirList,
        methodBreakdown: userRole === 'Admin' ? methodBreakdown : undefined,
        recentPayments: userRole === 'Admin' || userRole === 'Kasir' ? recentPayments : undefined,
      },
    };
  }, [pelangganList, pembayaranList, pengeluaranList, bulan, settings.NAMA_ISP, userRole, userName]);

  const handleSend = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;

    const userMsg: ChatMessage = {
      id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text,
      timestamp: formatTimeNow(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!rawText) {
      setInput('');
    }
    setSending(true);

    if (engineMode === 'local' || geminiReady === false) {
      const localAnswer = findLocalGuideAnswer(text, workspaceContext);
      const botMsg: ChatMessage = {
        id: `bot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'model',
        text: localAnswer,
        timestamp: formatTimeNow(),
        source: 'local',
        fallbackReason:
          engineMode === 'auto' && geminiReady === false
            ? 'GEMINI_API_KEY belum terpasang di server; menampilkan panduan bawaan aplikasi.'
            : undefined,
      };
      setMessages((prev) => [...prev, botMsg]);
      setSending(false);
      return;
    }

    try {
      const apiHistory = messages.slice(-6).map((m) => ({
        role: m.role,
        text: m.text,
      }));
      const res = await apiFetchRaw('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: text,
          history: apiHistory,
          context: workspaceContext,
          stream: true,
        }),
      });

      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error || `HTTP ${res.status}`);
      }

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('text/event-stream') && res.body) {
        const botId = `bot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const botTimestamp = formatTimeNow();
        let accumulated = '';
        let createdBubble = false;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const events = buffer.split('\n\n');
          buffer = events.pop() || '';

          for (const evt of events) {
            for (const line of evt.split('\n')) {
              if (!line.startsWith('data:')) continue;
              const rawJson = line.slice(5).trim();
              if (!rawJson) continue;
              let payload: { chunk?: string; error?: string; done?: boolean } | null = null;
              try {
                payload = JSON.parse(rawJson) as { chunk?: string; error?: string; done?: boolean };
              } catch {
                continue;
              }
              if (payload.error) {
                throw new Error(payload.error);
              }
              if (payload.chunk) {
                accumulated += payload.chunk;
                if (!createdBubble) {
                  createdBubble = true;
                  setSending(false);
                  setMessages((prev) => [
                    ...prev,
                    {
                      id: botId,
                      role: 'model',
                      text: accumulated,
                      timestamp: botTimestamp,
                      source: 'gemini',
                    },
                  ]);
                } else {
                  setMessages((prev) =>
                    prev.map((m) => (m.id === botId ? { ...m, text: accumulated } : m))
                  );
                }
              }
            }
          }
        }

        if (!createdBubble || !accumulated.trim()) {
          throw new Error('Gemini AI tidak mengembalikan jawaban.');
        }
        setGeminiReady(true);
      } else {
        const data = (await res.json().catch(() => ({}))) as { reply?: string };
        const replyText = (data.reply || '').trim();
        if (!replyText) {
          throw new Error('Gemini AI tidak mengembalikan jawaban.');
        }
        const botMsg: ChatMessage = {
          id: `bot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          role: 'model',
          text: replyText,
          timestamp: formatTimeNow(),
          source: 'gemini',
        };
        setMessages((prev) => [...prev, botMsg]);
        setGeminiReady(true);
      }
    } catch (err) {
      const errMsg = (err as Error)?.message || 'Koneksi Gemini AI gagal.';
      const localAnswer = findLocalGuideAnswer(text, workspaceContext);
      const botMsg: ChatMessage = {
        id: `bot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'model',
        text: localAnswer,
        timestamp: formatTimeNow(),
        source: 'local',
        fallbackReason: `${errMsg} Menampilkan jawaban dari Panduan Lokal aplikasi.`,
      };
      setMessages((prev) => [...prev, botMsg]);
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const handleClearChat = () => {
    stopAiAudio();
    setSpeakingId(null);
    setMessages([]);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // ignore
      }
    }
  };

  const handleCopy = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.text);
      setCopiedId(msg.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === msg.id ? null : prev));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSpeak = async (msg: ChatMessage) => {
    if (speakingId === msg.id) {
      stopAiAudio();
      setSpeakingId(null);
      return;
    }
    unlockAudioPlayback();
    setSpeakingId(msg.id);
    const voiceName = settings.AI_VOICE_NAME || 'Kore';
    const preferredEngine = settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';
    try {
      await speakAiText(
        msg.text,
        voiceName,
        'Asisten layanan aplikasi ISP berbahasa Indonesia yang jelas dan ramah',
        preferredEngine,
        () => setSpeakingId((prev) => (prev === msg.id ? null : prev))
      );
    } catch {
      try {
        await speakAiText(msg.text, voiceName, undefined, 'browser', () =>
          setSpeakingId((prev) => (prev === msg.id ? null : prev))
        );
      } catch {
        setSpeakingId(null);
      }
    }
  };

  const ispNama = settings.NAMA_ISP || 'Ays979 Network';

  return (
    <div className="flex flex-col h-[calc(100dvh-7.5rem)] min-h-[520px] max-h-[860px] rounded-2xl border app-surface overflow-hidden">
      {/* Header Toolbar */}
      <div className="px-4 sm:px-6 py-3.5 border-b border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold tracking-tight truncate">Chat AI Ays979</h1>
              <p className="text-xs text-[var(--text-muted)] truncate">
                Ruang tanya-jawab panduan fitur, transaksi, dan kendala {ispNama}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <div className="flex items-center gap-1 p-1 rounded-lg border app-surface-muted">
            <button
              type="button"
              onClick={() => setEngineMode('auto')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                engineMode === 'auto'
                  ? 'bg-emerald-600 text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Gemini AI
            </button>
            <button
              type="button"
              onClick={() => setEngineMode('local')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                engineMode === 'local'
                  ? 'bg-emerald-600 text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Panduan Lokal
            </button>
          </div>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border app-surface-muted text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Chat Baru</span>
            </button>
          )}
        </div>
      </div>

      {/* Info bar when Gemini key not yet configured on server */}
      {engineMode === 'auto' && geminiReady === false && (
        <div className="px-4 sm:px-6 py-2.5 border-b border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-2 shrink-0">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            Mode Panduan Lokal aktif gratis tanpa batas. Untuk jawaban bebas Gemini AI gratis,
            tambahkan <span className="font-mono font-semibold">GEMINI_API_KEY</span> di Vercel
            Environment Variables.
          </span>
        </div>
      )}

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-4">
        {messages.length === 0 ? (
          <div className="max-w-2xl mx-auto py-4 sm:py-8 space-y-6">
            <div className="space-y-2">
              <h2 className="text-lg font-bold tracking-tight">
                Halo {userName}, silakan tanya tentang aplikasi atau hal lainnya
              </h2>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                Anda bisa menanyakan cara pakai fitur aplikasi (Pembayaran multi-bulan, Nota
                Online, Keuangan vs Laporan, Pelanggan & Maps), data tagihan periode {bulan},
                pembuatan pesan WhatsApp pelanggan, hingga troubleshooting jaringan WiFi/ISP dan
                pertanyaan umum lainnya.
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-medium text-[var(--text-muted)]">
                Pilih pertanyaan cepat atau ketik langsung di bawah:
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void handleSend(q)}
                    className="text-left p-3 rounded-xl border app-surface-muted hover:border-emerald-500/50 text-xs sm:text-sm font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] sm:max-w-[80%] rounded-2xl px-4 py-3 ${
                    isUser
                      ? 'bg-emerald-600 text-white rounded-br-sm'
                      : 'app-surface-muted border border-[var(--border-hairline)] text-[var(--text-primary)] rounded-bl-sm'
                  }`}
                >
                  {!isUser && (
                    <div className="flex items-center justify-between gap-4 mb-1.5 text-[11px] text-[var(--text-muted)]">
                      <span>
                        Asisten Ays979 ·{' '}
                        {msg.source === 'gemini' ? 'Gemini AI' : 'Panduan Lokal'} ·{' '}
                        <span className="tabular-nums">{msg.timestamp}</span>
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleSpeak(msg)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
                          title={speakingId === msg.id ? 'Hentikan suara' : 'Bacakan jawaban'}
                        >
                          {speakingId === msg.id ? (
                            <VolumeX className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopy(msg)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
                          title="Salin jawaban"
                        >
                          {copiedId === msg.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {msg.fallbackReason && (
                    <div className="mb-2 text-[11px] text-amber-600 dark:text-amber-300">
                      {msg.fallbackReason}
                    </div>
                  )}

                  <div className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                    {msg.text}
                  </div>

                  {isUser && (
                    <div className="mt-1 text-right text-[10px] text-emerald-100 tabular-nums">
                      {msg.timestamp}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex items-start">
            <div className="app-surface-muted border border-[var(--border-hairline)] rounded-2xl rounded-bl-sm px-4 py-3 text-sm text-[var(--text-muted)]">
              Sedang menyusun jawaban...
            </div>
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Input Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className="px-4 sm:px-6 py-3 border-t border-[var(--border-hairline)] app-surface shrink-0"
      >
        <div className="flex items-end gap-2.5">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="Tanya tentang aplikasi, data tagihan, jaringan ISP, atau hal lainnya..."
            className="flex-1 resize-none rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-muted)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-emerald-500/40 max-h-32"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[42px]"
          >
            <Send className="w-4 h-4" />
            <span>Kirim</span>
          </button>
        </div>
      </form>
    </div>
  );
};
