import { apiFetch } from './api.ts';
import { showBackgroundNotification } from './backgroundRuntime.ts';
import type { AiVoiceName, ServiceStatus } from '../types.ts';

let currentAudio: HTMLAudioElement | null = null;
let currentSource: AudioBufferSourceNode | null = null;
let currentObjectUrl: string | null = null;
let sharedAudioCtx: AudioContext | null = null;

interface QueuedAnnouncement {
  text: string;
  voiceName: AiVoiceName;
  engine: 'gemini' | 'browser';
  style?: string;
  notifTitle?: string;
  notifTag?: string;
}

const announcementQueue: QueuedAnnouncement[] = [];
let isProcessingQueue = false;
let pendingBlockedAnnouncement: QueuedAnnouncement | null = null;

function isAutoplayBlockedError(err: unknown): boolean {
  if (!err) return false;
  const msg = String((err as Error)?.message || err).toLowerCase();
  const name = String((err as Error)?.name || '').toLowerCase();
  return (
    name.includes('notallowed') ||
    msg.includes('notallowed') ||
    msg.includes('not-allowed') ||
    msg.includes("user didn't interact") ||
    msg.includes('autoplay') ||
    msg.includes('gesture')
  );
}

export function unlockAudioPlayback(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      if (!sharedAudioCtx) {
        sharedAudioCtx = new AudioCtx();
      }
      if (sharedAudioCtx.state !== 'running') {
        void sharedAudioCtx.resume();
      }
      // Prime Web Audio with a silent 1-sample buffer inside user gesture (critical on iOS/Android)
      try {
        const buffer = sharedAudioCtx.createBuffer(1, 1, 22050);
        const source = sharedAudioCtx.createBufferSource();
        source.buffer = buffer;
        source.connect(sharedAudioCtx.destination);
        source.start(0);
      } catch {
        // Ignore silent prime errors
      }
    }
  } catch {
    // Ignore if AudioContext is unavailable
  }

  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
    }
  } catch {
    // Ignore speechSynthesis errors
  }

  if (pendingBlockedAnnouncement) {
    const retryItem = pendingBlockedAnnouncement;
    pendingBlockedAnnouncement = null;
    enqueueAiAnnouncement(retryItem);
  }
}

