import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, type Content } from '@google/genai';
import { db, hashPassword, initSchemaAndSeed, normalizeWa, verifyPassword } from './src/server/db.ts';
import { buildChatSystemInstruction, type ChatWorkspaceContext } from './api/_lib/appKnowledge.ts';
import { resolveGoogleMapsShortUrl, validateGoogleMapsUrl } from './api/_lib/mapsResolve.ts';

initSchemaAndSeed();

const PORT = 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const COOKIE_NAME = 'netbill_session';

interface SessionPayload {
  id_user: string;
  username: string;
  nama_lengkap: string;
  role: 'Admin' | 'Kasir' | 'Teknisi';
  exp: number;
}

interface AuthenticatedRequest extends Request {
  user?: SessionPayload;
}

// Track failed login attempts per key (username + ip)
const loginAttempts = new Map<string, { count: number; lockUntil: number }>();
const MAX_ATTEMPTS = 5;
const LOCK_DURATION_MS = 60_000;

function signSession(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySession(token: string | undefined): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function extractToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE_NAME) {
      return decodeURIComponent(v.join('='));
    }
  }
  return undefined;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${60 * 60 * 12}`,
  ];
  if (isSecure) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isSecure) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function verifyMutationOrigin(req: Request): boolean {
  if (req.headers.authorization?.startsWith('Bearer ')) return true;
  if (req.headers['x-requested-with'] === 'NetBillPro') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  if (!origin || !host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !verifyMutationOrigin(req)) {
    res.status(403).json({ error: 'Permintaan asal tidak valid.' });
    return;
  }
  const token = extractToken(req);
  const session = verifySession(token);
  if (!session) {
    res.status(401).json({ error: 'Sesi berakhir. Silakan login kembali.' });
    return;
  }
  req.user = session;
  next();
}

function requireRole(roles: Array<'Admin' | 'Kasir' | 'Teknisi'>) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin untuk aksi ini.' });
      return;
    }
    next();
  };
}

let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number } = {
  certs: {},
  expiresAt: 0,
};

function getFirebaseProjectId(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      return cfg.projectId || '';
    }
  } catch {
    // ignore
  }
  return '';
}

async function verifyFirebaseIdToken(idToken: string): Promise<boolean> {
  const projectId = getFirebaseProjectId();
  if (!projectId) return false;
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

async function requireAiAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  if (!verifyMutationOrigin(req)) {
    res.status(403).json({ error: 'Permintaan asal tidak valid.' });
    return;
  }
  const token = extractToken(req);
  const session = verifySession(token);
  if (session) {
    req.user = session;
    next();
    return;
  }
  if (token && (await verifyFirebaseIdToken(token))) {
    next();
    return;
  }
  res.status(401).json({ error: 'Sesi berakhir. Silakan login kembali.' });
}

let cachedAiKey = '';
let cachedAiClient: GoogleGenAI | null = null;
let cachedTtsAiClient: GoogleGenAI | null = null;

function resolveGeminiApiKey(): string {
  const rawKey = process.env.GEMINI_API_KEY || process.env.API_KEY || '';
  const apiKey = rawKey.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return '';
  return apiKey;
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = resolveGeminiApiKey();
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
    // speechMetadata and speechConfig require v1beta (@google/genai >= 3.0.0 defaults to v1).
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

function getTtsAiClient(): GoogleGenAI | null {
  if (!getAiClient()) return null;
  return cachedTtsAiClient;
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = (err as Error)?.message || '';
  return /503|UNAVAILABLE|high demand|overloaded|temporarily unavailable|ECONNRESET|ETIMEDOUT/i.test(
    msg
  );
}

async function withGeminiRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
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

function classifyGeminiError(
  err: unknown,
  fallback: string
): { status: number; message: string } {
  const rawMsg = (err as Error)?.message || fallback;
  if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED|403/i.test(rawMsg)) {
    return {
      status: 400,
      message: `Kunci GEMINI_API_KEY tidak valid atau belum diaktifkan di Settings > Secrets (${rawMsg}).`,
    };
  }
  if (/INVALID_ARGUMENT|400/i.test(rawMsg)) {
    return { status: 400, message: rawMsg };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(rawMsg)) {
    return {
      status: 429,
      message:
        'Kuota Gemini AI sedang penuh sementara (429). Silakan coba beberapa saat lagi atau gunakan Suara Browser (id-ID).',
    };
  }
  if (/503|UNAVAILABLE|high demand|overloaded|temporarily unavailable/i.test(rawMsg)) {
    return {
      status: 503,
      message:
        'Server Gemini AI sedang mengalami lonjakan permintaan sementara (503). Silakan coba beberapa saat lagi atau gunakan Suara Browser (id-ID).',
    };
  }
  return { status: 500, message: rawMsg };
}

function getCurrentYM(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getMonthRangeBack(bulan: string, count: number): string[] {
  const [y, m] = bulan.split('-').map(Number);
  const result: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1);
    result.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return result;
}

function formatMonthShort(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1, 1);
  return new Intl.DateTimeFormat('id-ID', { month: 'short', year: '2-digit' }).format(d);
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));

// ---------- AUTH ROUTES ----------
app.get('/api/auth/status', (req: Request, res: Response) => {
  const adminCountRow = db
    .prepare("SELECT COUNT(*) as c FROM users WHERE role = 'Admin' AND status = 'Aktif'")
    .get() as { c: number };
  const adminPasscodeConfigured = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  const session = verifySession(extractToken(req));
  res.json({
    initialized: adminCountRow.c > 0 || adminPasscodeConfigured,
    adminPasscodeConfigured,
    user: session
      ? {
          ID_User: session.id_user,
          Username: session.username,
          Nama_Lengkap: session.nama_lengkap,
          Role: session.role,
          Status: 'Aktif',
        }
      : null,
  });
});

app.post('/api/auth/setup-admin', (req: Request, res: Response) => {
  const adminCountRow = db
    .prepare("SELECT COUNT(*) as c FROM users WHERE role = 'Admin'")
    .get() as { c: number };
  if (adminCountRow.c > 0) {
    res.status(409).json({ error: 'Akun Admin sudah terdaftar. Silakan login.' });
    return;
  }

  const { username, password, namaLengkap, createSampleStaff } = req.body as {
    username?: string;
    password?: string;
    namaLengkap?: string;
    createSampleStaff?: boolean;
  };

  const cleanUsername = String(username || '').trim().toLowerCase();
  const cleanName = String(namaLengkap || 'Administrator ISP').trim();
  const cleanPassword = String(password || '');

  if (cleanUsername.length < 3) {
    res.status(400).json({ error: 'Username minimal 3 karakter.' });
    return;
  }
  if (cleanPassword.length < 6) {
    res.status(400).json({ error: 'Password minimal 6 karakter.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const adminId = 'USR-001';
  const pwHash = hashPassword(cleanPassword);

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO users (id_user, username, password_hash, nama_lengkap, role, status, created_at)
       VALUES (?, ?, ?, ?, 'Admin', 'Aktif', ?)`
    ).run(adminId, cleanUsername, pwHash, cleanName, nowIso);

    if (createSampleStaff) {
      db.prepare(
        `INSERT OR IGNORE INTO users (id_user, username, password_hash, nama_lengkap, role, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'Aktif', ?)`
      ).run('USR-002', 'kasir', hashPassword(cleanPassword), 'Kasir Loket', 'Kasir', nowIso);

      db.prepare(
        `INSERT OR IGNORE INTO users (id_user, username, password_hash, nama_lengkap, role, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'Aktif', ?)`
      ).run('USR-003', 'teknisi', hashPassword(cleanPassword), 'Teknisi Lapangan', 'Teknisi', nowIso);
    }
  });
  tx();

  const payload: SessionPayload = {
    id_user: adminId,
    username: cleanUsername,
    nama_lengkap: cleanName,
    role: 'Admin',
    exp: Date.now() + 1000 * 60 * 60 * 12,
  };
  const token = signSession(payload);
  setSessionCookie(req, res, token);

  res.status(201).json({
    token,
    user: {
      ID_User: adminId,
      Username: cleanUsername,
      Nama_Lengkap: cleanName,
      Role: 'Admin',
      Status: 'Aktif',
    },
  });
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const { username, password } = req.body as { username?: string; password?: string };
  const cleanUsername = String(username || '').trim().toLowerCase();
  const cleanPassword = String(password || '');
  const ip = req.ip || 'unknown';
  const attemptKey = `${ip}:${cleanUsername}`;

  const existingAttempt = loginAttempts.get(attemptKey);
  if (existingAttempt && existingAttempt.lockUntil > Date.now()) {
    const remainingSec = Math.ceil((existingAttempt.lockUntil - Date.now()) / 1000);
    res.status(429).json({
      error: `Terlalu banyak percobaan gagal. Coba lagi dalam ${remainingSec} detik.`,
      lockRemainingSec: remainingSec,
    });
    return;
  }

  const recordFailure = () => {
    const prev = loginAttempts.get(attemptKey);
    const nextCount = prev && prev.lockUntil <= Date.now() ? (prev.count >= MAX_ATTEMPTS ? 1 : prev.count + 1) : (prev ? prev.count + 1 : 1);
    if (nextCount >= MAX_ATTEMPTS) {
      const lockUntil = Date.now() + LOCK_DURATION_MS;
      loginAttempts.set(attemptKey, { count: nextCount, lockUntil });
      return { locked: true, remainingSec: Math.ceil(LOCK_DURATION_MS / 1000), attemptsLeft: 0 };
    }
    loginAttempts.set(attemptKey, { count: nextCount, lockUntil: 0 });
    return { locked: false, remainingSec: 0, attemptsLeft: MAX_ATTEMPTS - nextCount };
  };

  if (!cleanUsername || !cleanPassword) {
    res.status(400).json({ error: 'Username dan password wajib diisi.' });
    return;
  }

  // Check ADMIN_PASSCODE override from env if configured
  const envAdminPass = process.env.ADMIN_PASSCODE?.trim();
  if (envAdminPass && cleanUsername === 'admin') {
    const aBuf = Buffer.from(cleanPassword);
    const bBuf = Buffer.from(envAdminPass);
    if (aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf)) {
      loginAttempts.delete(attemptKey);
      const payload: SessionPayload = {
        id_user: 'USR-ENV-ADMIN',
        username: 'admin',
        nama_lengkap: 'Administrator ISP',
        role: 'Admin',
        exp: Date.now() + 1000 * 60 * 60 * 12,
      };
      const token = signSession(payload);
      setSessionCookie(req, res, token);
      res.json({
        token,
        user: {
          ID_User: payload.id_user,
          Username: payload.username,
          Nama_Lengkap: payload.nama_lengkap,
          Role: payload.role,
          Status: 'Aktif',
        },
      });
      return;
    }
  }

  const userRow = db
    .prepare('SELECT id_user, username, password_hash, nama_lengkap, role, status FROM users WHERE LOWER(username) = ?')
    .get(cleanUsername) as
    | {
        id_user: string;
        username: string;
        password_hash: string;
        nama_lengkap: string;
        role: 'Admin' | 'Kasir' | 'Teknisi';
        status: 'Aktif' | 'Nonaktif';
      }
    | undefined;

  if (!userRow || !verifyPassword(cleanPassword, userRow.password_hash)) {
    const fail = recordFailure();
    if (fail.locked) {
      res.status(429).json({
        error: `Akun terkunci sementara selama ${fail.remainingSec} detik karena 5 kali gagal login.`,
        lockRemainingSec: fail.remainingSec,
      });
      return;
    }
    res.status(401).json({
      error: `Username atau password salah. Sisa percobaan: ${fail.attemptsLeft}x.`,
      attemptsLeft: fail.attemptsLeft,
    });
    return;
  }

  if (userRow.status !== 'Aktif') {
    res.status(403).json({ error: 'Akun ini sedang dinonaktifkan oleh Admin.' });
    return;
  }

  loginAttempts.delete(attemptKey);
  const payload: SessionPayload = {
    id_user: userRow.id_user,
    username: userRow.username,
    nama_lengkap: userRow.nama_lengkap,
    role: userRow.role,
    exp: Date.now() + 1000 * 60 * 60 * 12,
  };
  const token = signSession(payload);
  setSessionCookie(req, res, token);

  res.json({
    token,
    user: {
      ID_User: userRow.id_user,
      Username: userRow.username,
      Nama_Lengkap: userRow.nama_lengkap,
      Role: userRow.role,
      Status: userRow.status,
    },
  });
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// ---------- PUBLIC ONLINE INVOICE ROUTE (/exec / ?invoice=...) ----------
app.get('/api/public/invoice', (req: Request, res: Response) => {
  const idPelanggan = String(req.query.id || '').trim();
  const bulanParam = String(req.query.bulan || '').trim() || getCurrentYM();
  const trxParam = String(req.query.trx || '').trim();

  let trxRow = trxParam
    ? (db.prepare('SELECT * FROM pembayaran WHERE id_transaksi = ?').get(trxParam) as Record<string, unknown> | undefined)
    : undefined;

  const targetCustomerId = (trxRow?.id_pelanggan as string) || idPelanggan;
  const targetBulan = (trxRow?.bulan_tagihan as string) || bulanParam;

  if (!targetCustomerId) {
    res.status(400).json({ error: 'Parameter id pelanggan atau nomor transaksi diperlukan.' });
    return;
  }

  const cust = db
    .prepare('SELECT * FROM pelanggan WHERE id_pelanggan = ?')
    .get(targetCustomerId) as Record<string, unknown> | undefined;

  if (!cust) {
    res.status(404).json({ error: 'Data pelanggan tidak ditemukan.' });
    return;
  }

  if (!trxRow) {
    trxRow = db
      .prepare('SELECT * FROM pembayaran WHERE id_pelanggan = ? AND bulan_tagihan = ?')
      .get(targetCustomerId, targetBulan) as Record<string, unknown> | undefined;
  }

  const settingsRows = db.prepare('SELECT key, value FROM pengaturan').all() as Array<{ key: string; value: string }>;
  const settings: Record<string, string> = {};
  for (const r of settingsRows) settings[r.key] = r.value;

  let daftarBank = [];
  try {
    daftarBank = JSON.parse(settings.DAFTAR_BANK || '[]');
  } catch {
    daftarBank = [];
  }

  res.json({
    pelanggan: {
      ID_Pelanggan: cust.id_pelanggan,
      Nama: cust.nama,
      Alamat: cust.alamat,
      No_WA: cust.no_wa,
      Paket_Internet: cust.paket_internet,
      Harga_Langganan: cust.harga_langganan,
      Tanggal_Jatuh_Tempo: cust.tanggal_jatuh_tempo,
      Status_Layanan: cust.status_layanan,
    },
    bulan: targetBulan,
    status: trxRow ? 'LUNAS' : 'BELUM BAYAR',
    pembayaran: trxRow
      ? {
          ID_Transaksi: trxRow.id_transaksi,
          Tanggal_Bayar: trxRow.tanggal_bayar,
          Bulan_Tagihan: trxRow.bulan_tagihan,
          ID_Pelanggan: trxRow.id_pelanggan,
          Nama_Pelanggan: trxRow.nama_pelanggan,
          Nominal_Bayar: trxRow.nominal_bayar,
          Metode_Bayar: trxRow.metode_bayar,
          Bank_Tujuan: trxRow.bank_tujuan,
          Petugas_Penerima: trxRow.petugas_penerima,
          Catatan: trxRow.catatan,
        }
      : null,
    isp: {
      nama: settings.NAMA_ISP || 'NetBill ISP',
      alamat: settings.ALAMAT_ISP || '',
      kontak: settings.KONTAK_ISP || '',
      infoRekening: settings.INFO_REKENING || '',
      daftarBank,
      qrisImage: settings.QRIS_IMAGE || '',
      linkInvoiceBase: settings.LINK_INVOICE_BASE || '',
    },
  });
});

