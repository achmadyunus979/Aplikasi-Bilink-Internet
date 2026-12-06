import { apiFetch } from './api.ts';
import type { AiVoiceName } from '../types.ts';

let currentAudio: HTMLAudioElement | null = null;
let currentSource: AudioBufferSourceNode | null = null;
let currentObjectUrl: string | null = null;
let sharedAudioCtx: AudioContext | null = null;

export function unlockAudioPlayback(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      if (!sharedAudioCtx) {
        sharedAudioCtx = new AudioCtx();
      }
      if (sharedAudioCtx.state === 'suspended') {
        void sharedAudioCtx.resume();
      }
    }
  } catch {
    // Ignore if AudioContext is unavailable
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
      if (sharedAudioCtx.state === 'suspended') {
        await sharedAudioCtx.resume();
      }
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
    } catch {
      // Fall back to HTMLAudioElement below if decodeAudioData fails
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

export type AttendanceVoiceEvent = 'masuk' | 'izin' | 'sakit' | 'tugas_luar' | 'keluar';

const handledAttendanceVoiceKeys = new Map<string, number>();

function pruneHandledAttendanceKeys(now: number): void {
  for (const [k, expiresAt] of handledAttendanceVoiceKeys.entries()) {
    if (expiresAt <= now) {
      handledAttendanceVoiceKeys.delete(k);
    }
  }
}

export function markAttendanceVoiceHandled(key: string, ttlMs = 30_000): void {
  const now = Date.now();
  pruneHandledAttendanceKeys(now);
  handledAttendanceVoiceKeys.set(key, now + ttlMs);
}

export function unmarkAttendanceVoiceHandled(key: string): void {
  handledAttendanceVoiceKeys.delete(key);
}

export function wasAttendanceVoiceHandled(key: string): boolean {
  const now = Date.now();
  pruneHandledAttendanceKeys(now);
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
  try {
    await speakAiText(text, voiceName, style, engine);
  } catch {
    if (engine === 'gemini') {
      try {
        await speakAiText(text, voiceName, undefined, 'browser');
      } catch {
        // Ignore browser speech errors when device blocks background autoplay
      }
    }
  }
}

