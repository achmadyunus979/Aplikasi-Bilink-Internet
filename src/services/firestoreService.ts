import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase.ts';
import {
  addMonthsToYm,
  buildShortGajiCode,
  buildShortInvoiceCode,
  buildShortLocationCode,
  clampDateRangeToMonths,
  getInstallMonth,
  getMonthEndDate,
  getMonthRange,
  getMonthStartDate,
  getTodayDate,
  isValidCoordPair,
  normalizeMapsUrlInput,
  normalizeWaNumber,
  parseBankList,
  parseGoogleMapsCoords,
} from '../utils/format.ts';
import type {
  AbsensiRecord,
  AttendanceLocationMode,
  AttendanceStatus,
  DashboardOverdueItem,
  DashboardSummary,
  GajiSlip,
  KasbonRecord,
  KasbonStatus,
  PaymentMethod,
  Pelanggan,
  Pembayaran,
  Pemasukan,
  Pengeluaran,
  PublicGajiSlipData,
  PublicInvoiceData,
  PublicLocationData,
  ServiceStatus,
  SettingsMap,
  TarifGaji,
  UserAccount,
  UserRole,
  UserStatus,
  WorkspaceSummary,
} from '../types.ts';
import type { FiveSheetPayload, FullAppBackupPayload } from '../utils/sheetExport.ts';

export interface StaffDocRecord extends UserAccount {
  PasswordHash: string;
}

const DEFAULT_SETTINGS_ENTRIES: Array<[string, string]> = [
  ['NAMA_ISP', 'Nusantara Fiber Net'],
  ['ALAMAT_ISP', 'Jl. Merdeka Raya No. 45, Kec. Sukamaju'],
  ['KONTAK_ISP', '6281234567890'],
  [
    'DAFTAR_BANK',
    JSON.stringify([
      { bank: 'BCA', noRek: '8820194421', atasNama: 'PT Nusantara Fiber Net' },
      { bank: 'BRI', noRek: '004101098211503', atasNama: 'PT Nusantara Fiber Net' },
      { bank: 'Mandiri', noRek: '1370019284712', atasNama: 'PT Nusantara Fiber Net' },
    ]),
  ],
  ['QRIS_IMAGE', ''],
  ['QRIS_DISPLAY_ENABLED', 'true'],
  ['LINK_INVOICE_BASE', ''],
  ['INFO_REKENING', 'Sertakan ID Pelanggan di berita transfer untuk verifikasi instan.'],
  [
    'TEMPLATE_TAGIHAN_WA',
    'Yth. Bapak / Ibu\n{nama} • {alamat}\n{wa}\n\nPEMBERITAHUAN\nTagihan Bulan : {bulan}\nJenis Paket : {paket}\nBiaya Perbulan : {harga_bulanan}\nPPN 0% : Rp. 0\nBesar Tagihan : {nominal}\n\nMasa aktif s/d {masa_aktif}\nKet : *BELUM TERBAYAR*\n\nLihat rincian & QRIS di Invoice Online Anda:\n{link_invoice}',
  ],
  [
    'TEMPLATE_LUNAS_WA',
    'Yth. Bapak / Ibu\n{nama} • {alamat}\n{wa}\n\nPEMBERITAHUAN\nTagihan Bulan : {bulan}\nJenis Paket : {paket}\nBiaya Perbulan : {harga_bulanan}\nPPN 0% : Rp. 0\nBesar Tagihan : {nominal}\n\nMasa aktif s/d {masa_aktif}\nKet : *SUDAH TERBAYAR* ({metode} · {trx})\n\nLihat rincian & QRIS di Invoice Online Anda:\n{link_invoice}',
  ],
  ['THEME_MODE', 'dark'],
  ['AI_VOICE_ENABLED', 'true'],
  ['AI_VOICE_NAME', 'Kore'],
  ['AI_VOICE_ENGINE', 'gemini'],
  ['THERMAL_PRINT_MODE', 'bluetooth'],
  ['THERMAL_PAPER_WIDTH', '58mm'],
  ['THERMAL_BT_DEVICE_ID', ''],
  ['THERMAL_BT_DEVICE_NAME', ''],
  ['THERMAL_BT_SERVICE_UUID', ''],
  ['THERMAL_BT_CHAR_UUID', ''],
  ['THERMAL_AUTO_PRINT', 'false'],
  ['THERMAL_FOOTER', 'Terima kasih atas kepercayaan Anda. Simpan struk ini sebagai bukti sah.'],
  ['ABSENSI_JAM_MASUK', '08:00'],
  ['ABSENSI_JAM_PULANG', '17:00'],
  ['ABSENSI_TOLERANSI_MENIT', '15'],
  ['ABSENSI_LOKASI_MODE', 'bebas'],
  ['ABSENSI_LOKASI_NAMA', 'Kantor Pusat'],
  ['ABSENSI_LOKASI_LAT', ''],
  ['ABSENSI_LOKASI_LNG', ''],
  ['ABSENSI_RADIUS_METER', '100'],
  ['ABSENSI_BEBAS_LOKASI_USERS', '[]'],
  ['ABSENSI_PENGINGAT_PULANG_MENIT', '15'],
  ['KASBON_MAX_NOMINAL', '0'],
];

// Client-side PBKDF2-SHA256 password hashing for custom username accounts
export async function hashStaffPassword(password: string): Promise<string> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const saltHex = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  const hashHex = Array.from(new Uint8Array(derived))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${saltHex}:${hashHex}`;
}

export async function verifyStaffPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [saltHex, expectedHex] = parts;
  const saltPairs = saltHex.match(/.{1,2}/g);
  if (!saltPairs) return false;
  const saltBytes = new Uint8Array(saltPairs.map((h) => parseInt(h, 16)));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  const actualHex = Array.from(new Uint8Array(derived))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  if (actualHex.length !== expectedHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHex.length; i++) {
    diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}

async function deriveWorkspaceAesKey(ownerUid: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`netbill-staff-vault:${ownerUid}`),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: new TextEncoder().encode(`salt:${ownerUid}`),
      iterations: 10_000,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptStaffPassword(ownerUid: string, plainPassword: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveWorkspaceAesKey(ownerUid);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plainPassword)
  );
  const ivHex = Array.from(iv)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const cipherHex = Array.from(new Uint8Array(encrypted))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${ivHex}:${cipherHex}`.slice(0, 512);
}

export async function decryptStaffPassword(ownerUid: string, storedCipher: string): Promise<string> {
  try {
    const parts = storedCipher.split(':');
    if (parts.length !== 2) return '';
    const [ivHex, cipherHex] = parts;
    const ivPairs = ivHex.match(/.{1,2}/g);
    const cipherPairs = cipherHex.match(/.{1,2}/g);
    if (!ivPairs || !cipherPairs) return '';
    const iv = new Uint8Array(ivPairs.map((h) => parseInt(h, 16)));
    const cipherBytes = new Uint8Array(cipherPairs.map((h) => parseInt(h, 16)));
    const key = await deriveWorkspaceAesKey(ownerUid);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    return new TextDecoder().decode(plainBuf);
  } catch {
    return '';
  }
}