// ---------- PROTECTED DASHBOARD ROUTE ----------
app.get('/api/dashboard', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const bulan = /^\d{4}-\d{2}$/.test(String(req.query.bulan || ''))
    ? String(req.query.bulan)
    : getCurrentYM();

  const allCustomers = db
    .prepare('SELECT * FROM pelanggan ORDER BY id_pelanggan ASC')
    .all() as Array<Record<string, unknown>>;

  const paidRows = db
    .prepare('SELECT * FROM pembayaran WHERE bulan_tagihan = ?')
    .all(bulan) as Array<Record<string, unknown>>;

  const paidCustomerIds = new Set(paidRows.map((p) => String(p.id_pelanggan)));

  let aktif = 0;
  let isolir = 0;
  let nonaktif = 0;
  const menunggak: Array<Record<string, unknown>> = [];
  let totalTunggakan = 0;

  for (const c of allCustomers) {
    const status = String(c.status_layanan);
    if (status === 'Aktif') aktif++;
    else if (status === 'Isolir') isolir++;
    else nonaktif++;

    if (status !== 'Nonaktif' && !paidCustomerIds.has(String(c.id_pelanggan))) {
      totalTunggakan += Number(c.harga_langganan) || 0;
      menunggak.push({
        ID_Pelanggan: c.id_pelanggan,
        Nama: c.nama,
        Alamat: c.alamat,
        No_WA: c.no_wa,
        Paket_Internet: c.paket_internet,
        Harga_Langganan: c.harga_langganan,
        Tanggal_Jatuh_Tempo: c.tanggal_jatuh_tempo,
        Status_Layanan: c.status_layanan,
      });
    }
  }

  menunggak.sort((a, b) => Number(a.Tanggal_Jatuh_Tempo) - Number(b.Tanggal_Jatuh_Tempo));

  const pemasukanRow = db
    .prepare('SELECT COALESCE(SUM(nominal_bayar), 0) as total, COUNT(*) as cnt FROM pembayaran WHERE bulan_tagihan = ?')
    .get(bulan) as { total: number; cnt: number };

  const pengeluaranRow = db
    .prepare("SELECT COALESCE(SUM(nominal), 0) as total FROM pengeluaran WHERE strftime('%Y-%m', tanggal) = ?")
    .get(bulan) as { total: number };

  const months6 = getMonthRangeBack(bulan, 6);
  const chart6Bulan = months6.map((m) => {
    const rev = db
      .prepare('SELECT COALESCE(SUM(nominal_bayar), 0) as total FROM pembayaran WHERE bulan_tagihan = ?')
      .get(m) as { total: number };
    const exp = db
      .prepare("SELECT COALESCE(SUM(nominal), 0) as total FROM pengeluaran WHERE strftime('%Y-%m', tanggal) = ?")
      .get(m) as { total: number };
    return {
      bulan: m,
      label: formatMonthShort(m),
      pemasukan: rev.total,
      pengeluaran: exp.total,
    };
  });

  res.json({
    bulan,
    totalPelanggan: allCustomers.length,
    pelangganAktif: aktif,
    pelangganIsolir: isolir,
    pelangganNonaktif: nonaktif,
    pemasukanPeriode: pemasukanRow.total,
    jumlahTransaksiPeriode: pemasukanRow.cnt,
    totalPengeluaranPeriode: pengeluaranRow.total,
    totalTunggakan,
    jumlahMenunggak: menunggak.length,
    labaBersih: pemasukanRow.total - pengeluaranRow.total,
    pelangganMenunggak: menunggak,
    chart6Bulan,
  });
});