export function stopAiAudio(): void {
  if (currentSource) {
    currentSource.onended = null;
    try {
      currentSource.stop();
      currentSource.disconnect();
    } catch {
      // Ignore if already stopped
    }
    currentSource = null;
  }
  if (currentAudio) {
    currentAudio.onended = null;
    currentAudio.onerror = null;
    currentAudio.pause();
    currentAudio.currentTime = 0;
    currentAudio = null;
  }
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function wrapRawPcmAsWav(pcmBytes: Uint8Array, sampleRate = 24000, channels = 1, bitsPerSample = 16): Uint8Array {
  const wav = new Uint8Array(44 + pcmBytes.length);
  const view = new DataView(wav.buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes.length, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmBytes.length, true);
  wav.set(pcmBytes, 44);
  return wav;
}

export async function playBase64Wav(
  base64Audio: string,
  mimeType = 'audio/wav',
  onEnded?: () => void
): Promise<void> {
  stopAiAudio();

  const rawBytes = base64ToUint8Array(base64Audio);
  const isRiff =
    rawBytes.length >= 4 &&
    rawBytes[0] === 0x52 &&
    rawBytes[1] === 0x49 &&
    rawBytes[2] === 0x46 &&
    rawBytes[3] === 0x46;

  let finalBytes: Uint8Array = rawBytes;
  let finalMime = mimeType.split(';')[0].trim() || 'audio/wav';

  if (!isRiff && (finalMime.includes('l16') || finalMime.includes('pcm') || finalMime === 'audio/wav')) {
    const rateMatch = mimeType.match(/rate=(\d+)/i);
    const rate = rateMatch ? Number(rateMatch[1]) : 24000;
    finalBytes = wrapRawPcmAsWav(rawBytes, rate, 1, 16);
    finalMime = 'audio/wav';
  }

  // Prefer unlocked AudioContext playback so async TTS responses are never blocked by iframe autoplay rules
  if (sharedAudioCtx) {
    try {
      if (sharedAudioCtx.state !== 'running') {
        await sharedAudioCtx.resume();
      }
      if (sharedAudioCtx.state === 'running') {
        const ctxCopy = new Uint8Array(finalBytes.length);
        ctxCopy.set(finalBytes);
        const audioBuffer = await sharedAudioCtx.decodeAudioData(ctxCopy.buffer);
        await new Promise<void>((resolve) => {
          if (!sharedAudioCtx) {
            onEnded?.();
            resolve();
            return;
          }
          const source = sharedAudioCtx.createBufferSource();
          source.buffer = audioBuffer;
          source.connect(sharedAudioCtx.destination);
          currentSource = source;
          source.onended = () => {
            if (currentSource === source) {
              currentSource = null;
            }
            onEnded?.();
            resolve();
          };
          source.start(0);
        });
        return;
      }
    } catch {
      // Fall back to HTMLAudioElement below if decodeAudioData or resume fails
    }
  }

  const bufferCopy = new Uint8Array(finalBytes.length);
  bufferCopy.set(finalBytes);
  const blob = new Blob([bufferCopy.buffer], { type: finalMime });
  const url = URL.createObjectURL(blob);
  currentObjectUrl = url;

  const audio = new Audio(url);
  currentAudio = audio;

  return new Promise<void>((resolve, reject) => {
    audio.onended = () => {
      if (currentObjectUrl === url) {
        URL.revokeObjectURL(url);
        currentObjectUrl = null;
      }
      if (currentAudio === audio) {
        currentAudio = null;
      }
      onEnded?.();
      resolve();
    };

    audio.onerror = () => {
      if (currentObjectUrl === url) {
        URL.revokeObjectURL(url);
        currentObjectUrl = null;
      }
      if (currentAudio === audio) {
        currentAudio = null;
      }
      onEnded?.();
      reject(new Error('Browser gagal memutar audio WAV dari Gemini AI TTS.'));
    };

    audio.play().catch((err) => {
      if (currentObjectUrl === url) {
        URL.revokeObjectURL(url);
        currentObjectUrl = null;
      }
      if (currentAudio === audio) {
        currentAudio = null;
      }
      onEnded?.();
      reject(err instanceof Error ? err : new Error('Gagal memutar audio AI.'));
    });
  });
}

export async function getAiVoiceStatus(): Promise<{ geminiConfigured: boolean }> {
  try {
    return await apiFetch<{ geminiConfigured: boolean }>('/api/ai/status');
  } catch {
    return { geminiConfigured: false };
  }
}

export function speakWithBrowserSpeech(text: string, onEnded?: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      reject(new Error('Browser tidak mendukung Web Speech API.'));
      return;
    }
    stopAiAudio();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'id-ID';
    utterance.rate = 1.0;
    const voices = window.speechSynthesis.getVoices();
    const idVoice = voices.find((v) => v.lang.toLowerCase().startsWith('id'));
    if (idVoice) utterance.voice = idVoice;
    utterance.onend = () => {
      onEnded?.();
      resolve();
    };
    utterance.onerror = (e) => {
      onEnded?.();
      reject(new Error(`Gagal memutar suara browser: ${e.error}`));
    };
    window.speechSynthesis.speak(utterance);
  });
}

export async function speakAiText(
  text: string,
  voiceName: AiVoiceName = 'Kore',
  style?: string,
  engine: 'gemini' | 'browser' = 'gemini',
  onEnded?: () => void
): Promise<void> {
  if (engine === 'browser') {
    await speakWithBrowserSpeech(text, onEnded);
    return;
  }

  const res = await apiFetch<{ audioBase64: string; mimeType: string }>('/api/ai/tts', {
    method: 'POST',
    body: JSON.stringify({ text, voiceName, style }),
  });
  if (res.audioBase64) {
    await playBase64Wav(res.audioBase64, res.mimeType || 'audio/wav', onEnded);
  } else {
    onEnded?.();
    throw new Error('Server AI tidak mengembalikan data audio.');
  }
}

async function speakAnnouncementWithFallback(item: QueuedAnnouncement): Promise<void> {
  try {
    await speakAiText(item.text, item.voiceName, item.style, item.engine);
    return;
  } catch (primaryErr) {
    if (isAutoplayBlockedError(primaryErr)) {
      pendingBlockedAnnouncement = item;
    }
    if (item.engine === 'gemini') {
      try {
        await speakAiText(item.text, item.voiceName, undefined, 'browser');
        pendingBlockedAnnouncement = null;
      } catch (browserErr) {
        if (isAutoplayBlockedError(browserErr) || isAutoplayBlockedError(primaryErr)) {
          pendingBlockedAnnouncement = item;
        }
      }
    }
  }
}

