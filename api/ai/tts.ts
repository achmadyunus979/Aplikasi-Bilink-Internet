import {
  classifyGeminiError,
  getVercelTtsAiClient,
  parseJsonBody,
  sendJson,
  verifyVercelFirebaseRequest,
  withGeminiRetry,
  type VercelReq,
  type VercelRes,
} from '../_lib/vercelAuth.js';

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

  const ttsAi = getVercelTtsAiClient();
  if (!ttsAi) {
    sendJson(res, 503, {
      error:
        'GEMINI_API_KEY belum dikonfigurasi di Vercel Environment Variables. Tambahkan GEMINI_API_KEY atau gunakan "Suara Browser (id-ID)".',
    });
    return;
  }

  const body = await parseJsonBody<{ text?: string; voiceName?: string; style?: string }>(req);
  const cleanText = String(body.text || '').trim();
  if (!cleanText) {
    sendJson(res, 400, { error: 'Teks suara AI tidak boleh kosong.' });
    return;
  }

  const allowedVoices = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'];
  const selectedVoice = allowedVoices.includes(String(body.voiceName))
    ? String(body.voiceName)
    : 'Kore';

  try {
    const response = await withGeminiRetry(() =>
      ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleanText,
                speechMetadata: {
                  style:
                    body.style ||
                    'Asisten keuangan ISP berbahasa Indonesia yang ramah, jelas, dan profesional',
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

    const inlinePart = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
      ?.inlineData;
    const base64Audio = inlinePart?.data;
    if (!base64Audio) {
      sendJson(res, 502, { error: 'Model suara AI tidak mengembalikan data audio.' });
      return;
    }

    sendJson(res, 200, {
      audioBase64: base64Audio,
      mimeType: inlinePart?.mimeType || 'audio/wav',
      voiceName: selectedVoice,
    });
  } catch (err) {
    const classified = classifyGeminiError(err, 'Gagal menghasilkan suara AI.');
    sendJson(res, classified.status, { error: classified.message });
  }
}
