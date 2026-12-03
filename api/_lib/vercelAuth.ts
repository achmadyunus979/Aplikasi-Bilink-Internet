import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { GoogleGenAI } from '@google/genai';

export interface VercelReq extends IncomingMessage {
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

export interface VercelRes extends ServerResponse {
  status: (code: number) => VercelRes;
  json: (data: unknown) => void;
}

export function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const maybeVercel = res as Partial<VercelRes>;
  if (typeof maybeVercel.status === 'function' && typeof maybeVercel.json === 'function') {
    maybeVercel.status(statusCode).json(payload);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export async function parseJsonBody<T = Record<string, unknown>>(req: VercelReq): Promise<T> {
  if (req.body && typeof req.body === 'object') {
    return req.body as T;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as T;
    } catch {
      return {} as T;
    }
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return {} as T;
  }
}

let cachedAiKey = '';
let cachedAiClient: GoogleGenAI | null = null;
let cachedTtsAiClient: GoogleGenAI | null = null;

function resolveGeminiKey(): string {
  const raw = process.env.GEMINI_API_KEY || process.env.API_KEY || '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'MY_GEMINI_API_KEY') return '';
  return trimmed;
}

export function getVercelAiClient(): GoogleGenAI | null {
  const apiKey = resolveGeminiKey();
  if (!apiKey) return null;
  if (!cachedAiClient || cachedAiKey !== apiKey) {
    cachedAiKey = apiKey;
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedTtsAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAiClient;
}

export function getVercelTtsAiClient(): GoogleGenAI | null {
  if (!getVercelAiClient()) return null;
  return cachedTtsAiClient;
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = (err as Error)?.message || '';
  return /503|UNAVAILABLE|high demand|overloaded|temporarily unavailable|ECONNRESET|ETIMEDOUT/i.test(
    msg
  );
}

export async function withGeminiRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !isTransientGeminiError(err)) {
        throw err;
      }
      const delayMs = 550 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

export function classifyGeminiError(
  err: unknown,
  fallback: string
): { status: number; message: string } {
  const rawMsg = (err as Error)?.message || fallback;
  if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED|403/i.test(rawMsg)) {
    return {
      status: 400,
      message: `Kunci GEMINI_API_KEY tidak valid atau belum aktif (${rawMsg}).`,
    };
  }
  if (/INVALID_ARGUMENT|400/i.test(rawMsg)) {
    return { status: 400, message: rawMsg };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(rawMsg)) {
    return {
      status: 429,
      message:
        'Kuota Gemini AI sedang penuh sementara (429). Coba beberapa saat lagi atau gunakan Suara Browser (id-ID).',
    };
  }
  if (/503|UNAVAILABLE|high demand|overloaded|temporarily unavailable/i.test(rawMsg)) {
    return {
      status: 503,
      message:
        'Server Gemini AI sedang mengalami lonjakan permintaan sementara (503). Coba beberapa saat lagi atau gunakan Suara Browser (id-ID).',
    };
  }
  return { status: 500, message: rawMsg };
}

let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number } = {
  certs: {},
  expiresAt: 0,
};

function getFirebaseProjectId(): string {
  const envProjectId =
    process.env.FIREBASE_PROJECT_ID?.trim() || process.env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (envProjectId) {
    return envProjectId;
  }
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (cfg.projectId) return cfg.projectId;
    }
  } catch {
    // ignore
  }
  return 'hybrid-charge-891ww';
}

export async function verifyVercelFirebaseRequest(req: IncomingMessage): Promise<boolean> {
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  if (origin && host) {
    try {
      if (new URL(origin).host !== host) return false;
    } catch {
      return false;
    }
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const idToken = authHeader.slice(7).trim();
  const projectId = getFirebaseProjectId();
  if (!idToken || !projectId) return false;

  const parts = idToken.split('.');
  if (parts.length !== 3) return false;

  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      exp?: number;
      sub?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= nowSec) return false;
    if (payload.aud !== projectId) return false;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return false;
    if (!payload.sub) return false;

    if (Date.now() > cachedFirebaseCerts.expiresAt || !cachedFirebaseCerts.certs[header.kid]) {
      const resp = await fetch(
        'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
      );
      if (!resp.ok) return false;
      const cacheControl = resp.headers.get('cache-control') || '';
      const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
      const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;
      cachedFirebaseCerts = {
        certs: (await resp.json()) as Record<string, string>,
        expiresAt: Date.now() + maxAgeMs,
      };
    }

    const cert = cachedFirebaseCerts.certs[header.kid];
    if (!cert) return false;
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    return verifier.verify(cert, Buffer.from(parts[2], 'base64url'));
  } catch {
    return false;
  }
}
