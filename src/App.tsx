import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User as FirebaseUser } from 'firebase/auth';
import {
  AlertTriangle,
  Banknote,
  BarChart3,
  BookOpen,
  Camera,
  ChevronDown,
  Clock,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageCircle,
  Settings,
  Sparkles,
  UserCog,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  Wifi,
  X,
} from 'lucide-react';
import { auth, testConnection } from './firebase.ts';
import {
  autoCloseAbsensiAt2359,
  autoIsolateOverduePelanggan,
  autoRecoverJanjiBayarPelanggan,
  checkWorkspaceHasStaff,
  ensureWorkspaceSeeded,
  findAutoIsolirTargets,
  findAutoOffAbsensiTargets,
  findJanjiBayarRecoveryTargets,
  listAccessibleWorkspaces,
  subscribeAbsensi,
  subscribeGaji,
  subscribeKasbon,
  subscribePelanggan,
  subscribePemasukan,
  subscribePembayaran,
  subscribePengaturan,
  subscribePengeluaran,
  subscribeStaffUsers,
  subscribeTarifGaji,
  subscribeWorkspaceMeta,
  syncPublicInvoiceSnapshot,
  updatePengaturanDocs,
} from './services/firestoreService.ts';
import {
  buildAbsensiOffReminderVoiceText,
  buildAttendanceVoiceText,
  buildAutoIsolirVoiceText,
  buildCustomerVoiceText,
  buildExpenseVoiceText,
  buildPaymentVoiceText,
  buildPemasukanVoiceText,
  isCustomerPending,
  isExpensePending,
  isPaymentCustomerPending,
  isPemasukanPending,
  markAttendanceVoiceHandled,
  markCustomerVoiceHandled,
  markExpenseVoiceHandled,
  markPaymentVoiceHandled,
  markPemasukanVoiceHandled,
  speakAbsensiReminderAnnouncement,
  speakAiText,
  speakAttendanceAnnouncement,
  speakAutoIsolirAnnouncement,
  speakCustomerAnnouncement,
  speakExpenseAnnouncement,
  speakPaymentAnnouncement,
  speakPemasukanAnnouncement,
  speakWithBrowserSpeech,
  stopAiAudio,
  unlockAudioPlayback,
  wasAttendanceVoiceHandled,
  wasCustomerVoiceHandled,
  wasExpenseVoiceHandled,
  wasPaymentVoiceHandled,
  wasPemasukanVoiceHandled,
  type AttendanceVoiceEvent,
} from './utils/aiVoice.ts';
import {
  startBackgroundRuntime,
  stopBackgroundRuntime,
  updateBackgroundRuntimeName,
} from './utils/backgroundRuntime.ts';
import { buildShortInvoiceCode, formatShortDateId, getCurrentMonth, getInstallMonth, getTodayDate } from './utils/format.ts';
import { LoginView } from './components/LoginView.tsx';
import { PublicInvoiceView } from './components/PublicInvoiceView.tsx';
import { PublicLocationView } from './components/PublicLocationView.tsx';
import { PublicGajiSlipView } from './components/PublicGajiSlipView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { PembayaranView } from './components/PembayaranView.tsx';
import { TagihanWaView } from './components/TagihanWaView.tsx';
import { PelangganView } from './components/PelangganView.tsx';
import { AbsensiView } from './components/AbsensiView.tsx';
import { GajiView } from './components/GajiView.tsx';
import { PengeluaranLaporanView } from './components/PengeluaranLaporanView.tsx';
import { PanduanView } from './components/PanduanView.tsx';
import { PengaturanView } from './components/PengaturanView.tsx';
import { PetugasView } from './components/PetugasView.tsx';
import { ResetView } from './components/ResetView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import {
  OfflineIndicator,
  OnlineRequiredGate,
  useNetworkAccess,
} from './components/OfflineIndicator.tsx';
import type {
  AbsensiRecord,
  GajiSlip,
  KasbonRecord,
  Pelanggan,
  Pemasukan,
  Pembayaran,
  Pengeluaran,
  SettingsMap,
  TarifGaji,
  ThemeMode,
  UserAccount,
  UserRole,
  WorkspaceSummary,
} from './types.ts';

type NavKey =
  | 'dashboard'
  | 'pembayaran'
  | 'tagihan'
  | 'pelanggan'
  | 'absensi'
  | 'gaji'
  | 'petugas'
  | 'keuangan'
  | 'laporan'
  | 'panduan'
  | 'pengaturan'
  | 'reset';

interface InvoiceRouteState {
  active: boolean;
  shortId?: string;
  workspaceUid?: string;
  customerId: string;
  bulan: string;
  trxId?: string;
}

interface WelcomeNoticeState {
  title: string;
  greeting: string;
  subtitle: string;
  voiceStatus: 'idle' | 'speaking' | 'fallback-browser' | 'disabled' | 'error';
  voiceInfo?: string;
}

function getTimeSalutation(): string {
  const hour = new Date().getHours();
  if (hour >= 4 && hour < 11) return 'Selamat pagi';
  if (hour >= 11 && hour < 15) return 'Selamat siang';
  if (hour >= 15 && hour < 18) return 'Selamat sore';
  return 'Selamat malam';
}

const STAFF_SESSION_PREFIX = 'netbill_staff_session_';
const NAV_STORAGE_PREFIX = 'netbill_nav_';
const BULAN_STORAGE_PREFIX = 'netbill_bulan_';
const SHARE_UNLOCK_PREFIX = 'netbill_ws_unlock_';
const PRELOGIN_THEME_KEY = 'netbill_prelogin_theme';
const VALID_NAV_KEYS: NavKey[] = [
  'dashboard',
  'pembayaran',
  'tagihan',
  'pelanggan',
  'absensi',
  'gaji',
  'petugas',
  'keuangan',
  'laporan',
  'panduan',
  'pengaturan',
  'reset',
];

function safeStorageGet(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore restricted storage / quota errors
  }
}

function safeStorageRemove(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore restricted storage errors
  }
}

function readSavedBulanForCurrentCalendar(uid: string): string | null {
  const raw = safeStorageGet(`${BULAN_STORAGE_PREFIX}${uid}`);
  if (!raw) return null;
  const currentRealMonth = getCurrentMonth();
  try {
    const parsed = JSON.parse(raw) as { bulan?: unknown; realMonth?: unknown };
    if (
      parsed &&
      typeof parsed === 'object' &&
      parsed.realMonth === currentRealMonth &&
      typeof parsed.bulan === 'string' &&
      /^\d{4}-\d{2}$/.test(parsed.bulan)
    ) {
      return parsed.bulan;
    }
  } catch {
    // Legacy plain YYYY-MM strings from earlier months should roll over to current month
  }
  return null;
}

function saveBulanForCurrentCalendar(uid: string, targetBulan: string): void {
  safeStorageSet(
    `${BULAN_STORAGE_PREFIX}${uid}`,
    JSON.stringify({ bulan: targetBulan, realMonth: getCurrentMonth() })
  );
}