async function processAnnouncementQueue(): Promise<void> {
  if (isProcessingQueue) return;
  isProcessingQueue = true;
  try {
    while (announcementQueue.length > 0) {
      const nextItem = announcementQueue.shift();
      if (!nextItem) continue;
      await speakAnnouncementWithFallback(nextItem);
    }
  } finally {
    isProcessingQueue = false;
  }
}

export function enqueueAiAnnouncement(item: QueuedAnnouncement): void {
  if (!item.text.trim()) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    showBackgroundNotification(item.notifTitle || 'Bilink.net Pro', item.text, item.notifTag);
  }
  if (announcementQueue.length >= 4) {
    announcementQueue.shift();
  }
  announcementQueue.push(item);
  void processAnnouncementQueue();
}

export type AttendanceVoiceEvent = 'masuk' | 'izin' | 'sakit' | 'tugas_luar' | 'keluar';

const handledAttendanceVoiceKeys = new Map<string, number>();

function pruneMapEntries(map: Map<string, number>, now: number): void {
  for (const [k, expiresAt] of map.entries()) {
    if (expiresAt <= now) {
      map.delete(k);
    }
  }
}

export function markAttendanceVoiceHandled(key: string, ttlMs = 30_000): void {
  const now = Date.now();
  pruneMapEntries(handledAttendanceVoiceKeys, now);
  handledAttendanceVoiceKeys.set(key, now + ttlMs);
}

export function unmarkAttendanceVoiceHandled(key: string): void {
  handledAttendanceVoiceKeys.delete(key);
}

export function wasAttendanceVoiceHandled(key: string): boolean {
  const now = Date.now();
  pruneMapEntries(handledAttendanceVoiceKeys, now);
  const exp = handledAttendanceVoiceKeys.get(key);
  return typeof exp === 'number' && exp > now;
}

export function buildAttendanceVoiceText(
  event: AttendanceVoiceEvent,
  params: {
    nama: string;
    jam?: string;
    terlambatMenit?: number;
    isRemote?: boolean;
  }
): string {
  const nama = params.nama.trim() || 'Karyawan';
  const jamText = params.jam ? ` pada pukul ${params.jam}` : '';
  const isRemote = Boolean(params.isRemote);

  switch (event) {
    case 'masuk':
      if (params.terlambatMenit && params.terlambatMenit > 0) {
        return isRemote
          ? `Perhatian, ${nama} baru saja absen masuk${jamText}, terlambat ${params.terlambatMenit} menit.`
          : `Absensi masuk tercatat untuk ${nama}${jamText}, terlambat ${params.terlambatMenit} menit.`;
      }
      return isRemote
        ? `Perhatian, ${nama} baru saja absen masuk${jamText}.`
        : `Absensi masuk berhasil untuk ${nama}${jamText}. Selamat bekerja.`;
    case 'izin':
      return isRemote
        ? `Perhatian, ${nama} baru saja mengajukan izin tidak masuk hari ini.`
        : `Pengajuan izin untuk ${nama} telah dicatat.`;
    case 'sakit':
      return isRemote
        ? `Perhatian, ${nama} baru saja melaporkan izin sakit hari ini.`
        : `Laporan sakit untuk ${nama} telah dicatat. Semoga lekas sembuh.`;
    case 'tugas_luar':
      return isRemote
        ? `Perhatian, ${nama} baru saja absen tugas luar${jamText}.`
        : `Absensi tugas luar untuk ${nama}${jamText} telah dicatat.`;
    case 'keluar':
      return isRemote
        ? `Perhatian, ${nama} baru saja absen keluar${jamText}.`
        : `Absensi keluar berhasil untuk ${nama}${jamText}. Terima kasih atas kerja kerasnya hari ini.`;
  }
}

export async function speakAttendanceAnnouncement(
  text: string,
  voiceName: AiVoiceName = 'Kore',
  engine: 'gemini' | 'browser' = 'gemini'
): Promise<void> {
  const style = 'Asisten resepsionis kantor ISP berbahasa Indonesia yang ramah, jelas, dan profesional';
  enqueueAiAnnouncement({
    text,
    voiceName,
    engine,
    style,
    notifTitle: 'Absensi Karyawan',
  });
}

