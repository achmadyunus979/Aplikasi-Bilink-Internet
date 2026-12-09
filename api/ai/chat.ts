import { ThinkingLevel, type Content } from '@google/genai';
import { buildChatSystemInstruction, type ChatWorkspaceContext } from '../_lib/appKnowledge.js';
import {
  classifyGeminiError,
  getVercelAiClient,
  parseJsonBody,
  sendJson,
  verifyVercelFirebaseRequest,
  withGeminiRetry,
  type VercelReq,
  type VercelRes,
} from '../_lib/vercelAuth.js';

interface ChatHistoryItem {
  role?: string;
  text?: string;
}

interface ChatRequestBody {
  message?: string;
  history?: ChatHistoryItem[];
  context?: ChatWorkspaceContext;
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
  if (!ai) {
    sendJson(res, 503, {
      error: 'GEMINI_API_KEY belum dikonfigurasi di Vercel Environment Variables.',
    });
    return;
  }

  const body = await parseJsonBody<ChatRequestBody>(req);
  const message = String(body.message || '').trim().slice(0, 1500);
  if (!message) {
    sendJson(res, 400, { error: 'Pesan pertanyaan tidak boleh kosong.' });
    return;
  }

  const rawHistory = Array.isArray(body.history) ? body.history : [];
  const contents: Content[] = [];
  for (const item of rawHistory.slice(-10)) {
    const text = String(item?.text || '').trim().slice(0, 1500);
    if (!text) continue;
    const role: 'user' | 'model' = item?.role === 'model' ? 'model' : 'user';
    contents.push({ role, parts: [{ text }] });
  }
  contents.push({ role: 'user', parts: [{ text: message }] });

  const systemInstruction = buildChatSystemInstruction(body.context);

  try {
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );

    const reply = (response.text || '').trim();
    if (!reply) {
      sendJson(res, 502, { error: 'Gemini AI tidak mengembalikan jawaban.' });
      return;
    }

    sendJson(res, 200, {
      reply,
      model: 'gemini-4-hydrogen',
    });
  } catch (err) {
    const classified = classifyGeminiError(err, 'Gagal memproses chat Gemini AI.');
    sendJson(res, classified.status, { error: classified.message });
  }
}
