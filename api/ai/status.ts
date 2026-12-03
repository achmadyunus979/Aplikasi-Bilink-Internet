import { getVercelTtsAiClient, sendJson, type VercelReq, type VercelRes } from '../_lib/vercelAuth.js';

export default function handler(req: VercelReq, res: VercelRes): void {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  sendJson(res, 200, {
    geminiConfigured: Boolean(getVercelTtsAiClient()),
  });
}