const handledPaymentVoiceKeys = new Map<string, number>();
const pendingLocalPaymentKeys = new Map<string, number>();

function makePaymentPendingKey(idPelanggan: string, tanggalBayar: string): string {
  return `${idPelanggan.trim()}::${tanggalBayar.trim().slice(0, 10)}`;
}

export function markPaymentCustomerPending(
  idPelanggan: string,
  tanggalBayar: string,
  ttlMs = 20_000
): void {
  const now = Date.now();
  pruneMapEntries(pendingLocalPaymentKeys, now);
  pendingLocalPaymentKeys.set(makePaymentPendingKey(idPelanggan, tanggalBayar), now + ttlMs);
}

export function unmarkPaymentCustomerPending(idPelanggan: string, tanggalBayar: string): void {
  pendingLocalPaymentKeys.delete(makePaymentPendingKey(idPelanggan, tanggalBayar));
}

export function isPaymentCustomerPending(idPelanggan: string, tanggalBayar: string): boolean {
  const now = Date.now();
  pruneMapEntries(pendingLocalPaymentKeys, now);
  const exp = pendingLocalPaymentKeys.get(makePaymentPendingKey(idPelanggan, tanggalBayar));
  return typeof exp === 'number' && exp > now;
}

export function markPaymentVoiceHandled(trxIds: string[], ttlMs = 45_000): void {
  const now = Date.now();
  pruneMapEntries(handledPaymentVoiceKeys, now);
  for (const id of trxIds) {
    if (id) handledPaymentVoiceKeys.set(id, now + ttlMs);
  }
}

export function unmarkPaymentVoiceHandled(trxIds: string[]): void {
  for (const id of trxIds) {
    if (id) handledPaymentVoiceKeys.delete(id);
  }
}

export function wasPaymentVoiceHandled(trxId: string): boolean {
  const now = Date.now();
  pruneMapEntries(handledPaymentVoiceKeys, now);
  const exp = handledPaymentVoiceKeys.get(trxId);
  return typeof exp === 'number' && exp > now;
}

export function buildPaymentVoiceText(params: {
  namaPelanggan: string;
  totalNominal: number;
  metodeBayar?: string;
  monthCount?: number;
  petugasPenerima?: string;
  autoRecovered?: boolean;
  isRemote?: boolean;
}): string {
  const nama = params.namaPelanggan.trim() || 'Pelanggan';
  const count = Math.max(1, Number(params.monthCount) || 1);
  const periodPhrase = count > 1 ? ` untuk ${count} bulan` : '';
  const metode = params.metodeBayar ? ` via ${params.metodeBayar}` : '';
  const nominal = Math.max(0, Math.round(Number(params.totalNominal) || 0));
  const recoveredPhrase = params.autoRecovered
    ? ' Layanan pelanggan otomatis diaktifkan kembali.'
    : '';

  if (params.isRemote) {
    const petugas = params.petugasPenerima?.trim();
    const petugasPhrase = petugas ? ` oleh ${petugas}` : '';
    return `Perhatian, pembayaran baru dari ${nama}${periodPhrase} sebesar ${nominal} rupiah${metode}${petugasPhrase} telah diterima.`;
  }

  return `Pembayaran dari ${nama}${periodPhrase} sebesar ${nominal} rupiah${metode} telah diterima.${recoveredPhrase}`;
}

export async function speakPaymentAnnouncement(
  text: string,
  voiceName: AiVoiceName = 'Kore',
  engine: 'gemini' | 'browser' = 'gemini'
): Promise<void> {
  const style = 'Asisten kasir ISP berbahasa Indonesia yang ramah, jelas, dan profesional';
  enqueueAiAnnouncement({
    text,
    voiceName,
    engine,
    style,
    notifTitle: 'Pembayaran Masuk',
  });
}

// ---------- EXPENSE (PENGELUARAN) VOICE HELPERS ----------
const handledExpenseVoiceKeys = new Map<string, number>();
const pendingExpenseKeys = new Map<string, number>();

function makeExpensePendingKey(tanggal: string, kategori: string, nominal: number): string {
  return `${tanggal.trim().slice(0, 10)}::${kategori.trim().toLowerCase()}::${Math.round(Number(nominal) || 0)}`;
}

