import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  Crosshair,
  Download,
  Edit3,
  ExternalLink,
  Image as ImageIcon,
  MapPin,
  RefreshCw,
  Save,
  ShieldCheck,
  SwitchCamera,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { AttendanceMapPicker } from './AttendanceMapPicker.tsx';
import { KasbonPanel } from './KasbonPanel.tsx';
import { activeFirebaseProjectId } from '../firebase.ts';
import {
  createAbsensiMasukDoc,
  deleteAbsensiDoc,
  updateAbsensiPulangDoc,
  updateAbsensiStatusDoc,
  updatePengaturanDocs,
} from '../services/firestoreService.ts';
import { getCurrentMonth, getTodayDate } from '../utils/format.ts';
import {
  buildAttendanceVoiceText,
  markAttendanceVoiceHandled,
  speakAttendanceAnnouncement,
  unlockAudioPlayback,
  unmarkAttendanceVoiceHandled,
  type AttendanceVoiceEvent,
} from '../utils/aiVoice.ts';
import { exportAbsensiExcel } from '../utils/sheetExport.ts';
import type {
  AbsensiRecord,
  AiVoiceName,
  AttendanceLocationMode,
  AttendanceStatus,
  KasbonRecord,
  Pengeluaran,
  SettingsMap,
  UserAccount,
} from '../types.ts';

interface AbsensiViewProps {
  ownerUid: string;
  currentUser: UserAccount;
  staffUsers: UserAccount[];
  absensiList: AbsensiRecord[];
  kasbonList?: KasbonRecord[];
  allExpenses?: Pengeluaran[];
  kasbonSyncError?: string;
  settings: Partial<SettingsMap>;
  syncError?: string;
}

function formatAbsensiError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (raw.includes('Missing or insufficient permissions') || raw.includes('permission-denied')) {
    return `Akses Firestore untuk data absensi ditolak pada project Firebase "${activeFirebaseProjectId}". Pastikan file firestore.rules terbaru (yang sudah memiliki aturan /absensi) sudah di-Publish di Firebase Console -> Firestore Database -> Rules, lalu muat ulang halaman.`;
  }
  return raw || fallback;
}

type AbsensiTab = 'hari_ini' | 'riwayat' | 'kasbon' | 'pengaturan';
type CheckInChoice = 'Masuk Kerja' | 'Tugas Luar' | 'Izin' | 'Sakit';

interface GpsFix {
  lat: number;
  lng: number;
  accuracy: number;
  capturedAt: string;
}

function getCurrentTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function parseMinutesFromHHMM(hhmm: string, fallbackMinutes: number): number {
  const m = String(hhmm || '').match(/^(\d{2}):(\d{2})$/);
  if (!m) return fallbackMinutes;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return fallbackMinutes;
  return h * 60 + min;
}

function getDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

function parseExemptUsers(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((v) => String(v)).filter(Boolean);
  } catch {
    return [];
  }
}