// ---------- PELANGGAN CRUD ----------
app.get('/api/pelanggan', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
  const rows = db.prepare('SELECT * FROM pelanggan ORDER BY id_pelanggan ASC').all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      ID_Pelanggan: r.id_pelanggan,
      Nama: r.nama,
      Alamat: r.alamat,
      No_WA: r.no_wa,
      Paket_Internet: r.paket_internet,
      Harga_Langganan: r.harga_langganan,
      Tanggal_Jatuh_Tempo: r.tanggal_jatuh_tempo,
      Status_Layanan: r.status_layanan,
    }))
  );
});

app.post('/api/pelanggan', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res: Response) => {
  const { ID_Pelanggan, Nama, Alamat, No_WA, Paket_Internet, Harga_Langganan, Tanggal_Jatuh_Tempo, Status_Layanan } = req.body;

  if (!Nama || !No_WA || !Paket_Internet) {
    res.status(400).json({ error: 'Nama, No. WA, dan Paket Internet wajib diisi.' });
    return;
  }

  let newId = String(ID_Pelanggan || '').trim().toUpperCase();
  if (!newId) {
    const existing = db.prepare('SELECT id_pelanggan FROM pelanggan').all() as Array<{ id_pelanggan: string }>;
    let maxNum = 0;
    for (const row of existing) {
      const m = row.id_pelanggan.match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    }
    newId = `PLG-${String(maxNum + 1).padStart(3, '0')}`;
  }

  const normalizedWa = normalizeWa(String(No_WA));
  const jatuhTempo = Math.min(28, Math.max(1, Number(Tanggal_Jatuh_Tempo) || 10));
  const harga = Math.max(0, Number(Harga_Langganan) || 0);
  const status = ['Aktif', 'Isolir', 'Nonaktif'].includes(Status_Layanan) ? Status_Layanan : 'Aktif';

  try {
    db.prepare(
      `INSERT INTO pelanggan (id_pelanggan, nama, alamat, no_wa, paket_internet, harga_langganan, tanggal_jatuh_tempo, status_layanan, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(newId, String(Nama).trim(), String(Alamat || '').trim(), normalizedWa, String(Paket_Internet).trim(), harga, jatuhTempo, status, new Date().toISOString());
    res.status(201).json({
      ID_Pelanggan: newId,
      Nama: String(Nama).trim(),
      Alamat: String(Alamat || '').trim(),
      No_WA: normalizedWa,
      Paket_Internet: String(Paket_Internet).trim(),
      Harga_Langganan: harga,
      Tanggal_Jatuh_Tempo: jatuhTempo,
      Status_Layanan: status,
    });
  } catch (err) {
    res.status(400).json({ error: `Gagal menambah pelanggan: ${(err as Error).message}` });
  }
});

app.put('/api/pelanggan/:id', requireAuth, requireRole(['Admin', 'Teknisi']), (req: AuthenticatedRequest, res: Response) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM pelanggan WHERE id_pelanggan = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Pelanggan tidak ditemukan.' });
    return;
  }

  const { Nama, Alamat, No_WA, Paket_Internet, Harga_Langganan, Tanggal_Jatuh_Tempo, Status_Layanan } = req.body;
  const isTech = req.user?.role === 'Teknisi';

  const nextStatus = ['Aktif', 'Isolir', 'Nonaktif'].includes(Status_Layanan)
    ? Status_Layanan
    : String(existing.status_layanan);

  if (isTech) {
    // Teknisi hanya mengubah status layanan (Aktif / Isolir / Nonaktif)
    db.prepare('UPDATE pelanggan SET status_layanan = ? WHERE id_pelanggan = ?').run(nextStatus, id);
    res.json({
      ID_Pelanggan: existing.id_pelanggan,
      Nama: existing.nama,
      Alamat: existing.alamat,
      No_WA: existing.no_wa,
      Paket_Internet: existing.paket_internet,
      Harga_Langganan: existing.harga_langganan,
      Tanggal_Jatuh_Tempo: existing.tanggal_jatuh_tempo,
      Status_Layanan: nextStatus,
    });
    return;
  }

  const normalizedWa = No_WA ? normalizeWa(String(No_WA)) : String(existing.no_wa);
  const jatuhTempo = Tanggal_Jatuh_Tempo ? Math.min(28, Math.max(1, Number(Tanggal_Jatuh_Tempo))) : Number(existing.tanggal_jatuh_tempo);
  const harga = Harga_Langganan !== undefined ? Math.max(0, Number(Harga_Langganan)) : Number(existing.harga_langganan);

  db.prepare(
    `UPDATE pelanggan SET nama = ?, alamat = ?, no_wa = ?, paket_internet = ?, harga_langganan = ?, tanggal_jatuh_tempo = ?, status_layanan = ?
     WHERE id_pelanggan = ?`
  ).run(
    String(Nama ?? existing.nama).trim(),
    String(Alamat ?? existing.alamat).trim(),
    normalizedWa,
    String(Paket_Internet ?? existing.paket_internet).trim(),
    harga,
    jatuhTempo,
    nextStatus,
    id
  );

  res.json({
    ID_Pelanggan: id,
    Nama: String(Nama ?? existing.nama).trim(),
    Alamat: String(Alamat ?? existing.alamat).trim(),
    No_WA: normalizedWa,
    Paket_Internet: String(Paket_Internet ?? existing.paket_internet).trim(),
    Harga_Langganan: harga,
    Tanggal_Jatuh_Tempo: jatuhTempo,
    Status_Layanan: nextStatus,
  });
});

app.delete('/api/pelanggan/:id', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res: Response) => {
  const info = db.prepare('DELETE FROM pelanggan WHERE id_pelanggan = ?').run(req.params.id);
  if (info.changes === 0) {
    res.status(404).json({ error: 'Pelanggan tidak ditemukan.' });
    return;
  }
  res.json({ ok: true });
});

// ---------- PEMBAYARAN ROUTES ----------
app.get('/api/pembayaran', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const bulan = req.query.bulan ? String(req.query.bulan) : '';
  const rows = bulan
    ? (db.prepare('SELECT * FROM pembayaran WHERE bulan_tagihan = ? ORDER BY tanggal_bayar DESC, id_transaksi DESC').all(bulan) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM pembayaran ORDER BY tanggal_bayar DESC, id_transaksi DESC').all() as Array<Record<string, unknown>>);

  res.json(
    rows.map((r) => ({
      ID_Transaksi: r.id_transaksi,
      Tanggal_Bayar: r.tanggal_bayar,
      Bulan_Tagihan: r.bulan_tagihan,
      ID_Pelanggan: r.id_pelanggan,
      Nama_Pelanggan: r.nama_pelanggan,
      Nominal_Bayar: r.nominal_bayar,
      Metode_Bayar: r.metode_bayar,
      Bank_Tujuan: r.bank_tujuan || '',
      Petugas_Penerima: r.petugas_penerima,
      Catatan: r.catatan || '',
    }))
  );
});

app.post('/api/pembayaran', requireAuth, requireRole(['Admin', 'Kasir']), (req: AuthenticatedRequest, res: Response) => {
  const { ID_Pelanggan, Bulan_Tagihan, Nominal_Bayar, Metode_Bayar, Bank_Tujuan, Tanggal_Bayar, Catatan } = req.body;

  const custId = String(ID_Pelanggan || '').trim();
  const bulan = String(Bulan_Tagihan || '').trim();
  if (!custId || !/^\d{4}-\d{2}$/.test(bulan)) {
    res.status(400).json({ error: 'ID Pelanggan dan Bulan Tagihan (YYYY-MM) wajib valid.' });
    return;
  }

  const cust = db.prepare('SELECT * FROM pelanggan WHERE id_pelanggan = ?').get(custId) as Record<string, unknown> | undefined;
  if (!cust) {
    res.status(404).json({ error: 'Pelanggan tidak ditemukan.' });
    return;
  }

  const dup = db
    .prepare('SELECT id_transaksi FROM pembayaran WHERE id_pelanggan = ? AND bulan_tagihan = ?')
    .get(custId, bulan) as { id_transaksi: string } | undefined;
  if (dup) {
    res.status(409).json({
      error: `Pembayaran ganda dicegah! ${cust.nama} sudah lunas untuk bulan ${bulan} (${dup.id_transaksi}).`,
    });
    return;
  }

  const tglBayar = String(Tanggal_Bayar || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const compactDate = tglBayar.replace(/-/g, '');
  const existingDayCount = db
    .prepare('SELECT COUNT(*) as c FROM pembayaran WHERE id_transaksi LIKE ?')
    .get(`TRX-${compactDate}-%`) as { c: number };
  const trxId = `TRX-${compactDate}-${String(existingDayCount.c + 1).padStart(3, '0')}`;

  const metode = ['Tunai', 'Transfer Bank', 'QRIS'].includes(Metode_Bayar) ? Metode_Bayar : 'Tunai';
  const nominal = Math.max(0, Number(Nominal_Bayar ?? cust.harga_langganan) || 0);
  const petugas = req.user?.nama_lengkap || req.user?.username || 'Petugas';
  const bankTujuan = metode === 'Transfer Bank' ? String(Bank_Tujuan || '').trim() : '';
  const notes = String(Catatan || '').trim();

  let statusAutoRecovered = false;
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO pembayaran (id_transaksi, tanggal_bayar, bulan_tagihan, id_pelanggan, nama_pelanggan, nominal_bayar, metode_bayar, bank_tujuan, petugas_penerima, catatan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(trxId, tglBayar, bulan, custId, String(cust.nama), nominal, metode, bankTujuan, petugas, notes);

    if (String(cust.status_layanan) === 'Isolir') {
      db.prepare("UPDATE pelanggan SET status_layanan = 'Aktif' WHERE id_pelanggan = ?").run(custId);
      statusAutoRecovered = true;
    }
  });
  tx();

  res.status(201).json({
    transaksi: {
      ID_Transaksi: trxId,
      Tanggal_Bayar: tglBayar,
      Bulan_Tagihan: bulan,
      ID_Pelanggan: custId,
      Nama_Pelanggan: String(cust.nama),
      Nominal_Bayar: nominal,
      Metode_Bayar: metode,
      Bank_Tujuan: bankTujuan,
      Petugas_Penerima: petugas,
      Catatan: notes,
    },
    statusAutoRecovered,
  });
});

app.delete('/api/pembayaran/:id', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res: Response) => {
  const info = db.prepare('DELETE FROM pembayaran WHERE id_transaksi = ?').run(req.params.id);
  if (info.changes === 0) {
    res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    return;
  }
  res.json({ ok: true });
});

// ---------- PENGELUARAN CRUD ----------
app.get('/api/pengeluaran', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res: Response) => {
  const bulan = req.query.bulan ? String(req.query.bulan) : '';
  const rows = bulan
    ? (db.prepare("SELECT * FROM pengeluaran WHERE strftime('%Y-%m', tanggal) = ? ORDER BY tanggal DESC, id_pengeluaran DESC").all(bulan) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM pengeluaran ORDER BY tanggal DESC, id_pengeluaran DESC').all() as Array<Record<string, unknown>>);
  res.json(
    rows.map((r) => ({
      ID_Pengeluaran: r.id_pengeluaran,
      Tanggal: r.tanggal,
      Kategori: r.kategori,
      Keterangan: r.keterangan,
      Nominal: r.nominal,
    }))
  );
});

app.post('/api/pengeluaran', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res: Response) => {
  const { Tanggal, Kategori, Keterangan, Nominal } = req.body;
  if (!Tanggal || !Kategori || !Keterangan) {
    res.status(400).json({ error: 'Tanggal, Kategori, dan Keterangan wajib diisi.' });
    return;
  }
  const existing = db.prepare('SELECT id_pengeluaran FROM pengeluaran').all() as Array<{ id_pengeluaran: string }>;
  let maxNum = 0;
  for (const r of existing) {
    const m = r.id_pengeluaran.match(/(\d+)$/);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  }
  const newId = `EXP-${String(maxNum + 1).padStart(3, '0')}`;
  const nominal = Math.max(0, Number(Nominal) || 0);
  db.prepare(
    'INSERT INTO pengeluaran (id_pengeluaran, tanggal, kategori, keterangan, nominal) VALUES (?, ?, ?, ?, ?)'
  ).run(newId, String(Tanggal).slice(0, 10), String(Kategori).trim(), String(Keterangan).trim(), nominal);

  res.status(201).json({
    ID_Pengeluaran: newId,
    Tanggal: String(Tanggal).slice(0, 10),
    Kategori: String(Kategori).trim(),
    Keterangan: String(Keterangan).trim(),
    Nominal: nominal,
  });
});

app.put('/api/pengeluaran/:id', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res: Response) => {
  const { Tanggal, Kategori, Keterangan, Nominal } = req.body;
  const info = db
    .prepare('UPDATE pengeluaran SET tanggal = ?, kategori = ?, keterangan = ?, nominal = ? WHERE id_pengeluaran = ?')
    .run(String(Tanggal).slice(0, 10), String(Kategori).trim(), String(Keterangan).trim(), Math.max(0, Number(Nominal) || 0), req.params.id);
  if (info.changes === 0) {
    res.status(404).json({ error: 'Data pengeluaran tidak ditemukan.' });
    return;
  }
  res.json({ ok: true });
});

app.delete('/api/pengeluaran/:id', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res: Response) => {
  const info = db.prepare('DELETE FROM pengeluaran WHERE id_pengeluaran = ?').run(req.params.id);
  if (info.changes === 0) {
    res.status(404).json({ error: 'Data pengeluaran tidak ditemukan.' });
    return;
  }
  res.json({ ok: true });
});

// ---------- LAPORAN & REKAP ----------
app.get('/api/laporan', requireAuth, requireRole(['Admin', 'Kasir']), (req: AuthenticatedRequest, res: Response) => {
  const bulan = /^\d{4}-\d{2}$/.test(String(req.query.bulan || '')) ? String(req.query.bulan) : getCurrentYM();

  const perPetugas = db
    .prepare(
      `SELECT petugas_penerima as petugas, COUNT(*) as jumlah_trx, SUM(nominal_bayar) as total
       FROM pembayaran WHERE bulan_tagihan = ? GROUP BY petugas_penerima ORDER BY total DESC`
    )
    .all(bulan);

  const perMetode = db
    .prepare(
      `SELECT metode_bayar as metode, COUNT(*) as jumlah_trx, SUM(nominal_bayar) as total
       FROM pembayaran WHERE bulan_tagihan = ? GROUP BY metode_bayar ORDER BY total DESC`
    )
    .all(bulan);

  const totalPemasukan = db
    .prepare('SELECT COALESCE(SUM(nominal_bayar), 0) as total FROM pembayaran WHERE bulan_tagihan = ?')
    .get(bulan) as { total: number };

  const totalPengeluaran = db
    .prepare("SELECT COALESCE(SUM(nominal), 0) as total FROM pengeluaran WHERE strftime('%Y-%m', tanggal) = ?")
    .get(bulan) as { total: number };

  res.json({
    bulan,
    perPetugas,
    perMetode,
    totalPemasukan: totalPemasukan.total,
    totalPengeluaran: totalPengeluaran.total,
    labaBersih: totalPemasukan.total - totalPengeluaran.total,
  });
});

// ---------- PENGATURAN ----------
app.get('/api/pengaturan', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
  const rows = db.prepare('SELECT key, value FROM pengaturan').all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  res.json(map);
});

app.put('/api/pengaturan', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const updates = req.body as Record<string, string>;
  const isAdmin = req.user?.role === 'Admin';
  // Allow any authenticated user to save personal UI theme or voice preview settings,
  // while ISP profile/bank/WA templates require Admin.
  const personalKeys = new Set(['THEME_MODE', 'AI_VOICE_ENABLED', 'AI_VOICE_NAME', 'AI_VOICE_ENGINE']);

  const stmt = db.prepare('INSERT INTO pengaturan (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const tx = db.transaction(() => {
    for (const [k, v] of Object.entries(updates)) {
      if (!isAdmin && !personalKeys.has(k)) continue;
      stmt.run(String(k), String(v ?? ''));
    }
  });
  tx();

  const rows = db.prepare('SELECT key, value FROM pengaturan').all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  res.json(map);
});

// ---------- USERS CRUD (ADMIN ONLY) ----------
app.get('/api/users', requireAuth, requireRole(['Admin']), (_req: AuthenticatedRequest, res: Response) => {
  const rows = db
    .prepare('SELECT id_user, username, nama_lengkap, role, status FROM users ORDER BY id_user ASC')
    .all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      ID_User: r.id_user,
      Username: r.username,
      Nama_Lengkap: r.nama_lengkap,
      Role: r.role,
      Status: r.status,
    }))
  );
});

app.post('/api/users', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res: Response) => {
  const { Username, Password, Nama_Lengkap, Role, Status } = req.body;
  const cleanUser = String(Username || '').trim().toLowerCase();
  const cleanPass = String(Password || '');
  if (cleanUser.length < 3 || cleanPass.length < 6) {
    res.status(400).json({ error: 'Username minimal 3 karakter dan Password minimal 6 karakter.' });
    return;
  }

  const existing = db.prepare('SELECT id_user FROM users').all() as Array<{ id_user: string }>;
  let maxNum = 0;
  for (const r of existing) {
    const m = r.id_user.match(/(\d+)$/);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  }
  const newId = `USR-${String(maxNum + 1).padStart(3, '0')}`;
  const role = ['Admin', 'Kasir', 'Teknisi'].includes(Role) ? Role : 'Kasir';
  const status = Status === 'Nonaktif' ? 'Nonaktif' : 'Aktif';

  try {
    db.prepare(
      'INSERT INTO users (id_user, username, password_hash, nama_lengkap, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(newId, cleanUser, hashPassword(cleanPass), String(Nama_Lengkap || cleanUser).trim(), role, status, new Date().toISOString());
    res.status(201).json({
      ID_User: newId,
      Username: cleanUser,
      Nama_Lengkap: String(Nama_Lengkap || cleanUser).trim(),
      Role: role,
      Status: status,
    });
  } catch (err) {
    res.status(400).json({ error: `Username sudah digunakan atau tidak valid: ${(err as Error).message}` });
  }
});

app.put('/api/users/:id', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res: Response) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM users WHERE id_user = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'User tidak ditemukan.' });
    return;
  }
  const { Nama_Lengkap, Role, Status, Password } = req.body;
  const role = ['Admin', 'Kasir', 'Teknisi'].includes(Role) ? Role : String(existing.role);
  const status = ['Aktif', 'Nonaktif'].includes(Status) ? Status : String(existing.status);
  const pwHash = Password && String(Password).length >= 6 ? hashPassword(String(Password)) : String(existing.password_hash);

  db.prepare('UPDATE users SET nama_lengkap = ?, role = ?, status = ?, password_hash = ? WHERE id_user = ?').run(
    String(Nama_Lengkap ?? existing.nama_lengkap).trim(),
    role,
    status,
    pwHash,
    id
  );
  res.json({ ok: true });
});

app.delete('/api/users/:id', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.id_user === req.params.id) {
    res.status(400).json({ error: 'Tidak dapat menghapus akun yang sedang login.' });
    return;
  }
  const info = db.prepare('DELETE FROM users WHERE id_user = ?').run(req.params.id);
  if (info.changes === 0) {
    res.status(404).json({ error: 'User tidak ditemukan.' });
    return;
  }
  res.json({ ok: true });
});

// ---------- 5-SHEET EXPORT & IMPORT (SHEETJS) ----------
app.get('/api/export/all', requireAuth, requireRole(['Admin']), (_req: AuthenticatedRequest, res: Response) => {
  const users = (db.prepare('SELECT id_user, username, nama_lengkap, role, status FROM users ORDER BY id_user ASC').all() as Array<Record<string, unknown>>).map((r) => ({
    ID_User: r.id_user,
    Username: r.username,
    Password: '',
    Nama_Lengkap: r.nama_lengkap,
    Role: r.role,
    Status: r.status,
  }));

  const pelanggan = (db.prepare('SELECT * FROM pelanggan ORDER BY id_pelanggan ASC').all() as Array<Record<string, unknown>>).map((r) => ({
    ID_Pelanggan: r.id_pelanggan,
    Nama: r.nama,
    Alamat: r.alamat,
    No_WA: r.no_wa,
    Paket_Internet: r.paket_internet,
    Harga_Langganan: r.harga_langganan,
    Tanggal_Jatuh_Tempo: r.tanggal_jatuh_tempo,
    Status_Layanan: r.status_layanan,
  }));

  const pembayaran = (db.prepare('SELECT * FROM pembayaran ORDER BY tanggal_bayar DESC').all() as Array<Record<string, unknown>>).map((r) => ({
    ID_Transaksi: r.id_transaksi,
    Tanggal_Bayar: r.tanggal_bayar,
    Bulan_Tagihan: r.bulan_tagihan,
    ID_Pelanggan: r.id_pelanggan,
    Nama_Pelanggan: r.nama_pelanggan,
    Nominal_Bayar: r.nominal_bayar,
    Metode_Bayar: r.metode_bayar,
    Bank_Tujuan: r.bank_tujuan || '',
    Petugas_Penerima: r.petugas_penerima,
    Catatan: r.catatan || '',
  }));

  const pengeluaran = (db.prepare('SELECT * FROM pengeluaran ORDER BY tanggal DESC').all() as Array<Record<string, unknown>>).map((r) => ({
    ID_Pengeluaran: r.id_pengeluaran,
    Tanggal: r.tanggal,
    Kategori: r.kategori,
    Keterangan: r.keterangan,
    Nominal: r.nominal,
  }));

  const pengaturan = (db.prepare('SELECT key, value FROM pengaturan ORDER BY key ASC').all() as Array<Record<string, unknown>>).map((r) => ({
    Key: r.key,
    Value: r.value,
  }));

  res.json({
    Users: users,
    Pelanggan: pelanggan,
    Pembayaran: pembayaran,
    Pengeluaran: pengeluaran,
    Pengaturan: pengaturan,
  });
});

app.post('/api/import/all', requireAuth, requireRole(['Admin']), (req: AuthenticatedRequest, res: Response) => {
  const { Users, Pelanggan, Pembayaran, Pengeluaran, Pengaturan } = req.body as {
    Users?: Array<Record<string, unknown>>;
    Pelanggan?: Array<Record<string, unknown>>;
    Pembayaran?: Array<Record<string, unknown>>;
    Pengeluaran?: Array<Record<string, unknown>>;
    Pengaturan?: Array<Record<string, unknown>>;
  };

  const stats = { users: 0, pelanggan: 0, pembayaran: 0, pengeluaran: 0, pengaturan: 0 };

  const tx = db.transaction(() => {
    if (Array.isArray(Pelanggan)) {
      const stmt = db.prepare(
        `INSERT INTO pelanggan (id_pelanggan, nama, alamat, no_wa, paket_internet, harga_langganan, tanggal_jatuh_tempo, status_layanan, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id_pelanggan) DO UPDATE SET
           nama = excluded.nama,
           alamat = excluded.alamat,
           no_wa = excluded.no_wa,
           paket_internet = excluded.paket_internet,
           harga_langganan = excluded.harga_langganan,
           tanggal_jatuh_tempo = excluded.tanggal_jatuh_tempo,
           status_layanan = excluded.status_layanan`
      );
      for (const row of Pelanggan) {
        const id = String(row.ID_Pelanggan || '').trim();
        const nama = String(row.Nama || '').trim();
        if (!id || !nama) continue;
        const status = ['Aktif', 'Isolir', 'Nonaktif'].includes(String(row.Status_Layanan))
          ? String(row.Status_Layanan)
          : 'Aktif';
        stmt.run(
          id,
          nama,
          String(row.Alamat || '').trim(),
          normalizeWa(String(row.No_WA || '')),
          String(row.Paket_Internet || 'Home 20 Mbps').trim(),
          Math.max(0, Number(row.Harga_Langganan) || 0),
          Math.min(28, Math.max(1, Number(row.Tanggal_Jatuh_Tempo) || 10)),
          status,
          new Date().toISOString()
        );
        stats.pelanggan++;
      }
    }

    if (Array.isArray(Pembayaran)) {
      const stmt = db.prepare(
        `INSERT OR IGNORE INTO pembayaran (id_transaksi, tanggal_bayar, bulan_tagihan, id_pelanggan, nama_pelanggan, nominal_bayar, metode_bayar, bank_tujuan, petugas_penerima, catatan)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const row of Pembayaran) {
        const trxId = String(row.ID_Transaksi || '').trim();
        const custId = String(row.ID_Pelanggan || '').trim();
        const bulan = String(row.Bulan_Tagihan || '').trim();
        if (!trxId || !custId || !/^\d{4}-\d{2}$/.test(bulan)) continue;
        const metode = ['Tunai', 'Transfer Bank', 'QRIS'].includes(String(row.Metode_Bayar))
          ? String(row.Metode_Bayar)
          : 'Tunai';
        stmt.run(
          trxId,
          String(row.Tanggal_Bayar || new Date().toISOString().slice(0, 10)).slice(0, 10),
          bulan,
          custId,
          String(row.Nama_Pelanggan || '').trim(),
          Math.max(0, Number(row.Nominal_Bayar) || 0),
          metode,
          String(row.Bank_Tujuan || '').trim(),
          String(row.Petugas_Penerima || 'Import').trim(),
          String(row.Catatan || '').trim()
        );
        stats.pembayaran++;
      }
    }

    if (Array.isArray(Pengeluaran)) {
      const stmt = db.prepare(
        `INSERT INTO pengeluaran (id_pengeluaran, tanggal, kategori, keterangan, nominal)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id_pengeluaran) DO UPDATE SET
           tanggal = excluded.tanggal,
           kategori = excluded.kategori,
           keterangan = excluded.keterangan,
           nominal = excluded.nominal`
      );
      for (const row of Pengeluaran) {
        const id = String(row.ID_Pengeluaran || '').trim();
        if (!id) continue;
        stmt.run(
          id,
          String(row.Tanggal || new Date().toISOString().slice(0, 10)).slice(0, 10),
          String(row.Kategori || 'Operasional').trim(),
          String(row.Keterangan || '').trim(),
          Math.max(0, Number(row.Nominal) || 0)
        );
        stats.pengeluaran++;
      }
    }

    if (Array.isArray(Pengaturan)) {
      const stmt = db.prepare(
        'INSERT INTO pengaturan (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      );
      for (const row of Pengaturan) {
        const k = String(row.Key || '').trim();
        if (!k) continue;
        stmt.run(k, String(row.Value ?? ''));
        stats.pengaturan++;
      }
    }

    if (Array.isArray(Users)) {
      for (const row of Users) {
        const id = String(row.ID_User || '').trim();
        const username = String(row.Username || '').trim().toLowerCase();
        if (!id || !username) continue;
        const existing = db.prepare('SELECT password_hash FROM users WHERE id_user = ?').get(id) as
          | { password_hash: string }
          | undefined;
        const rawPw = String(row.Password || '').trim();
        if (!existing && rawPw.length < 6) continue;
        const pwHash = rawPw.length >= 6 ? hashPassword(rawPw) : existing!.password_hash;
        const role = ['Admin', 'Kasir', 'Teknisi'].includes(String(row.Role)) ? String(row.Role) : 'Kasir';
        const status = String(row.Status) === 'Nonaktif' ? 'Nonaktif' : 'Aktif';

        db.prepare(
          `INSERT INTO users (id_user, username, password_hash, nama_lengkap, role, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id_user) DO UPDATE SET
             username = excluded.username,
             password_hash = excluded.password_hash,
             nama_lengkap = excluded.nama_lengkap,
             role = excluded.role,
             status = excluded.status`
        ).run(id, username, pwHash, String(row.Nama_Lengkap || username).trim(), role, status, new Date().toISOString());
        stats.users++;
      }
    }
  });
  tx();

  res.json({ ok: true, imported: stats });
});