export function markExpensePending(
  tanggal: string,
  kategori: string,
  nominal: number,
  ttlMs = 20_000
): void {
  const now = Date.now();
  pruneMapEntries(pendingExpenseKeys, now);
  pendingExpenseKeys.set(makeExpensePendingKey(tanggal, kategori, nominal), now + ttlMs);
}

export function unmarkExpensePending(tanggal: string, kategori: string, nominal: number): void {
  pendingExpenseKeys.delete(makeExpensePendingKey(tanggal, kategori, nominal));
}

export function isExpensePending(tanggal: string, kategori: string, nominal: number): boolean {
  const now = Date.now();
  pruneMapEntries(pendingExpenseKeys, now);
  const exp = pendingExpenseKeys.get(makeExpensePendingKey(tanggal, kategori, nominal));
  return typeof exp === 'number' && exp > now;
}

export function markExpenseVoiceHandled(expIds: string[], ttlMs = 45_000): void {
  const now = Date.now();
  pruneMapEntries(handledExpenseVoiceKeys, now);
  for (const id of expIds) {
    if (id) handledExpenseVoiceKeys.set(id, now + ttlMs);
  }
}

export function wasExpenseVoiceHandled(expId: string): boolean {
  const now = Date.now();
  pruneMapEntries(handledExpenseVoiceKeys, now);
  const exp = handledExpenseVoiceKeys.get(expId);
  return typeof exp === 'number' && exp > now;
}

export function buildExpenseVoiceText(params: {
  kategori: string;
  keterangan?: string;
  nominal: number;
  isRemote?: boolean;
}): string {
  const kat = params.kategori.trim() || 'Operasional';
  const ket = params.keterangan?.trim();
  const nom = Math.max(0, Math.round(Number(params.nominal) || 0));
  const ketPhrase = ket ? ` untuk ${ket}` : '';
  if (params.isRemote) {
    return `Perhatian, pengeluaran baru kategori ${kat}${ketPhrase} sebesar ${nom} rupiah telah dicatat.`;
  }
  return `Pengeluaran kategori ${kat} sebesar ${nom} rupiah telah dicatat.`;
}

export async function speakExpenseAnnouncement(
  text: string,
  voiceName: AiVoiceName = 'Kore',
  engine: 'gemini' | 'browser' = 'gemini'
): Promise<void> {
  const style = 'Asisten keuangan ISP berbahasa Indonesia yang jelas dan profesional';
  enqueueAiAnnouncement({
    text,
    voiceName,
    engine,
    style,
    notifTitle: 'Pengeluaran Baru',
  });
}

// ---------- CUSTOMER (PELANGGAN) VOICE HELPERS ----------
const handledCustomerVoiceKeys = new Map<string, number>();
const pendingCustomerKeys = new Map<string, number>();

export function markCustomerPending(key: string, ttlMs = 20_000): void {
  const now = Date.now();
  pruneMapEntries(pendingCustomerKeys, now);
  pendingCustomerKeys.set(key.trim().toLowerCase(), now + ttlMs);
}

export function unmarkCustomerPending(key: string): void {
  pendingCustomerKeys.delete(key.trim().toLowerCase());
}

export function isCustomerPending(key: string): boolean {
  const now = Date.now();
  pruneMapEntries(pendingCustomerKeys, now);
  const exp = pendingCustomerKeys.get(key.trim().toLowerCase());
  return typeof exp === 'number' && exp > now;
}

export function markCustomerVoiceHandled(key: string, ttlMs = 30_000): void {
  const now = Date.now();
  pruneMapEntries(handledCustomerVoiceKeys, now);
  handledCustomerVoiceKeys.set(key, now + ttlMs);
}

export function wasCustomerVoiceHandled(key: string): boolean {
  const now = Date.now();
  pruneMapEntries(handledCustomerVoiceKeys, now);
  const exp = handledCustomerVoiceKeys.get(key);
  return typeof exp === 'number' && exp > now;
}