function cleanStr(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function cleanUtf8Str(val: unknown, maxBytes: number): string {
  const trimmed = String(val ?? '').trim();
  if (!trimmed) return '';
  const encoder = new TextEncoder();
  if (encoder.encode(trimmed).length <= maxBytes) return trimmed;
  let out = '';
  let usedBytes = 0;
  for (const ch of trimmed) {
    const chBytes = encoder.encode(ch).length;
    if (usedBytes + chBytes > maxBytes) break;
    out += ch;
    usedBytes += chBytes;
  }
  return out.trim();
}

function cleanId(val: unknown, maxLen = 64): string {
  return String(val ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, maxLen);
}

function normalizeEmail(raw: string): string {
  return String(raw || '').trim().toLowerCase().slice(0, 200);
}

function buildMemberListQuery(ownerUid: string, subcollection: string) {
  const colRef = collection(db, 'workspaces', ownerUid, subcollection);
  const currentUid = auth.currentUser?.uid;
  const currentEmail = auth.currentUser?.email || '';
  if (currentUid === ownerUid) {
    return query(colRef, where('ownerUid', '==', ownerUid));
  }
  return query(colRef, where('allowedEmails', 'array-contains', currentEmail));
}

async function getWorkspaceAllowedEmails(ownerUid: string): Promise<string[]> {
  const path = `workspaces/${ownerUid}`;
  try {
    const snap = await getDoc(doc(db, 'workspaces', ownerUid));
    if (snap.exists()) {
      const d = snap.data();
      if (Array.isArray(d.allowedEmails) && d.allowedEmails.length > 0) {
        return d.allowedEmails.map((e: unknown) => String(e));
      }
      if (d.ownerEmail) {
        return [String(d.ownerEmail)];
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
  const fallback = auth.currentUser?.email || 'user@netbill.local';
  return [fallback];
}

function arraysEqual(a: unknown, b: string[]): boolean {
  if (!Array.isArray(a) || a.length !== b.length) return false;
  return a.every((v, idx) => String(v) === b[idx]);
}

async function replicateAllowedEmailsToSubcollections(
  ownerUid: string,
  allowedEmails: string[],
  options?: { bestEffort?: boolean }
): Promise<void> {
  const subsWithUpdatedAt = ['staff', 'pelanggan', 'pengaturan', 'absensi', 'tarifGaji', 'kasbon'] as const;
  const subsWithoutUpdatedAt = ['pembayaran', 'pengeluaran', 'pemasukan', 'gaji'] as const;

  const ops: Array<{ ref: ReturnType<typeof doc>; withUpdatedAt: boolean }> = [];

  for (const sub of subsWithUpdatedAt) {
    try {
      const snap = await getDocs(
        query(collection(db, 'workspaces', ownerUid, sub), where('ownerUid', '==', ownerUid))
      );
      for (const d of snap.docs) {
        if (!arraysEqual(d.data().allowedEmails, allowedEmails)) {
          ops.push({ ref: d.ref, withUpdatedAt: true });
        }
      }
    } catch (err) {
      if (!options?.bestEffort) throw err;
      console.warn(`Lewati sinkronisasi koleksi ${sub}:`, err);
    }
  }

  for (const sub of subsWithoutUpdatedAt) {
    try {
      const snap = await getDocs(
        query(collection(db, 'workspaces', ownerUid, sub), where('ownerUid', '==', ownerUid))
      );
      for (const d of snap.docs) {
        if (!arraysEqual(d.data().allowedEmails, allowedEmails)) {
          ops.push({ ref: d.ref, withUpdatedAt: false });
        }
      }
    } catch (err) {
      if (!options?.bestEffort) throw err;
      console.warn(`Lewati sinkronisasi koleksi ${sub}:`, err);
    }
  }

  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + 400);
    for (const item of slice) {
      batch.update(
        item.ref,
        item.withUpdatedAt
          ? { allowedEmails, updatedAt: serverTimestamp() }
          : { allowedEmails }
      );
    }
    try {
      await batch.commit();
    } catch (err) {
      if (!options?.bestEffort) throw err;
      console.warn('Lewati sebagian pembaruan allowedEmails subkoleksi:', err);
    }
  }
}

export function getDefaultPasswordForStaff(role: UserRole, username?: string): string {
  const cleanUser = cleanStr(username || '', 64).toLowerCase().replace(/[^a-z0-9_\-]/g, '');
  if (cleanUser === 'admin') return 'achmadyunus979';
  if (cleanUser === 'kasir') return 'kasir123';
  if (cleanUser === 'teknisi') return 'teknisi123';
  if (cleanUser.length >= 3) {
    const candidate = `${cleanUser}123`;
    return candidate.length >= 6 ? candidate.slice(0, 32) : `${candidate}net`.slice(0, 32);
  }
  if (role === 'Admin') return 'achmadyunus979';
  if (role === 'Kasir') return 'kasir123';
  return 'teknisi123';
}

export function generateRandomStaffPassword(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let out = '';
  for (const b of bytes) {
    out += chars[b % chars.length];
  }
  return out;
}

export async function ensureWorkspaceSeeded(
  ownerUid: string,
  ownerEmail: string
): Promise<{ hasStaff: boolean; seededDefaultStaff: boolean }> {
  const wsPath = `workspaces/${ownerUid}`;
  const wsRef = doc(db, 'workspaces', ownerUid);
  const canonicalEmail = cleanStr(ownerEmail, 200) || 'user@netbill.local';
  const initialAllowed = [canonicalEmail];

  let wsSnap;
  try {
    wsSnap = await getDoc(wsRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, wsPath);
  }

  if (!wsSnap.exists()) {
    try {
      await setDoc(wsRef, {
        ownerUid,
        ownerEmail: canonicalEmail,
        allowedEmails: initialAllowed,
        namaIsp: 'Nusantara Fiber Net',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, wsPath);
    }

    const batch = writeBatch(db);
    for (const [k, v] of DEFAULT_SETTINGS_ENTRIES) {
      const sRef = doc(db, 'workspaces', ownerUid, 'pengaturan', k);
      batch.set(sRef, {
        key: k,
        value: v.slice(0, 350000),
        ownerUid,
        allowedEmails: initialAllowed,
        updatedAt: serverTimestamp(),
      });
    }

    const now = new Date();
    const ym = (offset: number): string => {
      const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    };
    const dateInMonth = (offset: number, day: number): string => {
      const d = new Date(now.getFullYear(), now.getMonth() + offset, day);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
    };

    const seedCustomers = [
      ['PLG-001', 'Budi Santoso', 'Jl. Melati No. 12, RT 02/04', '6281211112201', 'Home 20 Mbps', 150000, 5, 'Aktif'],
      ['PLG-002', 'Siti Aminah', 'Perum Griya Asri Blok B3', '6281211112202', 'Home 30 Mbps', 200000, 10, 'Aktif'],
      ['PLG-003', 'Hendra Wijaya', 'Jl. Kenanga No. 88', '6281211112203', 'Gamer 50 Mbps', 300000, 10, 'Isolir'],
      ['PLG-004', 'Rina Kusuma', 'Komplek Permata Hijau C12', '6281211112204', 'Home 20 Mbps', 150000, 15, 'Aktif'],
      ['PLG-005', 'Agus Pratama', 'Jl. Ahmad Yani Gg. 3 No. 7', '6281211112205', 'Bisnis 100 Mbps', 450000, 5, 'Aktif'],
      ['PLG-006', 'Dewi Lestari', 'Perum Taman Sari D9', '6281211112206', 'Home 30 Mbps', 200000, 20, 'Isolir'],
      ['PLG-007', 'Eko Saputra', 'Jl. Diponegoro No. 19', '6281211112207', 'Home 20 Mbps', 150000, 25, 'Aktif'],
      ['PLG-008', 'Nurul Hidayah', 'Desa Sukamaju RT 05/01', '6281211112208', 'Lite 10 Mbps', 110000, 12, 'Aktif'],
      ['PLG-009', 'Fajar Nugroho', 'Jl. Kartini No. 34', '6281211112209', 'Gamer 50 Mbps', 300000, 8, 'Aktif'],
      ['PLG-010', 'Yuniarti Putri', 'Perum Citra Indah E4', '6281211112210', 'Home 30 Mbps', 200000, 18, 'Nonaktif'],
    ] as const;

    for (const c of seedCustomers) {
      batch.set(doc(db, 'workspaces', ownerUid, 'pelanggan', c[0]), {
        idPelanggan: c[0],
        nama: c[1],
        alamat: c[2],
        noWa: c[3],
        paketInternet: c[4],
        hargaLangganan: c[5],
        tanggalJatuhTempo: c[6],
        statusLayanan: c[7],
        ownerUid,
        allowedEmails: initialAllowed,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    let trxSeq = 1;
    const methods = ['Tunai', 'Transfer Bank', 'QRIS'] as const;
    const banks = ['', 'BCA', ''];
    for (let mOffset = -5; mOffset <= 0; mOffset++) {
      const bulanTagihan = ym(mOffset);
      const maxIdx = mOffset === 0 ? 5 : 9;
      for (let i = 0; i < maxIdx; i++) {
        const cust = seedCustomers[i];
        if (cust[7] === 'Nonaktif') continue;
        const mIdx = (i + Math.abs(mOffset)) % 3;
        const tgl = dateInMonth(mOffset, Math.min(cust[6], 25));
        const trxId = `TRX-${tgl.replace(/-/g, '')}-${String(trxSeq++).padStart(3, '0')}`;
        batch.set(doc(db, 'workspaces', ownerUid, 'pembayaran', trxId), {
          idTransaksi: trxId,
          tanggalBayar: tgl,
          bulanTagihan,
          idPelanggan: cust[0],
          namaPelanggan: cust[1],
          nominalBayar: cust[5],
          metodeBayar: methods[mIdx],
          bankTujuan: banks[mIdx],
          petugasPenerima: i % 2 === 0 ? 'Admin Utama' : 'Kasir Lapangan',
          catatan: 'Pembayaran langganan bulanan',
          ownerUid,
          allowedEmails: initialAllowed,
          createdAt: serverTimestamp(),
        });
      }
    }

    let expSeq = 1;
    for (let mOffset = -5; mOffset <= 0; mOffset++) {
      const exp1 = `EXP-${String(expSeq++).padStart(3, '0')}`;
      batch.set(doc(db, 'workspaces', ownerUid, 'pengeluaran', exp1), {
        idPengeluaran: exp1,
        tanggal: dateInMonth(mOffset, 5),
        kategori: 'Bandwidth Upstream',
        keterangan: 'Sewa Dedicated Metro-E 1 Gbps',
        nominal: 650000,
        ownerUid,
        allowedEmails: initialAllowed,
        createdAt: serverTimestamp(),
      });
      const exp2 = `EXP-${String(expSeq++).padStart(3, '0')}`;
      batch.set(doc(db, 'workspaces', ownerUid, 'pengeluaran', exp2), {
        idPengeluaran: exp2,
        tanggal: dateInMonth(mOffset, 14),
        kategori: 'Maintenance Kabel',
        keterangan: 'Pembelian dropcore, ODP & konektor FO',
        nominal: 185000,
        ownerUid,
        allowedEmails: initialAllowed,
        createdAt: serverTimestamp(),
      });
    }

    const seedStaffDefaults: Array<{
      idUser: string;
      username: string;
      password: string;
      namaLengkap: string;
      role: UserRole;
    }> = [
      {
        idUser: 'USR-001',
        username: 'admin',
        password: getDefaultPasswordForStaff('Admin', 'admin'),
        namaLengkap: 'Administrator ISP',
        role: 'Admin',
      },
      {
        idUser: 'USR-002',
        username: 'kasir',
        password: getDefaultPasswordForStaff('Kasir', 'kasir'),
        namaLengkap: 'Kasir Loket',
        role: 'Kasir',
      },
      {
        idUser: 'USR-003',
        username: 'teknisi',
        password: getDefaultPasswordForStaff('Teknisi', 'teknisi'),
        namaLengkap: 'Teknisi Lapangan',
        role: 'Teknisi',
      },
    ];

    for (const s of seedStaffDefaults) {
      const [pwHash, pwCipher] = await Promise.all([
        hashStaffPassword(s.password),
        encryptStaffPassword(ownerUid, s.password),
      ]);
      batch.set(doc(db, 'workspaces', ownerUid, 'staff', s.idUser), {
        idUser: s.idUser,
        username: s.username,
        passwordHash: pwHash,
        passwordCipher: pwCipher,
        namaLengkap: s.namaLengkap,
        role: s.role,
        status: 'Aktif',
        ownerUid,
        allowedEmails: initialAllowed,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `${wsPath}/seed`);
    }
    return { hasStaff: true, seededDefaultStaff: true };
  }

  // Backfill allowedEmails on pre-existing workspaces and any legacy subcollection docs
  const existingData = wsSnap.data();
  const wsEmail = cleanStr(existingData.ownerEmail || canonicalEmail, 200) || canonicalEmail;
  let targetAllowed: string[] = Array.isArray(existingData.allowedEmails)
    ? existingData.allowedEmails.map((e: unknown) => cleanStr(e, 200)).filter(Boolean)
    : [];

  let needsWsUpdate = targetAllowed.length === 0;
  if (!targetAllowed.includes(wsEmail)) {
    targetAllowed = [wsEmail, ...targetAllowed].slice(0, 10);
    needsWsUpdate = true;
  }
  if (auth.currentUser?.uid === ownerUid && canonicalEmail && !targetAllowed.includes(canonicalEmail)) {
    targetAllowed = [canonicalEmail, ...targetAllowed].slice(0, 10);
    needsWsUpdate = true;
  }

  if (needsWsUpdate) {
    try {
      await updateDoc(wsRef, {
        ownerEmail: wsEmail,
        allowedEmails: targetAllowed,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, wsPath);
    }
  }

  await replicateAllowedEmailsToSubcollections(ownerUid, targetAllowed, { bestEffort: true });

  if (auth.currentUser?.uid === ownerUid) {
    try {
      const staffSnap = await getDocs(buildMemberListQuery(ownerUid, 'staff'));
      const newDefaultAdminPw = getDefaultPasswordForStaff('Admin', 'admin');
      for (const staffDoc of staffSnap.docs) {
        const sd = staffDoc.data();
        if (String(sd.username || '').toLowerCase() !== 'admin') continue;
        const currentHash = String(sd.passwordHash || '');
        if (currentHash && (await verifyStaffPassword('admin123', currentHash))) {
          const [pwHash, pwCipher] = await Promise.all([
            hashStaffPassword(newDefaultAdminPw),
            encryptStaffPassword(ownerUid, newDefaultAdminPw),
          ]);
          await updateDoc(staffDoc.ref, {
            passwordHash: pwHash,
            passwordCipher: pwCipher,
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, `${wsPath}/staff`);
    }
  }

  return { hasStaff: await checkWorkspaceHasStaff(ownerUid), seededDefaultStaff: false };
}

export async function checkWorkspaceHasStaff(workspaceUid: string): Promise<boolean> {
  const staffPath = `workspaces/${workspaceUid}/staff`;
  try {
    const staffSnap = await getDocs(buildMemberListQuery(workspaceUid, 'staff'));
    return !staffSnap.empty;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, staffPath);
  }
}

export async function listAccessibleWorkspaces(
  userUid: string,
  userEmail: string
): Promise<WorkspaceSummary[]> {
  const path = 'workspaces';
  try {
    const queries = [query(collection(db, 'workspaces'), where('ownerUid', '==', userUid))];
    if (userEmail) {
      queries.push(
        query(collection(db, 'workspaces'), where('allowedEmails', 'array-contains', userEmail))
      );
    }
    const snaps = await Promise.all(queries.map((q) => getDocs(q)));
    const map = new Map<string, WorkspaceSummary>();
    for (const snap of snaps) {
      for (const docSnap of snap.docs) {
        const d = docSnap.data();
        const ownerUid = String(d.ownerUid || docSnap.id);
        map.set(ownerUid, {
          ownerUid,
          ownerEmail: String(d.ownerEmail || ''),
          namaIsp: String(d.namaIsp || 'NetBill Pro'),
          allowedEmails: Array.isArray(d.allowedEmails)
            ? d.allowedEmails.map((e: unknown) => String(e))
            : [String(d.ownerEmail || '')].filter(Boolean),
          isOwner: ownerUid === userUid,
          hasSharePasscode: typeof d.sharePasscodeHash === 'string' && d.sharePasscodeHash.length > 0,
          sharePasscodeHash: typeof d.sharePasscodeHash === 'string' ? d.sharePasscodeHash : '',
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => Number(b.isOwner) - Number(a.isOwner));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export function subscribeWorkspaceMeta(
  workspaceUid: string,
  currentUid: string,
  cb: (ws: WorkspaceSummary | null) => void
): Unsubscribe {
  const path = `workspaces/${workspaceUid}`;
  return onSnapshot(
    doc(db, 'workspaces', workspaceUid),
    (docSnap) => {
      if (!docSnap.exists()) {
        cb(null);
        return;
      }
      const d = docSnap.data();
      const ownerUid = String(d.ownerUid || docSnap.id);
      cb({
        ownerUid,
        ownerEmail: String(d.ownerEmail || ''),
        namaIsp: String(d.namaIsp || 'NetBill Pro'),
        allowedEmails: Array.isArray(d.allowedEmails)
          ? d.allowedEmails.map((e: unknown) => String(e))
          : [String(d.ownerEmail || '')].filter(Boolean),
        isOwner: ownerUid === currentUid,
        hasSharePasscode: typeof d.sharePasscodeHash === 'string' && d.sharePasscodeHash.length > 0,
        sharePasscodeHash: typeof d.sharePasscodeHash === 'string' ? d.sharePasscodeHash : '',
      });
    },
    (err) => handleFirestoreError(err, OperationType.GET, path)
  );
}

export async function updateWorkspaceAllowedEmails(
  ownerUid: string,
  ownerEmail: string,
  rawEmails: string[]
): Promise<string[]> {
  const exactCurrentEmail =
    auth.currentUser?.uid === ownerUid && auth.currentUser?.email
      ? cleanStr(auth.currentUser.email, 200)
      : '';
  const canonicalOwner = exactCurrentEmail || normalizeEmail(ownerEmail);
  const unique = new Set<string>([canonicalOwner]);
  for (const raw of rawEmails) {
    const cleaned = normalizeEmail(raw);
    if (!cleaned) continue;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      throw new Error(`Format email tidak valid: ${raw}`);
    }
    if (cleaned !== canonicalOwner.toLowerCase()) {
      unique.add(cleaned);
    }
  }
  if (unique.size > 10) {
    throw new Error('Maksimal 10 email dapat disinkronkan dalam satu ruang kerja.');
  }

  const nextEmails = Array.from(unique);
  const path = `workspaces/${ownerUid}`;
  try {
    await updateDoc(doc(db, 'workspaces', ownerUid), {
      ownerEmail: canonicalOwner,
      allowedEmails: nextEmails,
      updatedAt: serverTimestamp(),
    });
    await replicateAllowedEmailsToSubcollections(ownerUid, nextEmails);
    return nextEmails;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function getWorkspaceSharePasscodePlain(ownerUid: string): Promise<string> {
  if (!ownerUid || auth.currentUser?.uid !== ownerUid) return '';
  const ref = doc(db, 'workspaces', ownerUid, 'private', 'sharePasscode');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return '';
    const cipher = String(snap.data().sharePasscodeCipher || '').trim();
    if (!cipher) return '';
    return await decryptStaffPassword(ownerUid, cipher);
  } catch {
    return '';
  }
}

export async function updateWorkspaceSharePasscode(
  ownerUid: string,
  rawPasscode: string
): Promise<boolean> {
  const trimmed = String(rawPasscode || '').trim();
  if (trimmed.length > 0 && (trimmed.length < 4 || trimmed.length > 64)) {
    throw new Error('Sandi masuk berbagi minimal 4 karakter dan maksimal 64 karakter.');
  }
  const nextHash = trimmed.length > 0 ? await hashStaffPassword(trimmed) : '';
  const path = `workspaces/${ownerUid}`;
  try {
    await updateDoc(doc(db, 'workspaces', ownerUid), {
      sharePasscodeHash: nextHash,
      updatedAt: serverTimestamp(),
    });
    if (auth.currentUser?.uid === ownerUid) {
      const privateRef = doc(db, 'workspaces', ownerUid, 'private', 'sharePasscode');
      try {
        const cipher = trimmed.length > 0 ? await encryptStaffPassword(ownerUid, trimmed) : '';
        await setDoc(privateRef, {
          docId: 'sharePasscode',
          ownerUid,
          sharePasscodeCipher: cipher,
          updatedAt: serverTimestamp(),
        });
      } catch (privErr) {
        console.warn(
          'Lewati penyimpanan cipher sandi berbagi ke subkoleksi private:',
          (privErr as Error).message
        );
      }
    }
    return nextHash.length > 0;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function verifyWorkspaceSharePasscode(
  sharePasscodeHash: string,
  inputPasscode: string
): Promise<boolean> {
  if (!sharePasscodeHash) return true;
  return verifyStaffPassword(String(inputPasscode || ''), sharePasscodeHash);
}

export async function createFirstAdminStaff(
  ownerUid: string,
  username: string,
  password: string,
  namaLengkap: string,
  createSampleStaff: boolean
): Promise<UserAccount> {
  const cleanUser = cleanStr(username, 64).toLowerCase().replace(/[^a-z0-9_\-]/g, '');
  if (cleanUser.length < 3) throw new Error('Username minimal 3 karakter huruf/angka.');
  if (password.length < 6) throw new Error('Password minimal 6 karakter.');

  const path = `workspaces/${ownerUid}/staff`;
  try {
    const wsRef = doc(db, 'workspaces', ownerUid);
    const wsSnap = await getDoc(wsRef);
    const currentEmail = cleanStr(auth.currentUser?.email || '', 200) || 'user@netbill.local';
    let allowedEmails: string[] = [currentEmail];

    if (!wsSnap.exists()) {
      if (auth.currentUser?.uid !== ownerUid) {
        throw new Error('Ruang kerja pemilik belum aktif. Minta pemilik email membuka aplikasi terlebih dahulu.');
      }
      await setDoc(wsRef, {
        ownerUid,
        ownerEmail: currentEmail,
        allowedEmails,
        namaIsp: 'Nusantara Fiber Net',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const wsData = wsSnap.data();
      const wsAllowed = Array.isArray(wsData.allowedEmails)
        ? wsData.allowedEmails.map((e: unknown) => cleanStr(e, 200)).filter(Boolean)
        : [];
      if (wsAllowed.length === 0) {
        if (auth.currentUser?.uid === ownerUid) {
          const wsOwnerEmail = cleanStr(wsData.ownerEmail || currentEmail, 200) || currentEmail;
          allowedEmails = [wsOwnerEmail];
          await updateDoc(wsRef, {
            ownerEmail: wsOwnerEmail,
            allowedEmails,
            updatedAt: serverTimestamp(),
          });
        } else {
          throw new Error('Ruang kerja belum dikonfigurasi untuk sinkronisasi multi-email.');
        }
      } else {
        allowedEmails = wsAllowed;
      }
    }

    const existingStaffSnap = await getDocs(buildMemberListQuery(ownerUid, 'staff'));
    if (!existingStaffSnap.empty) {
      throw new Error('Akun Admin sudah terdaftar di ruang kerja ini. Silakan muat ulang halaman dan login dengan username Anda.');
    }

    const batch = writeBatch(db);
    const adminHash = await hashStaffPassword(password);
    const adminCipher = await encryptStaffPassword(ownerUid, password);
    batch.set(doc(db, 'workspaces', ownerUid, 'staff', 'USR-001'), {
      idUser: 'USR-001',
      username: cleanUser,
      passwordHash: adminHash,
      passwordCipher: adminCipher,
      namaLengkap: cleanStr(namaLengkap || 'Administrator ISP', 120),
      role: 'Admin',
      status: 'Aktif',
      ownerUid,
      allowedEmails,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (createSampleStaff) {
      batch.set(doc(db, 'workspaces', ownerUid, 'staff', 'USR-002'), {
        idUser: 'USR-002',
        username: 'kasir',
        passwordHash: adminHash,
        passwordCipher: adminCipher,
        namaLengkap: 'Kasir Loket',
        role: 'Kasir',
        status: 'Aktif',
        ownerUid,
        allowedEmails,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'workspaces', ownerUid, 'staff', 'USR-003'), {
        idUser: 'USR-003',
        username: 'teknisi',
        passwordHash: adminHash,
        passwordCipher: adminCipher,
        namaLengkap: 'Teknisi Lapangan',
        role: 'Teknisi',
        status: 'Aktif',
        ownerUid,
        allowedEmails,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return {
      ID_User: 'USR-001',
      Username: cleanUser,
      Nama_Lengkap: cleanStr(namaLengkap || 'Administrator ISP', 120),
      Role: 'Admin',
      Status: 'Aktif',
      Password_Cipher: adminCipher,
    };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('Ruang kerja') || err.message.includes('Akun Admin sudah terdaftar'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loginWithCustomUsername(
  ownerUid: string,
  username: string,
  password: string
): Promise<UserAccount> {
  const cleanUser = cleanStr(username, 64).toLowerCase();
  const path = `workspaces/${ownerUid}/staff`;
  try {
    const snap = await getDocs(buildMemberListQuery(ownerUid, 'staff'));
    const matchedDoc = snap.docs.find((docSnap) => String(docSnap.data().username) === cleanUser);
    if (!matchedDoc) {
      throw new Error('Username atau password salah.');
    }
    const d = matchedDoc.data();
    const ok = await verifyStaffPassword(password, String(d.passwordHash || ''));
    if (!ok) {
      throw new Error('Username atau password salah.');
    }
    if (d.status !== 'Aktif') {
      throw new Error('Akun ini sedang dinonaktifkan oleh Admin.');
    }

    let matchedCipher = typeof d.passwordCipher === 'string' ? d.passwordCipher : '';

    // Losslessly backfill passwordCipher for legacy staff accounts whose password matches login or defaults
    try {
      const backfillBatch = writeBatch(db);
      let backfillCount = 0;

      if (!matchedCipher) {
        matchedCipher = await encryptStaffPassword(ownerUid, password);
        backfillBatch.update(matchedDoc.ref, {
          passwordCipher: matchedCipher,
          updatedAt: serverTimestamp(),
        });
        backfillCount++;
      }

      for (const otherSnap of snap.docs) {
        if (otherSnap.id === matchedDoc.id) continue;
        const od = otherSnap.data();
        if (typeof od.passwordCipher === 'string' && od.passwordCipher.length > 0) continue;
        const oHash = String(od.passwordHash || '');
        const oUser = String(od.username || '').toLowerCase();
        const candidates = Array.from(
          new Set([
            password,
            'achmadyunus979',
            'admin123',
            'kasir123',
            'teknisi123',
            '123456',
            `${oUser}123`,
          ])
        );
        for (const cand of candidates) {
          if (cand.length < 6) continue;
          if (await verifyStaffPassword(cand, oHash)) {
            const cipher = await encryptStaffPassword(ownerUid, cand);
            backfillBatch.update(otherSnap.ref, {
              passwordCipher: cipher,
              updatedAt: serverTimestamp(),
            });
            backfillCount++;
            break;
          }
        }
      }

      if (backfillCount > 0) {
        await backfillBatch.commit();
      }
    } catch {
      // Never block login if optional cipher backfill cannot run
    }

    return {
      ID_User: String(d.idUser),
      Username: String(d.username),
      Nama_Lengkap: String(d.namaLengkap),
      Role: d.role as UserRole,
      Status: d.status as UserStatus,
      Password_Cipher: matchedCipher,
    };
  } catch (err) {
    if (err instanceof Error && (err.message.includes('salah') || err.message.includes('dinonaktifkan'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// ---------- REALTIME SNAPSHOT SUBSCRIPTIONS ----------
export function subscribePelanggan(
  ownerUid: string,
  cb: (list: Pelanggan[]) => void
): Unsubscribe {
  const path = `workspaces/${ownerUid}/pelanggan`;
  const q = buildMemberListQuery(ownerUid, 'pelanggan');
  return onSnapshot(
    q,
    (snap) => {
      const list: Pelanggan[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_Pelanggan: String(d.idPelanggan),
          Nama: String(d.nama),
          Alamat: String(d.alamat || ''),
          No_WA: String(d.noWa || ''),
          Paket_Internet: String(d.paketInternet),
          Harga_Langganan: Number(d.hargaLangganan) || 0,
          Tanggal_Jatuh_Tempo: Number(d.tanggalJatuhTempo) || 10,
          Tanggal_Pemasangan: typeof d.tanggalPemasangan === 'string' ? d.tanggalPemasangan : '',
          Status_Layanan: d.statusLayanan as ServiceStatus,
          Janji_Bayar: typeof d.janjiBayar === 'string' ? d.janjiBayar : '',
          Catatan_Janji_Bayar: typeof d.catatanJanjiBayar === 'string' ? d.catatanJanjiBayar : '',
          Maps_Url: typeof d.mapsUrl === 'string' ? d.mapsUrl : '',
          Lat: typeof d.lat === 'number' && Number.isFinite(d.lat) ? d.lat : null,
          Lng: typeof d.lng === 'number' && Number.isFinite(d.lng) ? d.lng : null,
        };
      });
      list.sort((a, b) => a.ID_Pelanggan.localeCompare(b.ID_Pelanggan));
      cb(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribePembayaran(
  ownerUid: string,
  cb: (list: Pembayaran[]) => void
): Unsubscribe {
  const path = `workspaces/${ownerUid}/pembayaran`;
  const q = buildMemberListQuery(ownerUid, 'pembayaran');
  return onSnapshot(
    q,
    (snap) => {
      const list: Pembayaran[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_Transaksi: String(d.idTransaksi),
          Tanggal_Bayar: String(d.tanggalBayar),
          Bulan_Tagihan: String(d.bulanTagihan),
          ID_Pelanggan: String(d.idPelanggan),
          Nama_Pelanggan: String(d.namaPelanggan),
          Nominal_Bayar: Number(d.nominalBayar) || 0,
          Metode_Bayar: d.metodeBayar as Pembayaran['Metode_Bayar'],
          Bank_Tujuan: String(d.bankTujuan || ''),
          Petugas_Penerima: String(d.petugasPenerima),
          Catatan: String(d.catatan || ''),
        };
      });
      list.sort((a, b) =>
        b.Tanggal_Bayar.localeCompare(a.Tanggal_Bayar) || b.ID_Transaksi.localeCompare(a.ID_Transaksi)
      );
      cb(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribePengeluaran(
  ownerUid: string,
  cb: (list: Pengeluaran[]) => void
): Unsubscribe {
  const path = `workspaces/${ownerUid}/pengeluaran`;
  const q = buildMemberListQuery(ownerUid, 'pengeluaran');
  return onSnapshot(
    q,
    (snap) => {
      const list: Pengeluaran[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_Pengeluaran: String(d.idPengeluaran),
          Tanggal: String(d.tanggal),
          Kategori: String(d.kategori),
          Keterangan: String(d.keterangan),
          Nominal: Number(d.nominal) || 0,
        };
      });
      list.sort((a, b) =>
        b.Tanggal.localeCompare(a.Tanggal) || b.ID_Pengeluaran.localeCompare(a.ID_Pengeluaran)
      );
      cb(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribePengaturan(
  ownerUid: string,
  cb: (map: SettingsMap) => void
): Unsubscribe {
  const path = `workspaces/${ownerUid}/pengaturan`;
  const q = buildMemberListQuery(ownerUid, 'pengaturan');
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<string, string> = {};
      for (const [k, v] of DEFAULT_SETTINGS_ENTRIES) map[k] = v;
      for (const docSnap of snap.docs) {
        const d = docSnap.data();
        map[String(d.key)] = String(d.value ?? '');
      }
      cb(map as SettingsMap);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeStaffUsers(
  ownerUid: string,
  cb: (list: UserAccount[]) => void
): Unsubscribe {
  const path = `workspaces/${ownerUid}/staff`;
  const q = buildMemberListQuery(ownerUid, 'staff');
  return onSnapshot(
    q,
    (snap) => {
      const list: UserAccount[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_User: String(d.idUser),
          Username: String(d.username),
          Nama_Lengkap: String(d.namaLengkap),
          Role: d.role as UserRole,
          Status: d.status as UserStatus,
          Password_Cipher: typeof d.passwordCipher === 'string' ? d.passwordCipher : '',
        };
      });
      list.sort((a, b) => a.ID_User.localeCompare(b.ID_User));
      cb(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeAbsensi(
  ownerUid: string,
  cb: (list: AbsensiRecord[]) => void,
  onError?: (message: string) => void
): Unsubscribe {
  const path = `workspaces/${ownerUid}/absensi`;
  const q = buildMemberListQuery(ownerUid, 'absensi');
  return onSnapshot(
    q,
    (snap) => {
      onError?.('');
      const list: AbsensiRecord[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_Absensi: String(d.idAbsensi || docSnap.id),
          Tanggal: String(d.tanggal || ''),
          ID_User: String(d.idUser || ''),
          Nama_Karyawan: String(d.namaKaryawan || ''),
          Role: d.role as UserRole,
          Status_Kehadiran: d.statusKehadiran as AttendanceStatus,
          Jam_Masuk: String(d.jamMasuk || ''),
          Foto_Masuk: String(d.fotoMasuk || ''),
          Lat_Masuk: Number(d.latMasuk) || 0,
          Lng_Masuk: Number(d.lngMasuk) || 0,
          Jarak_Masuk_Meter: Number(d.jarakMasukMeter) || 0,
          Lokasi_Mode_Masuk: (d.lokasiModeMasuk === 'wajib' ? 'wajib' : 'bebas') as AttendanceLocationMode,
          Terlambat_Menit: Number(d.terlambatMenit) || 0,
          Jam_Pulang: String(d.jamPulang || ''),
          Foto_Pulang: String(d.fotoPulang || ''),
          Lat_Pulang: Number(d.latPulang) || 0,
          Lng_Pulang: Number(d.lngPulang) || 0,
          Jarak_Pulang_Meter: Number(d.jarakPulangMeter) || 0,
          Catatan: String(d.catatan || ''),
        };
      });
      list.sort(
        (a, b) =>
          b.Tanggal.localeCompare(a.Tanggal) ||
          b.Jam_Masuk.localeCompare(a.Jam_Masuk) ||
          a.Nama_Karyawan.localeCompare(b.Nama_Karyawan)
      );
      cb(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrappedErr) {
        onError?.((wrappedErr as Error).message || err.message);
      }
    }
  );
}

export function subscribePemasukan(
  ownerUid: string,
  cb: (list: Pemasukan[]) => void
): Unsubscribe {
  const path = `workspaces/${ownerUid}/pemasukan`;
  const q = buildMemberListQuery(ownerUid, 'pemasukan');
  return onSnapshot(
    q,
    (snap) => {
      const list: Pemasukan[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_Pemasukan: String(d.idPemasukan || docSnap.id),
          Tanggal: String(d.tanggal || ''),
          Kategori: String(d.kategori || ''),
          Keterangan: String(d.keterangan || ''),
          Metode_Bayar: (['Tunai', 'Transfer Bank', 'QRIS'].includes(String(d.metodeBayar))
            ? d.metodeBayar
            : 'Tunai') as PaymentMethod,
          Nominal: Number(d.nominal) || 0,
        };
      });
      list.sort(
        (a, b) => b.Tanggal.localeCompare(a.Tanggal) || b.ID_Pemasukan.localeCompare(a.ID_Pemasukan)
      );
      cb(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeTarifGaji(
  ownerUid: string,
  cb: (list: TarifGaji[]) => void
): Unsubscribe {
  const path = `workspaces/${ownerUid}/tarifGaji`;
  const q = buildMemberListQuery(ownerUid, 'tarifGaji');
  return onSnapshot(
    q,
    (snap) => {
      const list: TarifGaji[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_User: String(d.idUser || docSnap.id),
          Nama_Karyawan: String(d.namaKaryawan || ''),
          Tarif_Harian: Number(d.tarifHarian) || 0,
          No_WA: String(d.noWa || ''),
          Catatan: String(d.catatan || ''),
          Updated_By: String(d.updatedBy || ''),
        };
      });
      list.sort((a, b) => a.ID_User.localeCompare(b.ID_User));
      cb(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeKasbon(
  ownerUid: string,
  cb: (list: KasbonRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `workspaces/${ownerUid}/kasbon`;
  const q = buildMemberListQuery(ownerUid, 'kasbon');
  return onSnapshot(
    q,
    (snap) => {
      const list: KasbonRecord[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const roleRaw = String(d.role || 'Teknisi');
        const role: UserRole =
          roleRaw === 'Admin' || roleRaw === 'Kasir' || roleRaw === 'Teknisi' ? roleRaw : 'Teknisi';
        const statusRaw = String(d.status || 'Belum Dipotong');
        const status: KasbonStatus =
          statusRaw === 'Sudah Dipotong'
            ? 'Sudah Dipotong'
            : statusRaw === 'Dicicil'
            ? 'Dicicil'
            : 'Belum Dipotong';
        const nominal = Number(d.nominal) || 0;
        const totalDipotong =
          typeof d.totalDipotong === 'number' && Number.isFinite(d.totalDipotong)
            ? Math.max(0, Math.min(nominal, d.totalDipotong))
            : status === 'Sudah Dipotong'
            ? nominal
            : 0;
        const sisaNominal =
          typeof d.sisaNominal === 'number' && Number.isFinite(d.sisaNominal)
            ? Math.max(0, Math.min(nominal, d.sisaNominal))
            : Math.max(0, nominal - totalDipotong);
        return {
          ID_Kasbon: String(d.idKasbon || docSnap.id),
          Tanggal: String(d.tanggal || ''),
          ID_User: String(d.idUser || ''),
          Nama_Karyawan: String(d.namaKaryawan || ''),
          Role: role,
          Nominal: nominal,
          Sisa_Nominal: sisaNominal,
          Total_Dipotong: totalDipotong,
          ID_Pengeluaran: typeof d.idPengeluaran === 'string' ? d.idPengeluaran : '',
          Keterangan: String(d.keterangan || ''),
          Status: status,
          ID_Slip_Potongan: String(d.idSlipPotongan || ''),
          Tanggal_Potong: String(d.tanggalPotong || ''),
          Dicatat_Oleh: String(d.dicatatOleh || ''),
        };
      });
      list.sort(
        (a, b) => b.Tanggal.localeCompare(a.Tanggal) || b.ID_Kasbon.localeCompare(a.ID_Kasbon)
      );
      cb(list);
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeGaji(
  ownerUid: string,
  cb: (list: GajiSlip[]) => void
): Unsubscribe {
  const path = `workspaces/${ownerUid}/gaji`;
  const q = buildMemberListQuery(ownerUid, 'gaji');
  return onSnapshot(
    q,
    (snap) => {
      const list: GajiSlip[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_Slip: String(d.idSlip || docSnap.id),
          Tanggal_Bayar: String(d.tanggalBayar || ''),
          Periode_Mulai: String(d.periodeMulai || ''),
          Periode_Selesai: String(d.periodeSelesai || ''),
          ID_User: String(d.idUser || ''),
          Nama_Karyawan: String(d.namaKaryawan || ''),
          Role: (['Admin', 'Kasir', 'Teknisi'].includes(String(d.role)) ? d.role : 'Kasir') as UserRole,
          No_WA: String(d.noWa || ''),
          Tarif_Harian: Number(d.tarifHarian) || 0,
          Jumlah_Hari: Number(d.jumlahHari) || 0,
          Tanggal_Absensi: Array.isArray(d.tanggalAbsensi)
            ? d.tanggalAbsensi.map((t: unknown) => String(t)).filter(Boolean)
            : [],
          Gaji_Pokok: Number(d.gajiPokok) || 0,
          Bonus: Number(d.bonus) || 0,
          Keterangan_Bonus: String(d.keteranganBonus || ''),
          Potongan: Number(d.potongan) || 0,
          Keterangan_Potongan: String(d.keteranganPotongan || ''),
          Total_Gaji: Number(d.totalDiterima) || 0,
          Metode_Bayar: (['Tunai', 'Transfer Bank', 'QRIS'].includes(String(d.metodeBayar))
            ? d.metodeBayar
            : 'Tunai') as PaymentMethod,
          Bank_Tujuan: String(d.bankTujuan || ''),
          Catatan: String(d.catatan || ''),
          ID_Pengeluaran: String(d.idPengeluaran || ''),
          Dibayar_Oleh: String(d.dibayarOleh || ''),
        };
      });
      list.sort(
        (a, b) => b.Tanggal_Bayar.localeCompare(a.Tanggal_Bayar) || b.ID_Slip.localeCompare(a.ID_Slip)
      );
      cb(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

// ---------- COMPUTE DASHBOARD FROM REALTIME DATA ----------
export function computeDashboardSummary(
  bulan: string,
  pelangganList: Pelanggan[],
  pembayaranList: Pembayaran[],
  pengeluaranList: Pengeluaran[],
  todayDateOverride?: string,
  pemasukanList: Pemasukan[] = []
): DashboardSummary {
  const paidThisMonth = pembayaranList.filter((p) => p.Bulan_Tagihan === bulan);

  const todayStr =
    todayDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(todayDateOverride)
      ? todayDateOverride
      : getTodayDate();
  const currentMonth = todayStr.slice(0, 7);
  const todayDay = Number(todayStr.slice(8, 10)) || 1;

  const isMonthOverdue = (ymKey: string): boolean => {
    if (!/^\d{4}-\d{2}$/.test(ymKey)) return false;
    if (ymKey < currentMonth) return true;
    if (ymKey === currentMonth) return todayDay > 10;
    return false;
  };

  const paidMonthsByCustomer = new Map<string, Set<string>>();
  const earliestPaidByCustomer = new Map<string, string>();
  const prevMonth = addMonthsToYm(bulan, -1);
  let hasPrevMonthPayments = false;
  let earliestGlobalTxMonth: string | null = null;

  for (const p of pembayaranList) {
    if (!/^\d{4}-\d{2}$/.test(p.Bulan_Tagihan)) continue;
    if (p.Bulan_Tagihan === prevMonth) hasPrevMonthPayments = true;
    if (!earliestGlobalTxMonth || p.Bulan_Tagihan < earliestGlobalTxMonth) {
      earliestGlobalTxMonth = p.Bulan_Tagihan;
    }
    let paidSet = paidMonthsByCustomer.get(p.ID_Pelanggan);
    if (!paidSet) {
      paidSet = new Set<string>();
      paidMonthsByCustomer.set(p.ID_Pelanggan, paidSet);
    }
    paidSet.add(p.Bulan_Tagihan);
    const prevEarliest = earliestPaidByCustomer.get(p.ID_Pelanggan);
    if (!prevEarliest || p.Bulan_Tagihan < prevEarliest) {
      earliestPaidByCustomer.set(p.ID_Pelanggan, p.Bulan_Tagihan);
    }
  }

  const minLookbackMonth = addMonthsToYm(bulan, -12);

  let aktif = 0;
  let isolir = 0;
  let nonaktif = 0;
  let totalTunggakan = 0;
  const tunggakanItems: DashboardOverdueItem[] = [];

  for (const c of pelangganList) {
    if (c.Status_Layanan === 'Aktif') aktif++;
    else if (c.Status_Layanan === 'Isolir') isolir++;
    else nonaktif++;

    if (c.Status_Layanan === 'Nonaktif') continue;

    const custPaid = paidMonthsByCustomer.get(c.ID_Pelanggan) || new Set<string>();
    const firstPaid = earliestPaidByCustomer.get(c.ID_Pelanggan) || null;
    const installDate = String(c.Tanggal_Pemasangan || '').trim();
    const installMonth = getInstallMonth(installDate);
    const installDay = installMonth ? Number(installDate.slice(8, 10)) || 1 : 1;
    const dueDay = Math.min(28, Math.max(1, Math.round(Number(c.Tanggal_Jatuh_Tempo) || 10)));
    const isBillableMonth = (ymKey: string): boolean => {
      if (installMonth) {
        if (ymKey < installMonth) return false;
        if (ymKey === installMonth && dueDay < installDay) return false;
        return true;
      }
      if (ymKey < currentMonth && (!earliestGlobalTxMonth || ymKey < earliestGlobalTxMonth)) {
        return false;
      }
      return true;
    };
    const unpaidMonths: string[] = [];

    // 1. Cek tunggakan bulan-bulan sebelumnya yang belum dibayar (hanya mulai bulan pemasangan)
    if (firstPaid && firstPaid < bulan) {
      let startCheck = firstPaid > minLookbackMonth ? firstPaid : minLookbackMonth;
      if (installMonth && installMonth > startCheck) {
        startCheck = installMonth;
      }
      let cursor = startCheck;
      let guard = 0;
      while (cursor < bulan && guard < 13) {
        if (isBillableMonth(cursor) && isMonthOverdue(cursor) && !custPaid.has(cursor)) {
          unpaidMonths.push(cursor);
        }
        cursor = addMonthsToYm(cursor, 1);
        guard++;
      }
    } else if (
      !firstPaid &&
      hasPrevMonthPayments &&
      isBillableMonth(prevMonth) &&
      isMonthOverdue(prevMonth)
    ) {
      unpaidMonths.push(prevMonth);
    }

    // 2. Cek tagihan bulan berjalan hanya jika sudah di atas tanggal 10 dan tidak sebelum pemasangan
    if (isBillableMonth(bulan) && isMonthOverdue(bulan) && !custPaid.has(bulan)) {
      unpaidMonths.push(bulan);
    }

    if (unpaidMonths.length > 0) {
      const custTotal = unpaidMonths.length * (Number(c.Harga_Langganan) || 0);
      totalTunggakan += custTotal;
      tunggakanItems.push({
        pelanggan: c,
        unpaidMonths,
        totalTunggakan: custTotal,
      });
    }
  }

  tunggakanItems.sort((a, b) => {
    const aFirst = a.unpaidMonths[0] || bulan;
    const bFirst = b.unpaidMonths[0] || bulan;
    if (aFirst !== bFirst) return aFirst.localeCompare(bFirst);
    if (a.pelanggan.Tanggal_Jatuh_Tempo !== b.pelanggan.Tanggal_Jatuh_Tempo) {
      return a.pelanggan.Tanggal_Jatuh_Tempo - b.pelanggan.Tanggal_Jatuh_Tempo;
    }
    return a.pelanggan.Nama.localeCompare(b.pelanggan.Nama);
  });

  const menunggak = tunggakanItems.map((item) => item.pelanggan);

  const pemasukanTagihanPeriode = paidThisMonth.reduce((acc, p) => acc + Number(p.Nominal_Bayar || 0), 0);
  const pemasukanTambahanPeriode = pemasukanList
    .filter((m) => m.Tanggal.slice(0, 7) === bulan)
    .reduce((acc, m) => acc + Number(m.Nominal || 0), 0);
  const pemasukanPeriode = pemasukanTagihanPeriode + pemasukanTambahanPeriode;
  const totalPengeluaranPeriode = pengeluaranList
    .filter((e) => e.Tanggal.slice(0, 7) === bulan)
    .reduce((acc, e) => acc + Number(e.Nominal || 0), 0);

  const [y, m] = bulan.split('-').map(Number);
  const chart6Bulan: DashboardSummary['chart6Bulan'] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1);
    const ymKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = new Intl.DateTimeFormat('id-ID', { month: 'short', year: '2-digit' }).format(d);
    const revBilling = pembayaranList
      .filter((p) => p.Bulan_Tagihan === ymKey)
      .reduce((acc, p) => acc + Number(p.Nominal_Bayar || 0), 0);
    const revManual = pemasukanList
      .filter((item) => item.Tanggal.slice(0, 7) === ymKey)
      .reduce((acc, item) => acc + Number(item.Nominal || 0), 0);
    const rev = revBilling + revManual;
    const exp = pengeluaranList
      .filter((e) => e.Tanggal.slice(0, 7) === ymKey)
      .reduce((acc, e) => acc + Number(e.Nominal || 0), 0);
    chart6Bulan.push({ bulan: ymKey, label, pemasukan: rev, pengeluaran: exp });
  }

  return {
    bulan,
    totalPelanggan: pelangganList.length,
    pelangganAktif: aktif,
    pelangganIsolir: isolir,
    pelangganNonaktif: nonaktif,
    pemasukanPeriode,
    pemasukanTagihanPeriode,
    pemasukanTambahanPeriode,
    jumlahTransaksiPeriode: paidThisMonth.length,
    totalPengeluaranPeriode,
    totalTunggakan,
    jumlahMenunggak: menunggak.length,
    labaBersih: pemasukanPeriode - totalPengeluaranPeriode,
    pelangganMenunggak: menunggak,
    tunggakanItems,
    chart6Bulan,
  };
}

// ---------- CRUD MUTATIONS ----------
function cleanJanjiDate(val: unknown): string {
  const s = cleanStr(val, 10);
  if (!s) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new Error('Format tanggal janji bayar harus YYYY-MM-DD.');
  }
  return s;
}

function cleanInstallDate(val: unknown): string {
  const s = cleanStr(val, 10);
  if (!s) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new Error('Format tanggal pemasangan harus YYYY-MM-DD.');
  }
  return s;
}

function resolvePelangganLocationFields(payload: {
  Maps_Url?: unknown;
  Lat?: unknown;
  Lng?: unknown;
}): { mapsUrl: string; lat: number | null; lng: number | null } {
  const parseCoordNum = (val: unknown) =>
    val === '' || val === null || val === undefined ? NaN : typeof val === 'number' ? val : Number(val);
  const rawLat = parseCoordNum(payload.Lat);
  const rawLng = parseCoordNum(payload.Lng);
  let lat: number | null = isValidCoordPair(rawLat, rawLng) ? Number(rawLat.toFixed(6)) : null;
  let lng: number | null = isValidCoordPair(rawLat, rawLng) ? Number(rawLng.toFixed(6)) : null;

  let mapsUrl = normalizeMapsUrlInput(payload.Maps_Url ? String(payload.Maps_Url) : '');
  if ((lat === null || lng === null) && mapsUrl) {
    const parsed = parseGoogleMapsCoords(mapsUrl);
    if (parsed) {
      lat = parsed.lat;
      lng = parsed.lng;
    }
  }
  if (!mapsUrl && lat !== null && lng !== null) {
    mapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;
  }

  return { mapsUrl: cleanUtf8Str(mapsUrl, 500), lat, lng };
}

const MANUAL_ACTIVE_OVERRIDE_PREFIX = 'netbill_manual_active_';

function readManualActiveOverrideMap(ownerUid: string, todayStr: string): Record<string, string> {
  if (typeof window === 'undefined' || !ownerUid) return {};
  try {
    const raw = window.localStorage.getItem(`${MANUAL_ACTIVE_OVERRIDE_PREFIX}${ownerUid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    const cleaned: Record<string, string> = {};
    for (const [id, date] of Object.entries(parsed || {})) {
      if (date === todayStr) cleaned[id] = date;
    }
    return cleaned;
  } catch {
    return {};
  }
}

export function getManualActiveOverridesForToday(ownerUid: string, todayStr = getTodayDate()): Set<string> {
  return new Set(Object.keys(readManualActiveOverrideMap(ownerUid, todayStr)));
}

export function markManualActiveOverride(ownerUid: string, customerId: string, todayStr = getTodayDate()): void {
  if (typeof window === 'undefined' || !ownerUid || !customerId) return;
  try {
    const map = readManualActiveOverrideMap(ownerUid, todayStr);
    map[customerId] = todayStr;
    window.localStorage.setItem(`${MANUAL_ACTIVE_OVERRIDE_PREFIX}${ownerUid}`, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function clearManualActiveOverride(ownerUid: string, customerId: string): void {
  if (typeof window === 'undefined' || !ownerUid || !customerId) return;
  try {
    const todayStr = getTodayDate();
    const map = readManualActiveOverrideMap(ownerUid, todayStr);
    if (customerId in map) {
      delete map[customerId];
      window.localStorage.setItem(`${MANUAL_ACTIVE_OVERRIDE_PREFIX}${ownerUid}`, JSON.stringify(map));
    }
  } catch {
    // ignore storage errors
  }
}

export function findAutoIsolirTargets(
  pelangganList: Pelanggan[],
  pembayaranList: Pembayaran[],
  ownerUid: string,
  todayDateOverride?: string
): Pelanggan[] {
  const todayStr =
    todayDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(todayDateOverride)
      ? todayDateOverride
      : getTodayDate();
  const currentMonth = todayStr.slice(0, 7);
  const todayDay = Number(todayStr.slice(8, 10)) || 1;

  const paidCurrentMonthIds = new Set<string>();
  for (const p of pembayaranList) {
    if (p.Bulan_Tagihan === currentMonth) {
      paidCurrentMonthIds.add(p.ID_Pelanggan);
    }
  }

  const manualActiveToday = getManualActiveOverridesForToday(ownerUid, todayStr);

  return pelangganList.filter((c) => {
    if (c.Status_Layanan !== 'Aktif') return false;
    if (paidCurrentMonthIds.has(c.ID_Pelanggan)) return false;
    if (manualActiveToday.has(c.ID_Pelanggan)) return false;

    const dueDay = Math.min(28, Math.max(1, Math.round(Number(c.Tanggal_Jatuh_Tempo) || 10)));
    if (todayDay < dueDay) return false;

    const installDate = String(c.Tanggal_Pemasangan || '').trim();
    const installMonth = getInstallMonth(installDate);
    if (installMonth) {
      if (currentMonth < installMonth) return false;
      const installDay = Number(installDate.slice(8, 10)) || 1;
      if (currentMonth === installMonth && (todayStr < installDate || dueDay < installDay)) {
        return false;
      }
    }

    const janji = String(c.Janji_Bayar || '').trim();
    const hasActiveJanji = /^\d{4}-\d{2}-\d{2}$/.test(janji) && janji >= todayStr;
    if (hasActiveJanji) return false;

    return true;
  });
}

export async function autoIsolateOverduePelanggan(
  ownerUid: string,
  targets: Pelanggan[]
): Promise<string[]> {
  if (!ownerUid || targets.length === 0) return [];
  const isOwner = auth.currentUser?.uid === ownerUid;
  const allowedEmails = isOwner ? await getWorkspaceAllowedEmails(ownerUid) : null;
  const updatedIds: string[] = [];

  for (let i = 0; i < targets.length; i += 400) {
    const chunk = targets.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const cust of chunk) {
      const updates: Record<string, unknown> = {
        statusLayanan: 'Isolir',
        updatedAt: serverTimestamp(),
      };
      if (allowedEmails) {
        updates.allowedEmails = allowedEmails;
      }
      batch.update(doc(db, 'workspaces', ownerUid, 'pelanggan', cust.ID_Pelanggan), updates);
    }
    try {
      await batch.commit();
      for (const cust of chunk) updatedIds.push(cust.ID_Pelanggan);
    } catch (err) {
      console.warn('[AutoIsolir] Gagal memperbarui batch status isolir:', (err as Error).message);
      break;
    }
  }

  return updatedIds;
}

const MANUAL_ISOLIR_OVERRIDE_PREFIX = 'netbill_manual_isolir_';

function readManualIsolirOverrideMap(ownerUid: string, todayStr: string): Record<string, string> {
  if (typeof window === 'undefined' || !ownerUid) return {};
  try {
    const raw = window.localStorage.getItem(`${MANUAL_ISOLIR_OVERRIDE_PREFIX}${ownerUid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    const cleaned: Record<string, string> = {};
    for (const [id, date] of Object.entries(parsed || {})) {
      if (date === todayStr) cleaned[id] = date;
    }
    return cleaned;
  } catch {
    return {};
  }
}

export function getManualIsolirOverridesForToday(ownerUid: string, todayStr = getTodayDate()): Set<string> {
  return new Set(Object.keys(readManualIsolirOverrideMap(ownerUid, todayStr)));
}

export function markManualIsolirOverride(ownerUid: string, customerId: string, todayStr = getTodayDate()): void {
  if (typeof window === 'undefined' || !ownerUid || !customerId) return;
  try {
    const map = readManualIsolirOverrideMap(ownerUid, todayStr);
    map[customerId] = todayStr;
    window.localStorage.setItem(`${MANUAL_ISOLIR_OVERRIDE_PREFIX}${ownerUid}`, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function clearManualIsolirOverride(ownerUid: string, customerId: string): void {
  if (typeof window === 'undefined' || !ownerUid || !customerId) return;
  try {
    const todayStr = getTodayDate();
    const map = readManualIsolirOverrideMap(ownerUid, todayStr);
    if (customerId in map) {
      delete map[customerId];
      window.localStorage.setItem(`${MANUAL_ISOLIR_OVERRIDE_PREFIX}${ownerUid}`, JSON.stringify(map));
    }
  } catch {
    // ignore storage errors
  }
}

export function findJanjiBayarRecoveryTargets(
  pelangganList: Pelanggan[],
  ownerUid: string,
  todayDateOverride?: string
): Pelanggan[] {
  const todayStr =
    todayDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(todayDateOverride)
      ? todayDateOverride
      : getTodayDate();
  const manualIsolirToday = getManualIsolirOverridesForToday(ownerUid, todayStr);

  return pelangganList.filter((c) => {
    if (c.Status_Layanan !== 'Isolir') return false;
    if (manualIsolirToday.has(c.ID_Pelanggan)) return false;
    const janji = String(c.Janji_Bayar || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(janji) && janji >= todayStr;
  });
}

export async function autoRecoverJanjiBayarPelanggan(
  ownerUid: string,
  targets: Pelanggan[]
): Promise<string[]> {
  if (!ownerUid || targets.length === 0) return [];
  const isOwner = auth.currentUser?.uid === ownerUid;
  const allowedEmails = isOwner ? await getWorkspaceAllowedEmails(ownerUid) : null;
  const updatedIds: string[] = [];

  for (let i = 0; i < targets.length; i += 400) {
    const chunk = targets.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const cust of chunk) {
      const updates: Record<string, unknown> = {
        statusLayanan: 'Aktif',
        updatedAt: serverTimestamp(),
      };
      if (allowedEmails) {
        updates.allowedEmails = allowedEmails;
      }
      batch.update(doc(db, 'workspaces', ownerUid, 'pelanggan', cust.ID_Pelanggan), updates);
    }
    try {
      await batch.commit();
      for (const cust of chunk) updatedIds.push(cust.ID_Pelanggan);
    } catch (err) {
      console.warn('[AutoJanjiRecover] Gagal memperbarui batch status aktif:', (err as Error).message);
      break;
    }
  }

  return updatedIds;
}

export async function savePelangganDoc(
  ownerUid: string,
  existingList: Pelanggan[],
  payload: Partial<Pelanggan> & { ID_Pelanggan?: string },
  isEdit: boolean
): Promise<void> {
  let id = cleanId(payload.ID_Pelanggan || '', 64).toUpperCase();
  if (!id) {
    let maxNum = 0;
    for (const c of existingList) {
      const m = c.ID_Pelanggan.match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    }
    id = `PLG-${String(maxNum + 1).padStart(3, '0')}`;
  }
  const ref = doc(db, 'workspaces', ownerUid, 'pelanggan', id);
  const path = `workspaces/${ownerUid}/pelanggan/${id}`;

  try {
    if (isEdit) {
      const prevCust = existingList.find((c) => c.ID_Pelanggan === id);
      const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (payload.Nama !== undefined) updates.nama = cleanUtf8Str(payload.Nama, 120) || 'Pelanggan';
      if (payload.Alamat !== undefined) updates.alamat = cleanUtf8Str(payload.Alamat, 300);
      if (payload.No_WA !== undefined) updates.noWa = normalizeWaNumber(payload.No_WA).slice(0, 24);
      if (payload.Paket_Internet !== undefined) {
        updates.paketInternet = cleanUtf8Str(payload.Paket_Internet, 100) || 'Internet';
      }
      if (payload.Harga_Langganan !== undefined) updates.hargaLangganan = Math.max(0, Number(payload.Harga_Langganan) || 0);
      if (payload.Tanggal_Jatuh_Tempo !== undefined) {
        updates.tanggalJatuhTempo = Math.min(28, Math.max(1, Math.round(Number(payload.Tanggal_Jatuh_Tempo) || 10)));
      }
      if (payload.Tanggal_Pemasangan !== undefined) {
        const cleanInstall = cleanInstallDate(payload.Tanggal_Pemasangan);
        const prevInstall = prevCust?.Tanggal_Pemasangan || '';
        if (cleanInstall !== prevInstall) {
          updates.tanggalPemasangan = cleanInstall;
        }
      }
      if (payload.Status_Layanan !== undefined) {
        updates.statusLayanan = ['Aktif', 'Isolir', 'Nonaktif'].includes(String(payload.Status_Layanan))
          ? payload.Status_Layanan
          : 'Aktif';
      }
      const nextJanji = payload.Janji_Bayar !== undefined ? cleanJanjiDate(payload.Janji_Bayar) : undefined;
      if (nextJanji !== undefined) updates.janjiBayar = nextJanji;
      if (payload.Catatan_Janji_Bayar !== undefined) {
        updates.catatanJanjiBayar = cleanUtf8Str(payload.Catatan_Janji_Bayar, 200);
      }

      const todayStr = getTodayDate();
      const autoActivatedByJanji = Boolean(
        nextJanji &&
          nextJanji >= todayStr &&
          prevCust?.Status_Layanan === 'Isolir' &&
          (payload.Status_Layanan === undefined || payload.Status_Layanan === 'Isolir') &&
          nextJanji !== (prevCust.Janji_Bayar || '')
      );
      if (autoActivatedByJanji) {
        updates.statusLayanan = 'Aktif';
      }

      if (payload.Maps_Url !== undefined || payload.Lat !== undefined || payload.Lng !== undefined) {
        const loc = resolvePelangganLocationFields(payload);
        updates.mapsUrl = loc.mapsUrl;
        updates.lat = loc.lat;
        updates.lng = loc.lng;
      }
      if (auth.currentUser?.uid === ownerUid) {
        updates.allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
      }
      await updateDoc(ref, updates);
      if (updates.statusLayanan === 'Aktif') {
        markManualActiveOverride(ownerUid, id);
        clearManualIsolirOverride(ownerUid, id);
      } else if (updates.statusLayanan === 'Isolir') {
        clearManualActiveOverride(ownerUid, id);
        markManualIsolirOverride(ownerUid, id);
      } else if (updates.statusLayanan === 'Nonaktif') {
        clearManualActiveOverride(ownerUid, id);
        clearManualIsolirOverride(ownerUid, id);
      }
    } else {
      const allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
      const tanggalPemasangan = payload.Tanggal_Pemasangan ? cleanInstallDate(payload.Tanggal_Pemasangan) : '';
      const janjiBayar = payload.Janji_Bayar ? cleanJanjiDate(payload.Janji_Bayar) : '';
      const catatanJanjiBayar = cleanUtf8Str(payload.Catatan_Janji_Bayar || '', 200);
      const loc = resolvePelangganLocationFields(payload);
      const createdStatus: ServiceStatus = ['Aktif', 'Isolir', 'Nonaktif'].includes(String(payload.Status_Layanan))
        ? (payload.Status_Layanan as ServiceStatus)
        : 'Aktif';
      const newDocData: Record<string, unknown> = {
        idPelanggan: id,
        nama: cleanUtf8Str(payload.Nama, 120) || 'Pelanggan',
        alamat: cleanUtf8Str(payload.Alamat, 300),
        noWa: normalizeWaNumber(String(payload.No_WA || '')).slice(0, 24),
        paketInternet: cleanUtf8Str(payload.Paket_Internet || 'Home 20 Mbps', 100) || 'Home 20 Mbps',
        hargaLangganan: Math.max(0, Number(payload.Harga_Langganan) || 0),
        tanggalJatuhTempo: Math.min(28, Math.max(1, Math.round(Number(payload.Tanggal_Jatuh_Tempo) || 10))),
        ...(tanggalPemasangan ? { tanggalPemasangan } : {}),
        statusLayanan: createdStatus,
        janjiBayar,
        catatanJanjiBayar,
        mapsUrl: loc.mapsUrl,
        lat: loc.lat,
        lng: loc.lng,
        ownerUid,
        allowedEmails,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(ref, newDocData);
      if (createdStatus === 'Aktif') {
        markManualActiveOverride(ownerUid, id);
      }
    }
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('Format tanggal janji bayar') ||
        err.message.includes('Format tanggal pemasangan'))
    ) {
      throw err;
    }
    handleFirestoreError(err, isEdit ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function updatePelangganJanjiBayar(
  ownerUid: string,
  pelangganId: string,
  janjiBayar: string,
  catatanJanjiBayar: string,
  currentStatus?: ServiceStatus
): Promise<void> {
  const cleanDate = cleanJanjiDate(janjiBayar);
  const cleanNote = cleanDate ? cleanStr(catatanJanjiBayar, 200) : '';
  const todayStr = getTodayDate();
  const isActiveJanji = Boolean(cleanDate && cleanDate >= todayStr);
  const path = `workspaces/${ownerUid}/pelanggan/${pelangganId}`;
  try {
    const updates: Record<string, unknown> = {
      janjiBayar: cleanDate,
      catatanJanjiBayar: cleanNote,
      updatedAt: serverTimestamp(),
    };
    if (isActiveJanji && currentStatus === 'Isolir') {
      updates.statusLayanan = 'Aktif';
    }
    if (auth.currentUser?.uid === ownerUid) {
      updates.allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
    }
    await updateDoc(doc(db, 'workspaces', ownerUid, 'pelanggan', pelangganId), updates);
    if (isActiveJanji) {
      clearManualIsolirOverride(ownerUid, pelangganId);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deletePelangganDoc(ownerUid: string, id: string): Promise<void> {
  const path = `workspaces/${ownerUid}/pelanggan/${id}`;
  try {
    await deleteDoc(doc(db, 'workspaces', ownerUid, 'pelanggan', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export interface PublicInvoiceSyncPeriod {
  startDate?: string;
  endDate?: string;
  months?: string[];
  totalNominal?: number;
  unitHarga?: number;
}

export async function syncPublicInvoiceSnapshot(
  ownerUid: string,
  pelanggan: Pelanggan,
  bulan: string,
  pembayaran: Pembayaran | null,
  settings: Partial<SettingsMap>,
  billingPeriod?: PublicInvoiceSyncPeriod
): Promise<void> {
  const legacyId = cleanId(`${ownerUid}_${pelanggan.ID_Pelanggan}_${bulan}`, 128);
  const shortId = buildShortInvoiceCode(ownerUid, pelanggan.ID_Pelanggan, bulan);
  const path = `publicInvoices/${shortId}`;

  const validMonths = Array.from(
    new Set((billingPeriod?.months || []).filter((m) => /^\d{4}-\d{2}$/.test(m)))
  ).sort();
  const monthsList = validMonths.length > 0 ? validMonths : [bulan];
  const rawSDate = billingPeriod?.startDate || getMonthStartDate(monthsList[0]);
  const rawEDate = billingPeriod?.endDate || getMonthEndDate(monthsList[monthsList.length - 1]);
  const clampedDates = clampDateRangeToMonths(rawSDate, rawEDate, monthsList);

  const hasRangeOverride =
    !pembayaran &&
    Boolean(
      billingPeriod &&
        (monthsList.length > 1 ||
          clampedDates.startDate !== getMonthStartDate(bulan) ||
          clampedDates.endDate !== getMonthEndDate(bulan))
    );

  const hasMultiPaidOverride = Boolean(pembayaran && monthsList.length > 1);

  const unitHarga = Math.max(
    0,
    Math.round(billingPeriod?.unitHarga ?? pelanggan.Harga_Langganan) || 0
  );
  const effectiveNominal =
    hasMultiPaidOverride && billingPeriod?.totalNominal !== undefined
      ? Math.max(0, Number(billingPeriod.totalNominal) || 0)
      : pembayaran
      ? Number(pembayaran.Nominal_Bayar) || 0
      : billingPeriod?.totalNominal !== undefined
      ? Math.max(0, Number(billingPeriod.totalNominal) || 0)
      : Math.max(0, Number(pelanggan.Harga_Langganan) || 0);

  let encodedRangeTx = cleanStr(pembayaran?.ID_Transaksi || '', 64);
  let encodedUnitPay = cleanStr(pembayaran?.Tanggal_Bayar || '', 16);
  let encodedMonths = cleanStr(pembayaran?.Metode_Bayar || '', 32);

  if (hasRangeOverride) {
    encodedRangeTx = `RNG:${clampedDates.startDate}..${clampedDates.endDate}`.slice(0, 64);
    encodedUnitPay = `UNIT:${unitHarga}`.slice(0, 16);
    const joined = monthsList.join(',');
    encodedMonths =
      joined.length <= 32
        ? joined
        : `${monthsList[0]}..${monthsList[monthsList.length - 1]}#${monthsList.length}`.slice(0, 32);
  } else if (hasMultiPaidOverride && pembayaran) {
    const baseTx = cleanStr(pembayaran.ID_Transaksi, 28);
    let contiguous = true;
    for (let i = 1; i < monthsList.length; i++) {
      if (addMonthsToYm(monthsList[i - 1], 1) !== monthsList[i]) {
        contiguous = false;
        break;
      }
    }
    const listTag = `L:${monthsList.join(',')}`;
    const compactTag = `M:${monthsList[0]}#${monthsList.length}`;
    const unitTag = `@${unitHarga}`;
    const chosenTag =
      !contiguous && `${baseTx}|${listTag}${unitTag}`.length <= 64 ? listTag : compactTag;
    const candidate = `${baseTx}|${chosenTag}${unitTag}`;
    encodedRangeTx =
      candidate.length <= 64 ? candidate : `${baseTx}|${compactTag}`.slice(0, 64);
  }

  const basePayload = {
    ownerUid,
    idPelanggan: cleanId(pelanggan.ID_Pelanggan, 64),
    namaPelanggan: cleanStr(pelanggan.Nama, 120),
    paketInternet: cleanStr(pelanggan.Paket_Internet, 100),
    tanggalJatuhTempo: Math.min(28, Math.max(1, Math.round(pelanggan.Tanggal_Jatuh_Tempo || 10))),
    statusLayanan: pelanggan.Status_Layanan,
    bulan,
    nominal: effectiveNominal,
    statusBayar: pembayaran ? 'LUNAS' : 'BELUM BAYAR',
    idTransaksi: encodedRangeTx,
    tanggalBayar: encodedUnitPay,
    metodeBayar: encodedMonths,
    ispNama: cleanStr(settings.NAMA_ISP || 'NetBill Pro ISP', 120),
    ispAlamat: cleanStr(settings.ALAMAT_ISP || '', 300),
    ispKontak: cleanStr(settings.KONTAK_ISP || '', 32),
    infoRekening: cleanStr(settings.INFO_REKENING || '', 500),
    daftarBank: cleanStr(settings.DAFTAR_BANK || '[]', 8000),
    qrisImage:
      settings.QRIS_DISPLAY_ENABLED === 'false'
        ? ''
        : String(settings.QRIS_IMAGE || '').slice(0, 350000),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'publicInvoices', shortId), {
      invoiceId: shortId,
      ...basePayload,
    });
    if (legacyId && legacyId !== shortId) {
      batch.set(doc(db, 'publicInvoices', legacyId), {
        invoiceId: legacyId,
        ...basePayload,
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createMultiMonthPembayaranDoc(
  ownerUid: string,
  pelanggan: Pelanggan,
  allPayments: Pembayaran[],
  settings: Partial<SettingsMap>,
  petugasName: string,
  input: {
    Months: string[];
    Tanggal_Bayar: string;
    Nominal_Per_Bulan: number;
    Metode_Bayar: Pembayaran['Metode_Bayar'];
    Bank_Tujuan: string;
    Catatan: string;
  }
): Promise<{
  transactions: Pembayaran[];
  statusAutoRecovered: boolean;
  janjiCleared: boolean;
  totalNominal: number;
}> {
  const uniqueMonths = Array.from(new Set(input.Months.map((m) => m.trim().slice(0, 7))));
  if (uniqueMonths.length < 1 || uniqueMonths.length > 12) {
    throw new Error('Jumlah bulan pembayaran harus antara 1 sampai 12 bulan.');
  }
  for (const m of uniqueMonths) {
    if (!/^\d{4}-\d{2}$/.test(m)) {
      throw new Error(`Format bulan tagihan tidak valid: ${m}`);
    }
  }

  const paidConflicts = uniqueMonths
    .map((m) => ({
      bulan: m,
      dup: allPayments.find((p) => p.ID_Pelanggan === pelanggan.ID_Pelanggan && p.Bulan_Tagihan === m),
    }))
    .filter((item): item is { bulan: string; dup: Pembayaran } => Boolean(item.dup));

  if (paidConflicts.length > 0) {
    const conflictLabels = paidConflicts.map((c) => `${c.bulan} (${c.dup.ID_Transaksi})`).join(', ');
    throw new Error(
      `Pembayaran ganda dicegah! ${pelanggan.Nama} sudah lunas untuk periode: ${conflictLabels}.`
    );
  }

  const cleanDate = input.Tanggal_Bayar.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Format tanggal bayar tidak valid.');
  }

  const compactDate = cleanDate.replace(/-/g, '');
  const dayPrefix = `TRX-${compactDate}-`;
  let maxSeq = 0;
  for (const p of allPayments) {
    if (p.ID_Transaksi.startsWith(dayPrefix)) {
      const m = p.ID_Transaksi.match(/(\d+)$/);
      if (m) maxSeq = Math.max(maxSeq, parseInt(m[1], 10));
    }
  }

  const bankTujuan = input.Metode_Bayar === 'Transfer Bank' ? cleanStr(input.Bank_Tujuan, 120) : '';
  const nominalPerBulan = Math.max(0, Number(input.Nominal_Per_Bulan) || 0);
  const baseCatatan = cleanStr(input.Catatan, 260);
  const petugasClean = cleanStr(petugasName, 120) || 'Petugas';

  const isIsolir = pelanggan.Status_Layanan === 'Isolir';
  const hasJanji = Boolean(pelanggan.Janji_Bayar || pelanggan.Catatan_Janji_Bayar);
  const transactions: Pembayaran[] = [];
  const path = `workspaces/${ownerUid}/pembayaran`;

  try {
    const allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
    const batch = writeBatch(db);

    uniqueMonths.forEach((bulanTagihan, idx) => {
      const trxId = `${dayPrefix}${String(maxSeq + idx + 1).padStart(3, '0')}`;
      const catatan =
        uniqueMonths.length > 1
          ? cleanStr(
              `${baseCatatan || 'Pembayaran multi-bulan'} (${idx + 1}/${uniqueMonths.length} bln)`,
              300
            )
          : baseCatatan;

      batch.set(doc(db, 'workspaces', ownerUid, 'pembayaran', trxId), {
        idTransaksi: trxId,
        tanggalBayar: cleanDate,
        bulanTagihan,
        idPelanggan: pelanggan.ID_Pelanggan,
        namaPelanggan: cleanStr(pelanggan.Nama, 120),
        nominalBayar: nominalPerBulan,
        metodeBayar: input.Metode_Bayar,
        bankTujuan,
        petugasPenerima: petugasClean,
        catatan,
        ownerUid,
        allowedEmails,
        createdAt: serverTimestamp(),
      });

      transactions.push({
        ID_Transaksi: trxId,
        Tanggal_Bayar: cleanDate,
        Bulan_Tagihan: bulanTagihan,
        ID_Pelanggan: pelanggan.ID_Pelanggan,
        Nama_Pelanggan: pelanggan.Nama,
        Nominal_Bayar: nominalPerBulan,
        Metode_Bayar: input.Metode_Bayar,
        Bank_Tujuan: bankTujuan,
        Petugas_Penerima: petugasClean,
        Catatan: catatan,
      });
    });

    if (isIsolir || hasJanji) {
      const custUpdates: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (isIsolir) custUpdates.statusLayanan = 'Aktif';
      if (hasJanji) {
        custUpdates.janjiBayar = '';
        custUpdates.catatanJanjiBayar = '';
      }
      if (auth.currentUser?.uid === ownerUid) {
        custUpdates.allowedEmails = allowedEmails;
      }
      batch.update(doc(db, 'workspaces', ownerUid, 'pelanggan', pelanggan.ID_Pelanggan), custUpdates);
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }

  const updatedCustomer: Pelanggan = {
    ...pelanggan,
    Status_Layanan: isIsolir ? 'Aktif' : pelanggan.Status_Layanan,
    Janji_Bayar: hasJanji ? '' : pelanggan.Janji_Bayar,
    Catatan_Janji_Bayar: hasJanji ? '' : pelanggan.Catatan_Janji_Bayar,
  };

  const sortedTransactions = [...transactions].sort((a, b) =>
    a.Bulan_Tagihan.localeCompare(b.Bulan_Tagihan)
  );
  const coveredMonths = sortedTransactions.map((t) => t.Bulan_Tagihan);
  const totalPaidNominal = nominalPerBulan * sortedTransactions.length;

  await Promise.all(
    sortedTransactions.map((trx) =>
      syncPublicInvoiceSnapshot(
        ownerUid,
        updatedCustomer,
        trx.Bulan_Tagihan,
        trx,
        settings,
        sortedTransactions.length > 1
          ? {
              months: coveredMonths,
              totalNominal: totalPaidNominal,
              unitHarga: nominalPerBulan,
            }
          : undefined
      ).catch(() => {})
    )
  );

  return {
    transactions,
    statusAutoRecovered: isIsolir,
    janjiCleared: hasJanji,
    totalNominal: nominalPerBulan * transactions.length,
  };
}

export async function createPembayaranDoc(
  ownerUid: string,
  pelanggan: Pelanggan,
  allPayments: Pembayaran[],
  settings: Partial<SettingsMap>,
  petugasName: string,
  input: {
    Bulan_Tagihan: string;
    Tanggal_Bayar: string;
    Nominal_Bayar: number;
    Metode_Bayar: Pembayaran['Metode_Bayar'];
    Bank_Tujuan: string;
    Catatan: string;
  }
): Promise<{ transaksi: Pembayaran; statusAutoRecovered: boolean }> {
  const res = await createMultiMonthPembayaranDoc(
    ownerUid,
    pelanggan,
    allPayments,
    settings,
    petugasName,
    {
      Months: [input.Bulan_Tagihan],
      Tanggal_Bayar: input.Tanggal_Bayar,
      Nominal_Per_Bulan: input.Nominal_Bayar,
      Metode_Bayar: input.Metode_Bayar,
      Bank_Tujuan: input.Bank_Tujuan,
      Catatan: input.Catatan,
    }
  );
  return {
    transaksi: res.transactions[0],
    statusAutoRecovered: res.statusAutoRecovered,
  };
}

export async function deletePembayaranDoc(ownerUid: string, trxId: string): Promise<void> {
  const path = `workspaces/${ownerUid}/pembayaran/${trxId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', ownerUid, 'pembayaran', trxId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function createPengeluaranDoc(
  ownerUid: string,
  allExpenses: Pengeluaran[],
  input: Omit<Pengeluaran, 'ID_Pengeluaran'>
): Promise<void> {
  let maxNum = 0;
  for (const e of allExpenses) {
    const m = e.ID_Pengeluaran.match(/(\d+)$/);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  }
  const newId = `EXP-${String(maxNum + 1).padStart(3, '0')}`;
  const path = `workspaces/${ownerUid}/pengeluaran/${newId}`;
  try {
    const allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
    await setDoc(doc(db, 'workspaces', ownerUid, 'pengeluaran', newId), {
      idPengeluaran: newId,
      tanggal: input.Tanggal.slice(0, 10),
      kategori: cleanStr(input.Kategori, 100),
      keterangan: cleanStr(input.Keterangan, 300),
      nominal: Math.max(0, Number(input.Nominal) || 0),
      ownerUid,
      allowedEmails,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deletePengeluaranDoc(ownerUid: string, id: string): Promise<void> {
  const path = `workspaces/${ownerUid}/pengeluaran/${id}`;
  try {
    await deleteDoc(doc(db, 'workspaces', ownerUid, 'pengeluaran', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function createPemasukanDoc(
  ownerUid: string,
  allIncomes: Pemasukan[],
  input: Omit<Pemasukan, 'ID_Pemasukan'>
): Promise<void> {
  let maxNum = 0;
  for (const item of allIncomes) {
    const m = item.ID_Pemasukan.match(/(\d+)$/);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  }
  const newId = `IN-${String(maxNum + 1).padStart(3, '0')}`;
  const path = `workspaces/${ownerUid}/pemasukan/${newId}`;
  try {
    const allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
    const metodeBayar: PaymentMethod = ['Tunai', 'Transfer Bank', 'QRIS'].includes(String(input.Metode_Bayar))
      ? input.Metode_Bayar
      : 'Tunai';
    await setDoc(doc(db, 'workspaces', ownerUid, 'pemasukan', newId), {
      idPemasukan: newId,
      tanggal: input.Tanggal.slice(0, 10),
      kategori: cleanUtf8Str(input.Kategori, 100) || 'Pemasukan Lainnya',
      keterangan: cleanUtf8Str(input.Keterangan, 300) || '-',
      metodeBayar,
      nominal: Math.max(0, Number(input.Nominal) || 0),
      ownerUid,
      allowedEmails,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deletePemasukanDoc(ownerUid: string, id: string): Promise<void> {
  const path = `workspaces/${ownerUid}/pemasukan/${id}`;
  try {
    await deleteDoc(doc(db, 'workspaces', ownerUid, 'pemasukan', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function updatePengaturanDocs(
  ownerUid: string,
  updates: Record<string, string>
): Promise<void> {
  const path = `workspaces/${ownerUid}/pengaturan`;
  try {
    const allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
    const batch = writeBatch(db);
    for (const [rawKey, rawVal] of Object.entries(updates)) {
      const key = rawKey.toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 64);
      if (!key) continue;
      batch.set(doc(db, 'workspaces', ownerUid, 'pengaturan', key), {
        key,
        value: String(rawVal ?? '').slice(0, 350000),
        ownerUid,
        allowedEmails,
        updatedAt: serverTimestamp(),
      });
    }
    if (updates.NAMA_ISP && auth.currentUser?.uid === ownerUid) {
      batch.update(doc(db, 'workspaces', ownerUid), {
        namaIsp: cleanStr(updates.NAMA_ISP, 120) || 'NetBill Pro',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createStaffUserDoc(
  ownerUid: string,
  existingStaff: UserAccount[],
  input: { Username: string; Password: string; Nama_Lengkap: string; Role: UserRole }
): Promise<void> {
  const cleanUser = cleanStr(input.Username, 64).toLowerCase().replace(/[^a-z0-9_\-]/g, '');
  if (cleanUser.length < 3 || input.Password.length < 6) {
    throw new Error('Username minimal 3 karakter dan Password minimal 6 karakter.');
  }
  if (existingStaff.some((u) => u.Username.toLowerCase() === cleanUser)) {
    throw new Error('Username sudah digunakan.');
  }
  let maxNum = 0;
  for (const u of existingStaff) {
    const m = u.ID_User.match(/(\d+)$/);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  }
  const newId = `USR-${String(maxNum + 1).padStart(3, '0')}`;
  const pwHash = await hashStaffPassword(input.Password);
  const pwCipher = await encryptStaffPassword(ownerUid, input.Password);
  const path = `workspaces/${ownerUid}/staff/${newId}`;

  try {
    const allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
    await setDoc(doc(db, 'workspaces', ownerUid, 'staff', newId), {
      idUser: newId,
      username: cleanUser,
      passwordHash: pwHash,
      passwordCipher: pwCipher,
      namaLengkap: cleanStr(input.Nama_Lengkap || cleanUser, 120),
      role: input.Role,
      status: 'Aktif',
      ownerUid,
      allowedEmails,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateStaffPasswordDoc(
  ownerUid: string,
  user: UserAccount,
  newPassword: string
): Promise<void> {
  if (newPassword.length < 6 || newPassword.length > 128) {
    throw new Error('Kata sandi baru minimal 6 karakter dan maksimal 128 karakter.');
  }
  const pwHash = await hashStaffPassword(newPassword);
  const pwCipher = await encryptStaffPassword(ownerUid, newPassword);
  const path = `workspaces/${ownerUid}/staff/${user.ID_User}`;
  try {
    await updateDoc(doc(db, 'workspaces', ownerUid, 'staff', user.ID_User), {
      passwordHash: pwHash,
      passwordCipher: pwCipher,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function provisionMissingStaffPasswordsDoc(
  ownerUid: string,
  missingUsers: UserAccount[]
): Promise<Array<{ idUser: string; username: string; password: string }>> {
  if (missingUsers.length === 0) return [];
  const path = `workspaces/${ownerUid}/staff`;
  const assigned: Array<{ idUser: string; username: string; password: string }> = [];
  try {
    const batch = writeBatch(db);
    for (const u of missingUsers) {
      const pw = getDefaultPasswordForStaff(u.Role, u.Username);
      const [pwHash, pwCipher] = await Promise.all([
        hashStaffPassword(pw),
        encryptStaffPassword(ownerUid, pw),
      ]);
      batch.update(doc(db, 'workspaces', ownerUid, 'staff', u.ID_User), {
        passwordHash: pwHash,
        passwordCipher: pwCipher,
        updatedAt: serverTimestamp(),
      });
      assigned.push({ idUser: u.ID_User, username: u.Username, password: pw });
    }
    await batch.commit();
    return assigned;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function toggleStaffStatusDoc(
  ownerUid: string,
  user: UserAccount
): Promise<void> {
  const nextStatus: UserStatus = user.Status === 'Aktif' ? 'Nonaktif' : 'Aktif';
  const path = `workspaces/${ownerUid}/staff/${user.ID_User}`;
  try {
    await updateDoc(doc(db, 'workspaces', ownerUid, 'staff', user.ID_User), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateStaffNameDoc(
  ownerUid: string,
  user: UserAccount,
  newName: string
): Promise<string> {
  const cleanName = cleanStr(newName, 120);
  if (cleanName.length < 1) {
    throw new Error('Nama lengkap tidak boleh kosong.');
  }
  if (cleanName === user.Nama_Lengkap) {
    return cleanName;
  }
  const path = `workspaces/${ownerUid}/staff/${user.ID_User}`;
  try {
    await updateDoc(doc(db, 'workspaces', ownerUid, 'staff', user.ID_User), {
      namaLengkap: cleanName,
      updatedAt: serverTimestamp(),
    });
    return cleanName;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteStaffDoc(ownerUid: string, idUser: string): Promise<void> {
  const path = `workspaces/${ownerUid}/staff/${idUser}`;
  try {
    await deleteDoc(doc(db, 'workspaces', ownerUid, 'staff', idUser));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

function clampLat(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(-90, Math.min(90, val));
}

function clampLng(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(-180, Math.min(180, val));
}

export async function createAbsensiMasukDoc(
  ownerUid: string,
  input: {
    Tanggal: string;
    ID_User: string;
    Nama_Karyawan: string;
    Role: UserRole;
    Status_Kehadiran: AttendanceStatus;
    Jam_Masuk: string;
    Foto_Masuk: string;
    Lat_Masuk: number;
    Lng_Masuk: number;
    Jarak_Masuk_Meter: number;
    Lokasi_Mode_Masuk: AttendanceLocationMode;
    Terlambat_Menit: number;
    Catatan: string;
  }
): Promise<AbsensiRecord> {
  const tanggal = cleanStr(input.Tanggal, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
    throw new Error('Format tanggal absensi harus YYYY-MM-DD.');
  }
  const idUser = cleanId(input.ID_User, 64);
  if (!idUser) {
    throw new Error('ID karyawan tidak valid.');
  }
  const idAbsensi = cleanId(`${tanggal}_${idUser}`, 80);
  const path = `workspaces/${ownerUid}/absensi/${idAbsensi}`;
  const ref = doc(db, 'workspaces', ownerUid, 'absensi', idAbsensi);

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (existingSnap.exists()) {
    throw new Error('Anda sudah melakukan absensi masuk hari ini.');
  }

  try {
    const allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
    const jamMasukClean = /^\d{2}:\d{2}$/.test(input.Jam_Masuk) ? input.Jam_Masuk : '';
    const statusValid: AttendanceStatus = ['Hadir', 'Terlambat', 'Izin', 'Sakit', 'Tugas Luar'].includes(
      input.Status_Kehadiran
    )
      ? input.Status_Kehadiran
      : 'Hadir';
    const roleValid: UserRole = ['Admin', 'Kasir', 'Teknisi'].includes(input.Role)
      ? input.Role
      : 'Kasir';
    const modeValid: AttendanceLocationMode = input.Lokasi_Mode_Masuk === 'wajib' ? 'wajib' : 'bebas';
    const latMasuk = clampLat(Number(input.Lat_Masuk) || 0);
    const lngMasuk = clampLng(Number(input.Lng_Masuk) || 0);
    const rawJarak = Number(input.Jarak_Masuk_Meter);
    const jarakMasukMeter = Number.isFinite(rawJarak) ? Math.max(0, Math.round(rawJarak)) : 0;
    const rawTerlambat = Number(input.Terlambat_Menit);
    const terlambatMenit = Number.isFinite(rawTerlambat) ? Math.max(0, Math.trunc(Math.round(rawTerlambat))) : 0;
    const fotoMasuk = String(input.Foto_Masuk || '').slice(0, 300000);
    const namaKaryawan = cleanUtf8Str(input.Nama_Karyawan || idUser, 120) || 'Karyawan';
    const catatan = cleanUtf8Str(input.Catatan, 300);

    await setDoc(ref, {
      idAbsensi,
      tanggal,
      idUser,
      namaKaryawan,
      role: roleValid,
      statusKehadiran: statusValid,
      jamMasuk: jamMasukClean,
      fotoMasuk,
      latMasuk,
      lngMasuk,
      jarakMasukMeter,
      lokasiModeMasuk: modeValid,
      terlambatMenit,
      jamPulang: '',
      fotoPulang: '',
      latPulang: 0,
      lngPulang: 0,
      jarakPulangMeter: 0,
      catatan,
      ownerUid,
      allowedEmails,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return {
      ID_Absensi: idAbsensi,
      Tanggal: tanggal,
      ID_User: idUser,
      Nama_Karyawan: namaKaryawan,
      Role: roleValid,
      Status_Kehadiran: statusValid,
      Jam_Masuk: jamMasukClean,
      Foto_Masuk: fotoMasuk,
      Lat_Masuk: latMasuk,
      Lng_Masuk: lngMasuk,
      Jarak_Masuk_Meter: jarakMasukMeter,
      Lokasi_Mode_Masuk: modeValid,
      Terlambat_Menit: terlambatMenit,
      Jam_Pulang: '',
      Foto_Pulang: '',
      Lat_Pulang: 0,
      Lng_Pulang: 0,
      Jarak_Pulang_Meter: 0,
      Catatan: catatan,
    };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('sudah melakukan absensi') ||
        err.message.includes('Format tanggal') ||
        err.message.includes('ID karyawan'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateAbsensiPulangDoc(
  ownerUid: string,
  idAbsensi: string,
  input: {
    Jam_Pulang: string;
    Foto_Pulang: string;
    Lat_Pulang: number;
    Lng_Pulang: number;
    Jarak_Pulang_Meter: number;
    Catatan?: string;
  }
): Promise<void> {
  const cleanAbsensiId = cleanId(idAbsensi, 80);
  const jamPulang = cleanStr(input.Jam_Pulang, 8);
  if (!/^\d{2}:\d{2}$/.test(jamPulang)) {
    throw new Error('Format jam pulang harus HH:mm.');
  }
  const path = `workspaces/${ownerUid}/absensi/${cleanAbsensiId}`;
  try {
    const rawJarak = Number(input.Jarak_Pulang_Meter);
    await updateDoc(doc(db, 'workspaces', ownerUid, 'absensi', cleanAbsensiId), {
      jamPulang,
      fotoPulang: String(input.Foto_Pulang || '').slice(0, 300000),
      latPulang: clampLat(Number(input.Lat_Pulang) || 0),
      lngPulang: clampLng(Number(input.Lng_Pulang) || 0),
      jarakPulangMeter: Number.isFinite(rawJarak) ? Math.max(0, Math.round(rawJarak)) : 0,
      catatan: cleanUtf8Str(input.Catatan ?? '', 300),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateAbsensiStatusDoc(
  ownerUid: string,
  idAbsensi: string,
  statusKehadiran: AttendanceStatus,
  catatan: string
): Promise<void> {
  const cleanAbsensiId = cleanId(idAbsensi, 80);
  const path = `workspaces/${ownerUid}/absensi/${cleanAbsensiId}`;
  try {
    await updateDoc(doc(db, 'workspaces', ownerUid, 'absensi', cleanAbsensiId), {
      statusKehadiran,
      catatan: cleanUtf8Str(catatan, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteAbsensiDoc(ownerUid: string, idAbsensi: string): Promise<void> {
  const cleanAbsensiId = cleanId(idAbsensi, 80);
  const path = `workspaces/${ownerUid}/absensi/${cleanAbsensiId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', ownerUid, 'absensi', cleanAbsensiId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function parseBebasLokasiUserIds(rawSetting: string | undefined): string[] {
  if (!rawSetting) return [];
  try {
    const parsed = JSON.parse(rawSetting);
    return Array.isArray(parsed) ? parsed.map((id) => String(id).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function findAutoOffAbsensiTargets(
  absensiList: AbsensiRecord[],
  todayStr = getTodayDate(),
  nowHHMM?: string
): AbsensiRecord[] {
  const resolvedHHMM =
    nowHHMM && /^\d{2}:\d{2}$/.test(nowHHMM)
      ? nowHHMM
      : `${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`;

  return absensiList.filter((rec) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rec.Tanggal)) return false;
    if (!rec.Jam_Masuk || rec.Jam_Pulang) return false;
    if (rec.Status_Kehadiran === 'Izin' || rec.Status_Kehadiran === 'Sakit') return false;
    if (rec.Tanggal < todayStr) return true;
    return rec.Tanggal === todayStr && resolvedHHMM >= '23:59';
  });
}

export async function autoCloseAbsensiAt2359(
  ownerUid: string,
  targets: AbsensiRecord[]
): Promise<string[]> {
  if (!ownerUid || targets.length === 0) return [];
  const closedIds: string[] = [];

  for (let i = 0; i < targets.length; i += 350) {
    const chunk = targets.slice(i, i + 350);
    const batch = writeBatch(db);
    for (const rec of chunk) {
      const cleanAbsensiId = cleanId(rec.ID_Absensi, 80);
      const existingNote = cleanUtf8Str(rec.Catatan || '', 240);
      const autoNote = 'Off otomatis sistem (23:59)';
      const combinedNote = existingNote
        ? existingNote.includes(autoNote)
          ? existingNote
          : cleanUtf8Str(`${existingNote} | ${autoNote}`, 300)
        : autoNote;
      batch.update(doc(db, 'workspaces', ownerUid, 'absensi', cleanAbsensiId), {
        jamPulang: '23:59',
        fotoPulang: '',
        latPulang: 0,
        lngPulang: 0,
        jarakPulangMeter: 0,
        catatan: combinedNote,
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
      for (const rec of chunk) closedIds.push(rec.ID_Absensi);
    } catch (err) {
      console.warn('[AutoOff2359] Gagal memperbarui batch absensi otomatis:', (err as Error).message);
      break;
    }
  }

  return closedIds;
}

export interface PayrollAttendanceEvaluation {
  record: AbsensiRecord;
  eligible: boolean;
  alreadyPaid: boolean;
  reason: string;
}

export function evaluateAbsensiPayrollEligibility(params: {
  absensiList: AbsensiRecord[];
  gajiList: GajiSlip[];
  settings: Partial<SettingsMap>;
  idUser: string;
  periodeMulai: string;
  periodeSelesai: string;
}): PayrollAttendanceEvaluation[] {
  const { absensiList, gajiList, settings, idUser, periodeMulai, periodeSelesai } = params;
  if (!idUser || !periodeMulai || !periodeSelesai) return [];

  const paidDates = new Set<string>();
  for (const slip of gajiList) {
    if (slip.ID_User !== idUser) continue;
    for (const tgl of slip.Tanggal_Absensi || []) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(tgl)) paidDates.add(tgl);
    }
  }

  const locationMode = settings.ABSENSI_LOKASI_MODE === 'wajib' ? 'wajib' : 'bebas';
  const radiusMeter = Math.max(10, Number(settings.ABSENSI_RADIUS_METER) || 100);
  const exemptUsers = new Set(parseBebasLokasiUserIds(settings.ABSENSI_BEBAS_LOKASI_USERS));

  const userRows = absensiList
    .filter(
      (r) =>
        r.ID_User === idUser &&
        r.Tanggal >= periodeMulai &&
        r.Tanggal <= periodeSelesai
    )
    .sort((a, b) => a.Tanggal.localeCompare(b.Tanggal));

  return userRows.map((rec) => {
    const alreadyPaid = paidDates.has(rec.Tanggal);
    if (alreadyPaid) {
      return {
        record: rec,
        eligible: false,
        alreadyPaid: true,
        reason: 'Sudah masuk slip gaji sebelumnya',
      };
    }

    if (rec.Status_Kehadiran === 'Izin' || rec.Status_Kehadiran === 'Sakit') {
      return {
        record: rec,
        eligible: false,
        alreadyPaid: false,
        reason: `Status ${rec.Status_Kehadiran} (tidak dihitung kerja harian)`,
      };
    }

    if (!rec.Jam_Masuk) {
      return {
        record: rec,
        eligible: false,
        alreadyPaid: false,
        reason: 'Belum ada jam absen masuk',
      };
    }

    if (locationMode === 'wajib') {
      const isUserExempt = exemptUsers.has(idUser);
      const isTugasLuar = rec.Status_Kehadiran === 'Tugas Luar';
      const hasValidCoords = isValidCoordPair(rec.Lat_Masuk, rec.Lng_Masuk);
      const withinRadius = rec.Lokasi_Mode_Masuk === 'wajib' && hasValidCoords && rec.Jarak_Masuk_Meter <= radiusMeter;

      if (!withinRadius && !isUserExempt && !isTugasLuar) {
        return {
          record: rec,
          eligible: false,
          alreadyPaid: false,
          reason:
            rec.Lokasi_Mode_Masuk !== 'wajib'
              ? 'Absen dilakukan dengan mode bebas lokasi saat kantor wajib lokasi'
              : `Jarak lokasi masuk (${rec.Jarak_Masuk_Meter}m) melebihi radius ${radiusMeter}m`,
        };
      }

      if (isUserExempt || isTugasLuar) {
        return {
          record: rec,
          eligible: true,
          alreadyPaid: false,
          reason: isTugasLuar
            ? 'Tugas Luar dengan absen masuk sah'
            : 'Karyawan pengecualian bebas lokasi dengan absen masuk sah',
        };
      }

      return {
        record: rec,
        eligible: true,
        alreadyPaid: false,
        reason: `Absen masuk & lokasi sesuai (${rec.Jarak_Masuk_Meter}m ≤ ${radiusMeter}m)`,
      };
    }

    return {
      record: rec,
      eligible: true,
      alreadyPaid: false,
      reason: 'Absen masuk sah (mode bebas lokasi)',
    };
  });
}

export async function saveTarifGajiDoc(
  ownerUid: string,
  input: {
    ID_User: string;
    Nama_Karyawan: string;
    Tarif_Harian: number;
    No_WA: string;
    Catatan: string;
    Updated_By: string;
  }
): Promise<void> {
  const idUser = cleanId(input.ID_User, 64);
  if (!idUser) throw new Error('ID karyawan tidak valid.');
  const path = `workspaces/${ownerUid}/tarifGaji/${idUser}`;
  try {
    const allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
    await setDoc(doc(db, 'workspaces', ownerUid, 'tarifGaji', idUser), {
      idUser,
      namaKaryawan: cleanUtf8Str(input.Nama_Karyawan || idUser, 120) || 'Karyawan',
      noWa: normalizeWaNumber(String(input.No_WA || '')).slice(0, 24),
      tarifHarian: Math.max(0, Number(input.Tarif_Harian) || 0),
      catatan: cleanUtf8Str(input.Catatan || '', 200),
      updatedBy: cleanUtf8Str(input.Updated_By || 'Admin', 120) || 'Admin',
      ownerUid,
      allowedEmails,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncPublicGajiSlipSnapshot(
  ownerUid: string,
  slip: GajiSlip,
  settings: Partial<SettingsMap>
): Promise<string> {
  const shortSlipId = buildShortGajiCode(ownerUid, slip.ID_Slip);
  const path = `publicGajiSlips/${shortSlipId}`;
  try {
    await setDoc(doc(db, 'publicGajiSlips', shortSlipId), {
      slipId: shortSlipId,
      ownerUid,
      idSlip: cleanId(slip.ID_Slip, 64),
      tanggalBayar: cleanStr(slip.Tanggal_Bayar, 10),
      periodeMulai: cleanStr(slip.Periode_Mulai, 10),
      periodeSelesai: cleanStr(slip.Periode_Selesai, 10),
      namaKaryawan: cleanUtf8Str(slip.Nama_Karyawan, 120) || 'Karyawan',
      role: ['Admin', 'Kasir', 'Teknisi'].includes(slip.Role) ? slip.Role : 'Kasir',
      tarifHarian: Math.max(0, Number(slip.Tarif_Harian) || 0),
      jumlahHari: Math.min(31, Math.max(0, Math.trunc(Number(slip.Jumlah_Hari) || 0))),
      daftarTanggal: (slip.Tanggal_Absensi || []).slice(0, 31),
      gajiPokok: Math.max(0, Number(slip.Gaji_Pokok) || 0),
      bonus: Math.max(0, Number(slip.Bonus) || 0),
      keteranganBonus: cleanUtf8Str(slip.Keterangan_Bonus || '', 160),
      potongan: Math.max(0, Number(slip.Potongan) || 0),
      keteranganPotongan: cleanUtf8Str(slip.Keterangan_Potongan || '', 160),
      totalDiterima: Math.max(0, Number(slip.Total_Gaji) || 0),
      metodeBayar: ['Tunai', 'Transfer Bank', 'QRIS'].includes(slip.Metode_Bayar)
        ? slip.Metode_Bayar
        : 'Tunai',
      bankTujuan: cleanUtf8Str(slip.Bank_Tujuan || '', 120),
      catatan: cleanUtf8Str(slip.Catatan || '', 300),
      dibayarOleh: cleanUtf8Str(slip.Dibayar_Oleh || 'Admin', 120) || 'Admin',
      ispNama: cleanUtf8Str(settings.NAMA_ISP || 'NetBill Pro', 120) || 'NetBill Pro',
      ispAlamat: cleanUtf8Str(settings.ALAMAT_ISP || '', 300),
      ispKontak: normalizeWaNumber(String(settings.KONTAK_ISP || '')).slice(0, 32),
      updatedAt: serverTimestamp(),
    });
    return shortSlipId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function getPublicGajiByIdFromFirestore(
  rawSlipId: string
): Promise<PublicGajiSlipData | null> {
  const slipId = cleanId(rawSlipId, 128);
  if (!slipId) return null;
  const path = `publicGajiSlips/${slipId}`;
  try {
    const snap = await getDoc(doc(db, 'publicGajiSlips', slipId));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      slipId: String(d.slipId || snap.id),
      ownerUid: String(d.ownerUid || ''),
      idSlip: String(d.idSlip || ''),
      tanggalBayar: String(d.tanggalBayar || ''),
      periodeMulai: String(d.periodeMulai || ''),
      periodeSelesai: String(d.periodeSelesai || ''),
      namaKaryawan: String(d.namaKaryawan || ''),
      role: (['Admin', 'Kasir', 'Teknisi'].includes(String(d.role)) ? d.role : 'Kasir') as UserRole,
      tarifHarian: Number(d.tarifHarian) || 0,
      jumlahHari: Number(d.jumlahHari) || 0,
      daftarTanggal: Array.isArray(d.daftarTanggal)
        ? d.daftarTanggal.map((x: unknown) => String(x)).filter(Boolean)
        : [],
      gajiPokok: Number(d.gajiPokok) || 0,
      bonus: Number(d.bonus) || 0,
      keteranganBonus: String(d.keteranganBonus || ''),
      potongan: Number(d.potongan) || 0,
      keteranganPotongan: String(d.keteranganPotongan || ''),
      totalDiterima: Number(d.totalDiterima) || 0,
      metodeBayar: (['Tunai', 'Transfer Bank', 'QRIS'].includes(String(d.metodeBayar))
        ? d.metodeBayar
        : 'Tunai') as PaymentMethod,
      bankTujuan: String(d.bankTujuan || ''),
      catatan: String(d.catatan || ''),
      dibayarOleh: String(d.dibayarOleh || ''),
      ispNama: String(d.ispNama || 'NetBill Pro'),
      ispAlamat: String(d.ispAlamat || ''),
      ispKontak: String(d.ispKontak || ''),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function createGajiSlipDoc(
  ownerUid: string,
  allGaji: GajiSlip[],
  allExpenses: Pengeluaran[],
  settings: Partial<SettingsMap>,
  input: {
    Tanggal_Bayar: string;
    Periode_Mulai: string;
    Periode_Selesai: string;
    ID_User: string;
    Nama_Karyawan: string;
    Role: UserRole;
    No_WA: string;
    Tarif_Harian: number;
    Tanggal_Absensi: string[];
    Bonus: number;
    Keterangan_Bonus: string;
    Potongan: number;
    Keterangan_Potongan: string;
    Metode_Bayar: PaymentMethod;
    Bank_Tujuan: string;
    Catatan: string;
    Dibayar_Oleh: string;
    Catat_Ke_Pengeluaran: boolean;
    Kasbon_Ids?: string[];
    Kasbon_Deductions?: Array<{
      ID_Kasbon: string;
      Nominal_Potong: number;
      Nominal_Asli: number;
      Total_Dipotong_Sebelumnya: number;
    }>;
    All_Pemasukan?: Pemasukan[];
  }
): Promise<{ slip: GajiSlip; shortPublicId: string; expenseId: string; kasbonIncomeId: string }> {
  const cleanDate = cleanStr(input.Tanggal_Bayar, 10);
  const periodeMulai = cleanStr(input.Periode_Mulai, 10);
  const periodeSelesai = cleanStr(input.Periode_Selesai, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(periodeMulai) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(periodeSelesai)
  ) {
    throw new Error('Format tanggal pembayaran dan periode gaji harus YYYY-MM-DD.');
  }

  const uniqueDates = Array.from(
    new Set(input.Tanggal_Absensi.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))
  )
    .sort()
    .slice(0, 31);

  const tarifHarian = Math.max(0, Number(input.Tarif_Harian) || 0);
  const jumlahHari = uniqueDates.length;
  const gajiPokok = Math.max(0, tarifHarian * jumlahHari);
  const bonus = Math.max(0, Number(input.Bonus) || 0);
  const potongan = Math.max(0, Number(input.Potongan) || 0);
  const totalGaji = Math.max(0, gajiPokok + bonus - potongan);

  if (jumlahHari === 0 && bonus <= 0) {
    throw new Error('Tidak ada absensi memenuhi syarat atau bonus untuk dibayarkan.');
  }

  const compactDate = cleanDate.replace(/-/g, '');
  const dayPrefix = `SLIP-${compactDate}-`;
  let maxSlipSeq = 0;
  for (const s of allGaji) {
    if (s.ID_Slip.startsWith(dayPrefix)) {
      const m = s.ID_Slip.match(/(\d+)$/);
      if (m) maxSlipSeq = Math.max(maxSlipSeq, parseInt(m[1], 10));
    }
  }
  const idSlip = `${dayPrefix}${String(maxSlipSeq + 1).padStart(3, '0')}`;

  const normalizedKasbonDeductions = (input.Kasbon_Deductions || [])
    .map((d) => {
      const id = cleanId(d.ID_Kasbon, 64);
      const nominalAsli = Math.max(0, Math.round(Number(d.Nominal_Asli) || 0));
      const prevDipotong = Math.max(0, Math.round(Number(d.Total_Dipotong_Sebelumnya) || 0));
      const maxSisa = Math.max(0, nominalAsli - prevDipotong);
      const potong = Math.max(0, Math.min(maxSisa, Math.round(Number(d.Nominal_Potong) || 0)));
      return { id, nominalAsli, prevDipotong, potong };
    })
    .filter((d) => d.id.length >= 5 && d.potong > 0);
  const kasbonTotalDeducted = normalizedKasbonDeductions.reduce((s, d) => s + d.potong, 0);
  const effectiveExpenseNominal = Math.max(0, totalGaji + kasbonTotalDeducted);

  let expenseId = '';
  if (input.Catat_Ke_Pengeluaran && effectiveExpenseNominal > 0) {
    let maxExpSeq = 0;
    for (const e of allExpenses) {
      const m = e.ID_Pengeluaran.match(/(\d+)$/);
      if (m) maxExpSeq = Math.max(maxExpSeq, parseInt(m[1], 10));
    }
    expenseId = `EXP-${String(maxExpSeq + 1).padStart(3, '0')}`;
  }

  let kasbonIncomeId = '';
  if (input.Catat_Ke_Pengeluaran && kasbonTotalDeducted > 0) {
    let maxInSeq = 0;
    for (const inc of input.All_Pemasukan || []) {
      const m = inc.ID_Pemasukan.match(/(\d+)$/);
      if (m) maxInSeq = Math.max(maxInSeq, parseInt(m[1], 10));
    }
    kasbonIncomeId = `IN-${String(maxInSeq + 1).padStart(3, '0')}`;
  }

  const roleValid: UserRole = ['Admin', 'Kasir', 'Teknisi'].includes(input.Role) ? input.Role : 'Kasir';
  const metodeValid: PaymentMethod = ['Tunai', 'Transfer Bank', 'QRIS'].includes(input.Metode_Bayar)
    ? input.Metode_Bayar
    : 'Tunai';
  const bankTujuan = metodeValid === 'Transfer Bank' ? cleanUtf8Str(input.Bank_Tujuan || '', 120) : '';
  const noWa = normalizeWaNumber(String(input.No_WA || '')).slice(0, 24);
  const namaKaryawan = cleanUtf8Str(input.Nama_Karyawan || input.ID_User, 120) || 'Karyawan';
  const ketBonus = cleanUtf8Str(input.Keterangan_Bonus || '', 160);
  const ketPotongan = cleanUtf8Str(input.Keterangan_Potongan || '', 160);
  const catatan = cleanUtf8Str(input.Catatan || '', 300);
  const dibayarOleh = cleanUtf8Str(input.Dibayar_Oleh || 'Admin', 120) || 'Admin';

  const path = `workspaces/${ownerUid}/gaji/${idSlip}`;
  try {
    const allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
    const batch = writeBatch(db);

    batch.set(doc(db, 'workspaces', ownerUid, 'gaji', idSlip), {
      idSlip,
      tanggalBayar: cleanDate,
      periodeMulai,
      periodeSelesai,
      idUser: cleanId(input.ID_User, 64),
      namaKaryawan,
      role: roleValid,
      noWa,
      tarifHarian,
      jumlahHari,
      tanggalAbsensi: uniqueDates,
      gajiPokok,
      bonus,
      keteranganBonus: ketBonus,
      potongan,
      keteranganPotongan: ketPotongan,
      totalDiterima: totalGaji,
      metodeBayar: metodeValid,
      bankTujuan,
      catatan,
      idPengeluaran: expenseId,
      dibayarOleh,
      ownerUid,
      allowedEmails,
      createdAt: serverTimestamp(),
    });

    if (expenseId) {
      batch.set(doc(db, 'workspaces', ownerUid, 'pengeluaran', expenseId), {
        idPengeluaran: expenseId,
        tanggal: cleanDate,
        kategori: 'Gaji & Operasional',
        keterangan: cleanUtf8Str(
          `Gaji ${namaKaryawan} (${jumlahHari} hari · ${periodeMulai} s/d ${periodeSelesai})${
            kasbonTotalDeducted > 0 ? ` · Pot. kasbon Rp ${kasbonTotalDeducted.toLocaleString('id-ID')}` : ''
          } [${idSlip}]`,
          300
        ),
        nominal: effectiveExpenseNominal,
        ownerUid,
        allowedEmails,
        createdAt: serverTimestamp(),
      });
    }

    if (kasbonIncomeId && kasbonTotalDeducted > 0) {
      const ksbSummary = normalizedKasbonDeductions
        .map((d) => `${d.id} (Rp ${d.potong.toLocaleString('id-ID')})`)
        .join(', ');
      batch.set(doc(db, 'workspaces', ownerUid, 'pemasukan', kasbonIncomeId), {
        idPemasukan: kasbonIncomeId,
        tanggal: cleanDate,
        kategori: 'Pengembalian Kasbon',
        keterangan: cleanUtf8Str(
          `Potongan/Cicilan Kasbon ${namaKaryawan}: ${ksbSummary} [${idSlip}]`,
          300
        ),
        metodeBayar: metodeValid,
        nominal: kasbonTotalDeducted,
        ownerUid,
        allowedEmails,
        createdAt: serverTimestamp(),
      });
    }

    if (normalizedKasbonDeductions.length > 0) {
      for (const d of normalizedKasbonDeductions) {
        const nextTotalDipotong = Math.min(d.nominalAsli, d.prevDipotong + d.potong);
        const nextSisa = Math.max(0, d.nominalAsli - nextTotalDipotong);
        const nextStatus: KasbonStatus = nextSisa === 0 ? 'Sudah Dipotong' : 'Dicicil';
        batch.update(doc(db, 'workspaces', ownerUid, 'kasbon', d.id), {
          status: nextStatus,
          sisaNominal: nextSisa,
          totalDipotong: nextTotalDipotong,
          idSlipPotongan: idSlip,
          tanggalPotong: cleanDate,
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      const kasbonIdsToDeduct = Array.from(
        new Set(
          (input.Kasbon_Ids || [])
            .map((id) => cleanId(id, 64))
            .filter((id) => id.length >= 5)
        )
      );
      for (const kasbonId of kasbonIdsToDeduct) {
        batch.update(doc(db, 'workspaces', ownerUid, 'kasbon', kasbonId), {
          status: 'Sudah Dipotong',
          sisaNominal: 0,
          idSlipPotongan: idSlip,
          tanggalPotong: cleanDate,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  const slip: GajiSlip = {
    ID_Slip: idSlip,
    Tanggal_Bayar: cleanDate,
    Periode_Mulai: periodeMulai,
    Periode_Selesai: periodeSelesai,
    ID_User: cleanId(input.ID_User, 64),
    Nama_Karyawan: namaKaryawan,
    Role: roleValid,
    No_WA: noWa,
    Tarif_Harian: tarifHarian,
    Jumlah_Hari: jumlahHari,
    Tanggal_Absensi: uniqueDates,
    Gaji_Pokok: gajiPokok,
    Bonus: bonus,
    Keterangan_Bonus: ketBonus,
    Potongan: potongan,
    Keterangan_Potongan: ketPotongan,
    Total_Gaji: totalGaji,
    Metode_Bayar: metodeValid,
    Bank_Tujuan: bankTujuan,
    Catatan: catatan,
    ID_Pengeluaran: expenseId,
    Dibayar_Oleh: dibayarOleh,
  };

  let shortPublicId = buildShortGajiCode(ownerUid, idSlip);
  try {
    shortPublicId = await syncPublicGajiSlipSnapshot(ownerUid, slip, settings);
  } catch {
    // Slip already created in workspace; public snapshot sync can be retried when viewing/sharing
  }

  return { slip, shortPublicId, expenseId, kasbonIncomeId };
}

export async function createKasbonDoc(
  ownerUid: string,
  allKasbon: KasbonRecord[],
  input: {
    Tanggal: string;
    ID_User: string;
    Nama_Karyawan: string;
    Role: UserRole;
    Nominal: number;
    Keterangan: string;
    Dicatat_Oleh: string;
    Max_Kasbon?: number;
    All_Expenses?: Pengeluaran[];
    Catat_Ke_Keuangan?: boolean;
  }
): Promise<KasbonRecord> {
  const cleanDate = cleanStr(input.Tanggal, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Format tanggal kasbon harus YYYY-MM-DD.');
  }
  const idUser = cleanId(input.ID_User, 64);
  if (!idUser) {
    throw new Error('Karyawan wajib dipilih.');
  }
  const nominal = Math.max(0, Math.round(Number(input.Nominal) || 0));
  if (nominal <= 0) {
    throw new Error('Nominal kasbon harus lebih dari Rp 0.');
  }
  const shouldRecordExpense = input.Catat_Ke_Keuangan !== false;
  const [kasbonSnap, pengeluaranSnap] = await Promise.all([
    getDocs(buildMemberListQuery(ownerUid, 'kasbon')).catch(() => null),
    shouldRecordExpense
      ? getDocs(buildMemberListQuery(ownerUid, 'pengeluaran')).catch(() => null)
      : Promise.resolve(null),
  ]);

  const maxKasbon = Math.max(0, Math.round(Number(input.Max_Kasbon) || 0));
  if (maxKasbon > 0) {
    const activeTotal = kasbonSnap
      ? kasbonSnap.docs
          .map((d) => d.data())
          .filter((d) => String(d.idUser || '') === idUser && String(d.status || '') !== 'Sudah Dipotong')
          .reduce((sum, d) => {
            const sisa =
              typeof d.sisaNominal === 'number' && Number.isFinite(d.sisaNominal)
                ? d.sisaNominal
                : Number(d.nominal) || 0;
            return sum + Math.max(0, sisa);
          }, 0)
      : allKasbon
          .filter((k) => k.ID_User === idUser && k.Status !== 'Sudah Dipotong')
          .reduce((sum, k) => {
            const sisa =
              typeof k.Sisa_Nominal === 'number' && Number.isFinite(k.Sisa_Nominal)
                ? k.Sisa_Nominal
                : Number(k.Nominal) || 0;
            return sum + Math.max(0, sisa);
          }, 0);
    if (activeTotal + nominal > maxKasbon) {
      const sisa = Math.max(0, maxKasbon - activeTotal);
      throw new Error(
        `Nominal melebihi batas maksimal kasbon. Sisa kuota Anda Rp ${sisa.toLocaleString('id-ID')} dari batas Rp ${maxKasbon.toLocaleString('id-ID')}.`
      );
    }
  }

  let maxNum = 0;
  if (kasbonSnap) {
    for (const docSnap of kasbonSnap.docs) {
      const kId = String(docSnap.data().idKasbon || docSnap.id);
      const m = kId.match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    }
  }
  for (const item of allKasbon) {
    const m = item.ID_Kasbon.match(/(\d+)$/);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  }
  const newId = `KSB-${String(maxNum + 1).padStart(3, '0')}`;
  const roleValid: UserRole =
    input.Role === 'Admin' || input.Role === 'Kasir' || input.Role === 'Teknisi'
      ? input.Role
      : 'Teknisi';
  const namaKaryawan = cleanUtf8Str(input.Nama_Karyawan || idUser, 120) || 'Karyawan';
  const keterangan = cleanUtf8Str(input.Keterangan || '', 240);
  const dicatatOleh = cleanUtf8Str(input.Dicatat_Oleh || namaKaryawan, 120) || namaKaryawan;

  let expenseId = '';
  if (shouldRecordExpense) {
    let maxExpSeq = 0;
    if (pengeluaranSnap) {
      for (const docSnap of pengeluaranSnap.docs) {
        const expId = String(docSnap.data().idPengeluaran || docSnap.id);
        const m = expId.match(/(\d+)$/);
        if (m) maxExpSeq = Math.max(maxExpSeq, parseInt(m[1], 10));
      }
    }
    for (const e of input.All_Expenses || []) {
      const m = e.ID_Pengeluaran.match(/(\d+)$/);
      if (m) maxExpSeq = Math.max(maxExpSeq, parseInt(m[1], 10));
    }
    expenseId = `EXP-${String(maxExpSeq + 1).padStart(3, '0')}`;
  }

  const path = `workspaces/${ownerUid}/kasbon/${newId}`;
  try {
    const allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
    const batch = writeBatch(db);
    batch.set(doc(db, 'workspaces', ownerUid, 'kasbon', newId), {
      idKasbon: newId,
      tanggal: cleanDate,
      idUser,
      namaKaryawan,
      role: roleValid,
      nominal,
      sisaNominal: nominal,
      totalDipotong: 0,
      idPengeluaran: expenseId,
      keterangan,
      status: 'Belum Dipotong',
      idSlipPotongan: '',
      tanggalPotong: '',
      dicatatOleh,
      ownerUid,
      allowedEmails,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (expenseId) {
      batch.set(doc(db, 'workspaces', ownerUid, 'pengeluaran', expenseId), {
        idPengeluaran: expenseId,
        tanggal: cleanDate,
        kategori: 'Kasbon Karyawan',
        keterangan: cleanUtf8Str(
          `Kasbon ${namaKaryawan}${keterangan ? ` - ${keterangan}` : ''} [${newId}]`,
          300
        ),
        nominal,
        ownerUid,
        allowedEmails,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  return {
    ID_Kasbon: newId,
    Tanggal: cleanDate,
    ID_User: idUser,
    Nama_Karyawan: namaKaryawan,
    Role: roleValid,
    Nominal: nominal,
    Sisa_Nominal: nominal,
    Total_Dipotong: 0,
    ID_Pengeluaran: expenseId,
    Keterangan: keterangan,
    Status: 'Belum Dipotong',
    ID_Slip_Potongan: '',
    Tanggal_Potong: '',
    Dicatat_Oleh: dicatatOleh,
  };
}

export async function deleteKasbonDoc(
  ownerUid: string,
  idKasbon: string,
  idPengeluaran?: string
): Promise<void> {
  const cleanKasbonId = cleanId(idKasbon, 64);
  const path = `workspaces/${ownerUid}/kasbon/${cleanKasbonId}`;
  try {
    let linkedExpId = cleanId(idPengeluaran || '', 64);
    if (!linkedExpId) {
      const kSnap = await getDoc(doc(db, 'workspaces', ownerUid, 'kasbon', cleanKasbonId)).catch(
        () => null
      );
      if (kSnap && kSnap.exists()) {
        linkedExpId = cleanId(String(kSnap.data().idPengeluaran || ''), 64);
      }
    }
    const batch = writeBatch(db);
    batch.delete(doc(db, 'workspaces', ownerUid, 'kasbon', cleanKasbonId));
    if (linkedExpId) {
      batch.delete(doc(db, 'workspaces', ownerUid, 'pengeluaran', linkedExpId));
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteGajiSlipDoc(ownerUid: string, idSlip: string): Promise<void> {
  const cleanSlipId = cleanId(idSlip, 64);
  const path = `workspaces/${ownerUid}/gaji/${cleanSlipId}`;
  try {
    const [slipSnap, kasbonSnap, pemasukanSnap] = await Promise.all([
      getDoc(doc(db, 'workspaces', ownerUid, 'gaji', cleanSlipId)).catch(() => null),
      getDocs(buildMemberListQuery(ownerUid, 'kasbon')).catch(() => null),
      getDocs(buildMemberListQuery(ownerUid, 'pemasukan')).catch(() => null),
    ]);
    const ketPotongan = slipSnap && slipSnap.exists() ? String(slipSnap.data().keteranganPotongan || '') : '';
    const linkedKasbon = kasbonSnap
      ? kasbonSnap.docs.filter((d) => String(d.data().idSlipPotongan || '') === cleanSlipId)
      : [];
    const linkedIncomes = pemasukanSnap
      ? pemasukanSnap.docs.filter((d) =>
          String(d.data().keterangan || '').includes(`[${cleanSlipId}]`)
        )
      : [];

    const batch = writeBatch(db);
    batch.delete(doc(db, 'workspaces', ownerUid, 'gaji', cleanSlipId));
    for (const kDoc of linkedKasbon) {
      const kd = kDoc.data();
      const kId = String(kd.idKasbon || kDoc.id);
      const nominalAsli = Number(kd.nominal) || 0;
      const curDipotong =
        typeof kd.totalDipotong === 'number' && Number.isFinite(kd.totalDipotong)
          ? kd.totalDipotong
          : nominalAsli;
      const match = ketPotongan.match(new RegExp(`${kId}\\s*\\(Rp\\s*([\\d.]+)\\)`));
      const revertedAmt = match ? Number(match[1].replace(/\./g, '')) || 0 : curDipotong;
      const nextTotalDipotong = Math.max(0, Math.min(nominalAsli, curDipotong - revertedAmt));
      const nextSisa = Math.max(0, nominalAsli - nextTotalDipotong);
      const nextStatus: KasbonStatus = nextTotalDipotong === 0 ? 'Belum Dipotong' : 'Dicicil';
      batch.update(kDoc.ref, {
        status: nextStatus,
        sisaNominal: nextSisa,
        totalDipotong: nextTotalDipotong,
        idSlipPotongan: nextTotalDipotong === 0 ? '' : String(kd.idSlipPotongan || ''),
        tanggalPotong: nextTotalDipotong === 0 ? '' : String(kd.tanggalPotong || ''),
        updatedAt: serverTimestamp(),
      });
    }
    for (const inDoc of linkedIncomes) {
      batch.delete(inDoc.ref);
    }
    await batch.commit();

    const publicCode = buildShortGajiCode(ownerUid, cleanSlipId);
    await deleteDoc(doc(db, 'publicGajiSlips', publicCode)).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function getPublicInvoiceByIdFromFirestore(
  rawInvoiceId: string
): Promise<PublicInvoiceData | null> {
  const invoiceId = cleanId(rawInvoiceId, 128);
  if (!invoiceId) return null;
  const path = `publicInvoices/${invoiceId}`;
  try {
    const snap = await getDoc(doc(db, 'publicInvoices', invoiceId));
    if (!snap.exists()) return null;
    const d = snap.data();
    let periodeTagihan: PublicInvoiceData['periodeTagihan'];
    let decodedTxId = String(d.idTransaksi || '');
    let decodedUnitHarga = Number(d.nominal) || 0;
    const rawTx = String(d.idTransaksi || '');
    if (d.statusBayar !== 'LUNAS' && rawTx.startsWith('RNG:')) {
      const [sDate = '', eDate = ''] = rawTx.slice(4).split('..');
      const rawUnit = String(d.tanggalBayar || '');
      const parsedUnit = rawUnit.startsWith('UNIT:')
        ? Number(rawUnit.slice(5))
        : Number(d.nominal) || 0;
      const rawMonths = String(d.metodeBayar || '');
      let months: string[] = [];
      if (rawMonths.includes('..')) {
        const [ymPart, countPart] = rawMonths.split('#');
        const startYm = ymPart.split('..')[0];
        const count = Math.min(12, Math.max(1, Number(countPart) || 1));
        if (/^\d{4}-\d{2}$/.test(startYm)) {
          months = getMonthRange(startYm, count);
        }
      } else if (rawMonths) {
        months = rawMonths
          .split(',')
          .map((m) => m.trim())
          .filter((m) => /^\d{4}-\d{2}$/.test(m));
      }
      if (months.length === 0 && /^\d{4}-\d{2}$/.test(String(d.bulan || ''))) {
        months = [String(d.bulan)];
      }
      const clampedDecoded = clampDateRangeToMonths(sDate, eDate, months);
      decodedUnitHarga =
        Number.isFinite(parsedUnit) && parsedUnit >= 0 ? parsedUnit : Number(d.nominal) || 0;
      periodeTagihan = {
        startDate: clampedDecoded.startDate,
        endDate: clampedDecoded.endDate,
        months,
        unitHarga: decodedUnitHarga,
      };
    } else if (d.statusBayar === 'LUNAS' && (rawTx.includes('|M:') || rawTx.includes('|L:'))) {
      const pipeIdx = rawTx.indexOf('|');
      decodedTxId = rawTx.slice(0, pipeIdx);
      const metaRaw = rawTx.slice(pipeIdx + 1);
      const [monthsPart, unitPart] = metaRaw.split('@');
      let months: string[] = [];
      if (monthsPart.startsWith('M:')) {
        const [startYm = '', countStr = '1'] = monthsPart.slice(2).split('#');
        const count = Math.min(12, Math.max(1, Number(countStr) || 1));
        if (/^\d{4}-\d{2}$/.test(startYm)) {
          months = getMonthRange(startYm, count);
        }
      } else if (monthsPart.startsWith('L:')) {
        months = monthsPart
          .slice(2)
          .split(',')
          .map((m) => m.trim())
          .filter((m) => /^\d{4}-\d{2}$/.test(m));
      }
      if (months.length > 0) {
        const parsedUnit = unitPart !== undefined ? Number(unitPart) : NaN;
        const fallbackUnit = Math.round((Number(d.nominal) || 0) / months.length);
        decodedUnitHarga =
          Number.isFinite(parsedUnit) && parsedUnit >= 0 ? parsedUnit : fallbackUnit;
        periodeTagihan = {
          startDate: getMonthStartDate(months[0]),
          endDate: getMonthEndDate(months[months.length - 1]),
          months,
          unitHarga: decodedUnitHarga,
        };
      }
    }

    return {
      pelanggan: {
        ID_Pelanggan: String(d.idPelanggan),
        Nama: String(d.namaPelanggan),
        Alamat: '',
        No_WA: '',
        Paket_Internet: String(d.paketInternet),
        Harga_Langganan: decodedUnitHarga,
        Tanggal_Jatuh_Tempo: Number(d.tanggalJatuhTempo) || 10,
        Status_Layanan: d.statusLayanan as ServiceStatus,
      },
      bulan: String(d.bulan),
      status: d.statusBayar === 'LUNAS' ? 'LUNAS' : 'BELUM BAYAR',
      periodeTagihan,
      pembayaran:
        d.statusBayar === 'LUNAS'
          ? {
              ID_Transaksi: decodedTxId,
              Tanggal_Bayar: String(d.tanggalBayar),
              Bulan_Tagihan: String(d.bulan),
              ID_Pelanggan: String(d.idPelanggan),
              Nama_Pelanggan: String(d.namaPelanggan),
              Nominal_Bayar: Number(d.nominal) || 0,
              Metode_Bayar: d.metodeBayar as Pembayaran['Metode_Bayar'],
              Petugas_Penerima: '',
              Catatan: '',
            }
          : null,
      isp: {
        nama: String(d.ispNama || 'NetBill Pro'),
        alamat: String(d.ispAlamat || ''),
        kontak: String(d.ispKontak || ''),
        infoRekening: String(d.infoRekening || ''),
        daftarBank: parseBankList(String(d.daftarBank || '[]')),
        qrisImage: String(d.qrisImage || ''),
        linkInvoiceBase: '',
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function getPublicInvoiceFromFirestore(
  workspaceUid: string,
  pelangganId: string,
  bulan: string
): Promise<PublicInvoiceData | null> {
  const shortId = buildShortInvoiceCode(workspaceUid, pelangganId, bulan);
  const shortMatch = await getPublicInvoiceByIdFromFirestore(shortId);
  if (shortMatch) return shortMatch;
  const legacyId = cleanId(`${workspaceUid}_${pelangganId}_${bulan}`, 128);
  return getPublicInvoiceByIdFromFirestore(legacyId);
}

export async function syncPublicLocationSnapshot(
  ownerUid: string,
  pelanggan: Pelanggan,
  settings: Partial<SettingsMap>
): Promise<string> {
  const locationId = buildShortLocationCode(ownerUid, pelanggan.ID_Pelanggan);
  const path = `publicLocations/${locationId}`;
  const loc = resolvePelangganLocationFields({
    Maps_Url: pelanggan.Maps_Url,
    Lat: pelanggan.Lat,
    Lng: pelanggan.Lng,
  });

  try {
    await setDoc(doc(db, 'publicLocations', locationId), {
      locationId,
      ownerUid,
      idPelanggan: cleanId(pelanggan.ID_Pelanggan, 64),
      namaPelanggan: cleanUtf8Str(pelanggan.Nama, 120) || 'Pelanggan',
      alamat: cleanUtf8Str(pelanggan.Alamat || '', 300),
      noWa: normalizeWaNumber(String(pelanggan.No_WA || '')).slice(0, 24),
      paketInternet: cleanUtf8Str(pelanggan.Paket_Internet || 'Internet', 100) || 'Internet',
      statusLayanan: ['Aktif', 'Isolir', 'Nonaktif'].includes(String(pelanggan.Status_Layanan))
        ? pelanggan.Status_Layanan
        : 'Aktif',
      mapsUrl: loc.mapsUrl,
      lat: loc.lat,
      lng: loc.lng,
      ispNama: cleanUtf8Str(settings.NAMA_ISP || 'NetBill Pro', 120) || 'NetBill Pro',
      ispKontak: normalizeWaNumber(String(settings.KONTAK_ISP || '')).slice(0, 32),
      updatedAt: serverTimestamp(),
    });
    return locationId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function getPublicLocationByIdFromFirestore(
  rawLocationId: string
): Promise<PublicLocationData | null> {
  const locationId = cleanId(rawLocationId, 128);
  if (!locationId) return null;
  const path = `publicLocations/${locationId}`;
  try {
    const snap = await getDoc(doc(db, 'publicLocations', locationId));
    if (!snap.exists()) return null;
    const d = snap.data();
    const rawLat = typeof d.lat === 'number' && Number.isFinite(d.lat) ? d.lat : null;
    const rawLng = typeof d.lng === 'number' && Number.isFinite(d.lng) ? d.lng : null;
    const hasCoords = isValidCoordPair(rawLat, rawLng);
    return {
      locationId: String(d.locationId || snap.id),
      ownerUid: String(d.ownerUid || ''),
      idPelanggan: String(d.idPelanggan || ''),
      namaPelanggan: String(d.namaPelanggan || ''),
      alamat: String(d.alamat || ''),
      noWa: String(d.noWa || ''),
      paketInternet: String(d.paketInternet || ''),
      statusLayanan: (['Aktif', 'Isolir', 'Nonaktif'].includes(String(d.statusLayanan))
        ? d.statusLayanan
        : 'Aktif') as ServiceStatus,
      mapsUrl: String(d.mapsUrl || ''),
      lat: hasCoords ? rawLat : null,
      lng: hasCoords ? rawLng : null,
      ispNama: String(d.ispNama || 'NetBill Pro'),
      ispKontak: String(d.ispKontak || ''),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

type QueuedBatchOp =
  | {
      type: 'set';
      ref: ReturnType<typeof doc>;
      data: Record<string, unknown>;
      approxBytes: number;
    }
  | {
      type: 'update';
      ref: ReturnType<typeof doc>;
      data: Record<string, unknown>;
      approxBytes: number;
    };

function estimateDocBytes(data: Record<string, unknown>): number {
  let bytes = 256;
  for (const val of Object.values(data)) {
    if (typeof val === 'string') bytes += val.length * 2;
    else if (Array.isArray(val)) bytes += val.length * 32;
    else bytes += 16;
  }
  return bytes;
}

async function commitQueuedWrites(ops: QueuedBatchOp[]): Promise<void> {
  if (ops.length === 0) return;
  let batch = writeBatch(db);
  let opCount = 0;
  let byteCount = 0;

  for (const op of ops) {
    if (opCount >= 300 || (opCount > 0 && byteCount + op.approxBytes > 3_500_000)) {
      await batch.commit();
      batch = writeBatch(db);
      opCount = 0;
      byteCount = 0;
    }
    if (op.type === 'set') {
      batch.set(op.ref, op.data);
    } else {
      batch.update(op.ref, op.data);
    }
    opCount++;
    byteCount += op.approxBytes;
  }

  if (opCount > 0) {
    await batch.commit();
  }
}

export async function exportFullWorkspaceBackupDoc(ownerUid: string): Promise<FullAppBackupPayload> {
  const path = `workspaces/${ownerUid}`;
  try {
    const [custSnap, paySnap, inSnap, expSnap, absensiSnap, tarifSnap, gajiSnap, settingsSnap, staffSnap] =
      await Promise.all([
        getDocs(buildMemberListQuery(ownerUid, 'pelanggan')),
        getDocs(buildMemberListQuery(ownerUid, 'pembayaran')),
        getDocs(buildMemberListQuery(ownerUid, 'pemasukan')),
        getDocs(buildMemberListQuery(ownerUid, 'pengeluaran')),
        getDocs(buildMemberListQuery(ownerUid, 'absensi')),
        getDocs(buildMemberListQuery(ownerUid, 'tarifGaji')),
        getDocs(buildMemberListQuery(ownerUid, 'gaji')),
        getDocs(buildMemberListQuery(ownerUid, 'pengaturan')),
        getDocs(buildMemberListQuery(ownerUid, 'staff')),
      ]);

    const pelangganRows = custSnap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_Pelanggan: String(d.idPelanggan || docSnap.id),
          Nama: String(d.nama || ''),
          Alamat: String(d.alamat || ''),
          No_WA: String(d.noWa || ''),
          Paket_Internet: String(d.paketInternet || ''),
          Harga_Langganan: Number(d.hargaLangganan) || 0,
          Tanggal_Jatuh_Tempo: Number(d.tanggalJatuhTempo) || 10,
          Tanggal_Pemasangan: typeof d.tanggalPemasangan === 'string' ? d.tanggalPemasangan : '',
          Status_Layanan: String(d.statusLayanan || 'Aktif'),
          Janji_Bayar: typeof d.janjiBayar === 'string' ? d.janjiBayar : '',
          Catatan_Janji_Bayar: typeof d.catatanJanjiBayar === 'string' ? d.catatanJanjiBayar : '',
          Maps_Url: typeof d.mapsUrl === 'string' ? d.mapsUrl : '',
          Lat: typeof d.lat === 'number' && Number.isFinite(d.lat) ? d.lat : null,
          Lng: typeof d.lng === 'number' && Number.isFinite(d.lng) ? d.lng : null,
        };
      })
      .sort((a, b) => a.ID_Pelanggan.localeCompare(b.ID_Pelanggan));

    const pembayaranRows = paySnap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_Transaksi: String(d.idTransaksi || docSnap.id),
          Tanggal_Bayar: String(d.tanggalBayar || ''),
          Bulan_Tagihan: String(d.bulanTagihan || ''),
          ID_Pelanggan: String(d.idPelanggan || ''),
          Nama_Pelanggan: String(d.namaPelanggan || ''),
          Nominal_Bayar: Number(d.nominalBayar) || 0,
          Metode_Bayar: String(d.metodeBayar || 'Tunai'),
          Bank_Tujuan: String(d.bankTujuan || ''),
          Petugas_Penerima: String(d.petugasPenerima || ''),
          Catatan: String(d.catatan || ''),
        };
      })
      .sort((a, b) => b.Tanggal_Bayar.localeCompare(a.Tanggal_Bayar) || b.ID_Transaksi.localeCompare(a.ID_Transaksi));

    const pengeluaranRows = expSnap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_Pengeluaran: String(d.idPengeluaran || docSnap.id),
          Tanggal: String(d.tanggal || ''),
          Kategori: String(d.kategori || ''),
          Keterangan: String(d.keterangan || ''),
          Nominal: Number(d.nominal) || 0,
        };
      })
      .sort((a, b) => b.Tanggal.localeCompare(a.Tanggal) || b.ID_Pengeluaran.localeCompare(a.ID_Pengeluaran));

    const absensiRows = absensiSnap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_Absensi: String(d.idAbsensi || docSnap.id),
          Tanggal: String(d.tanggal || ''),
          ID_User: String(d.idUser || ''),
          Nama_Karyawan: String(d.namaKaryawan || ''),
          Role: String(d.role || 'Kasir'),
          Status_Kehadiran: String(d.statusKehadiran || 'Hadir'),
          Jam_Masuk: String(d.jamMasuk || ''),
          Foto_Masuk: String(d.fotoMasuk || ''),
          Lat_Masuk: Number(d.latMasuk) || 0,
          Lng_Masuk: Number(d.lngMasuk) || 0,
          Jarak_Masuk_Meter: Number(d.jarakMasukMeter) || 0,
          Lokasi_Mode_Masuk: d.lokasiModeMasuk === 'wajib' ? 'wajib' : 'bebas',
          Terlambat_Menit: Number(d.terlambatMenit) || 0,
          Jam_Pulang: String(d.jamPulang || ''),
          Foto_Pulang: String(d.fotoPulang || ''),
          Lat_Pulang: Number(d.latPulang) || 0,
          Lng_Pulang: Number(d.lngPulang) || 0,
          Jarak_Pulang_Meter: Number(d.jarakPulangMeter) || 0,
          Catatan: String(d.catatan || ''),
        };
      })
      .sort((a, b) => b.Tanggal.localeCompare(a.Tanggal) || a.Nama_Karyawan.localeCompare(b.Nama_Karyawan));

    const settingsMerged: Record<string, string> = {};
    for (const [k, v] of DEFAULT_SETTINGS_ENTRIES) settingsMerged[k] = v;
    for (const docSnap of settingsSnap.docs) {
      const d = docSnap.data();
      const k = String(d.key || docSnap.id || '').trim();
      if (k) settingsMerged[k] = String(d.value ?? '');
    }
    const pengaturanRows = Object.entries(settingsMerged)
      .map(([Key, Value]) => ({ Key, Value }))
      .sort((a, b) => a.Key.localeCompare(b.Key));

    const usersRows = await Promise.all(
      staffSnap.docs.map(async (docSnap) => {
        const d = docSnap.data();
        const cipher = typeof d.passwordCipher === 'string' ? d.passwordCipher : '';
        const plainPassword = cipher ? await decryptStaffPassword(ownerUid, cipher) : '';
        return {
          ID_User: String(d.idUser || docSnap.id),
          Username: String(d.username || ''),
          Nama_Lengkap: String(d.namaLengkap || ''),
          Role: String(d.role || 'Kasir'),
          Status: String(d.status || 'Aktif'),
          ...(plainPassword ? { Password: plainPassword } : {}),
          PasswordHash: String(d.passwordHash || ''),
          PasswordCipher: cipher,
        };
      })
    );
    usersRows.sort((a, b) => a.ID_User.localeCompare(b.ID_User));

    const pemasukanRows = inSnap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_Pemasukan: String(d.idPemasukan || docSnap.id),
          Tanggal: String(d.tanggal || ''),
          Kategori: String(d.kategori || ''),
          Keterangan: String(d.keterangan || ''),
          Metode_Bayar: String(d.metodeBayar || 'Tunai'),
          Nominal: Number(d.nominal) || 0,
        };
      })
      .sort((a, b) => b.Tanggal.localeCompare(a.Tanggal) || b.ID_Pemasukan.localeCompare(a.ID_Pemasukan));

    const tarifGajiRows = tarifSnap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_User: String(d.idUser || docSnap.id),
          Nama_Karyawan: String(d.namaKaryawan || ''),
          Tarif_Harian: Number(d.tarifHarian) || 0,
          No_WA: String(d.noWa || ''),
          Catatan: String(d.catatan || ''),
          Updated_By: String(d.updatedBy || ''),
        };
      })
      .sort((a, b) => a.ID_User.localeCompare(b.ID_User));

    const gajiRows = gajiSnap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          ID_Slip: String(d.idSlip || docSnap.id),
          Tanggal_Bayar: String(d.tanggalBayar || ''),
          Periode_Mulai: String(d.periodeMulai || ''),
          Periode_Selesai: String(d.periodeSelesai || ''),
          ID_User: String(d.idUser || ''),
          Nama_Karyawan: String(d.namaKaryawan || ''),
          Role: String(d.role || 'Kasir'),
          No_WA: String(d.noWa || ''),
          Tarif_Harian: Number(d.tarifHarian) || 0,
          Jumlah_Hari: Number(d.jumlahHari) || 0,
          Tanggal_Absensi: Array.isArray(d.tanggalAbsensi) ? d.tanggalAbsensi : [],
          Gaji_Pokok: Number(d.gajiPokok) || 0,
          Bonus: Number(d.bonus) || 0,
          Keterangan_Bonus: String(d.keteranganBonus || ''),
          Potongan: Number(d.potongan) || 0,
          Keterangan_Potongan: String(d.keteranganPotongan || ''),
          Total_Gaji: Number(d.totalDiterima) || 0,
          Metode_Bayar: String(d.metodeBayar || 'Tunai'),
          Bank_Tujuan: String(d.bankTujuan || ''),
          Catatan: String(d.catatan || ''),
          ID_Pengeluaran: String(d.idPengeluaran || ''),
          Dibayar_Oleh: String(d.dibayarOleh || ''),
        };
      })
      .sort((a, b) => b.Tanggal_Bayar.localeCompare(a.Tanggal_Bayar) || b.ID_Slip.localeCompare(a.ID_Slip));

    return {
      version: 1,
      appName: 'Bilink Pro',
      exportedAt: new Date().toISOString(),
      sourceWorkspaceUid: ownerUid,
      sourceNamaIsp: settingsMerged.NAMA_ISP || 'Bilink Pro',
      Pelanggan: pelangganRows,
      Pembayaran: pembayaranRows,
      Pemasukan: pemasukanRows,
      Pengeluaran: pengeluaranRows,
      Absensi: absensiRows,
      TarifGaji: tarifGajiRows,
      Gaji: gajiRows,
      Pengaturan: pengaturanRows,
      Users: usersRows,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function importAllSheetsToFirestore(
  ownerUid: string,
  payload: Partial<FiveSheetPayload> & Partial<FullAppBackupPayload>
): Promise<{
  users: number;
  pelanggan: number;
  pembayaran: number;
  pengeluaran: number;
  absensi: number;
  pengaturan: number;
}> {
  const stats = { users: 0, pelanggan: 0, pembayaran: 0, pengeluaran: 0, absensi: 0, pengaturan: 0 };

  try {
    const allowedEmails = await getWorkspaceAllowedEmails(ownerUid);
    const [
      existingCustSnap,
      existingPaySnap,
      existingInSnap,
      existingExpSnap,
      existingAbsensiSnap,
      existingTarifSnap,
      existingGajiSnap,
      existingSettingsSnap,
      existingStaffSnap,
    ] = await Promise.all([
      getDocs(buildMemberListQuery(ownerUid, 'pelanggan')),
      getDocs(buildMemberListQuery(ownerUid, 'pembayaran')),
      getDocs(buildMemberListQuery(ownerUid, 'pemasukan')),
      getDocs(buildMemberListQuery(ownerUid, 'pengeluaran')),
      getDocs(buildMemberListQuery(ownerUid, 'absensi')),
      getDocs(buildMemberListQuery(ownerUid, 'tarifGaji')),
      getDocs(buildMemberListQuery(ownerUid, 'gaji')),
      getDocs(buildMemberListQuery(ownerUid, 'pengaturan')),
      getDocs(buildMemberListQuery(ownerUid, 'staff')),
    ]);

    const existingCustIds = new Set(existingCustSnap.docs.map((d) => d.id));
    const existingPayIds = new Set(existingPaySnap.docs.map((d) => d.id));
    const existingInIds = new Set(existingInSnap.docs.map((d) => d.id));
    const existingExpIds = new Set(existingExpSnap.docs.map((d) => d.id));
    const existingAbsensiMap = new Map(existingAbsensiSnap.docs.map((d) => [d.id, d.data()]));
    const existingTarifIds = new Set(existingTarifSnap.docs.map((d) => d.id));
    const existingGajiIds = new Set(existingGajiSnap.docs.map((d) => d.id));
    const existingSettingsKeys = new Set(existingSettingsSnap.docs.map((d) => d.id));
    const existingStaffIds = new Set(existingStaffSnap.docs.map((d) => d.id));

    const ops: QueuedBatchOp[] = [];
    const seenCustIds = new Set<string>();
    const seenPayIds = new Set<string>();
    const seenInIds = new Set<string>();
    const seenExpIds = new Set<string>();
    const seenAbsensiIds = new Set<string>();
    const seenTarifIds = new Set<string>();
    const seenGajiIds = new Set<string>();
    const seenSettingsKeys = new Set<string>();
    const seenStaffIds = new Set<string>();

    if (Array.isArray(payload.Pelanggan)) {
      for (const row of payload.Pelanggan) {
        const id = cleanId(row.ID_Pelanggan || '', 64).toUpperCase();
        const nama = cleanUtf8Str(row.Nama || '', 120);
        if (!id || id.length < 3 || !nama || seenCustIds.has(id)) continue;
        seenCustIds.add(id);

        const ref = doc(db, 'workspaces', ownerUid, 'pelanggan', id);
        const rawJanjiVal = row.Janji_Bayar;
        let janjiBayar = '';
        if (typeof rawJanjiVal === 'number' && Number.isFinite(rawJanjiVal) && rawJanjiVal > 20000 && rawJanjiVal < 100000) {
          const d = new Date(Math.round((rawJanjiVal - 25569) * 86400 * 1000));
          if (!Number.isNaN(d.getTime())) {
            janjiBayar = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
              d.getUTCDate()
            ).padStart(2, '0')}`;
          }
        } else {
          const rawJanji = cleanStr(rawJanjiVal || '', 10);
          janjiBayar = /^\d{4}-\d{2}-\d{2}$/.test(rawJanji) ? rawJanji : '';
        }
        const hasInstallCol = Object.prototype.hasOwnProperty.call(row, 'Tanggal_Pemasangan');
        const rawInstallVal = (row as Record<string, unknown>).Tanggal_Pemasangan;
        let tanggalPemasangan = '';
        if (typeof rawInstallVal === 'number' && Number.isFinite(rawInstallVal) && rawInstallVal > 20000 && rawInstallVal < 100000) {
          const d = new Date(Math.round((rawInstallVal - 25569) * 86400 * 1000));
          if (!Number.isNaN(d.getTime())) {
            tanggalPemasangan = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
              d.getUTCDate()
            ).padStart(2, '0')}`;
          }
        } else {
          const rawInstall = cleanStr(rawInstallVal || '', 10);
          tanggalPemasangan = /^\d{4}-\d{2}-\d{2}$/.test(rawInstall) ? rawInstall : '';
        }
        const catatanJanjiBayar = janjiBayar ? cleanUtf8Str(row.Catatan_Janji_Bayar || '', 200) : '';
        const loc = resolvePelangganLocationFields({
          Maps_Url: (row as Record<string, unknown>).Maps_Url,
          Lat: (row as Record<string, unknown>).Lat,
          Lng: (row as Record<string, unknown>).Lng,
        });
        const fields: Record<string, unknown> = {
          nama,
          alamat: cleanUtf8Str(row.Alamat || '', 300),
          noWa: normalizeWaNumber(String(row.No_WA || '')).slice(0, 24),
          paketInternet: cleanUtf8Str(row.Paket_Internet || 'Home 20 Mbps', 100) || 'Home 20 Mbps',
          hargaLangganan: Math.max(0, Number(row.Harga_Langganan) || 0),
          tanggalJatuhTempo: Math.min(28, Math.max(1, Math.trunc(Math.round(Number(row.Tanggal_Jatuh_Tempo) || 10)))),
          ...(hasInstallCol ? { tanggalPemasangan } : {}),
          statusLayanan: ['Aktif', 'Isolir', 'Nonaktif'].includes(String(row.Status_Layanan))
            ? String(row.Status_Layanan)
            : 'Aktif',
          janjiBayar,
          catatanJanjiBayar,
          mapsUrl: loc.mapsUrl,
          lat: loc.lat,
          lng: loc.lng,
          updatedAt: serverTimestamp(),
        };
        if (existingCustIds.has(id)) {
          ops.push({ type: 'update', ref, data: fields, approxBytes: estimateDocBytes(fields) });
        } else {
          const data: Record<string, unknown> = {
            idPelanggan: id,
            ...fields,
            ...(tanggalPemasangan ? { tanggalPemasangan } : {}),
            ownerUid,
            allowedEmails,
            createdAt: serverTimestamp(),
          };
          ops.push({ type: 'set', ref, data, approxBytes: estimateDocBytes(data) });
        }
        stats.pelanggan++;
      }
    }

    if (Array.isArray(payload.Pembayaran)) {
      for (const row of payload.Pembayaran) {
        const trxId = cleanId(row.ID_Transaksi || '', 64);
        const custId = cleanId(row.ID_Pelanggan || '', 64);
        const bulan = cleanStr(row.Bulan_Tagihan || '', 7);
        if (
          !trxId ||
          trxId.length < 5 ||
          !custId ||
          custId.length < 3 ||
          !/^\d{4}-\d{2}$/.test(bulan) ||
          existingPayIds.has(trxId) ||
          seenPayIds.has(trxId)
        ) {
          continue;
        }
        seenPayIds.add(trxId);

        const rawTgl = cleanStr(row.Tanggal_Bayar || '', 10);
        const tanggalBayar = /^\d{4}-\d{2}-\d{2}$/.test(rawTgl) ? rawTgl : getTodayDate();
        const data = {
          idTransaksi: trxId,
          tanggalBayar,
          bulanTagihan: bulan,
          idPelanggan: custId,
          namaPelanggan: cleanUtf8Str(row.Nama_Pelanggan || custId, 120) || custId,
          nominalBayar: Math.max(0, Number(row.Nominal_Bayar) || 0),
          metodeBayar: ['Tunai', 'Transfer Bank', 'QRIS'].includes(String(row.Metode_Bayar))
            ? String(row.Metode_Bayar)
            : 'Tunai',
          bankTujuan: cleanUtf8Str(row.Bank_Tujuan || '', 120),
          petugasPenerima: cleanUtf8Str(row.Petugas_Penerima || 'Import', 120) || 'Import',
          catatan: cleanUtf8Str(row.Catatan || '', 300),
          ownerUid,
          allowedEmails,
          createdAt: serverTimestamp(),
        };
        ops.push({
          type: 'set',
          ref: doc(db, 'workspaces', ownerUid, 'pembayaran', trxId),
          data,
          approxBytes: estimateDocBytes(data),
        });
        stats.pembayaran++;
      }
    }

    if (Array.isArray(payload.Pengeluaran)) {
      for (const row of payload.Pengeluaran) {
        const id = cleanId(row.ID_Pengeluaran || '', 64);
        if (!id || id.length < 3 || seenExpIds.has(id)) continue;
        seenExpIds.add(id);

        const ref = doc(db, 'workspaces', ownerUid, 'pengeluaran', id);
        const rawTgl = cleanStr(row.Tanggal || '', 10);
        const fields = {
          tanggal: /^\d{4}-\d{2}-\d{2}$/.test(rawTgl) ? rawTgl : getTodayDate(),
          kategori: cleanUtf8Str(row.Kategori || 'Operasional', 100) || 'Operasional',
          keterangan: cleanUtf8Str(row.Keterangan || '-', 300) || '-',
          nominal: Math.max(0, Number(row.Nominal) || 0),
        };
        if (existingExpIds.has(id)) {
          ops.push({ type: 'update', ref, data: fields, approxBytes: estimateDocBytes(fields) });
        } else {
          const data = {
            idPengeluaran: id,
            ...fields,
            ownerUid,
            allowedEmails,
            createdAt: serverTimestamp(),
          };
          ops.push({ type: 'set', ref, data, approxBytes: estimateDocBytes(data) });
        }
        stats.pengeluaran++;
      }
    }

    if (Array.isArray(payload.Pemasukan)) {
      for (const row of payload.Pemasukan) {
        const id = cleanId(row.ID_Pemasukan || '', 64);
        if (!id || id.length < 3 || seenInIds.has(id)) continue;
        seenInIds.add(id);

        const ref = doc(db, 'workspaces', ownerUid, 'pemasukan', id);
        const rawTgl = cleanStr(row.Tanggal || '', 10);
        const fields = {
          tanggal: /^\d{4}-\d{2}-\d{2}$/.test(rawTgl) ? rawTgl : getTodayDate(),
          kategori: cleanUtf8Str(row.Kategori || 'Pemasukan Lainnya', 100) || 'Pemasukan Lainnya',
          keterangan: cleanUtf8Str(row.Keterangan || '-', 300) || '-',
          metodeBayar: ['Tunai', 'Transfer Bank', 'QRIS'].includes(String(row.Metode_Bayar))
            ? String(row.Metode_Bayar)
            : 'Tunai',
          nominal: Math.max(0, Number(row.Nominal) || 0),
        };
        if (existingInIds.has(id)) {
          ops.push({ type: 'update', ref, data: fields, approxBytes: estimateDocBytes(fields) });
        } else {
          const data = {
            idPemasukan: id,
            ...fields,
            ownerUid,
            allowedEmails,
            createdAt: serverTimestamp(),
          };
          ops.push({ type: 'set', ref, data, approxBytes: estimateDocBytes(data) });
        }
      }
    }

    if (Array.isArray(payload.TarifGaji)) {
      for (const row of payload.TarifGaji) {
        const idUser = cleanId(row.ID_User || '', 64);
        if (!idUser || seenTarifIds.has(idUser)) continue;
        seenTarifIds.add(idUser);

        const ref = doc(db, 'workspaces', ownerUid, 'tarifGaji', idUser);
        const fields = {
          namaKaryawan: cleanUtf8Str(row.Nama_Karyawan || idUser, 120) || 'Karyawan',
          noWa: normalizeWaNumber(String(row.No_WA || '')).slice(0, 24),
          tarifHarian: Math.max(0, Number(row.Tarif_Harian) || 0),
          catatan: cleanUtf8Str(row.Catatan || '', 200),
          updatedBy: cleanUtf8Str(row.Updated_By || 'Import', 120) || 'Import',
          updatedAt: serverTimestamp(),
        };
        if (existingTarifIds.has(idUser)) {
          ops.push({ type: 'update', ref, data: fields, approxBytes: estimateDocBytes(fields) });
        } else {
          const data = {
            idUser,
            ...fields,
            ownerUid,
            allowedEmails,
          };
          ops.push({ type: 'set', ref, data, approxBytes: estimateDocBytes(data) });
        }
      }
    }

    if (Array.isArray(payload.Gaji)) {
      for (const row of payload.Gaji) {
        const idSlip = cleanId(row.ID_Slip || '', 64);
        const idUser = cleanId(row.ID_User || '', 64);
        if (!idSlip || idSlip.length < 5 || !idUser || existingGajiIds.has(idSlip) || seenGajiIds.has(idSlip)) {
          continue;
        }
        seenGajiIds.add(idSlip);

        const rawBayar = cleanStr(row.Tanggal_Bayar || '', 10);
        const rawMulai = cleanStr(row.Periode_Mulai || '', 10);
        const rawSelesai = cleanStr(row.Periode_Selesai || '', 10);
        const fallbackDate = /^\d{4}-\d{2}-\d{2}$/.test(rawBayar) ? rawBayar : getTodayDate();
        const rawDates = Array.isArray(row.Tanggal_Absensi)
          ? row.Tanggal_Absensi.map((t: unknown) => cleanStr(t, 10)).filter((t: string) =>
              /^\d{4}-\d{2}-\d{2}$/.test(t)
            )
          : [];
        const tanggalAbsensi = Array.from(new Set(rawDates)).slice(0, 31);
        const data = {
          idSlip,
          tanggalBayar: fallbackDate,
          periodeMulai: /^\d{4}-\d{2}-\d{2}$/.test(rawMulai) ? rawMulai : fallbackDate,
          periodeSelesai: /^\d{4}-\d{2}-\d{2}$/.test(rawSelesai) ? rawSelesai : fallbackDate,
          idUser,
          namaKaryawan: cleanUtf8Str(row.Nama_Karyawan || idUser, 120) || 'Karyawan',
          role: ['Admin', 'Kasir', 'Teknisi'].includes(String(row.Role)) ? String(row.Role) : 'Kasir',
          noWa: normalizeWaNumber(String(row.No_WA || '')).slice(0, 24),
          tarifHarian: Math.max(0, Number(row.Tarif_Harian) || 0),
          jumlahHari: Math.min(31, Math.max(0, Math.trunc(Number(row.Jumlah_Hari) || tanggalAbsensi.length))),
          tanggalAbsensi,
          gajiPokok: Math.max(0, Number(row.Gaji_Pokok) || 0),
          bonus: Math.max(0, Number(row.Bonus) || 0),
          keteranganBonus: cleanUtf8Str(row.Keterangan_Bonus || '', 160),
          potongan: Math.max(0, Number(row.Potongan) || 0),
          keteranganPotongan: cleanUtf8Str(row.Keterangan_Potongan || '', 160),
          totalDiterima: Math.max(0, Number(row.Total_Gaji ?? row.Total_Diterima) || 0),
          metodeBayar: ['Tunai', 'Transfer Bank', 'QRIS'].includes(String(row.Metode_Bayar))
            ? String(row.Metode_Bayar)
            : 'Tunai',
          bankTujuan: cleanUtf8Str(row.Bank_Tujuan || '', 120),
          catatan: cleanUtf8Str(row.Catatan || '', 300),
          idPengeluaran: cleanId(row.ID_Pengeluaran || '', 64),
          dibayarOleh: cleanUtf8Str(row.Dibayar_Oleh || 'Admin', 120) || 'Admin',
          ownerUid,
          allowedEmails,
          createdAt: serverTimestamp(),
        };
        ops.push({
          type: 'set',
          ref: doc(db, 'workspaces', ownerUid, 'gaji', idSlip),
          data,
          approxBytes: estimateDocBytes(data),
        });
      }
    }

    if (Array.isArray(payload.Absensi)) {
      for (const row of payload.Absensi) {
        const tanggal = cleanStr(row.Tanggal || '', 10);
        const idUser = cleanId(row.ID_User || '', 64);
        const rawAbsensiId = cleanId(row.ID_Absensi || (tanggal && idUser ? `${tanggal}_${idUser}` : ''), 80);
        if (
          !rawAbsensiId ||
          rawAbsensiId.length < 10 ||
          !/^\d{4}-\d{2}-\d{2}$/.test(tanggal) ||
          !idUser ||
          seenAbsensiIds.has(rawAbsensiId)
        ) {
          continue;
        }
        seenAbsensiIds.add(rawAbsensiId);

        const rawJamMasuk = cleanStr(row.Jam_Masuk || '', 8);
        const jamMasuk = /^\d{2}:\d{2}$/.test(rawJamMasuk) ? rawJamMasuk : '';
        const rawJamPulang = cleanStr(row.Jam_Pulang || '', 8);
        const jamPulang = /^\d{2}:\d{2}$/.test(rawJamPulang) ? rawJamPulang : '';
        const rawFotoMasuk = String(row.Foto_Masuk || '');
        const fotoMasuk =
          rawFotoMasuk === '[DATA_BESAR_GUNAKAN_BACKUP_JSON]' ? '' : rawFotoMasuk.slice(0, 300000);
        const rawFotoPulang = String(row.Foto_Pulang || '');
        const fotoPulang =
          rawFotoPulang === '[DATA_BESAR_GUNAKAN_BACKUP_JSON]' ? '' : rawFotoPulang.slice(0, 300000);
        const latPulang = clampLat(Number(row.Lat_Pulang) || 0);
        const lngPulang = clampLng(Number(row.Lng_Pulang) || 0);
        const rawJarakPulang = Number(row.Jarak_Pulang_Meter);
        const jarakPulangMeter = Number.isFinite(rawJarakPulang) ? Math.max(0, Math.round(rawJarakPulang)) : 0;
        const catatan = cleanUtf8Str(row.Catatan || '', 300);

        const ref = doc(db, 'workspaces', ownerUid, 'absensi', rawAbsensiId);
        const existingDoc = existingAbsensiMap.get(rawAbsensiId);
        if (existingDoc) {
          if (String(existingDoc.jamPulang || '') === '' && jamPulang !== '') {
            const updateData = {
              jamPulang,
              fotoPulang,
              latPulang,
              lngPulang,
              jarakPulangMeter,
              catatan,
              updatedAt: serverTimestamp(),
            };
            ops.push({ type: 'update', ref, data: updateData, approxBytes: estimateDocBytes(updateData) });
            stats.absensi++;
          }
          continue;
        }

        const rawJarakMasuk = Number(row.Jarak_Masuk_Meter);
        const rawTerlambat = Number(row.Terlambat_Menit);
        const data = {
          idAbsensi: rawAbsensiId,
          tanggal,
          idUser,
          namaKaryawan: cleanUtf8Str(row.Nama_Karyawan || idUser, 120) || 'Karyawan',
          role: ['Admin', 'Kasir', 'Teknisi'].includes(String(row.Role)) ? String(row.Role) : 'Kasir',
          statusKehadiran: ['Hadir', 'Terlambat', 'Izin', 'Sakit', 'Tugas Luar'].includes(
            String(row.Status_Kehadiran)
          )
            ? String(row.Status_Kehadiran)
            : 'Hadir',
          jamMasuk,
          fotoMasuk,
          latMasuk: clampLat(Number(row.Lat_Masuk) || 0),
          lngMasuk: clampLng(Number(row.Lng_Masuk) || 0),
          jarakMasukMeter: Number.isFinite(rawJarakMasuk) ? Math.max(0, Math.round(rawJarakMasuk)) : 0,
          lokasiModeMasuk: row.Lokasi_Mode_Masuk === 'wajib' ? 'wajib' : 'bebas',
          terlambatMenit: Number.isFinite(rawTerlambat) ? Math.max(0, Math.trunc(Math.round(rawTerlambat))) : 0,
          jamPulang,
          fotoPulang,
          latPulang,
          lngPulang,
          jarakPulangMeter,
          catatan,
          ownerUid,
          allowedEmails,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        ops.push({ type: 'set', ref, data, approxBytes: estimateDocBytes(data) });
        stats.absensi++;
      }
    }

    if (Array.isArray(payload.Pengaturan)) {
      for (const row of payload.Pengaturan) {
        const key = String(row.Key || '')
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9_]/g, '')
          .slice(0, 64);
        const rawVal = String(row.Value ?? '');
        if (!key || rawVal === '[DATA_BESAR_GUNAKAN_BACKUP_JSON]' || seenSettingsKeys.has(key)) continue;
        seenSettingsKeys.add(key);

        const value = rawVal.slice(0, 350000);
        const ref = doc(db, 'workspaces', ownerUid, 'pengaturan', key);
        if (existingSettingsKeys.has(key)) {
          const updateData = { value, updatedAt: serverTimestamp() };
          ops.push({ type: 'update', ref, data: updateData, approxBytes: estimateDocBytes(updateData) });
        } else {
          const data = {
            key,
            value,
            ownerUid,
            allowedEmails,
            updatedAt: serverTimestamp(),
          };
          ops.push({ type: 'set', ref, data, approxBytes: estimateDocBytes(data) });
        }
        stats.pengaturan++;
      }
    }

    if (Array.isArray(payload.Users)) {
      for (const row of payload.Users) {
        const id = cleanId(row.ID_User || '', 64);
        const username = cleanStr(row.Username || '', 64).toLowerCase().replace(/[^a-z0-9_\-]/g, '');
        if (!id || id.length < 3 || username.length < 3 || seenStaffIds.has(id)) continue;

        const rawPw = String(row.Password || '').trim();
        const backupHash = String(row.PasswordHash || '').trim();
        const backupCipher = String(row.PasswordCipher || '').trim();

        let pwHash = '';
        let pwCipher = '';
        if (rawPw.length >= 6) {
          pwHash = await hashStaffPassword(rawPw);
          pwCipher = await encryptStaffPassword(ownerUid, rawPw);
        } else if (backupHash.length >= 16 && backupHash.length <= 256) {
          pwHash = backupHash;
          pwCipher =
            payload.sourceWorkspaceUid &&
            payload.sourceWorkspaceUid === ownerUid &&
            backupCipher.length <= 512
              ? backupCipher
              : '';
        } else {
          continue;
        }

        seenStaffIds.add(id);
        const ref = doc(db, 'workspaces', ownerUid, 'staff', id);
        const fields = {
          username,
          passwordHash: pwHash,
          passwordCipher: pwCipher,
          namaLengkap: cleanUtf8Str(row.Nama_Lengkap || username, 120) || username,
          role: ['Admin', 'Kasir', 'Teknisi'].includes(String(row.Role)) ? String(row.Role) : 'Kasir',
          status: String(row.Status) === 'Nonaktif' ? 'Nonaktif' : 'Aktif',
          updatedAt: serverTimestamp(),
        };
        if (existingStaffIds.has(id)) {
          ops.push({ type: 'update', ref, data: fields, approxBytes: estimateDocBytes(fields) });
        } else {
          const data = {
            idUser: id,
            ...fields,
            ownerUid,
            allowedEmails,
            createdAt: serverTimestamp(),
          };
          ops.push({ type: 'set', ref, data, approxBytes: estimateDocBytes(data) });
        }
        stats.users++;
      }
    }

    await commitQueuedWrites(ops);
    return stats;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${ownerUid}`);
  }
}

const APP_RESET_PASSCODE = 'RESET';

export async function resetWorkspaceToFreshDoc(
  ownerUid: string,
  passcode: string,
  options?: {
    staffMode?: 'keep_all' | 'keep_current' | 'delete_all';
    currentStaffId?: string;
    resetSettings?: boolean;
  }
): Promise<{
  deletedPelanggan: number;
  deletedPembayaran: number;
  deletedPemasukan: number;
  deletedPengeluaran: number;
  deletedStaff: number;
  deletedAbsensi: number;
  deletedGaji: number;
  deletedPublicInvoices: number;
}> {
  if (String(passcode || '').trim() !== APP_RESET_PASSCODE) {
    throw new Error('Sandi reset salah. Masukkan sandi yang benar untuk mereset aplikasi.');
  }

  const path = `workspaces/${ownerUid}`;
  try {
    const [custSnap, paySnap, inSnap, expSnap, staffSnap, absensiSnap, tarifSnap, kasbonSnap, gajiSnap] =
      await Promise.all([
        getDocs(buildMemberListQuery(ownerUid, 'pelanggan')),
        getDocs(buildMemberListQuery(ownerUid, 'pembayaran')),
        getDocs(buildMemberListQuery(ownerUid, 'pemasukan')),
        getDocs(buildMemberListQuery(ownerUid, 'pengeluaran')),
        getDocs(buildMemberListQuery(ownerUid, 'staff')),
        getDocs(buildMemberListQuery(ownerUid, 'absensi')),
        getDocs(buildMemberListQuery(ownerUid, 'tarifGaji')),
        getDocs(buildMemberListQuery(ownerUid, 'kasbon')).catch(() => ({ docs: [] })),
        getDocs(buildMemberListQuery(ownerUid, 'gaji')),
      ]);

    const currentYm = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    const invoiceIds = new Set<string>();
    const locationIds = new Set<string>();
    const gajiPublicIds = new Set<string>();
    for (const d of custSnap.docs) {
      const custId = String(d.data().idPelanggan || d.id);
      if (custId) {
        invoiceIds.add(cleanId(`${ownerUid}_${custId}_${currentYm}`, 128));
        invoiceIds.add(buildShortInvoiceCode(ownerUid, custId, currentYm));
        locationIds.add(buildShortLocationCode(ownerUid, custId));
      }
    }
    for (const d of paySnap.docs) {
      const custId = String(d.data().idPelanggan || '');
      const bulan = String(d.data().bulanTagihan || '');
      if (custId && bulan) {
        invoiceIds.add(cleanId(`${ownerUid}_${custId}_${bulan}`, 128));
        invoiceIds.add(buildShortInvoiceCode(ownerUid, custId, bulan));
      }
    }
    for (const d of gajiSnap.docs) {
      const slipId = String(d.data().idSlip || d.id);
      if (slipId) {
        gajiPublicIds.add(buildShortGajiCode(ownerUid, slipId));
      }
    }

    const publicRefsToDelete: Array<ReturnType<typeof doc>> = [];
    const invoiceIdList = Array.from(invoiceIds);
    for (let i = 0; i < invoiceIdList.length; i += 25) {
      const chunk = invoiceIdList.slice(i, i + 25);
      const snaps = await Promise.all(
        chunk.map((invId) => getDoc(doc(db, 'publicInvoices', invId)).catch(() => null))
      );
      for (const s of snaps) {
        if (s && s.exists() && String(s.data().ownerUid || '') === ownerUid) {
          publicRefsToDelete.push(s.ref);
        }
      }
    }
    const locationIdList = Array.from(locationIds);
    for (let i = 0; i < locationIdList.length; i += 25) {
      const chunk = locationIdList.slice(i, i + 25);
      const snaps = await Promise.all(
        chunk.map((locId) => getDoc(doc(db, 'publicLocations', locId)).catch(() => null))
      );
      for (const s of snaps) {
        if (s && s.exists() && String(s.data().ownerUid || '') === ownerUid) {
          publicRefsToDelete.push(s.ref);
        }
      }
    }
    const gajiPublicList = Array.from(gajiPublicIds);
    for (let i = 0; i < gajiPublicList.length; i += 25) {
      const chunk = gajiPublicList.slice(i, i + 25);
      const snaps = await Promise.all(
        chunk.map((slipId) => getDoc(doc(db, 'publicGajiSlips', slipId)).catch(() => null))
      );
      for (const s of snaps) {
        if (s && s.exists() && String(s.data().ownerUid || '') === ownerUid) {
          publicRefsToDelete.push(s.ref);
        }
      }
    }

    const staffMode = options?.staffMode || 'keep_current';
    const keepStaffId = options?.currentStaffId || '';
    const staffRefsToDelete = staffSnap.docs
      .filter((d) => {
        if (staffMode === 'delete_all') return true;
        if (staffMode === 'keep_current') return d.id !== keepStaffId;
        return false;
      })
      .map((d) => d.ref);

    const allDeleteRefs = [
      ...custSnap.docs.map((d) => d.ref),
      ...paySnap.docs.map((d) => d.ref),
      ...inSnap.docs.map((d) => d.ref),
      ...expSnap.docs.map((d) => d.ref),
      ...absensiSnap.docs.map((d) => d.ref),
      ...tarifSnap.docs.map((d) => d.ref),
      ...kasbonSnap.docs.map((d) => d.ref),
      ...gajiSnap.docs.map((d) => d.ref),
      ...publicRefsToDelete,
      ...staffRefsToDelete,
    ];

    for (let i = 0; i < allDeleteRefs.length; i += 400) {
      const batch = writeBatch(db);
      const slice = allDeleteRefs.slice(i, i + 400);
      for (const ref of slice) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    if (options?.resetSettings !== false) {
      const defaultsMap: Record<string, string> = Object.fromEntries(DEFAULT_SETTINGS_ENTRIES);
      await updatePengaturanDocs(ownerUid, {
        ...defaultsMap,
        NAMA_ISP: 'NetBill Pro',
        ALAMAT_ISP: '',
        KONTAK_ISP: '',
        DAFTAR_BANK: '[]',
        QRIS_IMAGE: '',
        LINK_INVOICE_BASE: '',
        INFO_REKENING: '',
        THERMAL_BT_DEVICE_ID: '',
        THERMAL_BT_DEVICE_NAME: '',
        THERMAL_BT_SERVICE_UUID: '',
        THERMAL_BT_CHAR_UUID: '',
      });
    }

    return {
      deletedPelanggan: custSnap.size,
      deletedPembayaran: paySnap.size,
      deletedPemasukan: inSnap.size,
      deletedPengeluaran: expSnap.size,
      deletedStaff: staffRefsToDelete.length,
      deletedAbsensi: absensiSnap.size,
      deletedGaji: gajiSnap.size,
      deletedPublicInvoices: publicRefsToDelete.length,
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes('Sandi reset salah')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