// ---------- GEMINI AI VOICE & BRIEFING ROUTES ----------
app.get('/api/ai/status', (_req: Request, res: Response) => {
  res.json({
    geminiConfigured: Boolean(getAiClient()),
  });
});

app.post('/api/ai/tts', requireAiAuth, async (req: AuthenticatedRequest, res: Response) => {
  const ttsAi = getTtsAiClient();
  if (!ttsAi) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY belum dikonfigurasi di panel Settings > Secrets AI Studio. Isi GEMINI_API_KEY di Settings > Secrets atau pilih engine "Suara Browser (id-ID)".',
    });
    return;
  }

  const { text, voiceName, style } = req.body as {
    text?: string;
    voiceName?: string;
    style?: string;
  };
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    res.status(400).json({ error: 'Teks suara AI tidak boleh kosong.' });
    return;
  }

  const allowedVoices = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'];
  const selectedVoice = allowedVoices.includes(String(voiceName)) ? String(voiceName) : 'Kore';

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
                  style: style || 'Asisten keuangan ISP berbahasa Indonesia yang ramah, jelas, dan profesional',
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

    const inlinePart = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
    const base64Audio = inlinePart?.data;
    if (!base64Audio) {
      res.status(502).json({ error: 'Model suara AI tidak mengembalikan data audio.' });
      return;
    }

    res.json({
      audioBase64: base64Audio,
      mimeType: inlinePart?.mimeType || 'audio/wav',
      voiceName: selectedVoice,
    });
  } catch (err) {
    const classified = classifyGeminiError(err, 'Gagal menghasilkan suara AI.');
    res.status(classified.status).json({ error: classified.message });
  }
});