export function buildCustomerVoiceText(
  event: 'baru' | 'status' | 'janji',
  params: {
    nama: string;
    paket?: string;
    status?: ServiceStatus;
    janjiBayar?: string;
    isRemote?: boolean;
  }
): string {
  const nama = params.nama.trim() || 'Pelanggan';
  const isRemote = Boolean(params.isRemote);
  if (event === 'baru') {
    const paketPhrase = params.paket ? ` paket ${params.paket}` : '';
    return isRemote
      ? `Perhatian, pelanggan baru atas nama ${nama}${paketPhrase} telah ditambahkan.`
      : `Pelanggan baru atas nama ${nama}${paketPhrase} berhasil ditambahkan.`;
  }
  if (event === 'status') {
    const statusLabel = params.status || 'Aktif';
    return isRemote
      ? `Perhatian, status layanan pelanggan ${nama} diubah menjadi ${statusLabel}.`
      : `Status layanan ${nama} berhasil diubah menjadi ${statusLabel}.`;
  }
  const janjiLabel = params.janjiBayar ? ` untuk tanggal ${params.janjiBayar}` : '';
  return isRemote
    ? `Perhatian, jadwal janji bayar untuk ${nama}${janjiLabel} telah dicatat.`
    : `Jadwal janji bayar untuk ${nama}${janjiLabel} telah disimpan.`;
}

export async function speakCustomerAnnouncement(
  text: string,
  voiceName: AiVoiceName = 'Kore',
  engine: 'gemini' | 'browser' = 'gemini'
): Promise<void> {
  const style = 'Asisten layanan pelanggan ISP berbahasa Indonesia yang ramah dan jelas';
  enqueueAiAnnouncement({
    text,
    voiceName,
    engine,
    style,
    notifTitle: 'Update Pelanggan',
  });
}

export function buildAutoIsolirVoiceText(
  customers: Array<{ nama: string; tanggalJatuhTempo?: number }>,
  mode: 'auto-isolated' | 'due-today-summary'
): string {
  const count = customers.length;
  if (count === 0) return '';
  const names = customers.map((c) => c.nama.trim() || 'Pelanggan');
  const firstDue = customers[0]?.tanggalJatuhTempo;
  const duePhrase = firstDue ? ` tanggal ${firstDue}` : '';

  if (mode === 'auto-isolated') {
    if (count === 1) {
      return `Peringatan isolir otomatis. Pelanggan ${names[0]} memasuki jatuh tempo${duePhrase} tanpa janji bayar, status layanan diubah menjadi isolir.`;
    }
    if (count <= 3) {
      return `Peringatan isolir otomatis. Sebanyak ${count} pelanggan memasuki jatuh tempo tanpa janji bayar, yaitu ${names.join(', ')}, telah diubah statusnya menjadi isolir.`;
    }
    return `Peringatan isolir otomatis. Sebanyak ${count} pelanggan memasuki jatuh tempo tanpa janji bayar, termasuk ${names.slice(0, 3).join(', ')}, telah diubah statusnya menjadi isolir.`;
  }

  if (count === 1) {
    return `Peringatan jatuh tempo hari ini. Pelanggan ${names[0]} berstatus isolir dan belum melakukan pembayaran.`;
  }
  if (count <= 3) {
    return `Peringatan jatuh tempo hari ini. Terdapat ${count} pelanggan berstatus isolir yang belum membayar, yaitu ${names.join(', ')}.`;
  }
  return `Peringatan jatuh tempo hari ini. Terdapat ${count} pelanggan berstatus isolir yang belum membayar, termasuk ${names.slice(0, 3).join(', ')}.`;
}

export async function speakAutoIsolirAnnouncement(
  text: string,
  voiceName: AiVoiceName = 'Kore',
  engine: 'gemini' | 'browser' = 'gemini'
): Promise<void> {
  const style = 'Asisten operasional ISP berbahasa Indonesia yang tegas, jelas, dan informatif';
  enqueueAiAnnouncement({
    text,
    voiceName,
    engine,
    style,
    notifTitle: 'Peringatan Isolir Jatuh Tempo',
    notifTag: 'auto-isolir-alert',
  });
}

// ---------- CASH-IN (PEMASUKAN TAMBAHAN) VOICE HELPERS ----------
const handledPemasukanVoiceKeys = new Map<string, number>();
const pendingPemasukanKeys = new Map<string, number>();

function makePemasukanPendingKey(tanggal: string, kategori: string, nominal: number): string {
  return `${tanggal.trim().slice(0, 10)}::${kategori.trim().toLowerCase()}::${Math.round(Number(nominal) || 0)}`;
}