function formatDistanceLabel(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km`;
  }
  return `${meters} m`;
}

function getStatusBadgeClass(status: AttendanceStatus): string {
  switch (status) {
    case 'Hadir':
      return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/35';
    case 'Terlambat':
      return 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/35';
    case 'Tugas Luar':
      return 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/35';
    case 'Izin':
      return 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/35';
    case 'Sakit':
      return 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/35';
  }
}

export const AbsensiView: React.FC<AbsensiViewProps> = ({
  ownerUid,
  currentUser,
  staffUsers,
  absensiList,
  kasbonList = [],
  allExpenses = [],
  kasbonSyncError,
  settings,
  syncError,
}) => {
  const isAdmin = currentUser.Role === 'Admin';
  const [activeTab, setActiveTab] = useState<AbsensiTab>('hari_ini');

  // ---------- EFFECTIVE SETTINGS ----------
  const jamMasukJadwal = /^\d{2}:\d{2}$/.test(settings.ABSENSI_JAM_MASUK || '')
    ? String(settings.ABSENSI_JAM_MASUK)
    : '08:00';
  const jamPulangJadwal = /^\d{2}:\d{2}$/.test(settings.ABSENSI_JAM_PULANG || '')
    ? String(settings.ABSENSI_JAM_PULANG)
    : '17:00';
  const toleransiMenit = Math.max(0, Math.min(180, Number(settings.ABSENSI_TOLERANSI_MENIT ?? 15) || 0));
  const pengingatPulangMenit = Math.max(
    0,
    Math.min(120, Number(settings.ABSENSI_PENGINGAT_PULANG_MENIT ?? 15) || 0)
  );
  const globalLocationMode: AttendanceLocationMode =
    settings.ABSENSI_LOKASI_MODE === 'wajib' ? 'wajib' : 'bebas';
  const officeLocationName = settings.ABSENSI_LOKASI_NAMA || 'Kantor Pusat';
  const officeLatRaw = Number(settings.ABSENSI_LOKASI_LAT);
  const officeLngRaw = Number(settings.ABSENSI_LOKASI_LNG);
  const hasOfficeCoords =
    Boolean(settings.ABSENSI_LOKASI_LAT && settings.ABSENSI_LOKASI_LNG) &&
    Number.isFinite(officeLatRaw) &&
    Number.isFinite(officeLngRaw) &&
    (officeLatRaw !== 0 || officeLngRaw !== 0);
  const officeLat = hasOfficeCoords ? officeLatRaw : null;
  const officeLng = hasOfficeCoords ? officeLngRaw : null;
  const radiusMeters = Math.max(25, Math.min(5000, Number(settings.ABSENSI_RADIUS_METER || 100) || 100));
  const exemptUserIds = useMemo(
    () => parseExemptUsers(settings.ABSENSI_BEBAS_LOKASI_USERS),
    [settings.ABSENSI_BEBAS_LOKASI_USERS]
  );
  const isUserExempt = exemptUserIds.includes(currentUser.ID_User);
  const effectiveLocationMode: AttendanceLocationMode =
    globalLocationMode === 'wajib' && !isUserExempt ? 'wajib' : 'bebas';

  // ---------- LIVE CLOCK & TODAY RECORD ----------
  const [todayStr, setTodayStr] = useState(getTodayDate());
  const [nowTime, setNowTime] = useState(getCurrentTimeHHMM());

  useEffect(() => {
    const timer = setInterval(() => {
      setTodayStr(getTodayDate());
      setNowTime(getCurrentTimeHHMM());
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  const todayRecord = useMemo(
    () =>
      absensiList.find((r) => r.Tanggal === todayStr && r.ID_User === currentUser.ID_User) || null,
    [absensiList, todayStr, currentUser.ID_User]
  );

  // ---------- GPS STATE ----------
  const [gpsFix, setGpsFix] = useState<GpsFix | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState('');

  const fetchGpsLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Browser atau perangkat tidak mendukung GPS geolocation.');
      return;
    }
    setGpsLoading(true);
    setGpsError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsFix({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy || 0),
          capturedAt: getCurrentTimeHHMM(),
        });
        setGpsLoading(false);
      },
      (err) => {
        let msg = 'Gagal mengambil lokasi GPS.';
        if (err.code === err.PERMISSION_DENIED) {
          msg = 'Izin lokasi GPS ditolak. Aktifkan izin lokasi di browser/perangkat Anda.';
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          msg = 'Sinyal GPS tidak tersedia. Coba pindah ke area terbuka atau aktifkan GPS.';
        } else if (err.code === err.TIMEOUT) {
          msg = 'Waktu pencarian GPS habis. Tekan "Perbarui GPS" lagi.';
        }
        setGpsError(msg);
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
    );
  }, []);

  useEffect(() => {
    if (activeTab === 'hari_ini') {
      fetchGpsLocation();
    }
  }, [activeTab, fetchGpsLocation]);

  const distanceToOffice = useMemo(() => {
    if (!gpsFix || officeLat === null || officeLng === null) return null;
    return getDistanceMeters(gpsFix.lat, gpsFix.lng, officeLat, officeLng);
  }, [gpsFix, officeLat, officeLng]);

  const isWithinGeofence =
    distanceToOffice !== null && hasOfficeCoords && distanceToOffice <= radiusMeters;

  // ---------- DEVICE CAMERA CAPTURE STATE ----------
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraError, setCameraError] = useState('');
  const [capturedPhoto, setCapturedPhoto] = useState('');

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraStarting(false);
  }, []);

  const startCamera = useCallback(
    async (mode: 'user' | 'environment' = facingMode) => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError('Browser atau perangkat tidak mendukung akses kamera langsung.');
        return;
      }
      stopCamera();
      setCameraError('');
      setCameraStarting(true);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 720 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        streamRef.current = stream;
        setCameraActive(true);
        setCameraStarting(false);
        requestAnimationFrame(() => {
          if (videoRef.current && streamRef.current) {
            videoRef.current.srcObject = streamRef.current;
            videoRef.current.play().catch(() => {});
          }
        });
      } catch (err) {
        setCameraStarting(false);
        setCameraActive(false);
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
          setCameraError('Izin kamera ditolak. Berikan izin kamera di browser lalu coba lagi.');
        } else {
          setCameraError('Kamera tidak dapat diakses. Pastikan tidak dipakai aplikasi lain.');
        }
      }
    },
    [facingMode, stopCamera]
  );

  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [cameraActive]);

  useEffect(() => {
    if (activeTab !== 'hari_ini') {
      stopCamera();
    }
  }, [activeTab, stopCamera]);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('Kamera belum siap. Tunggu sebentar lalu coba ambil foto lagi.');
      return;
    }

    const maxWidth = 480;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const w = Math.max(240, Math.round(video.videoWidth * scale));
    const h = Math.max(180, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (facingMode === 'user') {
      ctx.save();
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(video, 0, 0, w, h);
      ctx.restore();
    } else {
      ctx.drawImage(video, 0, 0, w, h);
    }

    // Watermark timestamp + karyawan + GPS on captured live camera photo
    const barH = 44;
    ctx.fillStyle = 'rgba(2, 6, 23, 0.74)';
    ctx.fillRect(0, h - barH, w, barH);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(`${currentUser.Nama_Lengkap} (${currentUser.Role})`, 10, h - 25);
    ctx.font = '11px monospace';
    const gpsText = gpsFix ? `${gpsFix.lat}, ${gpsFix.lng}` : 'GPS: menunggu';
    ctx.fillStyle = '#34d399';
    ctx.fillText(`${todayStr} ${getCurrentTimeHHMM()} · ${gpsText}`, 10, h - 9);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    if (dataUrl.length > 240000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.56);
    }
    setCapturedPhoto(dataUrl);
    stopCamera();
  };

  // ---------- CHECK-IN / CHECK-OUT FORM STATE ----------
  const [checkInChoice, setCheckInChoice] = useState<CheckInChoice>('Masuk Kerja');
  const [catatanInput, setCatatanInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const latePreviewMinutes = useMemo(() => {
    if (checkInChoice !== 'Masuk Kerja') return 0;
    const nowMin = parseMinutesFromHHMM(nowTime, 8 * 60);
    const schedMin = parseMinutesFromHHMM(jamMasukJadwal, 8 * 60);
    if (nowMin > schedMin + toleransiMenit) {
      return nowMin - schedMin;
    }
    return 0;
  }, [checkInChoice, nowTime, jamMasukJadwal, toleransiMenit]);

  const requiresOfficeGeofenceOnCheckIn =
    effectiveLocationMode === 'wajib' && checkInChoice === 'Masuk Kerja';

  const requiresOfficeGeofenceOnCheckOut =
    effectiveLocationMode === 'wajib' &&
    Boolean(
      todayRecord &&
        (todayRecord.Status_Kehadiran === 'Hadir' || todayRecord.Status_Kehadiran === 'Terlambat')
    );

  const handleSubmitCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setNotice(null);

    if (!capturedPhoto) {
      setNotice({ type: 'error', text: 'Wajib mengambil foto langsung dari kamera perangkat.' });
      return;
    }
    if (!gpsFix) {
      setNotice({
        type: 'error',
        text: 'Lokasi GPS belum terbaca. Tekan "Perbarui GPS" terlebih dahulu.',
      });
      return;
    }
    if (requiresOfficeGeofenceOnCheckIn) {
      if (!hasOfficeCoords) {
        setNotice({
          type: 'error',
          text: 'Mode Wajib Lokasi aktif, tetapi Admin belum menentukan titik koordinat kantor.',
        });
        return;
      }
      if (!isWithinGeofence) {
        setNotice({
          type: 'error',
          text: `Anda berada ${formatDistanceLabel(distanceToOffice || 0)} dari ${officeLocationName} (maksimal ${radiusMeters} m). Dekati lokasi kantor untuk absen.`,
        });
        return;
      }
    }
    if (
      (checkInChoice === 'Izin' || checkInChoice === 'Sakit' || checkInChoice === 'Tugas Luar') &&
      !catatanInput.trim()
    ) {
      setNotice({
        type: 'error',
        text: `Masukkan keterangan singkat untuk status ${checkInChoice}.`,
      });
      return;
    }

    const jamSekarang = getCurrentTimeHHMM();
    const nowMin = parseMinutesFromHHMM(jamSekarang, 8 * 60);
    const schedMin = parseMinutesFromHHMM(jamMasukJadwal, 8 * 60);
    const terlambatMenit =
      checkInChoice === 'Masuk Kerja' && nowMin > schedMin + toleransiMenit
        ? nowMin - schedMin
        : 0;

    const statusKehadiran: AttendanceStatus =
      checkInChoice === 'Masuk Kerja'
        ? terlambatMenit > 0
          ? 'Terlambat'
          : 'Hadir'
        : checkInChoice;

    const tanggalHariIni = getTodayDate();
    const voiceKey = `masuk:${tanggalHariIni}_${currentUser.ID_User}`;
    unlockAudioPlayback();
    markAttendanceVoiceHandled(voiceKey);
    setSubmitting(true);
    try {
      await createAbsensiMasukDoc(ownerUid, {
        Tanggal: tanggalHariIni,
        ID_User: currentUser.ID_User,
        Nama_Karyawan: currentUser.Nama_Lengkap,
        Role: currentUser.Role,
        Status_Kehadiran: statusKehadiran,
        Jam_Masuk: jamSekarang,
        Foto_Masuk: capturedPhoto,
        Lat_Masuk: gpsFix.lat,
        Lng_Masuk: gpsFix.lng,
        Jarak_Masuk_Meter: distanceToOffice ?? 0,
        Lokasi_Mode_Masuk: effectiveLocationMode,
        Terlambat_Menit: terlambatMenit,
        Catatan: catatanInput.trim(),
      });
      setCapturedPhoto('');
      setCatatanInput('');
      setNotice({
        type: 'success',
        text:
          statusKehadiran === 'Terlambat'
            ? `Absen masuk tercatat pada ${jamSekarang} (Terlambat ${terlambatMenit} menit).`
            : `Absen masuk berhasil tercatat (${statusKehadiran} · ${jamSekarang}).`,
      });
      if (settings.AI_VOICE_ENABLED !== 'false') {
        const voiceEvent: AttendanceVoiceEvent =
          statusKehadiran === 'Izin'
            ? 'izin'
            : statusKehadiran === 'Sakit'
            ? 'sakit'
            : statusKehadiran === 'Tugas Luar'
            ? 'tugas_luar'
            : 'masuk';
        const voiceText = buildAttendanceVoiceText(voiceEvent, {
          nama: currentUser.Nama_Lengkap,
          jam: jamSekarang,
          terlambatMenit,
          isRemote: false,
        });
        const voiceName = (settings.AI_VOICE_NAME as AiVoiceName) || 'Kore';
        const engine = settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';
        void speakAttendanceAnnouncement(voiceText, voiceName, engine);
      }
    } catch (err) {
      unmarkAttendanceVoiceHandled(voiceKey);
      setNotice({ type: 'error', text: formatAbsensiError(err, 'Gagal mengirim absensi masuk.') });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitCheckOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!todayRecord || submitting) return;
    setNotice(null);

    if (!capturedPhoto) {
      setNotice({ type: 'error', text: 'Wajib mengambil foto langsung dari kamera perangkat.' });
      return;
    }
    if (!gpsFix) {
      setNotice({
        type: 'error',
        text: 'Lokasi GPS belum terbaca. Tekan "Perbarui GPS" terlebih dahulu.',
      });
      return;
    }
    if (requiresOfficeGeofenceOnCheckOut) {
      if (!hasOfficeCoords) {
        setNotice({
          type: 'error',
          text: 'Mode Wajib Lokasi aktif, tetapi koordinat kantor belum ditentukan Admin.',
        });
        return;
      }
      if (!isWithinGeofence) {
        setNotice({
          type: 'error',
          text: `Anda berada ${formatDistanceLabel(distanceToOffice || 0)} dari ${officeLocationName} (maksimal ${radiusMeters} m). Dekati area kantor untuk absen pulang.`,
        });
        return;
      }
    }

    const jamPulang = getCurrentTimeHHMM();
    const combinedNote = catatanInput.trim()
      ? todayRecord.Catatan
        ? `${todayRecord.Catatan} | Pulang: ${catatanInput.trim()}`
        : `Pulang: ${catatanInput.trim()}`
      : todayRecord.Catatan;

    const voiceKey = `keluar:${todayRecord.ID_Absensi}`;
    unlockAudioPlayback();
    markAttendanceVoiceHandled(voiceKey);
    setSubmitting(true);
    try {
      await updateAbsensiPulangDoc(ownerUid, todayRecord.ID_Absensi, {
        Jam_Pulang: jamPulang,
        Foto_Pulang: capturedPhoto,
        Lat_Pulang: gpsFix.lat,
        Lng_Pulang: gpsFix.lng,
        Jarak_Pulang_Meter: distanceToOffice ?? 0,
        Catatan: combinedNote.slice(0, 300),
      });
      setCapturedPhoto('');
      setCatatanInput('');
      setNotice({
        type: 'success',
        text: `Absen pulang berhasil dicatat pada pukul ${jamPulang}.`,
      });
      if (settings.AI_VOICE_ENABLED !== 'false') {
        const voiceText = buildAttendanceVoiceText('keluar', {
          nama: currentUser.Nama_Lengkap,
          jam: jamPulang,
          isRemote: false,
        });
        const voiceName = (settings.AI_VOICE_NAME as AiVoiceName) || 'Kore';
        const engine = settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';
        void speakAttendanceAnnouncement(voiceText, voiceName, engine);
      }
    } catch (err) {
      unmarkAttendanceVoiceHandled(voiceKey);
      setNotice({ type: 'error', text: formatAbsensiError(err, 'Gagal mencatat absen pulang.') });
    } finally {
      setSubmitting(false);
    }
  };

  // ---------- TAB 2: RIWAYAT & REKAP ----------
  const [filterMode, setFilterMode] = useState<'bulan' | 'tanggal' | 'semua'>('bulan');
  const [filterBulan, setFilterBulan] = useState(getCurrentMonth());
  const [filterTanggal, setFilterTanggal] = useState(getTodayDate());
  const [filterUserId, setFilterUserId] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState<'ALL' | AttendanceStatus>('ALL');

  const [photoModalRecord, setPhotoModalRecord] = useState<AbsensiRecord | null>(null);
  const [editRecord, setEditRecord] = useState<AbsensiRecord | null>(null);
  const [editStatus, setEditStatus] = useState<AttendanceStatus>('Hadir');
  const [editCatatan, setEditCatatan] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const visibleHistoryRecords = useMemo(() => {
    const base = isAdmin
      ? absensiList
      : absensiList.filter((r) => r.ID_User === currentUser.ID_User);

    return base.filter((r) => {
      if (filterMode === 'bulan' && r.Tanggal.slice(0, 7) !== filterBulan) return false;
      if (filterMode === 'tanggal' && r.Tanggal !== filterTanggal) return false;
      if (isAdmin && filterUserId !== 'ALL' && r.ID_User !== filterUserId) return false;
      if (filterStatus !== 'ALL' && r.Status_Kehadiran !== filterStatus) return false;
      return true;
    });
  }, [
    absensiList,
    isAdmin,
    currentUser.ID_User,
    filterMode,
    filterBulan,
    filterTanggal,
    filterUserId,
    filterStatus,
  ]);

  const rekapSummary = useMemo(() => {
    let hadir = 0;
    let terlambat = 0;
    let izinSakitTugas = 0;
    let belumPulang = 0;
    for (const r of visibleHistoryRecords) {
      if (r.Status_Kehadiran === 'Hadir') hadir++;
      else if (r.Status_Kehadiran === 'Terlambat') terlambat++;
      else izinSakitTugas++;
      if (!r.Jam_Pulang && (r.Status_Kehadiran === 'Hadir' || r.Status_Kehadiran === 'Terlambat')) {
        belumPulang++;
      }
    }
    return {
      total: visibleHistoryRecords.length,
      hadir,
      terlambat,
      izinSakitTugas,
      belumPulang,
    };
  }, [visibleHistoryRecords]);

  const handleSaveStatusEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRecord || savingEdit) return;
    const statusChanged = editRecord.Status_Kehadiran !== editStatus;
    const voiceKey = `status:${editRecord.ID_Absensi}:${editStatus}`;
    unlockAudioPlayback();
    if (statusChanged) {
      markAttendanceVoiceHandled(voiceKey);
    }
    setSavingEdit(true);
    try {
      await updateAbsensiStatusDoc(ownerUid, editRecord.ID_Absensi, editStatus, editCatatan);
      if (
        statusChanged &&
        settings.AI_VOICE_ENABLED !== 'false' &&
        (editStatus === 'Izin' || editStatus === 'Sakit' || editStatus === 'Tugas Luar')
      ) {
        const voiceEvent: AttendanceVoiceEvent =
          editStatus === 'Izin' ? 'izin' : editStatus === 'Sakit' ? 'sakit' : 'tugas_luar';
        const voiceText = buildAttendanceVoiceText(voiceEvent, {
          nama: editRecord.Nama_Karyawan,
          jam: editRecord.Jam_Masuk || undefined,
          isRemote: false,
        });
        const voiceName = (settings.AI_VOICE_NAME as AiVoiceName) || 'Kore';
        const engine = settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini';
        void speakAttendanceAnnouncement(voiceText, voiceName, engine);
      }
      setEditRecord(null);
      setNotice({ type: 'success', text: `Data absensi ${editRecord.Nama_Karyawan} diperbarui.` });
    } catch (err) {
      unmarkAttendanceVoiceHandled(voiceKey);
      setNotice({ type: 'error', text: formatAbsensiError(err, 'Gagal memperbarui status absensi.') });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteRecord = async (idAbsensi: string) => {
    try {
      await deleteAbsensiDoc(ownerUid, idAbsensi);
      setConfirmDeleteId(null);
      setNotice({ type: 'success', text: 'Catatan absensi berhasil dihapus.' });
    } catch (err) {
      setNotice({ type: 'error', text: formatAbsensiError(err, 'Gagal menghapus absensi.') });
    }
  };

  // ---------- TAB 3: PENGATURAN LOKASI & JAM (ADMIN) ----------
  const [cfgJamMasuk, setCfgJamMasuk] = useState(jamMasukJadwal);
  const [cfgJamPulang, setCfgJamPulang] = useState(jamPulangJadwal);
  const [cfgToleransi, setCfgToleransi] = useState(String(toleransiMenit));
  const [cfgPengingatPulang, setCfgPengingatPulang] = useState(String(pengingatPulangMenit));
  const [cfgMode, setCfgMode] = useState<AttendanceLocationMode>(globalLocationMode);
  const [cfgLokasiNama, setCfgLokasiNama] = useState(officeLocationName);
  const [cfgLat, setCfgLat] = useState(officeLat !== null ? String(officeLat) : '');
  const [cfgLng, setCfgLng] = useState(officeLng !== null ? String(officeLng) : '');
  const [cfgRadius, setCfgRadius] = useState(String(radiusMeters));
  const [cfgExemptUsers, setCfgExemptUsers] = useState<string[]>(exemptUserIds);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    setCfgJamMasuk(jamMasukJadwal);
    setCfgJamPulang(jamPulangJadwal);
    setCfgToleransi(String(toleransiMenit));
    setCfgPengingatPulang(String(pengingatPulangMenit));
    setCfgMode(globalLocationMode);
    setCfgLokasiNama(officeLocationName);
    setCfgLat(officeLat !== null ? String(officeLat) : '');
    setCfgLng(officeLng !== null ? String(officeLng) : '');
    setCfgRadius(String(radiusMeters));
    setCfgExemptUsers(exemptUserIds);
  }, [
    jamMasukJadwal,
    jamPulangJadwal,
    toleransiMenit,
    pengingatPulangMenit,
    globalLocationMode,
    officeLocationName,
    officeLat,
    officeLng,
    radiusMeters,
    exemptUserIds,
  ]);

  const parsedCfgLat = Number(cfgLat);
  const parsedCfgLng = Number(cfgLng);
  const hasCfgCoords =
    Boolean(cfgLat.trim() && cfgLng.trim()) &&
    Number.isFinite(parsedCfgLat) &&
    Number.isFinite(parsedCfgLng);
  const parsedCfgRadius = Math.max(25, Math.min(5000, Number(cfgRadius) || 100));

  const handleUseMyGpsForOffice = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setNotice({ type: 'error', text: 'Perangkat tidak mendukung GPS.' });
      return;
    }
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCfgLat(String(Number(pos.coords.latitude.toFixed(6))));
        setCfgLng(String(Number(pos.coords.longitude.toFixed(6))));
        setGpsLoading(false);
        setNotice({ type: 'success', text: 'Titik lokasi kantor berhasil diambil dari GPS Anda.' });
      },
      () => {
        setGpsLoading(false);
        setNotice({ type: 'error', text: 'Gagal mengambil GPS saat ini. Pastikan izin lokasi aktif.' });
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };

  const handleSaveAttendanceSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || savingSettings) return;
    setNotice(null);

    if (cfgMode === 'wajib' && !hasCfgCoords) {
      setNotice({
        type: 'error',
        text: 'Mode Wajib Lokasi memerlukan titik koordinat pada peta (klik peta atau gunakan GPS Anda).',
      });
      return;
    }

    setSavingSettings(true);
    try {
      await updatePengaturanDocs(ownerUid, {
        ABSENSI_JAM_MASUK: /^\d{2}:\d{2}$/.test(cfgJamMasuk) ? cfgJamMasuk : '08:00',
        ABSENSI_JAM_PULANG: /^\d{2}:\d{2}$/.test(cfgJamPulang) ? cfgJamPulang : '17:00',
        ABSENSI_TOLERANSI_MENIT: String(Math.max(0, Math.min(180, Number(cfgToleransi) || 0))),
        ABSENSI_PENGINGAT_PULANG_MENIT: String(
          Math.max(0, Math.min(120, Number(cfgPengingatPulang) || 0))
        ),
        ABSENSI_LOKASI_MODE: cfgMode,
        ABSENSI_LOKASI_NAMA: cfgLokasiNama.trim() || 'Kantor Pusat',
        ABSENSI_LOKASI_LAT: hasCfgCoords ? String(Number(parsedCfgLat.toFixed(6))) : '',
        ABSENSI_LOKASI_LNG: hasCfgCoords ? String(Number(parsedCfgLng.toFixed(6))) : '',
        ABSENSI_RADIUS_METER: String(parsedCfgRadius),
        ABSENSI_BEBAS_LOKASI_USERS: JSON.stringify(cfgExemptUsers),
      });
      setNotice({
        type: 'success',
        text: 'Pengaturan absensi, lokasi Maps, dan toleransi jam kerja berhasil disimpan.',
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: formatAbsensiError(err, 'Gagal menyimpan pengaturan absensi.'),
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const toggleExemptUser = (idUser: string) => {
    setCfgExemptUsers((prev) =>
      prev.includes(idUser) ? prev.filter((id) => id !== idUser) : [...prev, idUser]
    );
  };

  const isAttendanceComplete =
    Boolean(todayRecord) &&
    Boolean(
      todayRecord?.Jam_Pulang ||
        todayRecord?.Status_Kehadiran === 'Izin' ||
        todayRecord?.Status_Kehadiran === 'Sakit'
    );

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Absensi Karyawan</h1>
          <p className="text-xs sm:text-sm text-[var(--text-muted)]">
            Foto kamera device langsung, verifikasi GPS Google Maps, &amp; rekap jam kerja tim ISP.
          </p>
        </div>

        <div className="inline-flex rounded-xl border app-surface p-1 gap-1 self-start">
          <button
            type="button"
            onClick={() => setActiveTab('hari_ini')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'hari_ini'
                ? 'bg-emerald-600 text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Absen Hari Ini
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('riwayat')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'riwayat'
                ? 'bg-emerald-600 text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {isAdmin ? 'Riwayat & Rekap' : 'Riwayat Saya'}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('kasbon')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'kasbon'
                ? 'bg-emerald-600 text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Kasbon
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('pengaturan')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'pengaturan'
                  ? 'bg-emerald-600 text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Lokasi &amp; Jam Kerja
            </button>
          )}
        </div>
      </div>

      {syncError && (
        <div className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs sm:text-sm flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{formatAbsensiError(syncError, 'Gagal sinkronisasi data absensi Firestore.')}</span>
        </div>
      )}

      {notice && (
        <div
          className={`p-3.5 rounded-xl border text-xs sm:text-sm flex items-start justify-between gap-3 ${
            notice.type === 'success'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-300'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {notice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-0.5 opacity-75 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ==================== TAB KASBON (SEMUA ROLE) ==================== */}
      {activeTab === 'kasbon' && (
        <KasbonPanel
          ownerUid={ownerUid}
          currentUser={currentUser}
          staffUsers={staffUsers}
          kasbonList={kasbonList}
          allExpenses={allExpenses}
          settings={settings}
          syncError={kasbonSyncError}
          onNotice={setNotice}
        />
      )}

      {/* ==================== TAB 1: ABSEN HARI INI ==================== */}
      {activeTab === 'hari_ini' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl border app-surface space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Karyawan Aktif
              </div>
              <div className="text-base font-bold truncate">{currentUser.Nama_Lengkap}</div>
              <div className="text-xs text-[var(--text-secondary)]">
                {currentUser.Role} · {todayStr} · <span className="font-mono">{nowTime}</span>
              </div>
            </div>

            <div className="p-4 rounded-xl border app-surface space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Jadwal &amp; Toleransi
              </div>
              <div className="text-base font-bold font-mono">
                {jamMasukJadwal} – {jamPulangJadwal}
              </div>
              <div className="text-xs text-[var(--text-secondary)]">
                Toleransi: <span className="font-semibold">{toleransiMenit} mnt</span> · Auto-Off{' '}
                <span className="font-mono font-semibold">23:59</span>
                {pengingatPulangMenit > 0
                  ? ` · Pengingat AI ${pengingatPulangMenit} mnt sblm pulang`
                  : ''}
              </div>
            </div>

            <div className="p-4 rounded-xl border app-surface space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Aturan Lokasi Anda
              </div>
              <div className="flex items-center gap-1.5 text-sm font-bold">
                <MapPin
                  className={`w-4 h-4 shrink-0 ${
                    effectiveLocationMode === 'wajib' ? 'text-emerald-500' : 'text-sky-500'
                  }`}
                />
                <span>
                  {effectiveLocationMode === 'wajib'
                    ? `Wajib di ${officeLocationName}`
                    : isUserExempt
                    ? 'Bebas Lokasi (Pengecualian Admin)'
                    : 'Bebas Lokasi (Semua Area)'}
                </span>
              </div>
              <div className="text-xs text-[var(--text-secondary)]">
                {effectiveLocationMode === 'wajib'
                  ? `Radius maksimal ${radiusMeters} meter dari titik kantor`
                  : 'Koordinat GPS tetap direkam saat absensi'}
              </div>
            </div>
          </div>

          {isAttendanceComplete && todayRecord ? (
            <div className="p-5 sm:p-6 rounded-2xl border app-surface space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)]">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                    <UserCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold">Absensi Hari Ini Selesai</h2>
                    <p className="text-xs text-[var(--text-muted)]">
                      Data absensi tanggal {todayRecord.Tanggal} sudah tersimpan di cloud.
                    </p>
                  </div>
                </div>
                <span
                  className={`px-3 py-1 rounded-lg border text-xs font-bold ${getStatusBadgeClass(
                    todayRecord.Status_Kehadiran
                  )}`}
                >
                  {todayRecord.Status_Kehadiran}
                  {todayRecord.Terlambat_Menit > 0 ? ` (${todayRecord.Terlambat_Menit} mnt)` : ''}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border app-surface-muted space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-emerald-500">
                      Absen Masuk
                    </span>
                    <span className="text-sm font-mono font-bold">
                      {todayRecord.Jam_Masuk || '-'}
                    </span>
                  </div>
                  {todayRecord.Foto_Masuk && (
                    <img
                      src={todayRecord.Foto_Masuk}
                      alt="Foto Absen Masuk"
                      className="w-full h-52 object-cover rounded-lg border border-[var(--border-hairline)] cursor-pointer"
                      onClick={() => setPhotoModalRecord(todayRecord)}
                    />
                  )}
                  <div className="text-xs text-[var(--text-secondary)] flex items-center justify-between gap-2 flex-wrap">
                    <span>
                      Jarak:{' '}
                      <strong>
                        {hasOfficeCoords ? formatDistanceLabel(todayRecord.Jarak_Masuk_Meter) : '-'}
                      </strong>
                    </span>
                    {todayRecord.Lat_Masuk !== 0 && (
                      <a
                        href={`https://www.google.com/maps?q=${todayRecord.Lat_Masuk},${todayRecord.Lng_Masuk}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-emerald-500 hover:underline font-semibold"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Lihat Maps</span>
                      </a>
                    )}
                  </div>
                </div>

                <div className="p-4 rounded-xl border app-surface-muted space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-sky-500">
                      Absen Pulang
                    </span>
                    <span className="text-sm font-mono font-bold">
                      {todayRecord.Jam_Pulang
                        ? todayRecord.Jam_Pulang === '23:59' &&
                          todayRecord.Catatan.includes('Off otomatis sistem')
                          ? '23:59 (Auto-Off)'
                          : todayRecord.Jam_Pulang
                        : 'Tidak perlu absen pulang'}
                    </span>
                  </div>
                  {todayRecord.Foto_Pulang ? (
                    <img
                      src={todayRecord.Foto_Pulang}
                      alt="Foto Absen Pulang"
                      className="w-full h-52 object-cover rounded-lg border border-[var(--border-hairline)] cursor-pointer"
                      onClick={() => setPhotoModalRecord(todayRecord)}
                    />
                  ) : (
                    <div className="h-52 rounded-lg border border-dashed border-[var(--border-hairline)] flex items-center justify-center text-xs text-[var(--text-muted)] text-center px-4">
                      {todayRecord.Jam_Pulang === '23:59' &&
                      todayRecord.Catatan.includes('Off otomatis sistem')
                        ? 'Ditutup otomatis oleh sistem pada 23:59'
                        : `Status ${todayRecord.Status_Kehadiran}`}
                    </div>
                  )}
                  <div className="text-xs text-[var(--text-secondary)] flex items-center justify-between gap-2 flex-wrap">
                    <span>
                      Catatan: <strong>{todayRecord.Catatan || '-'}</strong>
                    </span>
                    {todayRecord.Lat_Pulang !== 0 && (
                      <a
                        href={`https://www.google.com/maps?q=${todayRecord.Lat_Pulang},${todayRecord.Lng_Pulang}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-sky-500 hover:underline font-semibold"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Lihat Maps</span>
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <form
              onSubmit={todayRecord ? handleSubmitCheckOut : handleSubmitCheckIn}
              className="grid grid-cols-1 lg:grid-cols-12 gap-6"
            >
              {/* LEFT: LOKASI GPS & MAPS PREVIEW */}
              <div className="lg:col-span-6 p-5 rounded-2xl border app-surface space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm sm:text-base font-bold flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-emerald-500" />
                      <span>1. Verifikasi Lokasi GPS</span>
                    </h2>
                    <p className="text-xs text-[var(--text-muted)]">
                      {todayRecord
                        ? `Anda sudah absen masuk jam ${todayRecord.Jam_Masuk}. Lanjutkan dengan absen pulang.`
                        : 'Koordinat perangkat diambil real-time via GPS.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={fetchGpsLocation}
                    disabled={gpsLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-85 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${gpsLoading ? 'animate-spin' : ''}`} />
                    <span>{gpsLoading ? 'Mencari...' : 'Perbarui GPS'}</span>
                  </button>
                </div>

                {gpsError && (
                  <div className="p-3 rounded-xl border border-red-500/35 bg-red-500/10 text-xs text-red-500">
                    {gpsError}
                  </div>
                )}

                <div className="p-3.5 rounded-xl border app-surface-muted space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Koordinat Anda:</span>
                    <span className="font-mono font-semibold">
                      {gpsFix ? `${gpsFix.lat}, ${gpsFix.lng}` : 'Belum tersedia'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Akurasi GPS:</span>
                    <span className="font-mono">
                      {gpsFix ? `± ${gpsFix.accuracy} meter (${gpsFix.capturedAt})` : '-'}
                    </span>
                  </div>
                  {hasOfficeCoords && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)]">Jarak ke {officeLocationName}:</span>
                      <span
                        className={`font-bold ${
                          distanceToOffice === null
                            ? 'text-[var(--text-muted)]'
                            : isWithinGeofence
                            ? 'text-emerald-500'
                            : 'text-amber-500'
                        }`}
                      >
                        {distanceToOffice !== null
                          ? `${formatDistanceLabel(distanceToOffice)} (${
                              isWithinGeofence ? 'Dalam Radius' : `Di Luar Radius ${radiusMeters}m`
                            })`
                          : '-'}
                      </span>
                    </div>
                  )}
                </div>

                {((!todayRecord && requiresOfficeGeofenceOnCheckIn) ||
                  (todayRecord && requiresOfficeGeofenceOnCheckOut)) &&
                  (!hasOfficeCoords || (gpsFix && !isWithinGeofence)) && (
                    <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-600 dark:text-amber-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        {!hasOfficeCoords
                          ? 'Admin mengaktifkan Mode Wajib Lokasi tetapi koordinat kantor belum ditentukan.'
                          : `Posisi Anda berada di luar radius ${radiusMeters} m dari ${officeLocationName}. Silakan mendekat ke lokasi absen atau hubungi Admin.`}
                      </span>
                    </div>
                  )}

                <AttendanceMapPicker
                  officeLat={officeLat}
                  officeLng={officeLng}
                  officeLabel={officeLocationName}
                  radiusMeters={radiusMeters}
                  employeeLat={gpsFix?.lat ?? null}
                  employeeLng={gpsFix?.lng ?? null}
                  employeeLabel={currentUser.Nama_Lengkap}
                  interactive={false}
                  showRadiusCircle={hasOfficeCoords}
                  heightClass="h-60 sm:h-64"
                />
              </div>

              {/* RIGHT: KAMERA DEVICE LANGSUNG & FORM ABSEN */}
              <div className="lg:col-span-6 p-5 rounded-2xl border app-surface space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm sm:text-base font-bold flex items-center gap-2">
                      <Camera className="w-4 h-4 text-emerald-500" />
                      <span>
                        2. Foto Kamera Langsung ({todayRecord ? 'Absen Pulang' : 'Absen Masuk'})
                      </span>
                    </h2>
                    <p className="text-xs text-[var(--text-muted)]">
                      Wajib ambil foto langsung dari kamera perangkat (tidak menerima galeri).
                    </p>
                  </div>
                </div>

                {!todayRecord && (
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-[var(--text-secondary)]">
                      Jenis Kehadiran
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {(['Masuk Kerja', 'Tugas Luar', 'Izin', 'Sakit'] as CheckInChoice[]).map(
                        (opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setCheckInChoice(opt)}
                            className={`py-2 px-2.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                              checkInChoice === opt
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'app-surface-muted text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {opt}
                          </button>
                        )
                      )}
                    </div>
                    {checkInChoice === 'Masuk Kerja' && latePreviewMinutes > 0 && (
                      <div className="text-xs text-amber-500 flex items-center gap-1.5 pt-1">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Melewati jadwal {jamMasukJadwal} (+toleransi {toleransiMenit} mnt) ·
                          otomatis tercatat <strong>Terlambat {latePreviewMinutes} menit</strong>.
                        </span>
                      </div>
                    )}
                    {checkInChoice !== 'Masuk Kerja' && effectiveLocationMode === 'wajib' && (
                      <div className="text-[11px] text-sky-500 pt-0.5">
                        Status {checkInChoice} tetap merekam foto kamera &amp; GPS tanpa diblokir
                        radius kantor.
                      </div>
                    )}
                  </div>
                )}

                {todayRecord && (
                  <div className="p-3.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-emerald-600 dark:text-emerald-300">
                        Masuk Tercatat Pukul {todayRecord.Jam_Masuk}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        Status: {todayRecord.Status_Kehadiran}
                        {todayRecord.Terlambat_Menit > 0
                          ? ` (${todayRecord.Terlambat_Menit} mnt)`
                          : ''}
                      </div>
                    </div>
                    {todayRecord.Foto_Masuk && (
                      <img
                        src={todayRecord.Foto_Masuk}
                        alt="Masuk"
                        className="w-12 h-12 rounded-lg object-cover border border-emerald-500/40"
                      />
                    )}
                  </div>
                )}

                {cameraError && (
                  <div className="p-3 rounded-xl border border-red-500/35 bg-red-500/10 text-xs text-red-500">
                    {cameraError}
                  </div>
                )}

                {/* CAMERA VIEWPORT OR CAPTURED PHOTO PREVIEW */}
                <div className="rounded-xl border border-[var(--border-hairline)] overflow-hidden bg-slate-950/90">
                  {capturedPhoto ? (
                    <div className="relative">
                      <img
                        src={capturedPhoto}
                        alt="Hasil Foto Kamera"
                        className="w-full h-64 object-cover"
                      />
                      <div className="p-3 bg-slate-900/90 flex items-center justify-between gap-2">
                        <span className="text-xs text-emerald-400 font-semibold flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Foto kamera siap dikirim</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setCapturedPhoto('');
                            void startCamera(facingMode);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          Foto Ulang
                        </button>
                      </div>
                    </div>
                  ) : cameraActive ? (
                    <div className="relative">
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className={`w-full h-64 object-cover ${
                          facingMode === 'user' ? 'scale-x-[-1]' : ''
                        }`}
                      />
                      <div className="p-3 bg-slate-900/95 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const nextMode = facingMode === 'user' ? 'environment' : 'user';
                            setFacingMode(nextMode);
                            void startCamera(nextMode);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          <SwitchCamera className="w-4 h-4" />
                          <span>{facingMode === 'user' ? 'Kamera Depan' : 'Kamera Belakang'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleCapturePhoto}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                        >
                          <Camera className="w-4 h-4" />
                          <span>Ambil Foto</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="h-56 flex flex-col items-center justify-center p-4 text-center gap-3">
                      <div className="w-12 h-12 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                        <Camera className="w-6 h-6" />
                      </div>
                      <div className="space-y-1">
                        <div className="text-xs font-semibold text-white">
                          Kamera Device Belum Aktif
                        </div>
                        <p className="text-[11px] text-slate-400 max-w-xs">
                          Tekan tombol di bawah untuk membuka kamera perangkat secara langsung.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={cameraStarting}
                        onClick={() => void startCamera(facingMode)}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                      >
                        <Camera className="w-4 h-4" />
                        <span>{cameraStarting ? 'Membuka Kamera...' : 'Buka Kamera Device'}</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[var(--text-secondary)]">
                    Catatan{' '}
                    {!todayRecord && checkInChoice !== 'Masuk Kerja'
                      ? `(Wajib untuk ${checkInChoice})`
                      : '(Opsional)'}
                  </label>
                  <input
                    type="text"
                    maxLength={250}
                    value={catatanInput}
                    onChange={(e) => setCatatanInput(e.target.value)}
                    placeholder={
                      todayRecord
                        ? 'Contoh: Selesai pemasangan ODP / shift sore'
                        : checkInChoice === 'Masuk Kerja'
                        ? 'Contoh: Masuk shift pagi di kantor'
                        : `Jelaskan alasan / lokasi ${checkInChoice.toLowerCase()}...`
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border app-surface-muted text-xs sm:text-sm outline-none focus:border-emerald-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={
                    submitting ||
                    !capturedPhoto ||
                    !gpsFix ||
                    (!todayRecord &&
                      requiresOfficeGeofenceOnCheckIn &&
                      (!hasOfficeCoords || !isWithinGeofence)) ||
                    (Boolean(todayRecord) &&
                      requiresOfficeGeofenceOnCheckOut &&
                      (!hasOfficeCoords || !isWithinGeofence))
                  }
                  className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {submitting
                      ? 'Menyimpan Absensi...'
                      : todayRecord
                      ? 'Kirim Absen Pulang'
                      : 'Kirim Absensi Masuk'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ==================== TAB 2: RIWAYAT & REKAP ==================== */}
      {activeTab === 'riwayat' && (
        <div className="space-y-5">
          <div className="p-4 rounded-2xl border app-surface flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 flex-1">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                  Filter Periode
                </label>
                <select
                  value={filterMode}
                  onChange={(e) => setFilterMode(e.target.value as 'bulan' | 'tanggal' | 'semua')}
                  className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs font-medium outline-none"
                >
                  <option value="bulan">Per Bulan</option>
                  <option value="tanggal">Per Tanggal</option>
                  <option value="semua">Semua Data</option>
                </select>
              </div>

              {filterMode === 'bulan' && (
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Pilih Bulan
                  </label>
                  <input
                    type="month"
                    value={filterBulan}
                    onChange={(e) => setFilterBulan(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs font-medium outline-none"
                  />
                </div>
              )}

              {filterMode === 'tanggal' && (
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Pilih Tanggal
                  </label>
                  <input
                    type="date"
                    value={filterTanggal}
                    onChange={(e) => setFilterTanggal(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs font-medium outline-none"
                  />
                </div>
              )}

              {isAdmin && (
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Karyawan
                  </label>
                  <select
                    value={filterUserId}
                    onChange={(e) => setFilterUserId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs font-medium outline-none"
                  >
                    <option value="ALL">Semua Karyawan</option>
                    {staffUsers.map((u) => (
                      <option key={u.ID_User} value={u.ID_User}>
                        {u.Nama_Lengkap} ({u.Role})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                  Status Kehadiran
                </label>
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value as 'ALL' | AttendanceStatus)}
                  className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs font-medium outline-none"
                >
                  <option value="ALL">Semua Status</option>
                  <option value="Hadir">Hadir</option>
                  <option value="Terlambat">Terlambat</option>
                  <option value="Tugas Luar">Tugas Luar</option>
                  <option value="Izin">Izin</option>
                  <option value="Sakit">Sakit</option>
                </select>
              </div>
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={() =>
                  exportAbsensiExcel(
                    filterMode === 'bulan'
                      ? filterBulan
                      : filterMode === 'tanggal'
                      ? filterTanggal
                      : 'Semua',
                    visibleHistoryRecords
                  )
                }
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>Export Excel</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="p-4 rounded-xl border app-surface">
              <div className="text-[11px] text-[var(--text-muted)] font-semibold">Total Catatan</div>
              <div className="text-2xl font-bold tabular-nums mt-1">{rekapSummary.total}</div>
            </div>
            <div className="p-4 rounded-xl border app-surface">
              <div className="text-[11px] text-emerald-500 font-semibold">Hadir Tepat Waktu</div>
              <div className="text-2xl font-bold tabular-nums mt-1">{rekapSummary.hadir}</div>
            </div>
            <div className="p-4 rounded-xl border app-surface">
              <div className="text-[11px] text-amber-500 font-semibold">Terlambat</div>
              <div className="text-2xl font-bold tabular-nums mt-1">{rekapSummary.terlambat}</div>
            </div>
            <div className="p-4 rounded-xl border app-surface">
              <div className="text-[11px] text-sky-500 font-semibold">Izin / Sakit / Tugas</div>
              <div className="text-2xl font-bold tabular-nums mt-1">
                {rekapSummary.izinSakitTugas}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border app-surface overflow-hidden">
            {visibleHistoryRecords.length === 0 ? (
              <div className="p-8 text-center text-xs sm:text-sm text-[var(--text-muted)]">
                Belum ada data absensi pada filter yang dipilih.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                      <th className="py-3 px-4 font-semibold">Tanggal</th>
                      <th className="py-3 px-4 font-semibold">Karyawan</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      <th className="py-3 px-4 font-semibold">Masuk / Pulang</th>
                      <th className="py-3 px-4 font-semibold">Lokasi &amp; Foto</th>
                      <th className="py-3 px-4 font-semibold">Catatan</th>
                      {isAdmin && <th className="py-3 px-4 font-semibold text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {visibleHistoryRecords.map((rec) => (
                      <tr key={rec.ID_Absensi} className="hover:bg-[var(--bg-surface-muted)]/60">
                        <td className="py-3 px-4 font-mono whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                            <span>{rec.Tanggal}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-[var(--text-primary)]">
                            {rec.Nama_Karyawan}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">{rec.Role}</div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-lg border text-[11px] font-bold ${getStatusBadgeClass(
                              rec.Status_Kehadiran
                            )}`}
                          >
                            {rec.Status_Kehadiran}
                            {rec.Terlambat_Menit > 0 ? ` · ${rec.Terlambat_Menit}m` : ''}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono whitespace-nowrap">
                          <div>Masuk: {rec.Jam_Masuk || '-'}</div>
                          <div className="text-[var(--text-muted)]">
                            Pulang:{' '}
                            {rec.Jam_Pulang === '23:59' &&
                            rec.Catatan.includes('Off otomatis sistem') ? (
                              <span className="text-amber-600 dark:text-amber-400 font-semibold">
                                23:59 (Auto-Off)
                              </span>
                            ) : (
                              rec.Jam_Pulang || '-'
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            {rec.Foto_Masuk && (
                              <button
                                type="button"
                                onClick={() => setPhotoModalRecord(rec)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border app-surface-muted hover:opacity-85 cursor-pointer font-semibold"
                              >
                                <ImageIcon className="w-3.5 h-3.5 text-emerald-500" />
                                <span>Lihat Foto</span>
                              </button>
                            )}
                            {rec.Lat_Masuk !== 0 && (
                              <a
                                href={`https://www.google.com/maps?q=${rec.Lat_Masuk},${rec.Lng_Masuk}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-emerald-500 hover:underline font-semibold"
                              >
                                <MapPin className="w-3.5 h-3.5" />
                                <span>
                                  {rec.Lokasi_Mode_Masuk === 'wajib'
                                    ? `${formatDistanceLabel(rec.Jarak_Masuk_Meter)}`
                                    : 'Maps'}
                                </span>
                              </a>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 max-w-[220px] truncate" title={rec.Catatan}>
                          {rec.Catatan || '-'}
                        </td>
                        {isAdmin && (
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {confirmDeleteId === rec.ID_Absensi ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteRecord(rec.ID_Absensi)}
                                  className="px-2 py-1 rounded-lg bg-red-600 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  Hapus
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 rounded-lg border app-surface-muted text-[11px] cursor-pointer"
                                >
                                  Batal
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditRecord(rec);
                                    setEditStatus(rec.Status_Kehadiran);
                                    setEditCatatan(rec.Catatan);
                                  }}
                                  className="p-1.5 rounded-lg border app-surface-muted hover:opacity-85 cursor-pointer"
                                  title="Edit status / catatan"
                                >
                                  <Edit3 className="w-3.5 h-3.5 text-sky-500" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(rec.ID_Absensi)}
                                  className="p-1.5 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 cursor-pointer"
                                  title="Hapus absensi"
                                >
                                  <Trash2 className="w-3.5 h-3.5 text-red-500" />
                                </button>
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: PENGATURAN LOKASI & JAM (ADMIN) ==================== */}
      {activeTab === 'pengaturan' && isAdmin && (
        <form onSubmit={handleSaveAttendanceSettings} className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* LEFT: SCHEDULE & LOCATION MODE */}
            <div className="lg:col-span-5 p-5 rounded-2xl border app-surface space-y-5">
              <h2 className="text-sm sm:text-base font-bold flex items-center gap-2">
                <Clock className="w-4 h-4 text-emerald-500" />
                <span>Jam Kerja &amp; Kebijakan Lokasi</span>
              </h2>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Jam Masuk
                  </label>
                  <input
                    type="time"
                    value={cfgJamMasuk}
                    onChange={(e) => setCfgJamMasuk(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs font-mono outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Jam Pulang
                  </label>
                  <input
                    type="time"
                    value={cfgJamPulang}
                    onChange={(e) => setCfgJamPulang(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs font-mono outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Toleransi (mnt)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={180}
                    value={cfgToleransi}
                    onChange={(e) => setCfgToleransi(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs font-mono outline-none"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <label className="text-xs font-semibold text-[var(--text-secondary)]">
                  Notifikasi AI Pengingat Jam Pulang &amp; Auto-Off 23:59
                </label>
                <div className="grid grid-cols-1 gap-2">
                  <select
                    value={cfgPengingatPulang}
                    onChange={(e) => setCfgPengingatPulang(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs font-medium outline-none"
                  >
                    <option value="0">Nonaktifkan pengingat suara AI</option>
                    <option value="5">5 menit sebelum jam pulang</option>
                    <option value="10">10 menit sebelum jam pulang</option>
                    <option value="15">15 menit sebelum jam pulang (Disarankan)</option>
                    <option value="30">30 menit sebelum jam pulang</option>
                    <option value="60">60 menit sebelum jam pulang</option>
                  </select>
                  <div className="text-[11px] text-[var(--text-muted)] leading-relaxed p-2.5 rounded-lg border border-emerald-500/25 bg-emerald-500/5">
                    Sistem otomatis mencatat <strong>Auto-Off pukul 23:59</strong> apabila petugas yang sudah absen masuk lupa melakukan absen pulang hingga tengah malam.
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-semibold text-[var(--text-secondary)]">
                  Kebijakan Lokasi Google Maps
                </label>
                <div className="grid grid-cols-1 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setCfgMode('wajib')}
                    className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                      cfgMode === 'wajib'
                        ? 'border-emerald-500 bg-emerald-500/10'
                        : 'app-surface-muted hover:opacity-90'
                    }`}
                  >
                    <div className="text-xs font-bold">
                      Wajib di Lokasi yang Ditentukan (Geofence)
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      Karyawan harus berada di dalam radius titik Maps kantor agar bisa absen.
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCfgMode('bebas')}
                    className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                      cfgMode === 'bebas'
                        ? 'border-sky-500 bg-sky-500/10'
                        : 'app-surface-muted hover:opacity-90'
                    }`}
                  >
                    <div className="text-xs font-bold">Bebas Lokasi (Semua Karyawan)</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      Karyawan bisa absen dari mana saja; titik GPS &amp; foto tetap direkam.
                    </div>
                  </button>
                </div>
              </div>

              {cfgMode === 'wajib' && (
                <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                  <label className="text-xs font-semibold text-[var(--text-secondary)]">
                    Bebaskan Lokasi untuk Karyawan Tertentu (Opsional)
                  </label>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Centang karyawan lapangan (mis. Teknisi) yang dibebaskan dari geofence kantor:
                  </p>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {staffUsers.map((u) => {
                      const checked = cfgExemptUsers.includes(u.ID_User);
                      return (
                        <label
                          key={u.ID_User}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-xl border app-surface-muted cursor-pointer text-xs"
                        >
                          <span>
                            <strong>{u.Nama_Lengkap}</strong>{' '}
                            <span className="text-[var(--text-muted)]">({u.Role})</span>
                          </span>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleExemptUser(u.ID_User)}
                            className="w-4 h-4 accent-emerald-600 cursor-pointer"
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={savingSettings}
                className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
              >
                <Save className="w-4 h-4" />
                <span>{savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan Absensi'}</span>
              </button>
            </div>

            {/* RIGHT: INTERACTIVE GOOGLE MAPS PIN PICKER */}
            <div className="lg:col-span-7 p-5 rounded-2xl border app-surface space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm sm:text-base font-bold flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-emerald-500" />
                    <span>Tentukan Titik &amp; Radius Lokasi di Google Maps</span>
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Klik pada peta atau geser pin hijau untuk memilih lokasi absensi kantor.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleUseMyGpsForOffice}
                  disabled={gpsLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>Gunakan GPS Saya</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Nama Lokasi
                  </label>
                  <input
                    type="text"
                    value={cfgLokasiNama}
                    onChange={(e) => setCfgLokasiNama(e.target.value)}
                    placeholder="Contoh: Kantor Pusat Bilink.net"
                    className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Latitude
                  </label>
                  <input
                    type="text"
                    value={cfgLat}
                    onChange={(e) => setCfgLat(e.target.value)}
                    placeholder="-6.208800"
                    className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs font-mono outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Longitude
                  </label>
                  <input
                    type="text"
                    value={cfgLng}
                    onChange={(e) => setCfgLng(e.target.value)}
                    placeholder="106.845600"
                    className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs font-mono outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <label className="text-xs font-semibold text-[var(--text-secondary)]">
                    Radius Maksimal (meter):
                  </label>
                  <input
                    type="number"
                    min={25}
                    max={5000}
                    step={25}
                    value={cfgRadius}
                    onChange={(e) => setCfgRadius(e.target.value)}
                    className="w-24 px-3 py-1.5 rounded-xl border app-surface-muted text-xs font-mono outline-none"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  {[50, 100, 250, 500].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setCfgRadius(String(r))}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        parsedCfgRadius === r
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'app-surface-muted text-[var(--text-secondary)]'
                      }`}
                    >
                      {r}m
                    </button>
                  ))}
                </div>
              </div>

              <AttendanceMapPicker
                officeLat={hasCfgCoords ? parsedCfgLat : null}
                officeLng={hasCfgCoords ? parsedCfgLng : null}
                officeLabel={cfgLokasiNama || 'Lokasi Absensi'}
                radiusMeters={parsedCfgRadius}
                interactive={true}
                showRadiusCircle={hasCfgCoords}
                heightClass="h-72 sm:h-80"
                onSelectOffice={(lat, lng) => {
                  setCfgLat(String(lat));
                  setCfgLng(String(lng));
                }}
              />
            </div>
          </div>
        </form>
      )}

      {/* ==================== MODAL FOTO LIGHTBOX ==================== */}
      {photoModalRecord && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-2xl border app-surface p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold">{photoModalRecord.Nama_Karyawan}</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  {photoModalRecord.Role} · {photoModalRecord.Tanggal} ·{' '}
                  {photoModalRecord.Status_Kehadiran}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPhotoModalRecord(null)}
                className="p-1.5 rounded-lg border app-surface-muted cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="text-xs font-bold text-emerald-500">
                  Foto Masuk ({photoModalRecord.Jam_Masuk || '-'})
                </div>
                {photoModalRecord.Foto_Masuk ? (
                  <img
                    src={photoModalRecord.Foto_Masuk}
                    alt="Foto Masuk"
                    className="w-full rounded-xl border border-[var(--border-hairline)] object-cover"
                  />
                ) : (
                  <div className="h-44 rounded-xl border app-surface-muted flex items-center justify-center text-xs text-[var(--text-muted)]">
                    Tidak ada foto
                  </div>
                )}
                {photoModalRecord.Lat_Masuk !== 0 && (
                  <a
                    href={`https://www.google.com/maps?q=${photoModalRecord.Lat_Masuk},${photoModalRecord.Lng_Masuk}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-emerald-500 hover:underline font-semibold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>
                      Lokasi Masuk ({photoModalRecord.Lat_Masuk}, {photoModalRecord.Lng_Masuk})
                    </span>
                  </a>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-xs font-bold text-sky-500">
                  Foto Pulang ({photoModalRecord.Jam_Pulang || 'Belum pulang'})
                </div>
                {photoModalRecord.Foto_Pulang ? (
                  <img
                    src={photoModalRecord.Foto_Pulang}
                    alt="Foto Pulang"
                    className="w-full rounded-xl border border-[var(--border-hairline)] object-cover"
                  />
                ) : (
                  <div className="h-44 rounded-xl border app-surface-muted flex items-center justify-center text-xs text-[var(--text-muted)]">
                    Belum ada foto pulang
                  </div>
                )}
                {photoModalRecord.Lat_Pulang !== 0 && (
                  <a
                    href={`https://www.google.com/maps?q=${photoModalRecord.Lat_Pulang},${photoModalRecord.Lng_Pulang}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-sky-500 hover:underline font-semibold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>
                      Lokasi Pulang ({photoModalRecord.Lat_Pulang}, {photoModalRecord.Lng_Pulang})
                    </span>
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL EDIT STATUS (ADMIN) ==================== */}
      {editRecord && isAdmin && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveStatusEdit}
            className="w-full max-w-md rounded-2xl border app-surface p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Ubah Status Absensi</h3>
              <button
                type="button"
                onClick={() => setEditRecord(null)}
                className="p-1.5 rounded-lg border app-surface-muted cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-[var(--text-muted)]">
              {editRecord.Nama_Karyawan} · {editRecord.Tanggal}
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">Status Kehadiran</label>
              <select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as AttendanceStatus)}
                className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs font-medium outline-none"
              >
                <option value="Hadir">Hadir</option>
                <option value="Terlambat">Terlambat</option>
                <option value="Tugas Luar">Tugas Luar</option>
                <option value="Izin">Izin</option>
                <option value="Sakit">Sakit</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">Catatan</label>
              <input
                type="text"
                maxLength={280}
                value={editCatatan}
                onChange={(e) => setEditCatatan(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border app-surface-muted text-xs outline-none"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditRecord(null)}
                className="px-4 py-2 rounded-xl border app-surface-muted text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {savingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