app.post('/api/ai/briefing', requireAiAuth, async (req: AuthenticatedRequest, res: Response) => {
  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error: 'GEMINI_API_KEY belum dikonfigurasi di Settings > Secrets.',
    });
    return;
  }

  const { bulan, voiceName, includeAudio, summaryData } = req.body as {
    bulan?: string;
    voiceName?: string;
    includeAudio?: boolean;
    summaryData?: {
      totalPelanggan: number;
      isolirCount: number;
      pemasukanTotal: number;
      pemasukanCount: number;
      pengeluaranTotal: number;
      tunggakanCount: number;
      tunggakanTotal: number;
      ispNama?: string;
    };
  };
  const targetBulan = /^\d{4}-\d{2}$/.test(String(bulan || '')) ? String(bulan) : getCurrentYM();

  const totalPelanggan = summaryData
    ? Number(summaryData.totalPelanggan) || 0
    : (db.prepare('SELECT COUNT(*) as c FROM pelanggan').get() as { c: number }).c;
  const isolirCount = summaryData
    ? Number(summaryData.isolirCount) || 0
    : (db.prepare("SELECT COUNT(*) as c FROM pelanggan WHERE status_layanan = 'Isolir'").get() as { c: number }).c;
  const pemasukan = summaryData
    ? { total: Number(summaryData.pemasukanTotal) || 0, cnt: Number(summaryData.pemasukanCount) || 0 }
    : (db
        .prepare('SELECT COALESCE(SUM(nominal_bayar), 0) as total, COUNT(*) as cnt FROM pembayaran WHERE bulan_tagihan = ?')
        .get(targetBulan) as { total: number; cnt: number });
  const pengeluaran = summaryData
    ? { total: Number(summaryData.pengeluaranTotal) || 0 }
    : (db
        .prepare("SELECT COALESCE(SUM(nominal), 0) as total FROM pengeluaran WHERE strftime('%Y-%m', tanggal) = ?")
        .get(targetBulan) as { total: number });
  const tunggakanRow = summaryData
    ? { total: Number(summaryData.tunggakanTotal) || 0, cnt: Number(summaryData.tunggakanCount) || 0 }
    : (db
        .prepare(
          `SELECT COALESCE(SUM(harga_langganan), 0) as total, COUNT(*) as cnt FROM pelanggan
           WHERE status_layanan != 'Nonaktif'
           AND id_pelanggan NOT IN (SELECT id_pelanggan FROM pembayaran WHERE bulan_tagihan = ?)`
        )
        .get(targetBulan) as { total: number; cnt: number });

  const ispNama =
    summaryData?.ispNama ||
    (db.prepare("SELECT value FROM pengaturan WHERE key = 'NAMA_ISP'").get() as { value: string } | undefined)?.value ||
    'ISP Anda';

  const prompt = `Buat ringkasan lisan singkat berbahasa Indonesia (maksimal 3 kalimat, natural untuk dibacakan oleh asisten suara) tentang kondisi tagihan ${ispNama} untuk periode ${targetBulan}:
- Total pelanggan: ${totalPelanggan} (${isolirCount} status isolir)
- Pemasukan terkumpul: Rp ${pemasukan.total.toLocaleString('id-ID')} dari ${pemasukan.cnt} transaksi
- Pengeluaran operasional: Rp ${pengeluaran.total.toLocaleString('id-ID')}
- Laba bersih sementara: Rp ${(pemasukan.total - pengeluaran.total).toLocaleString('id-ID')}
- Sisa tunggakan: ${tunggakanRow.cnt} pelanggan senilai Rp ${tunggakanRow.total.toLocaleString('id-ID')}.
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
      res.status(502).json({ error: 'Gagal membuat ringkasan AI.' });
      return;
    }

    let audioBase64: string | null = null;
    let audioMimeType = 'audio/wav';
    let audioError: string | undefined;
    const ttsAi = getTtsAiClient();
    if (includeAudio !== false && ttsAi) {
      const allowedVoices = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'];
      const selectedVoice = allowedVoices.includes(String(voiceName)) ? String(voiceName) : 'Kore';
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
        const audioPart = audioResp.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
        audioBase64 = audioPart?.data || null;
        audioMimeType = audioPart?.mimeType || 'audio/wav';
      } catch (ttsErr) {
        audioError = classifyGeminiError(ttsErr, 'Gagal memutar suara Gemini AI TTS.').message;
      }
    }

    res.json({
      text: script,
      audioBase64,
      mimeType: audioMimeType,
      ...(audioError ? { audioError } : {}),
    });
  } catch (err) {
    const classified = classifyGeminiError(err, 'Gagal menjalankan briefing AI.');
    res.status(classified.status).json({ error: classified.message });
  }
});

app.post('/api/ai/chat', requireAiAuth, async (req: AuthenticatedRequest, res: Response) => {
  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error: 'GEMINI_API_KEY belum dikonfigurasi di Settings > Secrets.',
    });
    return;
  }

  const body = (req.body || {}) as {
    message?: string;
    history?: Array<{ role?: string; text?: string }>;
    context?: ChatWorkspaceContext;
    stream?: boolean;
  };
  const message = String(body.message || '').trim().slice(0, 1500);
  if (!message) {
    res.status(400).json({ error: 'Pesan pertanyaan tidak boleh kosong.' });
    return;
  }

  const rawHistory = Array.isArray(body.history) ? body.history : [];
  const contents: Content[] = [];
  for (const item of rawHistory.slice(-6)) {
    const text = String(item?.text || '').trim().slice(0, 1200);
    if (!text) continue;
    const role: 'user' | 'model' = item?.role === 'model' ? 'model' : 'user';
    contents.push({ role, parts: [{ text }] });
  }
  contents.push({ role: 'user', parts: [{ text: message }] });

  const systemInstruction = buildChatSystemInstruction(body.context);
  const wantsStream = Boolean(body.stream);

  if (wantsStream) {
    try {
      const streamResp = await withGeminiRetry(
        () =>
          ai.models.generateContentStream({
            model: 'gemini-4-hydrogen',
            contents,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          }),
        2
      );

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');

      let emitted = false;
      for await (const chunk of streamResp) {
        const text = chunk.text || '';
        if (!text) continue;
        emitted = true;
        res.write(`data: ${JSON.stringify({ chunk: text })}\n\n`);
      }

      if (!emitted) {
        res.write(`data: ${JSON.stringify({ error: 'Gemini AI tidak mengembalikan jawaban.' })}\n\n`);
      } else {
        res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      }
      res.end();
      return;
    } catch (err) {
      const classified = classifyGeminiError(err, 'Gagal memproses chat Gemini AI.');
      if (!res.headersSent) {
        res.status(classified.status).json({ error: classified.message });
      } else {
        res.write(`data: ${JSON.stringify({ error: classified.message })}\n\n`);
        res.end();
      }
      return;
    }
  }

  try {
    const response = await withGeminiRetry(
      () =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        }),
      2
    );

    const reply = (response.text || '').trim();
    if (!reply) {
      res.status(502).json({ error: 'Gemini AI tidak mengembalikan jawaban.' });
      return;
    }

    res.json({
      reply,
      model: 'gemini-4-hydrogen',
    });
  } catch (err) {
    const classified = classifyGeminiError(err, 'Gagal memproses chat Gemini AI.');
    res.status(classified.status).json({ error: classified.message });
  }
});

// ---------- GOOGLE MAPS SHORT LINK RESOLVER ----------
app.post('/api/maps/resolve', requireAiAuth, async (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body || {}) as { url?: string };
  const rawUrl = String(body.url || '').trim();
  if (!validateGoogleMapsUrl(rawUrl)) {
    res.status(400).json({
      error: 'URL harus berupa tautan resmi Google Maps (maps.app.goo.gl atau google.com/maps).',
    });
    return;
  }
  try {
    const result = await resolveGoogleMapsShortUrl(rawUrl);
    res.json(result);
  } catch {
    res.status(502).json({
      error: 'Gagal membaca koordinat dari link Google Maps pendek. Anda tetap bisa menempel link atau memilih titik di peta.',
    });
  }
});

// ---------- VITE / STATIC SPA SERVING ----------
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NetBill Pro server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NetBill Pro server:', err);
  process.exit(1);
});