function readUnlockedShareMap(fbUid: string): Record<string, string> {
  try {
    const raw = safeStorageGet(`${SHARE_UNLOCK_PREFIX}${fbUid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.length > 0) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function readSavedStaffSession(fbUid: string, workspaceUid: string): UserAccount | null {
  try {
    const raw = safeStorageGet(`${STAFF_SESSION_PREFIX}${fbUid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { workspaceUid?: string; user?: UserAccount };
    if (
      parsed?.workspaceUid === workspaceUid &&
      parsed.user &&
      typeof parsed.user.ID_User === 'string' &&
      typeof parsed.user.Username === 'string' &&
      ['Admin', 'Kasir', 'Teknisi'].includes(parsed.user.Role)
    ) {
      return parsed.user;
    }
  } catch {
    // ignore corrupted session
  }
  return null;
}

function saveStaffSession(fbUid: string, workspaceUid: string, staffUser: UserAccount): void {
  const { Password_Cipher: _omit, ...safeUser } = staffUser;
  safeStorageSet(`${STAFF_SESSION_PREFIX}${fbUid}`, JSON.stringify({ workspaceUid, user: safeUser }));
}

function clearStaffSession(fbUid: string): void {
  safeStorageRemove(`${STAFF_SESSION_PREFIX}${fbUid}`);
  safeStorageRemove(`${NAV_STORAGE_PREFIX}${fbUid}`);
}

function getInitialGajiRoute(): { active: boolean; slipId: string } {
  if (typeof window === 'undefined') {
    return { active: false, slipId: '' };
  }
  const path = window.location.pathname;
  const gajiMatch = path.match(/(?:^|\/)g\/([a-zA-Z0-9_-]{3,128})\/?$/);
  if (gajiMatch) {
    return { active: true, slipId: gajiMatch[1] };
  }
  const params = new URLSearchParams(window.location.search);
  const gajiParam = params.get('gaji') || '';
  if (gajiParam && !params.has('app')) {
    return { active: true, slipId: gajiParam };
  }
  return { active: false, slipId: '' };
}

function getInitialLocationRoute(): { active: boolean; locationId: string } {
  if (typeof window === 'undefined') {
    return { active: false, locationId: '' };
  }
  const path = window.location.pathname;
  const locMatch = path.match(/(?:^|\/)l\/([a-zA-Z0-9_-]{5,128})\/?$/);
  if (locMatch) {
    return { active: true, locationId: locMatch[1] };
  }
  const params = new URLSearchParams(window.location.search);
  const locParam = params.get('loc') || '';
  if (locParam && !params.has('app')) {
    return { active: true, locationId: locParam };
  }
  return { active: false, locationId: '' };
}

function getInitialInvoiceRoute(): InvoiceRouteState {
  if (typeof window === 'undefined') {
    return { active: false, customerId: '', bulan: getCurrentMonth() };
  }
  const path = window.location.pathname;
  const shortMatch = path.match(/(?:^|\/)n\/([a-zA-Z0-9_-]{5,128})\/?$/);
  if (shortMatch) {
    return {
      active: true,
      shortId: shortMatch[1],
      customerId: '',
      bulan: getCurrentMonth(),
    };
  }
  const params = new URLSearchParams(window.location.search);
  const w = params.get('w') || '';
  const id = params.get('id') || '';
  const trx = params.get('trx') || '';
  const bulan = params.get('bulan') || getCurrentMonth();
  const isExec = path === '/exec' || path.endsWith('/exec') || params.has('invoice');
  if (isExec || (id && !params.has('app'))) {
    return {
      active: true,
      workspaceUid: w || undefined,
      customerId: id || 'PLG-001',
      bulan,
      trxId: trx || undefined,
    };
  }
  return { active: false, customerId: '', bulan: getCurrentMonth() };
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');
  const [accessibleWorkspaces, setAccessibleWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [selectedWorkspaceUid, setSelectedWorkspaceUid] = useState('');
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceSummary | null>(null);
  const [unlockedShareMap, setUnlockedShareMap] = useState<Record<string, string>>({});
  const [hasStaff, setHasStaff] = useState(false);

  const [user, setUser] = useState<UserAccount | null>(null);
  const [activeNav, setActiveNav] = useState<NavKey>('dashboard');
  const [bulan, setBulan] = useState(getCurrentMonth());

  const [pelangganList, setPelangganList] = useState<Pelanggan[]>([]);
  const [pembayaranList, setPembayaranList] = useState<Pembayaran[]>([]);
  const [pelangganLoadedUid, setPelangganLoadedUid] = useState('');
  const [pembayaranLoadedUid, setPembayaranLoadedUid] = useState('');
  const [absensiLoadedUid, setAbsensiLoadedUid] = useState('');
  const [todayTick, setTodayTick] = useState(() => getTodayDate());
  const [clockTimeTick, setClockTimeTick] = useState(() => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });
  const autoIsolirRunningRef = useRef(false);
  const autoIsolirLastSigRef = useRef('');
  const autoOffRunningRef = useRef(false);
  const autoOffLastSigRef = useRef('');
  const janjiRecoverRunningRef = useRef(false);
  const janjiRecoverLastSigRef = useRef('');
  const isolirSummaryNotifiedKeyRef = useRef('');
  const [autoIsolirAlert, setAutoIsolirAlert] = useState<{
    mode: 'auto-isolated' | 'due-today-summary';
    title: string;
    message: string;
    voiceText: string;
    count: number;
    dateStr: string;
  } | null>(null);
  const [clockOutReminderAlert, setClockOutReminderAlert] = useState<{
    title: string;
    message: string;
    voiceText: string;
    dateStr: string;
  } | null>(null);
  const [pengeluaranList, setPengeluaranList] = useState<Pengeluaran[]>([]);
  const [pemasukanList, setPemasukanList] = useState<Pemasukan[]>([]);
  const [tarifGajiList, setTarifGajiList] = useState<TarifGaji[]>([]);
  const [gajiList, setGajiList] = useState<GajiSlip[]>([]);
  const [kasbonList, setKasbonList] = useState<KasbonRecord[]>([]);
  const [kasbonSyncError, setKasbonSyncError] = useState('');
  const [gajiToast, setGajiToast] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [absensiList, setAbsensiList] = useState<AbsensiRecord[]>([]);
  const [absensiSyncError, setAbsensiSyncError] = useState('');
  const [staffUsers, setStaffUsers] = useState<UserAccount[]>([]);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [settings, setSettings] = useState<Partial<SettingsMap>>({
    NAMA_ISP: 'NetBill Pro',
    THEME_MODE: 'dark',
    AI_VOICE_ENABLED: 'true',
    AI_VOICE_NAME: 'Kore',
    AI_VOICE_ENGINE: 'gemini',
  });

  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    const preLogin = safeStorageGet(PRELOGIN_THEME_KEY);
    if (preLogin === 'light' || preLogin === 'dark' || preLogin === 'glass') return preLogin;
    const saved = safeStorageGet('netbill_theme');
    if (saved === 'light' || saved === 'dark' || saved === 'glass') return saved;
    return 'dark';
  });
  const pendingPreLoginThemeRef = useRef<ThemeMode | null>(
    (() => {
      const saved = safeStorageGet(PRELOGIN_THEME_KEY);
      return saved === 'light' || saved === 'dark' || saved === 'glass' ? saved : null;
    })()
  );
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [logoutMenuOpen, setLogoutMenuOpen] = useState(false);
  const logoutMenuRef = useRef<HTMLDivElement | null>(null);
  const [preselectedCustomer, setPreselectedCustomer] = useState<Pelanggan | null>(null);
  const [publicInvoice, setPublicInvoice] = useState<InvoiceRouteState>(getInitialInvoiceRoute);
  const [publicLocation, setPublicLocation] = useState(getInitialLocationRoute);
  const [publicGaji, setPublicGaji] = useState(getInitialGajiRoute);
  const [welcomeNotice, setWelcomeNotice] = useState<WelcomeNoticeState | null>(null);
  const network = useNetworkAccess();
  const settingsRef = useRef<Partial<SettingsMap>>(settings);
  const isAuthenticatedRef = useRef(false);
  useEffect(() => {
    settingsRef.current = settings;
    updateBackgroundRuntimeName(settings.NAMA_ISP);
  }, [settings]);

  useEffect(() => {
    const authed = Boolean(firebaseUser && user);
    isAuthenticatedRef.current = authed && network.status === 'online';
    if (network.status !== 'online') {
      stopAiAudio();
      stopBackgroundRuntime();
      return;
    }
    if (authed && settings.AI_VOICE_ENABLED !== 'false') {
      startBackgroundRuntime(settings.NAMA_ISP);
    } else {
      stopBackgroundRuntime();
    }
  }, [firebaseUser, user, settings.AI_VOICE_ENABLED, settings.NAMA_ISP, network.status]);

  useEffect(() => {
    const handleFirstInteraction = () => {
      if (settingsRef.current.AI_VOICE_ENABLED !== 'false') {
        unlockAudioPlayback();
        if (isAuthenticatedRef.current) {
          startBackgroundRuntime(settingsRef.current.NAMA_ISP);
        }
      }
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'touchstart', 'click', 'keydown'];
    events.forEach((evt) => window.addEventListener(evt, handleFirstInteraction, { passive: true }));
    return () => {
      events.forEach((evt) => window.removeEventListener(evt, handleFirstInteraction));
    };
  }, []);

  useEffect(() => {
    const onQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  useEffect(() => {
    if (!logoutMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (logoutMenuRef.current && !logoutMenuRef.current.contains(e.target as Node)) {
        setLogoutMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [logoutMenuOpen]);

  useEffect(() => {
    if (network.status === 'online') {
      void testConnection();
    }
  }, [network.status]);

  useEffect(() => {
    const handlePopState = () => {
      setPublicInvoice(getInitialInvoiceRoute());
      setPublicLocation(getInitialLocationRoute());
      setPublicGaji(getInitialGajiRoute());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const openPublicLocationView = useCallback((locationId: string) => {
    if (!locationId) return;
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', `/l/${locationId}`);
    }
    setPublicLocation({ active: true, locationId });
  }, []);

  const openPublicInvoiceView = useCallback((next: Omit<InvoiceRouteState, 'active'>) => {
    const resolvedCustomerId = next.customerId || 'PLG-001';
    const resolvedBulan = next.bulan || getCurrentMonth();
    const shortId =
      next.shortId ||
      (next.workspaceUid
        ? buildShortInvoiceCode(next.workspaceUid, resolvedCustomerId, resolvedBulan)
        : undefined);

    if (shortId) {
      if (typeof window !== 'undefined') {
        window.history.pushState({}, '', `/n/${shortId}`);
      }
      setPublicInvoice({
        active: true,
        shortId,
        workspaceUid: next.workspaceUid,
        customerId: resolvedCustomerId,
        bulan: resolvedBulan,
        trxId: next.trxId,
      });
      return;
    }

    const params = new URLSearchParams();
    if (next.workspaceUid) params.set('w', next.workspaceUid);
    params.set('id', resolvedCustomerId);
    params.set('bulan', resolvedBulan);
    if (next.trxId) params.set('trx', next.trxId);
    const nextUrl = `/exec?${params.toString()}`;
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', nextUrl);
    }
    setPublicInvoice({
      active: true,
      workspaceUid: next.workspaceUid,
      customerId: resolvedCustomerId,
      bulan: resolvedBulan,
      trxId: next.trxId,
    });
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'glass-mode');
    if (themeMode === 'dark') {
      root.classList.add('dark');
    } else if (themeMode === 'glass') {
      root.classList.add('dark', 'glass-mode');
    }
    safeStorageSet('netbill_theme', themeMode);
  }, [themeMode]);

  const refreshWorkspaces = useCallback(async (fbUser: FirebaseUser | null) => {
    if (!fbUser) return;
    const list = await listAccessibleWorkspaces(fbUser.uid, fbUser.email || '');
    setAccessibleWorkspaces(list);
    setSelectedWorkspaceUid((prev) => {
      const savedWs = safeStorageGet(`netbill_ws_${fbUser.uid}`);
      if (prev && list.some((w) => w.ownerUid === prev)) return prev;
      if (savedWs && list.some((w) => w.ownerUid === savedWs)) return savedWs;
      return fbUser.uid;
    });
  }, []);

  const initializeFirebaseWorkspace = useCallback(
    async (fbUser: FirebaseUser | null) => {
      if (!fbUser) return;
      setWorkspaceLoading(true);
      setWorkspaceError('');
      try {
        const res = await ensureWorkspaceSeeded(fbUser.uid, fbUser.email || '');
        if (res.seededDefaultStaff) {
          setHasStaff(true);
        }
        await refreshWorkspaces(fbUser);
      } catch (err) {
        setWorkspaceError(
          (err as Error).message || 'Gagal menyiapkan ruang kerja Cloud Firestore. Silakan coba lagi.'
        );
      } finally {
        setWorkspaceLoading(false);
      }
    },
    [refreshWorkspaces]
  );

  // Listen to Firebase Auth state (Google Cloud Workspace session)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setFirebaseUser(null);
        setUser(null);
        setHasStaff(false);
        setWorkspaceError('');
        setAccessibleWorkspaces([]);
        setSelectedWorkspaceUid('');
        setActiveWorkspace(null);
        setUnlockedShareMap({});
        setPelangganList([]);
        setPembayaranList([]);
        setPengeluaranList([]);
        setPemasukanList([]);
        setTarifGajiList([]);
        setGajiList([]);
        setKasbonList([]);
        setKasbonSyncError('');
        setAbsensiList([]);
        setAbsensiLoadedUid('');
        setAbsensiSyncError('');
        setClockOutReminderAlert(null);
        setStaffUsers([]);
        setAuthReady(true);
        return;
      }

      const savedWs = safeStorageGet(`netbill_ws_${fbUser.uid}`) || fbUser.uid;
      const savedStaff = readSavedStaffSession(fbUser.uid, savedWs);
      const savedNav = safeStorageGet(`${NAV_STORAGE_PREFIX}${fbUser.uid}`) as NavKey | null;
      const savedBulan = readSavedBulanForCurrentCalendar(fbUser.uid);

      setUnlockedShareMap(readUnlockedShareMap(fbUser.uid));
      setSelectedWorkspaceUid(savedWs);
      if (savedStaff) {
        setUser(savedStaff);
        setHasStaff(true);
      }
      if (savedNav && VALID_NAV_KEYS.includes(savedNav)) {
        setActiveNav(savedNav);
      }
      setBulan(savedBulan || getCurrentMonth());

      setFirebaseUser(fbUser);
      setAuthReady(true);

      await initializeFirebaseWorkspace(fbUser);
    });
    return () => unsub();
  }, [initializeFirebaseWorkspace]);

  // Check staff readiness & subscribe workspace metadata whenever selectedWorkspaceUid changes
  useEffect(() => {
    if (!firebaseUser || !selectedWorkspaceUid) return;
    safeStorageSet(`netbill_ws_${firebaseUser.uid}`, selectedWorkspaceUid);
    setWorkspaceLoading(true);
    setWorkspaceError('');
    checkWorkspaceHasStaff(selectedWorkspaceUid)
      .then((exists) => setHasStaff(exists))
      .catch((err) => {
        setHasStaff(false);
        setWorkspaceError(
          (err as Error).message || 'Gagal memeriksa data staff di ruang kerja ini.'
        );
      })
      .finally(() => setWorkspaceLoading(false));

    const unsubMeta = subscribeWorkspaceMeta(selectedWorkspaceUid, firebaseUser.uid, (meta) => {
      setActiveWorkspace(meta);
      if (meta) {
        setAccessibleWorkspaces((prev) => {
          const exists = prev.some((w) => w.ownerUid === meta.ownerUid);
          if (!exists) return [...prev, meta];
          return prev.map((w) => (w.ownerUid === meta.ownerUid ? meta : w));
        });
      }
    });

    return () => unsubMeta();
  }, [firebaseUser?.uid, selectedWorkspaceUid]);

  const activeWorkspaceUid = selectedWorkspaceUid || firebaseUser?.uid || '';

  // Attach real-time Firestore listeners once both Google workspace & custom username login succeed
  useEffect(() => {
    if (!firebaseUser || !user || !activeWorkspaceUid) return;
    const uid = activeWorkspaceUid;
    let pelangganInitialized = false;
    let prevPelangganMap = new Map<string, Pelanggan>();
    const unsub1 = subscribePelanggan(uid, (nextList) => {
      if (!pelangganInitialized) {
        pelangganInitialized = true;
        prevPelangganMap = new Map(nextList.map((item) => [item.ID_Pelanggan, item]));
        setPelangganList(nextList);
        setPelangganLoadedUid(uid);
        return;
      }

      const prevSnapshot = prevPelangganMap;
      prevPelangganMap = new Map(nextList.map((item) => [item.ID_Pelanggan, item]));
      setPelangganList(nextList);

      const curSettings = settingsRef.current;
      if (curSettings.AI_VOICE_ENABLED === 'false') return;
      const voiceName = curSettings.AI_VOICE_NAME || 'Kore';
      const engine = curSettings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';

      const newRemoteCustomers: Pelanggan[] = [];
      const updatedRemoteCustomers: Array<{
        cust: Pelanggan;
        kind: 'status' | 'janji';
        wasIsolirToActive: boolean;
      }> = [];

      for (const c of nextList) {
        const prev = prevSnapshot.get(c.ID_Pelanggan);
        if (!prev) {
          if (isCustomerPending(`new:${c.Nama}`) || wasCustomerVoiceHandled(c.ID_Pelanggan)) {
            markCustomerVoiceHandled(c.ID_Pelanggan);
            continue;
          }
          newRemoteCustomers.push(c);
        } else if (
          !isCustomerPending(c.ID_Pelanggan) &&
          !wasCustomerVoiceHandled(c.ID_Pelanggan)
        ) {
          if (prev.Status_Layanan !== c.Status_Layanan) {
            updatedRemoteCustomers.push({
              cust: c,
              kind: 'status',
              wasIsolirToActive:
                prev.Status_Layanan === 'Isolir' && c.Status_Layanan === 'Aktif',
            });
          } else if (c.Janji_Bayar && prev.Janji_Bayar !== c.Janji_Bayar) {
            updatedRemoteCustomers.push({
              cust: c,
              kind: 'janji',
              wasIsolirToActive: false,
            });
          }
        }
      }

      if (newRemoteCustomers.length > 3) {
        for (const c of newRemoteCustomers) markCustomerVoiceHandled(c.ID_Pelanggan);
        void speakCustomerAnnouncement(
          `Perhatian, terdapat ${newRemoteCustomers.length} data pelanggan baru ditambahkan.`,
          voiceName,
          engine
        );
      } else {
        for (const c of newRemoteCustomers) {
          markCustomerVoiceHandled(c.ID_Pelanggan);
          const text = buildCustomerVoiceText('baru', {
            nama: c.Nama,
            paket: c.Paket_Internet,
            isRemote: true,
          });
          void speakCustomerAnnouncement(text, voiceName, engine);
        }
      }

      for (const item of updatedRemoteCustomers.slice(0, 3)) {
        const { cust, kind, wasIsolirToActive } = item;
        if (wasIsolirToActive) {
          window.setTimeout(() => {
            if (
              wasCustomerVoiceHandled(cust.ID_Pelanggan) ||
              isCustomerPending(cust.ID_Pelanggan)
            ) {
              return;
            }
            markCustomerVoiceHandled(cust.ID_Pelanggan);
            const text = buildCustomerVoiceText('status', {
              nama: cust.Nama,
              status: cust.Status_Layanan,
              isRemote: true,
            });
            void speakCustomerAnnouncement(text, voiceName, engine);
          }, 350);
        } else {
          markCustomerVoiceHandled(cust.ID_Pelanggan);
          const text = buildCustomerVoiceText(kind, {
            nama: cust.Nama,
            status: cust.Status_Layanan,
            janjiBayar: cust.Janji_Bayar || undefined,
            isRemote: true,
          });
          void speakCustomerAnnouncement(text, voiceName, engine);
        }
      }
    });
    let pembayaranInitialized = false;
    let prevPembayaranIds = new Set<string>();
    const unsub2 = subscribePembayaran(uid, (nextList) => {
      if (!pembayaranInitialized) {
        pembayaranInitialized = true;
        prevPembayaranIds = new Set(nextList.map((item) => item.ID_Transaksi));
        setPembayaranList(nextList);
        setPembayaranLoadedUid(uid);
        return;
      }

      const newPayments = nextList.filter((item) => !prevPembayaranIds.has(item.ID_Transaksi));
      prevPembayaranIds = new Set(nextList.map((item) => item.ID_Transaksi));
      setPembayaranList(nextList);

      if (newPayments.length === 0) return;

      for (const p of newPayments) {
        markCustomerVoiceHandled(p.ID_Pelanggan, 15_000);
      }

      const curSettings = settingsRef.current;
      if (curSettings.AI_VOICE_ENABLED === 'false') return;

      const voiceName = curSettings.AI_VOICE_NAME || 'Kore';
      const engine = curSettings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';

      const remoteGroups = new Map<
        string,
        {
          trxIds: string[];
          namaPelanggan: string;
          totalNominal: number;
          metodeBayar: string;
          petugasPenerima: string;
        }
      >();

      for (const p of newPayments) {
        if (wasPaymentVoiceHandled(p.ID_Transaksi)) continue;
        if (isPaymentCustomerPending(p.ID_Pelanggan, p.Tanggal_Bayar)) {
          markPaymentVoiceHandled([p.ID_Transaksi]);
          continue;
        }
        const groupKey = `${p.ID_Pelanggan}::${p.Tanggal_Bayar}::${p.Metode_Bayar}::${p.Petugas_Penerima}`;
        const existing = remoteGroups.get(groupKey);
        if (existing) {
          existing.trxIds.push(p.ID_Transaksi);
          existing.totalNominal += p.Nominal_Bayar;
        } else {
          remoteGroups.set(groupKey, {
            trxIds: [p.ID_Transaksi],
            namaPelanggan: p.Nama_Pelanggan,
            totalNominal: p.Nominal_Bayar,
            metodeBayar: p.Metode_Bayar,
            petugasPenerima: p.Petugas_Penerima,
          });
        }
      }

      if (remoteGroups.size === 0) return;

      for (const grp of remoteGroups.values()) {
        markPaymentVoiceHandled(grp.trxIds);
      }

      const groupsToSpeak = Array.from(remoteGroups.values()).slice(0, 3);
      for (const grp of groupsToSpeak) {
        const text = buildPaymentVoiceText({
          namaPelanggan: grp.namaPelanggan,
          totalNominal: grp.totalNominal,
          metodeBayar: grp.metodeBayar,
          monthCount: grp.trxIds.length,
          petugasPenerima: grp.petugasPenerima,
          isRemote: true,
        });
        void speakPaymentAnnouncement(text, voiceName, engine);
      }
    });
    let pengeluaranInitialized = false;
    let prevPengeluaranIds = new Set<string>();
    const unsub3 = subscribePengeluaran(uid, (nextList) => {
      if (!pengeluaranInitialized) {
        pengeluaranInitialized = true;
        prevPengeluaranIds = new Set(nextList.map((item) => item.ID_Pengeluaran));
        setPengeluaranList(nextList);
        return;
      }

      const newExpenses = nextList.filter((item) => !prevPengeluaranIds.has(item.ID_Pengeluaran));
      prevPengeluaranIds = new Set(nextList.map((item) => item.ID_Pengeluaran));
      setPengeluaranList(nextList);

      if (newExpenses.length === 0) return;

      const curSettings = settingsRef.current;
      if (curSettings.AI_VOICE_ENABLED === 'false') return;
      const voiceName = curSettings.AI_VOICE_NAME || 'Kore';
      const engine = curSettings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';

      const remoteExpenses = newExpenses.filter((exp) => {
        if (wasExpenseVoiceHandled(exp.ID_Pengeluaran)) return false;
        if (
          user.Role !== 'Admin' &&
          (exp.Kategori === 'Kasbon Karyawan' || exp.Kategori === 'Gaji & Operasional')
        ) {
          markExpenseVoiceHandled([exp.ID_Pengeluaran]);
          return false;
        }
        if (isExpensePending(exp.Tanggal, exp.Kategori, exp.Nominal)) {
          markExpenseVoiceHandled([exp.ID_Pengeluaran]);
          return false;
        }
        return true;
      });

      if (remoteExpenses.length === 0) return;
      markExpenseVoiceHandled(remoteExpenses.map((e) => e.ID_Pengeluaran));

      if (remoteExpenses.length > 3) {
        const total = remoteExpenses.reduce((sum, e) => sum + (Number(e.Nominal) || 0), 0);
        void speakExpenseAnnouncement(
          `Perhatian, terdapat ${remoteExpenses.length} catatan pengeluaran baru sebesar ${total} rupiah.`,
          voiceName,
          engine
        );
        return;
      }

      for (const exp of remoteExpenses) {
        const text = buildExpenseVoiceText({
          kategori: exp.Kategori,
          keterangan: exp.Keterangan,
          nominal: exp.Nominal,
          isRemote: true,
        });
        void speakExpenseAnnouncement(text, voiceName, engine);
      }
    });
    const unsub4 = subscribePengaturan(uid, (map) => {
      const pendingPreLogin = pendingPreLoginThemeRef.current;
      if (pendingPreLogin) {
        setThemeMode(pendingPreLogin);
        setSettings({ ...map, THEME_MODE: pendingPreLogin });
        if (map.THEME_MODE === pendingPreLogin) {
          pendingPreLoginThemeRef.current = null;
          safeStorageRemove(PRELOGIN_THEME_KEY);
        } else {
          updatePengaturanDocs(uid, { THEME_MODE: pendingPreLogin }).catch(() => {});
        }
        return;
      }
      setSettings(map);
      if (map.THEME_MODE === 'light' || map.THEME_MODE === 'dark' || map.THEME_MODE === 'glass') {
        setThemeMode(map.THEME_MODE);
      }
    });
    const unsub5 = subscribeStaffUsers(uid, setStaffUsers);
    let absensiInitialized = false;
    let prevAbsensiMap = new Map<string, AbsensiRecord>();
    const unsub6 = subscribeAbsensi(
      uid,
      (nextList) => {
        if (!absensiInitialized) {
          absensiInitialized = true;
          setAbsensiLoadedUid(uid);
          prevAbsensiMap = new Map(nextList.map((item) => [item.ID_Absensi, item]));
          setAbsensiList(nextList);
          return;
        }

        const today = getTodayDate();
        const curSettings = settingsRef.current;
        const voiceEnabled = curSettings.AI_VOICE_ENABLED !== 'false';
        const voiceName = curSettings.AI_VOICE_NAME || 'Kore';
        const engine = curSettings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';

        if (voiceEnabled) {
          let queuedCount = 0;
          for (const rec of nextList) {
            if (queuedCount >= 3) break;
            if (rec.Tanggal !== today) continue;
            const prev = prevAbsensiMap.get(rec.ID_Absensi);

            if (!prev) {
              const key = `masuk:${rec.ID_Absensi}`;
              if (!wasAttendanceVoiceHandled(key)) {
                markAttendanceVoiceHandled(key);
                const voiceEvent: AttendanceVoiceEvent =
                  rec.Status_Kehadiran === 'Izin'
                    ? 'izin'
                    : rec.Status_Kehadiran === 'Sakit'
                    ? 'sakit'
                    : rec.Status_Kehadiran === 'Tugas Luar'
                    ? 'tugas_luar'
                    : 'masuk';
                const text = buildAttendanceVoiceText(voiceEvent, {
                  nama: rec.Nama_Karyawan,
                  jam: rec.Jam_Masuk || undefined,
                  terlambatMenit: rec.Terlambat_Menit,
                  isRemote: true,
                });
                void speakAttendanceAnnouncement(text, voiceName, engine);
                queuedCount++;
              }
            } else if (!prev.Jam_Pulang && rec.Jam_Pulang) {
              const key = `keluar:${rec.ID_Absensi}`;
              if (!wasAttendanceVoiceHandled(key)) {
                markAttendanceVoiceHandled(key);
                const text = buildAttendanceVoiceText('keluar', {
                  nama: rec.Nama_Karyawan,
                  jam: rec.Jam_Pulang,
                  isRemote: true,
                });
                void speakAttendanceAnnouncement(text, voiceName, engine);
                queuedCount++;
              }
            } else if (
              prev.Status_Kehadiran !== rec.Status_Kehadiran &&
              (rec.Status_Kehadiran === 'Izin' ||
                rec.Status_Kehadiran === 'Sakit' ||
                rec.Status_Kehadiran === 'Tugas Luar')
            ) {
              const key = `status:${rec.ID_Absensi}:${rec.Status_Kehadiran}`;
              if (!wasAttendanceVoiceHandled(key)) {
                markAttendanceVoiceHandled(key);
                const voiceEvent: AttendanceVoiceEvent =
                  rec.Status_Kehadiran === 'Izin'
                    ? 'izin'
                    : rec.Status_Kehadiran === 'Sakit'
                    ? 'sakit'
                    : 'tugas_luar';
                const text = buildAttendanceVoiceText(voiceEvent, {
                  nama: rec.Nama_Karyawan,
                  jam: rec.Jam_Masuk || undefined,
                  isRemote: true,
                });
                void speakAttendanceAnnouncement(text, voiceName, engine);
                queuedCount++;
              }
            }
          }
        }

        prevAbsensiMap = new Map(nextList.map((item) => [item.ID_Absensi, item]));
        setAbsensiList(nextList);
      },
      setAbsensiSyncError
    );

    let pemasukanInitialized = false;
    let prevPemasukanIds = new Set<string>();
    const unsub7 = subscribePemasukan(uid, (nextList) => {
      if (!pemasukanInitialized) {
        pemasukanInitialized = true;
        prevPemasukanIds = new Set(nextList.map((item) => item.ID_Pemasukan));
        setPemasukanList(nextList);
        return;
      }

      const newIncomes = nextList.filter((item) => !prevPemasukanIds.has(item.ID_Pemasukan));
      prevPemasukanIds = new Set(nextList.map((item) => item.ID_Pemasukan));
      setPemasukanList(nextList);

      if (newIncomes.length === 0) return;

      const curSettings = settingsRef.current;
      if (curSettings.AI_VOICE_ENABLED === 'false') return;
      const voiceName = curSettings.AI_VOICE_NAME || 'Kore';
      const engine = curSettings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';

      const remoteIncomes = newIncomes.filter((inc) => {
        if (wasPemasukanVoiceHandled(inc.ID_Pemasukan)) return false;
        if (user.Role !== 'Admin' && inc.Kategori === 'Pengembalian Kasbon') {
          markPemasukanVoiceHandled([inc.ID_Pemasukan]);
          return false;
        }
        if (isPemasukanPending(inc.Tanggal, inc.Kategori, inc.Nominal)) {
          markPemasukanVoiceHandled([inc.ID_Pemasukan]);
          return false;
        }
        return true;
      });

      if (remoteIncomes.length === 0) return;
      markPemasukanVoiceHandled(remoteIncomes.map((i) => i.ID_Pemasukan));

      if (remoteIncomes.length > 3) {
        const total = remoteIncomes.reduce((sum, i) => sum + (Number(i.Nominal) || 0), 0);
        void speakPemasukanAnnouncement(
          `Perhatian, terdapat ${remoteIncomes.length} catatan uang masuk baru sebesar ${total} rupiah.`,
          voiceName,
          engine
        );
        return;
      }

      for (const inc of remoteIncomes) {
        const text = buildPemasukanVoiceText({
          kategori: inc.Kategori,
          keterangan: inc.Keterangan,
          nominal: inc.Nominal,
          metodeBayar: inc.Metode_Bayar,
          isRemote: true,
        });
        void speakPemasukanAnnouncement(text, voiceName, engine);
      }
    });

    const unsub8 =
      user.Role === 'Admin'
        ? subscribeTarifGaji(uid, setTarifGajiList)
        : (() => {
            setTarifGajiList([]);
            return () => {};
          })();

    const unsub9 = subscribeGaji(uid, (nextList) => {
      setGajiList(
        user.Role === 'Admin'
          ? nextList
          : nextList.filter((slip) => slip.ID_User === user.ID_User)
      );
    });

    const unsub10 = subscribeKasbon(
      uid,
      (nextList) => {
        setKasbonSyncError('');
        setKasbonList(
          user.Role === 'Admin'
            ? nextList
            : nextList.filter((k) => k.ID_User === user.ID_User)
        );
      },
      (err) => {
        setKasbonSyncError(err instanceof Error ? err.message : String(err || ''));
      }
    );

    return () => {
      setPelangganLoadedUid('');
      setPembayaranLoadedUid('');
      setAbsensiLoadedUid('');
      autoIsolirLastSigRef.current = '';
      autoOffLastSigRef.current = '';
      janjiRecoverLastSigRef.current = '';
      isolirSummaryNotifiedKeyRef.current = '';
      setAutoIsolirAlert(null);
      setClockOutReminderAlert(null);
      unsub1();
      unsub2();
      unsub3();
      unsub4();
      unsub5();
      unsub6();
      unsub7();
      unsub8();
      unsub9();
      unsub10();
    };
  }, [firebaseUser?.uid, user?.ID_User, user?.Role, activeWorkspaceUid]);

  // Keep today's date & current HH:mm fresh across midnight or tab reactivation
  useEffect(() => {
    const syncClock = () => {
      const nextDate = getTodayDate();
      const d = new Date();
      const nextHHMM = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      setTodayTick((prev) => (prev === nextDate ? prev : nextDate));
      setClockTimeTick((prev) => (prev === nextHHMM ? prev : nextHHMM));
    };
    const timer = window.setInterval(syncClock, 30_000);
    window.addEventListener('focus', syncClock);
    document.addEventListener('visibilitychange', syncClock);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', syncClock);
      document.removeEventListener('visibilitychange', syncClock);
    };
  }, []);

  // Auto-Off Absensi at 23:59 (and unclosed past days) + AI Clock-Out Reminder
  useEffect(() => {
    if (
      !firebaseUser ||
      !user ||
      !activeWorkspaceUid ||
      network.status !== 'online' ||
      absensiLoadedUid !== activeWorkspaceUid
    ) {
      return;
    }

    const autoOffTargets = findAutoOffAbsensiTargets(absensiList, todayTick, clockTimeTick);
    if (autoOffTargets.length > 0) {
      const sig = `${activeWorkspaceUid}:${todayTick}:${autoOffTargets
        .map((t) => t.ID_Absensi)
        .sort()
        .join(',')}`;
      if (!autoOffRunningRef.current && autoOffLastSigRef.current !== sig) {
        autoOffRunningRef.current = true;
        autoOffLastSigRef.current = sig;
        for (const t of autoOffTargets) {
          markAttendanceVoiceHandled(`keluar:${t.ID_Absensi}`);
        }
        void autoCloseAbsensiAt2359(activeWorkspaceUid, autoOffTargets).finally(() => {
          autoOffRunningRef.current = false;
        });
      }
    }

    const myTodayRec = absensiList.find(
      (r) => r.Tanggal === todayTick && r.ID_User === user.ID_User
    );
    if (
      !myTodayRec ||
      !myTodayRec.Jam_Masuk ||
      Boolean(myTodayRec.Jam_Pulang) ||
      myTodayRec.Status_Kehadiran === 'Izin' ||
      myTodayRec.Status_Kehadiran === 'Sakit'
    ) {
      setClockOutReminderAlert((prev) => (prev ? null : prev));
      return;
    }

    const reminderMenit = Math.max(
      0,
      Math.min(120, Number(settings.ABSENSI_PENGINGAT_PULANG_MENIT ?? 15) || 0)
    );
    if (reminderMenit <= 0 || clockTimeTick >= '23:59') return;

    const jamPulangTarget = /^\d{2}:\d{2}$/.test(settings.ABSENSI_JAM_PULANG || '')
      ? String(settings.ABSENSI_JAM_PULANG)
      : '17:00';
    const [nowH, nowM] = clockTimeTick.split(':').map(Number);
    const [pulH, pulM] = jamPulangTarget.split(':').map(Number);
    const nowMin = (nowH || 0) * 60 + (nowM || 0);
    const pulangMin = (pulH || 17) * 60 + (pulM || 0);

    if (nowMin < pulangMin - reminderMenit) return;

    const storageKey = `netbill_off_rem_${activeWorkspaceUid}_${todayTick}_${user.ID_User}`;
    if (safeStorageGet(storageKey) === jamPulangTarget) return;

    safeStorageSet(storageKey, jamPulangTarget);
    const sisaMenit = Math.max(0, pulangMin - nowMin);
    const voiceText = buildAbsensiOffReminderVoiceText({
      nama: user.Nama_Lengkap,
      jamPulangTarget,
      sisaMenit,
    });

    setClockOutReminderAlert({
      title:
        sisaMenit > 0
          ? `Pengingat Absen Pulang (${sisaMenit} menit lagi)`
          : `Jam Pulang (${jamPulangTarget}) Sudah Tiba`,
      message:
        sisaMenit > 0
          ? `Halo ${user.Nama_Lengkap}, jadwal pulang pukul ${jamPulangTarget} sebentar lagi. Segera lakukan absen pulang setelah selesai bertugas sebelum sistem melakukan auto-off pukul 23:59.`
          : `Halo ${user.Nama_Lengkap}, waktu kerja sudah mencapai jadwal pulang (${jamPulangTarget}). Silakan lakukan absen pulang sekarang sebelum ditutup otomatis pukul 23:59.`,
      voiceText,
      dateStr: todayTick,
    });

    if (settings.AI_VOICE_ENABLED !== 'false') {
      const voiceName = settings.AI_VOICE_NAME || 'Kore';
      const engine = settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';
      const delayMs = welcomeNotice?.voiceStatus === 'speaking' ? 2800 : 250;
      window.setTimeout(() => {
        void speakAbsensiReminderAnnouncement(voiceText, voiceName, engine);
      }, delayMs);
    }
  }, [
    firebaseUser,
    user,
    activeWorkspaceUid,
    network.status,
    absensiLoadedUid,
    absensiList,
    todayTick,
    clockTimeTick,
    settings.ABSENSI_JAM_PULANG,
    settings.ABSENSI_PENGINGAT_PULANG_MENIT,
    settings.AI_VOICE_ENABLED,
    settings.AI_VOICE_NAME,
    settings.AI_VOICE_ENGINE,
    welcomeNotice?.voiceStatus,
  ]);

  // Auto-isolate Aktif customers past due date if unpaid and without an active Janji Bayar
  useEffect(() => {
    if (
      !firebaseUser ||
      !user ||
      !activeWorkspaceUid ||
      network.status !== 'online' ||
      pelangganLoadedUid !== activeWorkspaceUid ||
      pembayaranLoadedUid !== activeWorkspaceUid
    ) {
      return;
    }

    const triggerAlertVoice = (voiceText: string) => {
      const curSettings = settingsRef.current;
      if (curSettings.AI_VOICE_ENABLED === 'false' || !voiceText) return;
      const voiceName = curSettings.AI_VOICE_NAME || 'Kore';
      const engine = curSettings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';
      const delayMs = welcomeNotice?.voiceStatus === 'speaking' ? 2800 : 250;
      window.setTimeout(() => {
        void speakAutoIsolirAnnouncement(voiceText, voiceName, engine);
      }, delayMs);
    };

    const formatNamesPreview = (items: Pelanggan[]) => {
      const shown = items.slice(0, 4).map((c) => c.Nama);
      return items.length > 4
        ? `${shown.join(', ')}, dan ${items.length - 4} lainnya`
        : shown.join(', ');
    };

    const recoverTargets = findJanjiBayarRecoveryTargets(
      pelangganList,
      activeWorkspaceUid,
      todayTick
    );
    if (recoverTargets.length > 0) {
      const recoverSig = `${activeWorkspaceUid}:${todayTick}:${recoverTargets
        .map((t) => t.ID_Pelanggan)
        .sort()
        .join(',')}`;
      if (!janjiRecoverRunningRef.current && janjiRecoverLastSigRef.current !== recoverSig) {
        janjiRecoverRunningRef.current = true;
        janjiRecoverLastSigRef.current = recoverSig;
        for (const t of recoverTargets) {
          markCustomerVoiceHandled(t.ID_Pelanggan, 15_000);
        }
        void autoRecoverJanjiBayarPelanggan(activeWorkspaceUid, recoverTargets).finally(() => {
          janjiRecoverRunningRef.current = false;
        });
      }
      return;
    }

    const targets = findAutoIsolirTargets(
      pelangganList,
      pembayaranList,
      activeWorkspaceUid,
      todayTick
    );

    if (targets.length > 0) {
      const sig = `${activeWorkspaceUid}:${todayTick}:${targets
        .map((t) => t.ID_Pelanggan)
        .sort()
        .join(',')}`;
      if (autoIsolirRunningRef.current || autoIsolirLastSigRef.current === sig) return;

      autoIsolirRunningRef.current = true;
      autoIsolirLastSigRef.current = sig;

      for (const t of targets) {
        markCustomerVoiceHandled(t.ID_Pelanggan, 15_000);
      }

      void autoIsolateOverduePelanggan(activeWorkspaceUid, targets)
        .then((updatedIds) => {
          if (updatedIds.length === 0) return;
          const updatedSet = new Set(updatedIds);
          const isolated = targets.filter((t) => updatedSet.has(t.ID_Pelanggan));
          const voiceText = buildAutoIsolirVoiceText(
            isolated.map((c) => ({
              nama: c.Nama,
              tanggalJatuhTempo: c.Tanggal_Jatuh_Tempo,
            })),
            'auto-isolated'
          );
          isolirSummaryNotifiedKeyRef.current = `${activeWorkspaceUid}:${todayTick}`;
          setAutoIsolirAlert({
            mode: 'auto-isolated',
            title: 'Peringatan Isolir Otomatis',
            message: `${isolated.length} pelanggan (${formatNamesPreview(isolated)}) otomatis berubah menjadi Isolir karena memasuki jatuh tempo tanpa janji bayar aktif.`,
            voiceText,
            count: isolated.length,
            dateStr: todayTick,
          });
          triggerAlertVoice(voiceText);
        })
        .finally(() => {
          autoIsolirRunningRef.current = false;
        });
      return;
    }

    const summaryKey = `${activeWorkspaceUid}:${todayTick}`;
    if (isolirSummaryNotifiedKeyRef.current === summaryKey) return;

    const currentMonth = todayTick.slice(0, 7);
    const todayDay = Number(todayTick.slice(8, 10)) || 1;
    const paidThisMonthIds = new Set(
      pembayaranList.filter((p) => p.Bulan_Tagihan === currentMonth).map((p) => p.ID_Pelanggan)
    );
    const dueTodayIsolir = pelangganList.filter((c) => {
      if (c.Status_Layanan !== 'Isolir') return false;
      if (paidThisMonthIds.has(c.ID_Pelanggan)) return false;
      const dueDay = Math.min(28, Math.max(1, Math.round(Number(c.Tanggal_Jatuh_Tempo) || 10)));
      const installDate = String(c.Tanggal_Pemasangan || '').trim();
      const installMonth = getInstallMonth(installDate);
      if (installMonth) {
        if (currentMonth < installMonth) return false;
        const installDay = Number(installDate.slice(8, 10)) || 1;
        if (currentMonth === installMonth && dueDay < installDay) return false;
      }
      return dueDay === todayDay;
    });

    isolirSummaryNotifiedKeyRef.current = summaryKey;
    if (dueTodayIsolir.length === 0) return;

    const voiceText = buildAutoIsolirVoiceText(
      dueTodayIsolir.map((c) => ({
        nama: c.Nama,
        tanggalJatuhTempo: c.Tanggal_Jatuh_Tempo,
      })),
      'due-today-summary'
    );
    setAutoIsolirAlert({
      mode: 'due-today-summary',
      title: 'Peringatan Jatuh Tempo Hari Ini',
      message: `${dueTodayIsolir.length} pelanggan (${formatNamesPreview(dueTodayIsolir)}) berstatus Isolir pada jatuh tempo tanggal ${todayDay} dan belum melakukan pembayaran bulan ini.`,
      voiceText,
      count: dueTodayIsolir.length,
      dateStr: todayTick,
    });
    triggerAlertVoice(voiceText);
  }, [
    firebaseUser,
    user,
    activeWorkspaceUid,
    network.status,
    pelangganLoadedUid,
    pembayaranLoadedUid,
    pelangganList,
    pembayaranList,
    todayTick,
    welcomeNotice?.voiceStatus,
  ]);

  // Persist active navigation and period per Google account so refresh stays in place
  useEffect(() => {
    if (!firebaseUser || !user) return;
    safeStorageSet(`${NAV_STORAGE_PREFIX}${firebaseUser.uid}`, activeNav);
  }, [firebaseUser?.uid, user?.ID_User, activeNav]);

  useEffect(() => {
    if (!firebaseUser || !user) return;
    saveBulanForCurrentCalendar(firebaseUser.uid, bulan);
  }, [firebaseUser?.uid, user?.ID_User, bulan]);

  const isWorkspaceUnlocked = useCallback(
    (ws: WorkspaceSummary | null): boolean => {
      if (!ws || ws.isOwner || !ws.hasSharePasscode || !ws.sharePasscodeHash) return true;
      return unlockedShareMap[ws.ownerUid] === ws.sharePasscodeHash;
    },
    [unlockedShareMap]
  );

  const handleUnlockWorkspace = useCallback(
    (ws: WorkspaceSummary) => {
      if (!firebaseUser || !ws.sharePasscodeHash) return;
      setUnlockedShareMap((prev) => {
        const next = { ...prev, [ws.ownerUid]: ws.sharePasscodeHash || '' };
        try {
          localStorage.setItem(`${SHARE_UNLOCK_PREFIX}${firebaseUser.uid}`, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    },
    [firebaseUser?.uid]
  );

  // Verify restored staff session against live Firestore staff list & share passcode lock
  useEffect(() => {
    if (!firebaseUser || !user || !activeWorkspaceUid) return;
    const currentWs =
      activeWorkspace?.ownerUid === activeWorkspaceUid
        ? activeWorkspace
        : accessibleWorkspaces.find((w) => w.ownerUid === activeWorkspaceUid) || null;
    if (currentWs && !isWorkspaceUnlocked(currentWs)) {
      clearStaffSession(firebaseUser.uid);
      setUser(null);
      setActiveNav('dashboard');
      return;
    }
    try {
      const raw = safeStorageGet(`${STAFF_SESSION_PREFIX}${firebaseUser.uid}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { workspaceUid?: string };
        if (parsed?.workspaceUid && parsed.workspaceUid !== activeWorkspaceUid) {
          clearStaffSession(firebaseUser.uid);
          setUser(null);
          setActiveNav('dashboard');
          return;
        }
      }
    } catch {
      // ignore storage access errors
    }
    if (staffUsers.length === 0) return;
    const matched = staffUsers.find((s) => s.ID_User === user.ID_User);
    if (!matched || matched.Status !== 'Aktif') {
      clearStaffSession(firebaseUser.uid);
      setUser(null);
      setActiveNav('dashboard');
      return;
    }
    if (
      matched.Username !== user.Username ||
      matched.Nama_Lengkap !== user.Nama_Lengkap ||
      matched.Role !== user.Role ||
      matched.Status !== user.Status
    ) {
      const { Password_Cipher: _omit, ...safeMatched } = matched;
      setUser(safeMatched);
      saveStaffSession(firebaseUser.uid, activeWorkspaceUid, safeMatched);
    }
  }, [
    firebaseUser?.uid,
    user,
    activeWorkspaceUid,
    activeWorkspace,
    accessibleWorkspaces,
    isWorkspaceUnlocked,
    staffUsers,
  ]);

  const handleThemeChange = (nextMode: ThemeMode) => {
    setThemeMode(nextMode);
    safeStorageSet('netbill_theme', nextMode);
    if (firebaseUser && user && activeWorkspaceUid) {
      pendingPreLoginThemeRef.current = null;
      safeStorageRemove(PRELOGIN_THEME_KEY);
      updatePengaturanDocs(activeWorkspaceUid, { THEME_MODE: nextMode }).catch(() => {});
    } else {
      pendingPreLoginThemeRef.current = nextMode;
      safeStorageSet(PRELOGIN_THEME_KEY, nextMode);
    }
  };

  const triggerWelcomeGreeting = useCallback(
    async (loggedInUser: UserAccount, ispNama: string, autoSpeak: boolean) => {
      const salutation = getTimeSalutation();
      const greeting = `${salutation}, ${loggedInUser.Nama_Lengkap}. Selamat datang di ${ispNama} sebagai ${loggedInUser.Role}. Semoga aktivitas operasional hari ini berjalan lancar.`;
      const title = `${salutation}, ${loggedInUser.Nama_Lengkap}`;
      const subtitle = `${loggedInUser.Role} · ${ispNama}`;

      if (!autoSpeak) {
        setWelcomeNotice({
          title,
          greeting,
          subtitle,
          voiceStatus: 'disabled',
        });
        return;
      }

      const preferredEngine = settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';
      setWelcomeNotice({
        title,
        greeting,
        subtitle,
        voiceStatus: 'speaking',
      });

      try {
        await speakAiText(
          greeting,
          settings.AI_VOICE_NAME || 'Kore',
          'Asisten resepsionis ISP berbahasa Indonesia yang ramah, hangat, dan profesional',
          preferredEngine,
          () => {
            setWelcomeNotice((prev) =>
              prev && prev.voiceStatus === 'speaking' ? { ...prev, voiceStatus: 'idle' } : prev
            );
          }
        );
      } catch (err) {
        const errMsg = (err as Error).message || 'Suara Gemini AI tidak tersedia.';
        if (preferredEngine === 'gemini') {
          try {
            setWelcomeNotice((prev) =>
              prev
                ? {
                    ...prev,
                    voiceStatus: 'fallback-browser',
                    voiceInfo: `${errMsg} Ucapan selamat datang diputar dengan Suara Browser (id-ID).`,
                  }
                : prev
            );
            await speakWithBrowserSpeech(greeting, () => {
              setWelcomeNotice((prev) =>
                prev && prev.voiceStatus === 'speaking' ? { ...prev, voiceStatus: 'idle' } : prev
              );
            });
            return;
          } catch (browserErr) {
            setWelcomeNotice((prev) =>
              prev
                ? {
                    ...prev,
                    voiceStatus: 'error',
                    voiceInfo: `${errMsg} (${(browserErr as Error).message})`,
                  }
                : prev
            );
            return;
          }
        }
        setWelcomeNotice((prev) =>
          prev ? { ...prev, voiceStatus: 'error', voiceInfo: errMsg } : prev
        );
      }
    },
    [settings.AI_VOICE_ENGINE, settings.AI_VOICE_NAME]
  );

  const handleSwitchWorkspace = (nextUid: string) => {
    if (!firebaseUser || nextUid === activeWorkspaceUid) return;
    stopAiAudio();
    stopBackgroundRuntime();
    setWelcomeNotice(null);
    clearStaffSession(firebaseUser.uid);
    setUser(null);
    setPelangganList([]);
    setPembayaranList([]);
    setPengeluaranList([]);
    setPemasukanList([]);
    setTarifGajiList([]);
    setGajiList([]);
    setKasbonList([]);
    setKasbonSyncError('');
    setAbsensiList([]);
    setAbsensiLoadedUid('');
    setAbsensiSyncError('');
    setClockOutReminderAlert(null);
    setStaffUsers([]);
    setSelectedWorkspaceUid(nextUid);
    setActiveNav('dashboard');
    setMobileDrawerOpen(false);
  };

  const handleLogoutUser = () => {
    stopAiAudio();
    stopBackgroundRuntime();
    setWelcomeNotice(null);
    setClockOutReminderAlert(null);
    if (firebaseUser) {
      clearStaffSession(firebaseUser.uid);
    }
    setKasbonList([]);
    setKasbonSyncError('');
    setGajiList([]);
    setUser(null);
    setActiveNav('dashboard');
    setMobileDrawerOpen(false);
    setLogoutMenuOpen(false);
  };

  const handleLogoutGoogle = async () => {
    stopAiAudio();
    stopBackgroundRuntime();
    setWelcomeNotice(null);
    setClockOutReminderAlert(null);
    if (firebaseUser) {
      clearStaffSession(firebaseUser.uid);
      safeStorageRemove(`netbill_ws_${firebaseUser.uid}`);
      safeStorageRemove(`${BULAN_STORAGE_PREFIX}${firebaseUser.uid}`);
      safeStorageRemove(`${SHARE_UNLOCK_PREFIX}${firebaseUser.uid}`);
    }
    setUnlockedShareMap({});
    setKasbonList([]);
    setKasbonSyncError('');
    setGajiList([]);
    setUser(null);
    setActiveNav('dashboard');
    setMobileDrawerOpen(false);
    setLogoutMenuOpen(false);
    await signOut(auth);
  };

  const navItems = useMemo(() => {
    const role: UserRole = user?.Role || 'Kasir';
    const all: Array<{
      key: NavKey;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      roles: UserRole[];
    }> = [
      { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['Admin', 'Kasir', 'Teknisi'] },
      { key: 'pembayaran', label: 'Pembayaran', icon: CreditCard, roles: ['Admin', 'Kasir'] },
      { key: 'tagihan', label: 'Tagihan WA', icon: MessageCircle, roles: ['Admin', 'Kasir'] },
      { key: 'pelanggan', label: 'Pelanggan', icon: Users, roles: ['Admin', 'Teknisi'] },
      { key: 'absensi', label: 'Absensi', icon: Camera, roles: ['Admin', 'Kasir', 'Teknisi'] },
      { key: 'gaji', label: 'Gaji', icon: Banknote, roles: ['Admin', 'Kasir', 'Teknisi'] },
      { key: 'petugas', label: 'Username Petugas', icon: UserCog, roles: ['Admin'] },
      { key: 'keuangan', label: 'Keuangan', icon: Wallet, roles: ['Admin'] },
      { key: 'laporan', label: 'Laporan', icon: BarChart3, roles: ['Admin'] },
      { key: 'panduan', label: 'Panduan Aplikasi', icon: BookOpen, roles: ['Admin', 'Kasir', 'Teknisi'] },
      { key: 'pengaturan', label: 'Pengaturan', icon: Settings, roles: ['Admin', 'Kasir', 'Teknisi'] },
    ];
    return all.filter((item) => item.roles.includes(role));
  }, [user?.Role]);

  useEffect(() => {
    if (!user) return;
    const isAllowedResetSubView = activeNav === 'reset' && user.Role === 'Admin';
    if (!navItems.some((item) => item.key === activeNav) && !isAllowedResetSubView) {
      setActiveNav('dashboard');
    }
  }, [user, navItems, activeNav]);

  if (network.status !== 'online') {
    return (
      <OnlineRequiredGate
        status={network.status}
        retrying={network.retrying}
        lastError={network.lastError}
        onRetry={network.retryNow}
      />
    );
  }

  // Public Customer Location & Route (/l/<code> or ?loc=<code>) view accessible without authentication
  if (publicLocation.active && publicLocation.locationId) {
    return (
      <>
        {gmpQuotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm pt-safe-top">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}
        <PublicLocationView locationId={publicLocation.locationId} />
      </>
    );
  }

  // Public Online Invoice (/n/<code> or /exec) view accessible without authentication
  if (publicInvoice.active) {
    return (
      <PublicInvoiceView
        shortId={publicInvoice.shortId}
        workspaceUid={publicInvoice.workspaceUid || activeWorkspaceUid || undefined}
        customerId={publicInvoice.customerId}
        bulan={publicInvoice.bulan}
        trxId={publicInvoice.trxId}
      />
    );
  }

  // Public Online Salary Slip (/g/<code> or ?gaji=<code>) view accessible without authentication
  if (publicGaji.active && publicGaji.slipId) {
    return <PublicGajiSlipView shortSlipId={publicGaji.slipId} />;
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center">
        <div className="text-sm font-medium text-[var(--text-muted)]">Memuat NetBill Pro...</div>
      </div>
    );
  }

  if (!firebaseUser || !user) {
    return (
      <>
        <LoginView
          firebaseUser={firebaseUser}
          workspaces={accessibleWorkspaces}
          selectedWorkspaceUid={activeWorkspaceUid}
          onSelectWorkspace={(uid) => setSelectedWorkspaceUid(uid)}
          onRefreshWorkspaces={() => refreshWorkspaces(firebaseUser)}
          isWorkspaceUnlocked={isWorkspaceUnlocked}
          onUnlockWorkspace={handleUnlockWorkspace}
          hasStaff={hasStaff}
          workspaceLoading={workspaceLoading}
          workspaceError={workspaceError}
          onRetryWorkspace={async () => {
            await initializeFirebaseWorkspace(firebaseUser);
            if (selectedWorkspaceUid) {
              try {
                const exists = await checkWorkspaceHasStaff(selectedWorkspaceUid);
                setHasStaff(exists);
              } catch (err) {
                setWorkspaceError((err as Error).message || 'Gagal memeriksa staff.');
              }
            }
          }}
          themeMode={themeMode}
          onThemeChange={handleThemeChange}
          onAuthenticated={(u) => {
            setUser(u);
            setHasStaff(true);
            setActiveNav('dashboard');
            if (firebaseUser) {
              saveStaffSession(firebaseUser.uid, activeWorkspaceUid, u);
              safeStorageSet(`${NAV_STORAGE_PREFIX}${firebaseUser.uid}`, 'dashboard');
              if (pendingPreLoginThemeRef.current && activeWorkspaceUid) {
                updatePengaturanDocs(activeWorkspaceUid, {
                  THEME_MODE: pendingPreLoginThemeRef.current,
                }).catch(() => {});
              }
            }
            const matchedWs =
              activeWorkspace?.ownerUid === activeWorkspaceUid
                ? activeWorkspace
                : accessibleWorkspaces.find((w) => w.ownerUid === activeWorkspaceUid) || null;
            const ispNama =
              (settings.NAMA_ISP && settings.NAMA_ISP !== 'NetBill Pro'
                ? settings.NAMA_ISP
                : matchedWs?.namaIsp) || 'NetBill Pro';
            if (settings.AI_VOICE_ENABLED !== 'false') {
              startBackgroundRuntime(ispNama);
            }
            void triggerWelcomeGreeting(u, ispNama, settings.AI_VOICE_ENABLED !== 'false');
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  const currentNavLabel =
    activeNav === 'reset'
      ? 'Pengaturan / Reset Aplikasi'
      : navItems.find((n) => n.key === activeNav)?.label || 'Dashboard';
  const ownerUid = activeWorkspaceUid;

  const SidebarContent = () => (
    <div className="flex flex-col h-full justify-between p-4">
      <div className="space-y-6">
        <div className="flex items-center justify-between px-2 pt-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-600 flex items-center justify-center shrink-0">
              <Wifi className="w-4 h-4 text-white" />
            </div>
            <span className="text-base font-bold tracking-tight truncate">
              {settings.NAMA_ISP || 'NetBill Pro'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(false)}
            className="lg:hidden p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted)]"
            aria-label="Tutup menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              activeNav === item.key || (item.key === 'pengaturan' && activeNav === 'reset');
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActiveNav(item.key);
                  setMobileDrawerOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 pt-4 border-t border-[var(--border-hairline)]">
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg border app-surface-muted">
          {(['light', 'dark', 'glass'] as ThemeMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => handleThemeChange(m)}
              className={`py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                themeMode === m
                  ? 'bg-emerald-600 text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {m === 'light' ? 'Cerah' : m === 'dark' ? 'Gelap' : 'Glass'}
            </button>
          ))}
        </div>

        <div className="px-2 py-1 space-y-0.5">
          <div className="text-xs font-bold truncate">{user.Nama_Lengkap}</div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {user.Role} · @{user.Username}
          </div>
          {activeWorkspace && (
            <div className="text-[10px] text-emerald-500 truncate">
              {activeWorkspace.isOwner
                ? `Sync: ${activeWorkspace.ownerEmail}`
                : `Sync Ruang Kerja: ${activeWorkspace.ownerEmail}`}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleLogoutUser}
            className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border app-surface-muted text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
          >
            <UserCog className="w-3.5 h-3.5 shrink-0" />
            <span>Ganti User</span>
          </button>
          <button
            type="button"
            onClick={() => void handleLogoutGoogle()}
            className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border border-red-500/35 bg-red-500/10 text-[11px] font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/20 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>Logout Akun</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-[100dvh] relative flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {themeMode === 'glass' && (
        <div className="fixed inset-0 z-0 pointer-events-none overflow-hidden">
          <img
            src="/src/assets/images/network_glass_backdrop_1796214760321.jpg"
            alt=""
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover opacity-45 scale-105 saturate-150"
          />
          <div className="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-emerald-400/25 blur-3xl" />
          <div className="absolute top-1/3 -right-24 w-[28rem] h-[28rem] rounded-full bg-sky-400/25 blur-3xl" />
          <div className="absolute -bottom-24 left-1/3 w-96 h-96 rounded-full bg-indigo-500/25 blur-3xl" />
          <div className="absolute inset-0 bg-gradient-to-br from-cyan-950/20 via-transparent to-indigo-950/35" />
        </div>
      )}

      <aside className="hidden lg:block w-64 shrink-0 border-r app-sidebar sticky top-0 h-screen z-20">
        <SidebarContent />
      </aside>

      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] h-full border-r app-sidebar z-10 pt-safe-top pb-safe-bottom overflow-y-auto">
            <SidebarContent />
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col relative z-10">
        {gmpQuotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm pt-safe-top">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}
        <header className="border-b border-[var(--border-hairline)] app-surface backdrop-blur-md sticky top-0 z-30 pt-safe-top no-print">
          <div className="h-14 px-4 sm:px-6 flex items-center justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                className="lg:hidden w-11 h-11 -ml-1.5 flex items-center justify-center rounded-lg border app-surface-muted cursor-pointer shrink-0 touch-manipulation"
                aria-label="Buka menu navigasi"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-sm truncate">
                <span className="text-[var(--text-muted)] hidden sm:inline">NetBill Pro</span>
                <span className="text-[var(--text-muted)] hidden sm:inline">/</span>
                <span className="font-bold truncate">{currentNavLabel}</span>
              </div>
            </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={async () => {
                const sampleCust = pelangganList[0];
                if (sampleCust) {
                  const sampleTrx =
                    pembayaranList.find(
                      (p) => p.ID_Pelanggan === sampleCust.ID_Pelanggan && p.Bulan_Tagihan === bulan
                    ) || null;
                  await syncPublicInvoiceSnapshot(
                    ownerUid,
                    sampleCust,
                    bulan,
                    sampleTrx,
                    settings
                  ).catch(() => {});
                  openPublicInvoiceView({
                    workspaceUid: ownerUid,
                    customerId: sampleCust.ID_Pelanggan,
                    bulan,
                    trxId: sampleTrx?.ID_Transaksi,
                  });
                } else {
                  openPublicInvoiceView({
                    workspaceUid: ownerUid,
                    customerId: 'PLG-001',
                    bulan,
                  });
                }
              }}
              className="px-3 py-1.5 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-85 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Preview Invoice
            </button>

            <div className="relative" ref={logoutMenuRef}>
              <button
                type="button"
                onClick={() => setLogoutMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-500/35 bg-red-500/10 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/20 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Logout</span>
                <ChevronDown className="w-3 h-3" />
              </button>

              {logoutMenuOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-xl border app-surface shadow-xl p-2 space-y-1 z-50">
                  <div className="px-2.5 py-1.5 border-b border-[var(--border-hairline)]">
                    <div className="text-xs font-bold truncate">{user.Nama_Lengkap}</div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">
                      @{user.Username} · {firebaseUser.email}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogoutUser}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium hover:bg-[var(--bg-surface-muted)] text-left cursor-pointer"
                  >
                    <UserCog className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Ganti Username Petugas</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogoutGoogle()}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/15 text-left cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 shrink-0" />
                    <span>Logout Akun Google</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {welcomeNotice && (
            <div className="mb-6 p-4 rounded-xl border border-emerald-500/35 bg-emerald-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-700 dark:text-emerald-300">
                  <Sparkles className="w-4 h-4 shrink-0" />
                  <span>{welcomeNotice.title}</span>
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    · {welcomeNotice.subtitle}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {welcomeNotice.greeting}
                </p>
                {welcomeNotice.voiceInfo && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-300">
                    {welcomeNotice.voiceInfo}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {welcomeNotice.voiceStatus === 'speaking' ? (
                  <button
                    type="button"
                    onClick={() => {
                      stopAiAudio();
                      setWelcomeNotice((prev) =>
                        prev ? { ...prev, voiceStatus: 'idle' } : prev
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <VolumeX className="w-3.5 h-3.5" />
                    <span>Hentikan Suara</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      unlockAudioPlayback();
                      const ispNama =
                        (settings.NAMA_ISP && settings.NAMA_ISP !== 'NetBill Pro'
                          ? settings.NAMA_ISP
                          : activeWorkspace?.namaIsp) || 'NetBill Pro';
                      void triggerWelcomeGreeting(user, ispNama, true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border app-surface text-xs font-semibold hover:opacity-85 cursor-pointer whitespace-nowrap"
                  >
                    <Volume2 className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Putar Ucapan</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    stopAiAudio();
                    setWelcomeNotice(null);
                  }}
                  aria-label="Tutup ucapan selamat datang"
                  className="p-1.5 rounded-lg border app-surface text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {autoIsolirAlert && (
            <div className="mb-6 p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{autoIsolirAlert.title}</span>
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    · {autoIsolirAlert.count} pelanggan · {formatShortDateId(autoIsolirAlert.dateStr)}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {autoIsolirAlert.message}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    unlockAudioPlayback();
                    void speakAutoIsolirAnnouncement(
                      autoIsolirAlert.voiceText,
                      settings.AI_VOICE_NAME || 'Kore',
                      settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini'
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border app-surface text-xs font-semibold hover:opacity-85 cursor-pointer whitespace-nowrap"
                >
                  <Volume2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>Putar Suara</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setActiveNav(
                      user.Role === 'Admin' || user.Role === 'Teknisi' ? 'pelanggan' : 'tagihan'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <span>
                    {user.Role === 'Admin' || user.Role === 'Teknisi'
                      ? 'Lihat Pelanggan'
                      : 'Lihat Tagihan WA'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setAutoIsolirAlert(null)}
                  aria-label="Tutup peringatan isolir"
                  className="p-1.5 rounded-lg border app-surface text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {clockOutReminderAlert && (
            <div className="mb-6 p-4 rounded-xl border border-sky-500/40 bg-sky-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-sky-700 dark:text-sky-300">
                  <Clock className="w-4 h-4 shrink-0" />
                  <span>{clockOutReminderAlert.title}</span>
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    · {formatShortDateId(clockOutReminderAlert.dateStr)}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {clockOutReminderAlert.message}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    unlockAudioPlayback();
                    void speakAbsensiReminderAnnouncement(
                      clockOutReminderAlert.voiceText,
                      settings.AI_VOICE_NAME || 'Kore',
                      settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini'
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border app-surface text-xs font-semibold hover:opacity-85 cursor-pointer whitespace-nowrap"
                >
                  <Volume2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>Putar Suara</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveNav('absensi')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <span>Buka Absensi</span>
                </button>
                <button
                  type="button"
                  onClick={() => setClockOutReminderAlert(null)}
                  aria-label="Tutup pengingat absen pulang"
                  className="p-1.5 rounded-lg border app-surface text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {gajiToast && (
            <div
              className={`mb-6 p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 no-print ${
                gajiToast.type === 'success'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400'
              }`}
            >
              <span>{gajiToast.text}</span>
              <button
                type="button"
                onClick={() => setGajiToast(null)}
                className="p-1 rounded-lg hover:opacity-75 cursor-pointer"
                aria-label="Tutup notifikasi"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {activeNav === 'dashboard' && (
            <DashboardView
              ownerUid={ownerUid}
              bulan={bulan}
              onBulanChange={setBulan}
              pelangganList={pelangganList}
              pembayaranList={pembayaranList}
              pengeluaranList={pengeluaranList}
              pemasukanList={pemasukanList}
              settings={settings}
              themeMode={themeMode}
              userRole={user.Role}
              onQuickPay={(cust) => {
                setPreselectedCustomer(cust);
                setActiveNav('pembayaran');
              }}
              onOpenPublicInvoice={(customerId, m) =>
                openPublicInvoiceView({ workspaceUid: ownerUid, customerId, bulan: m })
              }
            />
          )}

          {activeNav === 'pembayaran' && (user.Role === 'Admin' || user.Role === 'Kasir') && (
            <PembayaranView
              ownerUid={ownerUid}
              petugasName={user.Nama_Lengkap}
              bulan={bulan}
              onBulanChange={setBulan}
              customers={pelangganList}
              allTransactions={pembayaranList}
              settings={settings}
              userRole={user.Role}
              preselectedCustomer={preselectedCustomer}
              onClearPreselected={() => setPreselectedCustomer(null)}
            />
          )}

          {activeNav === 'tagihan' && (user.Role === 'Admin' || user.Role === 'Kasir') && (
            <TagihanWaView
              ownerUid={ownerUid}
              bulan={bulan}
              onBulanChange={setBulan}
              customers={pelangganList}
              allTransactions={pembayaranList}
              settings={settings}
              userRole={user.Role}
              onOpenPublicInvoice={(customerId, m, trxId) =>
                openPublicInvoiceView({
                  workspaceUid: ownerUid,
                  customerId,
                  bulan: m,
                  trxId,
                })
              }
            />
          )}

          {activeNav === 'pelanggan' && (user.Role === 'Admin' || user.Role === 'Teknisi') && (
            <PelangganView
              ownerUid={ownerUid}
              customers={pelangganList}
              pembayaranList={pembayaranList}
              pengeluaranList={pengeluaranList}
              staffList={staffUsers}
              settings={settings}
              userRole={user.Role}
              onOpenPublicLocation={openPublicLocationView}
            />
          )}

          {activeNav === 'absensi' && (
            <AbsensiView
              ownerUid={ownerUid}
              currentUser={user}
              staffUsers={staffUsers}
              absensiList={absensiList}
              kasbonList={kasbonList}
              allExpenses={pengeluaranList}
              kasbonSyncError={kasbonSyncError}
              settings={settings}
              syncError={absensiSyncError}
            />
          )}

          {activeNav === 'gaji' && (
            <GajiView
              workspaceUid={ownerUid}
              currentUser={user}
              staffList={staffUsers}
              absensiList={absensiList}
              tarifList={user.Role === 'Admin' ? tarifGajiList : []}
              gajiList={
                user.Role === 'Admin'
                  ? gajiList
                  : gajiList.filter((slip) => slip.ID_User === user.ID_User)
              }
              kasbonList={kasbonList}
              allExpenses={pengeluaranList}
              allPemasukan={pemasukanList}
              settings={settings as SettingsMap}
              onNotify={(msg, type = 'success') => {
                setGajiToast({ type, text: msg });
                window.setTimeout(() => setGajiToast(null), 5000);
              }}
              onGoToPengeluaran={user.Role === 'Admin' ? () => setActiveNav('keuangan') : undefined}
            />
          )}

          {activeNav === 'petugas' && user.Role === 'Admin' && (
            <PetugasView
              ownerUid={ownerUid}
              currentUserId={user.ID_User}
              staffUsers={staffUsers}
              userRole={user.Role}
            />
          )}

          {activeNav === 'keuangan' && user.Role === 'Admin' && (
            <PengeluaranLaporanView
              key="keuangan"
              ownerUid={ownerUid}
              mode="keuangan"
              bulan={bulan}
              onBulanChange={setBulan}
              allExpenses={pengeluaranList}
              allTransactions={pembayaranList}
              allPemasukan={pemasukanList}
              customers={pelangganList}
              settings={settings}
            />
          )}

          {activeNav === 'laporan' && user.Role === 'Admin' && (
            <PengeluaranLaporanView
              key="laporan"
              ownerUid={ownerUid}
              mode="laporan"
              bulan={bulan}
              onBulanChange={setBulan}
              allExpenses={pengeluaranList}
              allTransactions={pembayaranList}
              allPemasukan={pemasukanList}
              customers={pelangganList}
              settings={settings}
            />
          )}

          {activeNav === 'panduan' && (
            <PanduanView
              userRole={user.Role}
              ispNama={settings.NAMA_ISP || 'Bilink.net Pro'}
              allowedNavKeys={navItems.map((n) => n.key)}
              onNavigate={(key) => setActiveNav(key)}
            />
          )}

          {activeNav === 'pengaturan' && (
            <PengaturanView
              ownerUid={ownerUid}
              currentUserEmail={firebaseUser.email || ''}
              activeWorkspace={activeWorkspace}
              accessibleWorkspaces={accessibleWorkspaces}
              onSwitchWorkspace={handleSwitchWorkspace}
              onRefreshWorkspaces={() => refreshWorkspaces(firebaseUser)}
              isWorkspaceUnlocked={isWorkspaceUnlocked}
              onUnlockWorkspace={handleUnlockWorkspace}
              settings={settings}
              themeMode={themeMode}
              onThemeChange={handleThemeChange}
              userRole={user.Role}
              onOpenResetMenu={() => setActiveNav('reset')}
            />
          )}

          {activeNav === 'reset' && user.Role === 'Admin' && (
            <ResetView
              ownerUid={ownerUid}
              currentStaffId={user.ID_User}
              pelangganCount={pelangganList.length}
              pembayaranCount={pembayaranList.length}
              pengeluaranCount={pengeluaranList.length}
              pemasukanCount={pemasukanList.length}
              gajiCount={gajiList.length}
              staffCount={staffUsers.length}
              onBackToSettings={() => setActiveNav('pengaturan')}
              onResetComplete={(deletedAllStaff) => {
                setPelangganList([]);
                setPembayaranList([]);
                setPengeluaranList([]);
                setPemasukanList([]);
                setTarifGajiList([]);
                setGajiList([]);
                setKasbonList([]);
                setKasbonSyncError('');
                setAbsensiList([]);
                setPreselectedCustomer(null);
                const freshMonth = getCurrentMonth();
                setBulan(freshMonth);
                if (firebaseUser) {
                  saveBulanForCurrentCalendar(firebaseUser.uid, freshMonth);
                  safeStorageSet(`${NAV_STORAGE_PREFIX}${firebaseUser.uid}`, 'dashboard');
                }
                if (deletedAllStaff) {
                  setStaffUsers([]);
                  setHasStaff(false);
                  if (firebaseUser) {
                    clearStaffSession(firebaseUser.uid);
                  }
                  setUser(null);
                  setActiveNav('dashboard');
                }
              }}
            />
          )}

          {!navItems.some((item) => item.key === activeNav) &&
            !(activeNav === 'reset' && user.Role === 'Admin') && (
            <DashboardView
              ownerUid={ownerUid}
              bulan={bulan}
              onBulanChange={setBulan}
              pelangganList={pelangganList}
              pembayaranList={pembayaranList}
              pengeluaranList={pengeluaranList}
              pemasukanList={pemasukanList}
              settings={settings}
              themeMode={themeMode}
              userRole={user.Role}
              onQuickPay={(cust) => {
                setPreselectedCustomer(cust);
                setActiveNav('pembayaran');
              }}
              onOpenPublicInvoice={(customerId, m) =>
                openPublicInvoiceView({ workspaceUid: ownerUid, customerId, bulan: m })
              }
            />
          )}
        </main>
      </div>
      <OfflineIndicator />
    </div>
  );
}
