import { ThinkingLevel } from '@google/genai';
import {
  classifyGeminiError,
  getVercelAiClient,
  getVercelTtsAiClient,
  parseJsonBody,
  sendJson,
  verifyVercelFirebaseRequest,
  withGeminiRetry,
  type VercelReq,
  type VercelRes,
} from '../_lib/vercelAuth.js';

interface BriefingBody {
  bulan?: string;
  voiceName?: string;
  includeAudio?: boolean;
  summaryData?: {
    totalPelanggan?: number;
    isolirCount?: number;
    pemasukanTotal?: number;
    pemasukanCount?: number;
    pengeluaranTotal?: number;
    tunggakanCount?: number;
    tunggakanTotal?: number;
    ispNama?: string;
  };
}

export default async function handler(req: VercelReq, res: VercelRes): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const authorized = await verifyVercelFirebaseRequest(req);
  if (!authorized) {
    sendJson(res, 401, { error: 'Sesi berakhir. Silakan login kembali.' });
    return;
  }

  const ai = getVercelAiClient();
  const ttsAi = getVercelTtsAiClient();
  if (!ai) {
    sendJson(res, 503, {
      error: 'GEMINI_API_KEY belum dikonfigurasi di Vercel Environment Variables.',
    });
    return;
  }

  const body = await parseJsonBody<BriefingBody>(req);
  const now = new Date();
  const fallbackYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const targetBulan = /^\d{4}-\d{2}$/.test(String(body.bulan || '')) ? String(body.bulan) : fallbackYm;

  const s = body.summaryData || {};
  const totalPelanggan = Number(s.totalPelanggan) || 0;
  const isolirCount = Number(s.isolirCount) || 0;
  const pemasukanTotal = Number(s.pemasukanTotal) || 0;
  const pemasukanCount = Number(s.pemasukanCount) || 0;
  const pengeluaranTotal = Number(s.pengeluaranTotal) || 0;
  const tunggakanCount = Number(s.tunggakanCount) || 0;
  const tunggakanTotal = Number(s.tunggakanTotal) || 0;
  const ispNama = String(s.ispNama || 'ISP Anda').slice(0, 120);

  const prompt = `Buat ringkasan lisan singkat berbahasa Indonesia (maksimal 3 kalimat, natural untuk dibacakan oleh asisten suara) tentang kondisi tagihan ${ispNama} untuk periode ${targetBulan}:
- Total pelanggan: ${totalPelanggan} (${isolirCount} status isolir)
- Pemasukan terkumpul: Rp ${pemasukanTotal.toLocaleString('id-ID')} dari ${pemasukanCount} transaksi
- Pengeluaran operasional: Rp ${pengeluaranTotal.toLocaleString('id-ID')}
- Laba bersih sementara: Rp ${(pemasukanTotal - pengeluaranTotal).toLocaleString('id-ID')}
- Sisa tunggakan: ${tunggakanCount} pelanggan senilai Rp ${tunggakanTotal.toLocaleString('id-ID')}.
Akhiri dengan satu saran tindakan singkat dan jangan gunakan simbol markdown atau bullet.`;

  try {
    const textResp = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );
    const script = (textResp.text || '').trim();
    if (!script) {
      sendJson(res, 502, { error: 'Gagal membuat ringkasan AI.' });
      return;
    }

    let audioBase64: string | null = null;
    let audioMimeType = 'audio/wav';
    let audioError: string | undefined;
    if (body.includeAudio !== false && ttsAi) {
      const allowedVoices = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'];
      const selectedVoice = allowedVoices.includes(String(body.voiceName))
        ? String(body.voiceName)
        : 'Kore';
      try {
        const audioResp = await withGeminiRetry(() =>
          ttsAi.models.generateContent({
            model: 'gemini-3.8-flash-lite-tts',
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: script,
                    speechMetadata: {
                      style: 'Pembaca laporan bisnis ISP berbahasa Indonesia yang jelas dan hangat',
                    },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: selectedVoice },
                },
              },
            },
          })
        );
        const audioPart = audioResp.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
          ?.inlineData;
        audioBase64 = audioPart?.data || null;
        audioMimeType = audioPart?.mimeType || 'audio/wav';
      } catch (ttsErr) {
        audioError = classifyGeminiError(ttsErr, 'Gagal memutar suara Gemini AI TTS.').message;
      }
    }

    sendJson(res, 200, {
      text: script,
      audioBase64,
      mimeType: audioMimeType,
      ...(audioError ? { audioError } : {}),
    });
  } catch (err) {
    const classified = classifyGeminiError(err, 'Gagal menjalankan briefing AI.');
    sendJson(res, classified.status, { error: classified.message });
  }
}