export function markPemasukanPending(
  tanggal: string,
  kategori: string,
  nominal: number,
  ttlMs = 20_000
): void {
  const now = Date.now();
  pruneMapEntries(pendingPemasukanKeys, now);
  pendingPemasukanKeys.set(makePemasukanPendingKey(tanggal, kategori, nominal), now + ttlMs);
}

export function unmarkPemasukanPending(tanggal: string, kategori: string, nominal: number): void {
  pendingPemasukanKeys.delete(makePemasukanPendingKey(tanggal, kategori, nominal));
}

export function isPemasukanPending(tanggal: string, kategori: string, nominal: number): boolean {
  const now = Date.now();
  pruneMapEntries(pendingPemasukanKeys, now);
  const exp = pendingPemasukanKeys.get(makePemasukanPendingKey(tanggal, kategori, nominal));
  return typeof exp === 'number' && exp > now;
}

export function markPemasukanVoiceHandled(inIds: string[], ttlMs = 45_000): void {
  const now = Date.now();
  pruneMapEntries(handledPemasukanVoiceKeys, now);
  for (const id of inIds) {
    if (id) handledPemasukanVoiceKeys.set(id, now + ttlMs);
  }
}

export function wasPemasukanVoiceHandled(inId: string): boolean {
  const now = Date.now();
  pruneMapEntries(handledPemasukanVoiceKeys, now);
  const exp = handledPemasukanVoiceKeys.get(inId);
  return typeof exp === 'number' && exp > now;
}

export function buildPemasukanVoiceText(params: {
  kategori: string;
  keterangan?: string;
  nominal: number;
  metodeBayar?: string;
  isRemote?: boolean;
}): string {
  const kat = params.kategori.trim() || 'Pemasukan Tambahan';
  const ket = params.keterangan?.trim();
  const nom = Math.max(0, Math.round(Number(params.nominal) || 0));
  const metode = params.metodeBayar ? ` melalui ${params.metodeBayar}` : '';
  const ketPhrase = ket ? ` (${ket})` : '';
  if (params.isRemote) {
    return `Perhatian, uang masuk baru kategori ${kat}${ketPhrase} sebesar ${nom} rupiah${metode} telah dicatat.`;
  }
  return `Uang masuk kategori ${kat} sebesar ${nom} rupiah${metode} berhasil dicatat.`;
}

export async function speakPemasukanAnnouncement(
  text: string,
  voiceName: AiVoiceName = 'Kore',
  engine: 'gemini' | 'browser' = 'gemini'
): Promise<void> {
  const style = 'Asisten keuangan ISP berbahasa Indonesia yang jelas, ramah, dan profesional';
  enqueueAiAnnouncement({
    text,
    voiceName,
    engine,
    style,
    notifTitle: 'Uang Masuk Baru',
  });
}

// ---------- ABSENSI CLOCK-OUT REMINDER VOICE HELPERS ----------
export function buildAbsensiOffReminderVoiceText(params: {
  nama: string;
  jamPulangTarget: string;
  sisaMenit: number;
}): string {
  const nama = params.nama.trim() || 'Rekan';
  const target = params.jamPulangTarget.trim() || '17:00';
  if (params.sisaMenit > 0) {
    return `Pengingat absensi pulang untuk ${nama}. Waktu kerja Anda hampir mencapai jam pulang pukul ${target}, tersisa ${params.sisaMenit} menit lagi. Jangan lupa melakukan absen keluar sebelum sistem menutup absensi otomatis pada pukul 23:59.`;
  }
  return `Pengingat absensi pulang untuk ${nama}. Jam pulang pukul ${target} sudah tiba. Segera lakukan absen keluar agar catatan absensi Anda lengkap sebelum ditutup otomatis oleh sistem pada pukul 23:59.`;
}

export async function speakAbsensiReminderAnnouncement(
  text: string,
  voiceName: AiVoiceName = 'Kore',
  engine: 'gemini' | 'browser' = 'gemini'
): Promise<void> {
  const style = 'Asisten HR kantor ISP berbahasa Indonesia yang ramah, jelas, dan mengingatkan dengan sopan';
  enqueueAiAnnouncement({
    text,
    voiceName,
    engine,
    style,
    notifTitle: 'Pengingat Absen Pulang',
    notifTag: 'absensi-clockout-reminder',
  });
}
