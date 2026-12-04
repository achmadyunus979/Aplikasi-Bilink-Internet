import React, { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  Save,
  Trash2,
  Upload,
  Volume2,
  Sun,
  Moon,
  Sparkles,
  Mail,
  RefreshCw,
  ArrowRightLeft,
  Check,
  Bluetooth,
  BluetoothSearching,
  Printer,
  X,
  KeyRound,
  Eye,
  EyeOff,
  Lock,
  Copy,
  Globe,
  RotateCcw,
  Smartphone,
  QrCode,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import {
  decodeQrisFromImageSource,
  validateQrisPayload,
  type ParsedQrisInfo,
} from '../utils/qrisDynamic.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import {
  updatePengaturanDocs,
  updateWorkspaceAllowedEmails,
  updateWorkspaceSharePasscode,
  verifyWorkspaceSharePasscode,
} from '../services/firestoreService.ts';
import { getAiVoiceStatus, speakAiText, unlockAudioPlayback } from '../utils/aiVoice.ts';
import { parseBankList } from '../utils/format.ts';
import {
  autoReconnectSavedBluetoothPrinter,
  buildEscPosTestBytes,
  connectToKnownBluetoothDevice,
  disconnectBluetoothPrinter,
  isWebBluetoothSupported,
  listNearbyPairedBluetoothDevices,
  printEscPosToBluetooth,
  scanAndConnectBluetoothPrinter,
  subscribePrinterState,
  type BluetoothPrinterInfo,
  type NearbyBluetoothDevice,
} from '../utils/thermalPrinter.ts';
import type {
  AiVoiceName,
  BankAccount,
  SettingsMap,
  ThemeMode,
  ThermalPaperWidth,
  ThermalPrintMode,
  UserRole,
  WorkspaceSummary,
} from '../types.ts';

interface PengaturanViewProps {
  ownerUid: string;
  currentUserEmail: string;
  activeWorkspace: WorkspaceSummary | null;
  accessibleWorkspaces: WorkspaceSummary[];
  onSwitchWorkspace: (workspaceUid: string) => void;
  onRefreshWorkspaces: () => Promise<void>;
  isWorkspaceUnlocked: (ws: WorkspaceSummary | null) => boolean;
  onUnlockWorkspace: (ws: WorkspaceSummary) => void;
  settings: Partial<SettingsMap>;
  themeMode: ThemeMode;
  onThemeChange: (mode: ThemeMode) => void;
  userRole: UserRole;
  onOpenResetMenu?: () => void;
}

const VOICE_OPTIONS: Array<{ value: AiVoiceName; label: string }> = [
  { value: 'Kore', label: 'Kore (Jernih & Profesional)' },
  { value: 'Zephyr', label: 'Zephyr (Ramah & Hangat)' },
  { value: 'Puck', label: 'Puck (Energik)' },
  { value: 'Charon', label: 'Charon (Tenang & Berat)' },
  { value: 'Fenrir', label: 'Fenrir (Tegas)' },
];

export const PengaturanView: React.FC<PengaturanViewProps> = ({
  ownerUid,
  currentUserEmail,
  activeWorkspace,
  accessibleWorkspaces,
  onSwitchWorkspace,
  onRefreshWorkspaces,
  isWorkspaceUnlocked,
  onUnlockWorkspace,
  settings,
  themeMode,
  onThemeChange,
  userRole,
  onOpenResetMenu,
}) => {
  const [namaIsp, setNamaIsp] = useState(settings.NAMA_ISP || '');
  const [alamatIsp, setAlamatIsp] = useState(settings.ALAMAT_ISP || '');
  const [kontakIsp, setKontakIsp] = useState(settings.KONTAK_ISP || '');
  const [linkBase, setLinkBase] = useState(settings.LINK_INVOICE_BASE || '');
  const [infoRekening, setInfoRekening] = useState(settings.INFO_REKENING || '');
  const [banks, setBanks] = useState<BankAccount[]>(() => parseBankList(settings.DAFTAR_BANK));
  const [qrisImage, setQrisImage] = useState(settings.QRIS_IMAGE || '');
  const [qrisDisplayEnabled, setQrisDisplayEnabled] = useState(
    settings.QRIS_DISPLAY_ENABLED !== 'false'
  );
  const [qrisDynamicEnabled, setQrisDynamicEnabled] = useState(
    settings.QRIS_DYNAMIC_ENABLED !== 'false'
  );
  const [qrisStaticPayload, setQrisStaticPayload] = useState(settings.QRIS_STATIC_PAYLOAD || '');
  const [qrisParsedInfo, setQrisParsedInfo] = useState<ParsedQrisInfo | null>(() =>
    settings.QRIS_STATIC_PAYLOAD ? validateQrisPayload(settings.QRIS_STATIC_PAYLOAD) : null
  );
  const [qrisDetecting, setQrisDetecting] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(settings.AI_VOICE_ENABLED !== 'false');
  const [aiVoice, setAiVoice] = useState<AiVoiceName>((settings.AI_VOICE_NAME as AiVoiceName) || 'Kore');
  const [aiEngine, setAiEngine] = useState<'gemini' | 'browser'>(
    settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini'
  );
  const [thermalMode, setThermalMode] = useState<ThermalPrintMode>(
    settings.THERMAL_PRINT_MODE === 'browser' ? 'browser' : 'bluetooth'
  );
  const [thermalPaperWidth, setThermalPaperWidth] = useState<ThermalPaperWidth>(
    settings.THERMAL_PAPER_WIDTH === '80mm' ? '80mm' : '58mm'
  );
  const [thermalBtDeviceId, setThermalBtDeviceId] = useState(settings.THERMAL_BT_DEVICE_ID || '');
  const [thermalBtDeviceName, setThermalBtDeviceName] = useState(
    settings.THERMAL_BT_DEVICE_NAME || ''
  );
  const [thermalBtServiceUuid, setThermalBtServiceUuid] = useState(
    settings.THERMAL_BT_SERVICE_UUID || ''
  );
  const [thermalBtCharUuid, setThermalBtCharUuid] = useState(settings.THERMAL_BT_CHAR_UUID || '');
  const [thermalAutoPrint, setThermalAutoPrint] = useState(settings.THERMAL_AUTO_PRINT === 'true');
  const [thermalFooter, setThermalFooter] = useState(
    settings.THERMAL_FOOTER || 'Terima kasih atas kepercayaan Anda. Simpan struk ini sebagai bukti sah.'
  );

  const [connectedPrinter, setConnectedPrinter] = useState<BluetoothPrinterInfo | null>(null);
  const [nearbyDevices, setNearbyDevices] = useState<NearbyBluetoothDevice[]>([]);
  const [scanningBt, setScanningBt] = useState(false);
  const [testingPrint, setTestingPrint] = useState(false);
  const [savingThermal, setSavingThermal] = useState(false);
  const [showBrowserTestModal, setShowBrowserTestModal] = useState(false);
  const [btFeedback, setBtFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const [saving, setSaving] = useState(false);
  const [testingVoice, setTestingVoice] = useState(false);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean | null>(null);
  const [voiceFeedback, setVoiceFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Cross-email workspace sync states
  const [inviteEmail, setInviteEmail] = useState('');
  const [syncSaving, setSyncSaving] = useState(false);
  const [refreshingWs, setRefreshingWs] = useState(false);
  const [sharePasscodeInput, setSharePasscodeInput] = useState('');
  const [showSharePasscodeInput, setShowSharePasscodeInput] = useState(false);
  const [sharePasscodeSaving, setSharePasscodeSaving] = useState(false);

  const [unlockModalWs, setUnlockModalWs] = useState<WorkspaceSummary | null>(null);
  const [unlockModalInput, setUnlockModalInput] = useState('');
  const [showUnlockModalInput, setShowUnlockModalInput] = useState(false);
  const [unlockModalError, setUnlockModalError] = useState('');
  const [unlockModalChecking, setUnlockModalChecking] = useState(false);

  const isAdmin = userRole === 'Admin';
  const isWorkspaceOwner = activeWorkspace ? activeWorkspace.isOwner : true;
  const syncedEmails = activeWorkspace?.allowedEmails || [currentUserEmail].filter(Boolean);
  const btSupported = isWebBluetoothSupported();

  const refreshNearbyBluetooth = useCallback(async () => {
    const list = await listNearbyPairedBluetoothDevices();
    setNearbyDevices(list);
    if (settings.THERMAL_BT_DEVICE_ID) {
      await autoReconnectSavedBluetoothPrinter(settings.THERMAL_BT_DEVICE_ID);
    }
  }, [settings.THERMAL_BT_DEVICE_ID]);

  useEffect(() => {
    void getAiVoiceStatus().then((st) => setGeminiConfigured(st.geminiConfigured));
  }, []);

  useEffect(() => {
    const unsub = subscribePrinterState(setConnectedPrinter);
    void refreshNearbyBluetooth();
    return unsub;
  }, [refreshNearbyBluetooth]);

  useEffect(() => {
    setNamaIsp(settings.NAMA_ISP || '');
    setAlamatIsp(settings.ALAMAT_ISP || '');
    setKontakIsp(settings.KONTAK_ISP || '');
    setLinkBase(settings.LINK_INVOICE_BASE || '');
    setInfoRekening(settings.INFO_REKENING || '');
    setBanks(parseBankList(settings.DAFTAR_BANK));
    setQrisImage(settings.QRIS_IMAGE || '');
    setQrisDisplayEnabled(settings.QRIS_DISPLAY_ENABLED !== 'false');
    setQrisDynamicEnabled(settings.QRIS_DYNAMIC_ENABLED !== 'false');
    const savedPayload = settings.QRIS_STATIC_PAYLOAD || '';
    setQrisStaticPayload(savedPayload);
    setQrisParsedInfo(savedPayload ? validateQrisPayload(savedPayload) : null);
    setAiEnabled(settings.AI_VOICE_ENABLED !== 'false');
    setAiVoice((settings.AI_VOICE_NAME as AiVoiceName) || 'Kore');
    setAiEngine(settings.AI_VOICE_ENGINE === 'browser' ? 'browser' : 'gemini');
    setThermalMode(settings.THERMAL_PRINT_MODE === 'browser' ? 'browser' : 'bluetooth');
    setThermalPaperWidth(settings.THERMAL_PAPER_WIDTH === '80mm' ? '80mm' : '58mm');
    setThermalBtDeviceId(settings.THERMAL_BT_DEVICE_ID || '');
    setThermalBtDeviceName(settings.THERMAL_BT_DEVICE_NAME || '');
    setThermalBtServiceUuid(settings.THERMAL_BT_SERVICE_UUID || '');
    setThermalBtCharUuid(settings.THERMAL_BT_CHAR_UUID || '');
    setThermalAutoPrint(settings.THERMAL_AUTO_PRINT === 'true');
    setThermalFooter(
      settings.THERMAL_FOOTER ||
        'Terima kasih atas kepercayaan Anda. Simpan struk ini sebagai bukti sah.'
    );
  }, [settings]);

  useEffect(() => {
    let active = true;
    if (!qrisImage) {
      setQrisParsedInfo(null);
      return;
    }
    const existingValid = qrisStaticPayload ? validateQrisPayload(qrisStaticPayload) : null;
    if (existingValid) {
      setQrisParsedInfo(existingValid);
      return;
    }
    setQrisDetecting(true);
    void decodeQrisFromImageSource(qrisImage)
      .then((info) => {
        if (!active) return;
        setQrisParsedInfo(info);
        if (info?.rawPayload) {
          setQrisStaticPayload(info.rawPayload);
        }
      })
      .finally(() => {
        if (active) setQrisDetecting(false);
      });
    return () => {
      active = false;
    };
  }, [qrisImage, qrisStaticPayload]);

  const handleQrisUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setQrisDetecting(true);
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = String(reader.result);
      const img = new Image();
      img.onload = async () => {
        try {
          const decodedFull = await decodeQrisFromImageSource(rawDataUrl);

          const renderCompressed = (maxSide: number, quality: number): string => {
            const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) return '';
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            return canvas.toDataURL('image/jpeg', quality);
          };

          let compressed = renderCompressed(880, 0.9);
          if (compressed.length > 280000) {
            compressed = renderCompressed(720, 0.84);
          }
          if (compressed.length > 320000) {
            compressed = renderCompressed(560, 0.78);
          }

          if (decodedFull) {
            const verifyCompressed = await decodeQrisFromImageSource(compressed);
            if (!verifyCompressed) {
              const highRes = renderCompressed(1024, 0.92);
              if (highRes && highRes.length <= 330000 && (await decodeQrisFromImageSource(highRes))) {
                compressed = highRes;
              }
            }
            setQrisStaticPayload(decodedFull.rawPayload);
            setQrisParsedInfo(decodedFull);
          } else {
            const retryDecoded = await decodeQrisFromImageSource(compressed);
            setQrisStaticPayload(retryDecoded?.rawPayload || '');
            setQrisParsedInfo(retryDecoded);
          }

          if (compressed) {
            setQrisImage(compressed);
          }
        } finally {
          setQrisDetecting(false);
        }
      };
      img.onerror = () => setQrisDetecting(false);
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const buildThermalPayload = (overrides?: Partial<Record<string, string>>): Record<string, string> => ({
    THERMAL_PRINT_MODE: thermalMode,
    THERMAL_PAPER_WIDTH: thermalPaperWidth,
    THERMAL_BT_DEVICE_ID: thermalBtDeviceId,
    THERMAL_BT_DEVICE_NAME: thermalBtDeviceName,
    THERMAL_BT_SERVICE_UUID: thermalBtServiceUuid,
    THERMAL_BT_CHAR_UUID: thermalBtCharUuid,
    THERMAL_AUTO_PRINT: thermalAutoPrint ? 'true' : 'false',
    THERMAL_FOOTER: thermalFooter,
    ...overrides,
  });

  const handleScanBluetooth = async () => {
    setScanningBt(true);
    setBtFeedback(null);
    try {
      const info = await scanAndConnectBluetoothPrinter();
      setThermalMode('bluetooth');
      setThermalBtDeviceId(info.id);
      setThermalBtDeviceName(info.name);
      setThermalBtServiceUuid(info.serviceUuid);
      setThermalBtCharUuid(info.charUuid);

      await updatePengaturanDocs(
        ownerUid,
        buildThermalPayload({
          THERMAL_PRINT_MODE: 'bluetooth',
          THERMAL_BT_DEVICE_ID: info.id,
          THERMAL_BT_DEVICE_NAME: info.name,
          THERMAL_BT_SERVICE_UUID: info.serviceUuid,
          THERMAL_BT_CHAR_UUID: info.charUuid,
        })
      );
      await refreshNearbyBluetooth();
      setBtFeedback({
        type: 'success',
        text: `Printer Bluetooth "${info.name}" ditemukan, terhubung, dan pengaturannya langsung disimpan.`,
      });
    } catch (err) {
      setBtFeedback({
        type: 'error',
        text: (err as Error).message || 'Gagal memindai perangkat Bluetooth di lokasi.',
      });
    } finally {
      setScanningBt(false);
    }
  };

  const handleConnectNearbyDevice = async (item: NearbyBluetoothDevice) => {
    setScanningBt(true);
    setBtFeedback(null);
    try {
      const info = await connectToKnownBluetoothDevice(item.device);
      setThermalMode('bluetooth');
      setThermalBtDeviceId(info.id);
      setThermalBtDeviceName(info.name);
      setThermalBtServiceUuid(info.serviceUuid);
      setThermalBtCharUuid(info.charUuid);

      await updatePengaturanDocs(
        ownerUid,
        buildThermalPayload({
          THERMAL_PRINT_MODE: 'bluetooth',
          THERMAL_BT_DEVICE_ID: info.id,
          THERMAL_BT_DEVICE_NAME: info.name,
          THERMAL_BT_SERVICE_UUID: info.serviceUuid,
          THERMAL_BT_CHAR_UUID: info.charUuid,
        })
      );
      await refreshNearbyBluetooth();
      setBtFeedback({
        type: 'success',
        text: `Berhasil terhubung ke "${info.name}" dan disimpan sebagai printer thermal aktif.`,
      });
    } catch (err) {
      setBtFeedback({
        type: 'error',
        text: (err as Error).message || 'Gagal menghubungkan ke perangkat Bluetooth.',
      });
    } finally {
      setScanningBt(false);
    }
  };

  const handleClearSavedPrinter = async () => {
    disconnectBluetoothPrinter();
    setThermalBtDeviceId('');
    setThermalBtDeviceName('');
    setThermalBtServiceUuid('');
    setThermalBtCharUuid('');
    setBtFeedback(null);
    try {
      await updatePengaturanDocs(
        ownerUid,
        buildThermalPayload({
          THERMAL_BT_DEVICE_ID: '',
          THERMAL_BT_DEVICE_NAME: '',
          THERMAL_BT_SERVICE_UUID: '',
          THERMAL_BT_CHAR_UUID: '',
        })
      );
      setBtFeedback({
        type: 'success',
        text: 'Printer Bluetooth tersimpan berhasil dilepas.',
      });
    } catch (err) {
      setBtFeedback({ type: 'error', text: (err as Error).message });
    }
  };

  const handleSaveThermalOnly = async () => {
    setSavingThermal(true);
    setBtFeedback(null);
    try {
      await updatePengaturanDocs(ownerUid, buildThermalPayload());
      setBtFeedback({
        type: 'success',
        text: `Pengaturan Print Thermal (${thermalPaperWidth}, mode ${
          thermalMode === 'bluetooth' ? 'Bluetooth' : 'Browser/USB'
        }) berhasil disimpan.`,
      });
    } catch (err) {
      setBtFeedback({ type: 'error', text: (err as Error).message });
    } finally {
      setSavingThermal(false);
    }
  };

  const handleTestThermalPrint = async () => {
    setBtFeedback(null);
    if (thermalMode === 'browser') {
      setShowBrowserTestModal(true);
      return;
    }
    setTestingPrint(true);
    try {
      const printerLabel = connectedPrinter?.name || thermalBtDeviceName || 'Bluetooth Thermal';
      const bytes = buildEscPosTestBytes(
        { ...settings, NAMA_ISP: namaIsp || settings.NAMA_ISP },
        printerLabel,
        thermalPaperWidth
      );
      const info = await printEscPosToBluetooth(bytes, thermalBtDeviceId);
      setBtFeedback({
        type: 'success',
        text: `Tes cetak berhasil dikirim ke "${info.name}" (${thermalPaperWidth}).`,
      });
    } catch (err) {
      setBtFeedback({
        type: 'error',
        text: (err as Error).message || 'Tes cetak Bluetooth gagal.',
      });
    } finally {
      setTestingPrint(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const payload: Record<string, string> = {
        THEME_MODE: themeMode,
        AI_VOICE_ENABLED: aiEnabled ? 'true' : 'false',
        AI_VOICE_NAME: aiVoice,
        AI_VOICE_ENGINE: aiEngine,
        ...buildThermalPayload(),
      };
      if (isAdmin) {
        payload.NAMA_ISP = namaIsp;
        payload.ALAMAT_ISP = alamatIsp;
        payload.KONTAK_ISP = kontakIsp;
        payload.LINK_INVOICE_BASE = linkBase;
        payload.INFO_REKENING = infoRekening;
        payload.DAFTAR_BANK = JSON.stringify(banks);
        payload.QRIS_IMAGE = qrisImage;
        payload.QRIS_DISPLAY_ENABLED = qrisDisplayEnabled ? 'true' : 'false';
        payload.QRIS_DYNAMIC_ENABLED = qrisDynamicEnabled ? 'true' : 'false';
        payload.QRIS_STATIC_PAYLOAD = qrisStaticPayload;
      }

      await updatePengaturanDocs(ownerUid, payload);
      setNotice({
        type: 'success',
        text: 'Pengaturan tampilan, Suara AI, Print Thermal, dan profil ISP disimpan & tersinkron ke cloud.',
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const handleAddSyncEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !isWorkspaceOwner) return;
    const clean = inviteEmail.trim().toLowerCase();
    if (!clean) return;
    setSyncSaving(true);
    setNotice(null);
    try {
      await updateWorkspaceAllowedEmails(
        activeWorkspace.ownerUid,
        activeWorkspace.ownerEmail,
        [...syncedEmails, clean]
      );
      setInviteEmail('');
      setNotice({
        type: 'success',
        text: `Email ${clean} berhasil ditambahkan. Saat login dengan email tersebut, data otomatis tersinkron ke ruang kerja ini.`,
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setSyncSaving(false);
    }
  };

  const handleRemoveSyncEmail = async (emailToRemove: string) => {
    if (!activeWorkspace || !isWorkspaceOwner) return;
    if (emailToRemove.toLowerCase() === activeWorkspace.ownerEmail.toLowerCase()) return;
    setSyncSaving(true);
    setNotice(null);
    try {
      const next = syncedEmails.filter(
        (em) => em.toLowerCase() !== emailToRemove.toLowerCase()
      );
      await updateWorkspaceAllowedEmails(
        activeWorkspace.ownerUid,
        activeWorkspace.ownerEmail,
        next
      );
      setNotice({
        type: 'success',
        text: `Akses sinkronisasi untuk ${emailToRemove} telah dicabut.`,
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setSyncSaving(false);
    }
  };

  const handleRefreshWs = async () => {
    setRefreshingWs(true);
    try {
      await onRefreshWorkspaces();
    } finally {
      setRefreshingWs(false);
    }
  };

  const handleSaveSharePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !isWorkspaceOwner || !isAdmin) return;
    setSharePasscodeSaving(true);
    setNotice(null);
    try {
      await updateWorkspaceSharePasscode(activeWorkspace.ownerUid, sharePasscodeInput);
      setSharePasscodeInput('');
      await onRefreshWorkspaces();
      setNotice({
        type: 'success',
        text: 'Sandi masuk berbagi berhasil disimpan. Email yang masuk ke ruang kerja ini wajib memasukkan sandi tersebut.',
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setSharePasscodeSaving(false);
    }
  };

  const handleClearSharePasscode = async () => {
    if (!activeWorkspace || !isWorkspaceOwner || !isAdmin) return;
    setSharePasscodeSaving(true);
    setNotice(null);
    try {
      await updateWorkspaceSharePasscode(activeWorkspace.ownerUid, '');
      setSharePasscodeInput('');
      await onRefreshWorkspaces();
      setNotice({
        type: 'success',
        text: 'Sandi masuk berbagi telah dihapus. Email yang diundang kini dapat masuk tanpa sandi berbagi.',
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setSharePasscodeSaving(false);
    }
  };

  const handleRequestSwitchWorkspace = (ws: WorkspaceSummary) => {
    if (isWorkspaceUnlocked(ws)) {
      onSwitchWorkspace(ws.ownerUid);
      return;
    }
    setUnlockModalWs(ws);
    setUnlockModalInput('');
    setUnlockModalError('');
    setShowUnlockModalInput(false);
  };

  const handleVerifyUnlockAndSwitch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockModalWs || unlockModalChecking) return;
    setUnlockModalChecking(true);
    setUnlockModalError('');
    try {
      const ok = await verifyWorkspaceSharePasscode(
        unlockModalWs.sharePasscodeHash || '',
        unlockModalInput
      );
      if (!ok) {
        setUnlockModalError('Sandi masuk berbagi salah. Periksa kembali sandi dari pemilik akun.');
        return;
      }
      const targetWs = unlockModalWs;
      onUnlockWorkspace(targetWs);
      setUnlockModalWs(null);
      setUnlockModalInput('');
      onSwitchWorkspace(targetWs.ownerUid);
    } finally {
      setUnlockModalChecking(false);
    }
  };

  const handleTestVoice = async () => {
    unlockAudioPlayback();
    setTestingVoice(true);
    setVoiceFeedback(null);
    try {
      await speakAiText(
        `Halo, saya asisten suara ${namaIsp || 'NetBill Pro'}. Pembayaran tagihan internet siap diproses.`,
        aiVoice,
        undefined,
        aiEngine,
        () => setTestingVoice(false)
      );
      setVoiceFeedback({
        type: 'success',
        text:
          aiEngine === 'gemini'
            ? `Audio Gemini AI TTS (${aiVoice}) berhasil diputar.`
            : 'Audio Suara Browser (id-ID) berhasil diputar.',
      });
    } catch (err) {
      setVoiceFeedback({ type: 'error', text: (err as Error).message });
      setTestingVoice(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Pengaturan Sistem, Sinkron Email &amp; Suara AI</h2>
        <p className="text-xs text-[var(--text-muted)]">
          Atur sinkronisasi antar email Google, mode tampilan (Gelap, Cerah, Glass), suara AI, dan profil ISP
        </p>
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-lg border text-xs ${
            notice.type === 'success'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
              : 'border-red-500/40 bg-red-500/10 text-red-500'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Sinkronisasi Antar Email */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 p-5 rounded-xl border app-surface space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Mail className="w-4 h-4 text-emerald-500" />
                <span>Sinkronisasi Antar Email Google</span>
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Tambahkan email Google lain (mis. HP Kasir/Teknisi memakai email B) agar bisa membuka dan menyinkronkan data ruang kerja ini secara real-time.
              </p>
            </div>
            <span className="text-[11px] font-mono text-[var(--text-muted)] shrink-0">
              {syncedEmails.length}/10 email
            </span>
          </div>

          {isWorkspaceOwner && isAdmin ? (
            <form onSubmit={handleAddSyncEmail} className="flex flex-col sm:flex-row gap-2.5 text-xs">
              <input
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                required
                placeholder="Masukkan email Google tujuan (contoh: kasir.netbill@gmail.com)"
                className="flex-1 px-3 py-2 rounded-lg border app-surface-muted"
              />
              <button
                type="submit"
                disabled={syncSaving || syncedEmails.length >= 10}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{syncSaving ? 'Menyimpan...' : 'Tambahkan Email Sync'}</span>
              </button>
            </form>
          ) : (
            <div className="p-3 rounded-lg border app-surface-muted text-xs text-[var(--text-secondary)]">
              {!isWorkspaceOwner
                ? `Anda sedang tersinkron ke ruang kerja milik ${activeWorkspace?.ownerEmail}. Hanya pemilik ruang kerja yang dapat menambah atau menghapus email akses.`
                : 'Hanya petugas dengan peran Admin yang dapat menambah atau menghapus email akses.'}
            </div>
          )}

          <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-lg overflow-hidden">
            {syncedEmails.map((em) => {
              const isOwnerEmail =
                em.toLowerCase() === (activeWorkspace?.ownerEmail || currentUserEmail).toLowerCase();
              const isCurrent = em.toLowerCase() === currentUserEmail.toLowerCase();
              return (
                <div
                  key={em}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs app-surface-muted/40"
                >
                  <div className="min-w-0">
                    <div className="font-mono font-semibold truncate">{em}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {isOwnerEmail ? 'Pemilik Ruang Kerja' : 'Email Anggota Tersinkron'}
                      {isCurrent ? ' · Sedang digunakan di perangkat ini' : ''}
                    </div>
                  </div>
                  {isWorkspaceOwner && isAdmin && !isOwnerEmail && (
                    <button
                      type="button"
                      onClick={() => handleRemoveSyncEmail(em)}
                      disabled={syncSaving}
                      title="Cabut akses sinkronisasi email ini"
                      className="p-1.5 rounded-lg border app-surface-muted text-red-500 hover:opacity-80 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {isWorkspaceOwner && isAdmin && (
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Sandi Masuk Berbagi</span>
                  </h4>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    Atur sandi khusus agar email lain yang masuk ke ruang kerja berbagi Anda harus memasukkan sandi ini terlebih dahulu.
                  </p>
                </div>
                <span
                  className={`text-[11px] font-semibold px-2.5 py-1 rounded-md border whitespace-nowrap shrink-0 ${
                    activeWorkspace?.hasSharePasscode
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'app-surface-muted text-[var(--text-muted)]'
                  }`}
                >
                  {activeWorkspace?.hasSharePasscode ? 'Sandi Aktif' : 'Belum Diatur'}
                </span>
              </div>

              <form onSubmit={handleSaveSharePasscode} className="flex flex-col sm:flex-row gap-2 text-xs">
                <div className="relative flex-1">
                  <input
                    type={showSharePasscodeInput ? 'text' : 'password'}
                    value={sharePasscodeInput}
                    onChange={(e) => setSharePasscodeInput(e.target.value)}
                    required
                    minLength={4}
                    maxLength={64}
                    autoComplete="new-password"
                    placeholder={
                      activeWorkspace?.hasSharePasscode
                        ? 'Ketik sandi berbagi baru (min. 4 karakter)'
                        : 'Atur sandi masuk berbagi (min. 4 karakter)'
                    }
                    className="w-full pl-3 pr-9 py-2 rounded-lg border app-surface-muted"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSharePasscodeInput((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    aria-label="Tampilkan atau sembunyikan sandi berbagi"
                  >
                    {showSharePasscodeInput ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={sharePasscodeSaving || sharePasscodeInput.trim().length < 4}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {sharePasscodeSaving
                      ? 'Menyimpan...'
                      : activeWorkspace?.hasSharePasscode
                      ? 'Ubah Sandi'
                      : 'Simpan Sandi'}
                  </span>
                </button>

                {activeWorkspace?.hasSharePasscode && (
                  <button
                    type="button"
                    onClick={() => void handleClearSharePasscode()}
                    disabled={sharePasscodeSaving}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400 font-semibold whitespace-nowrap cursor-pointer hover:bg-red-500/20 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Hapus Sandi</span>
                  </button>
                )}
              </form>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 p-5 rounded-xl border app-surface space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <ArrowRightLeft className="w-4 h-4 text-emerald-500" />
                <span>Pindah Ruang Kerja Email</span>
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Daftar ruang kerja yang terhubung dengan {currentUserEmail}
              </p>
            </div>
            <button
              type="button"
              onClick={handleRefreshWs}
              disabled={refreshingWs}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border app-surface-muted text-[11px] font-semibold hover:opacity-85 cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3 h-3 ${refreshingWs ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
          </div>

          <div className="space-y-2.5">
            {accessibleWorkspaces.map((ws) => {
              const isActive = ws.ownerUid === ownerUid;
              const isLocked = !isWorkspaceUnlocked(ws);
              return (
                <div
                  key={ws.ownerUid}
                  className={`p-3 rounded-lg border flex items-center justify-between gap-3 text-xs ${
                    isActive
                      ? 'border-emerald-500/60 bg-emerald-500/10'
                      : 'app-surface-muted'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-bold truncate flex items-center gap-1.5">
                      <span className="truncate">{ws.namaIsp}</span>
                      {isLocked && <Lock className="w-3 h-3 text-amber-500 shrink-0" />}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">
                      {ws.isOwner
                        ? `Ruang Kerja Pribadi (${ws.ownerEmail})`
                        : `Dibagikan dari ${ws.ownerEmail}${isLocked ? ' · Perlu Sandi Berbagi' : ''}`}
                    </div>
                  </div>
                  {isActive ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-500 shrink-0">
                      <Check className="w-3.5 h-3.5" />
                      <span>Aktif</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleRequestSwitchWorkspace(ws)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isLocked && <KeyRound className="w-3 h-3" />}
                      <span>Pakai Data Ini</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <form onSubmit={handleSaveSettings} className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-5 rounded-xl border app-surface space-y-4">
            <h3 className="text-sm font-bold">Mode Tampilan Pencahayaan</h3>
            <p className="text-xs text-[var(--text-muted)]">
              Pilih tampilan Gelap, Cerah, atau Glass Mode sesuai kenyamanan mata Anda.
            </p>
            <div className="grid grid-cols-3 gap-3">
              {[
                { id: 'dark' as ThemeMode, label: 'Gelap', desc: 'Solid & kontras', icon: Moon },
                { id: 'light' as ThemeMode, label: 'Cerah', desc: 'Terang siang hari', icon: Sun },
                { id: 'glass' as ThemeMode, label: 'Liquid Glass', desc: 'Kaca bening & blur', icon: Sparkles },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = themeMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onThemeChange(opt.id)}
                    className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'app-surface-muted hover:opacity-90'
                    }`}
                  >
                    <Icon className="w-4 h-4 mb-2" />
                    <div className="text-xs font-bold">{opt.label}</div>
                    <div className={`text-[11px] ${active ? 'text-emerald-100' : 'text-[var(--text-muted)]'}`}>
                      {opt.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-5 rounded-xl border app-surface space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Asisten Suara AI</h3>
              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiEnabled}
                  onChange={(e) => setAiEnabled(e.target.checked)}
                  className="rounded text-emerald-600 focus:ring-emerald-500"
                />
                <span>Otomatis ucapkan saat bayar</span>
              </label>
            </div>

            {aiEngine === 'gemini' && geminiConfigured === false && (
              <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-300 space-y-2">
                <div>
                  <span className="font-semibold">Gemini AI TTS belum aktif:</span>{' '}
                  <code>GEMINI_API_KEY</code> belum diisi di panel <strong>Settings &gt; Secrets</strong> AI Studio.
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAiEngine('browser');
                    setVoiceFeedback(null);
                  }}
                  className="px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 font-semibold text-amber-900 dark:text-amber-200 cursor-pointer"
                >
                  Pakai Suara Browser (Tanpa API Key)
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setAiEngine('gemini');
                  setVoiceFeedback(null);
                }}
                className={`p-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                  aiEngine === 'gemini'
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : 'app-surface-muted'
                }`}
              >
                <div className="font-bold">Gemini AI TTS</div>
                <div className={`text-[11px] ${aiEngine === 'gemini' ? 'text-emerald-100' : 'text-[var(--text-muted)]'}`}>
                  {geminiConfigured ? 'Siap digunakan' : 'Butuh GEMINI_API_KEY'}
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAiEngine('browser');
                  setVoiceFeedback(null);
                }}
                className={`p-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                  aiEngine === 'browser'
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : 'app-surface-muted'
                }`}
              >
                <div className="font-bold">Suara Browser (id-ID)</div>
                <div className={`text-[11px] ${aiEngine === 'browser' ? 'text-emerald-100' : 'text-[var(--text-muted)]'}`}>
                  Tanpa API key / langsung
                </div>
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <div className="flex-1">
                <label className="block text-xs font-medium mb-1 text-[var(--text-secondary)]">
                  Karakter Suara Gemini AI
                </label>
                <select
                  value={aiVoice}
                  onChange={(e) => setAiVoice(e.target.value as AiVoiceName)}
                  disabled={aiEngine === 'browser'}
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted text-xs disabled:opacity-50"
                >
                  {VOICE_OPTIONS.map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={handleTestVoice}
                  disabled={testingVoice}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-80 whitespace-nowrap cursor-pointer"
                >
                  <Volume2 className="w-4 h-4 text-emerald-500" />
                  <span>{testingVoice ? 'Memutar...' : 'Tes Suara'}</span>
                </button>
              </div>
            </div>

            {voiceFeedback && (
              <div
                className={`p-3 rounded-lg border text-xs space-y-2 ${
                  voiceFeedback.type === 'success'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-400'
                }`}
              >
                <div>{voiceFeedback.text}</div>
                {voiceFeedback.type === 'error' && aiEngine === 'gemini' && (
                  <button
                    type="button"
                    onClick={async () => {
                      unlockAudioPlayback();
                      setTestingVoice(true);
                      try {
                        await speakAiText(
                          `Halo, saya asisten suara ${namaIsp || 'NetBill Pro'}. Pembayaran tagihan internet siap diproses.`,
                          aiVoice,
                          undefined,
                          'browser',
                          () => setTestingVoice(false)
                        );
                        setVoiceFeedback({
                          type: 'success',
                          text: 'Audio Suara Browser (id-ID) berhasil diputar.',
                        });
                      } catch (browserErr) {
                        setVoiceFeedback({
                          type: 'error',
                          text: (browserErr as Error).message,
                        });
                        setTestingVoice(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Tes dengan Suara Browser (id-ID)</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Pengaturan Print Thermal & Auto-Scan Bluetooth di Lokasi */}
        <div className="p-5 rounded-xl border app-surface space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Printer className="w-4 h-4 text-emerald-500" />
                <span>Pengaturan Print Thermal &amp; Bluetooth</span>
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Cari printer thermal Bluetooth di sekitar lokasi Anda, atur ukuran kertas 58mm/80mm, dan simpan pengaturannya.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void refreshNearbyBluetooth()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface-muted text-xs font-semibold hover:opacity-85 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Deteksi Ulang</span>
              </button>
              <button
                type="button"
                onClick={() => void handleScanBluetooth()}
                disabled={scanningBt || !btSupported}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <BluetoothSearching className="w-3.5 h-3.5" />
                <span>{scanningBt ? 'Mencari di Lokasi...' : 'Cari Bluetooth di Lokasi'}</span>
              </button>
            </div>
          </div>

          {!btSupported && (
            <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
              Browser saat ini belum mendukung Web Bluetooth API. Gunakan Google Chrome / Edge (HTTPS) untuk mencari printer Bluetooth langsung, atau pilih mode <strong>Browser / USB</strong>.
            </div>
          )}

          {btFeedback && (
            <div
              className={`p-3 rounded-lg border text-xs ${
                btFeedback.type === 'success'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'border-red-500/40 bg-red-500/10 text-red-500'
              }`}
            >
              {btFeedback.text}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
            <div className="lg:col-span-5 p-3.5 rounded-lg border app-surface-muted space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-secondary)]">
                  Printer Bluetooth Tersimpan
                </span>
                {thermalBtDeviceId && (
                  <button
                    type="button"
                    onClick={() => void handleClearSavedPrinter()}
                    className="text-[11px] text-red-500 hover:underline cursor-pointer"
                  >
                    Lepas Printer
                  </button>
                )}
              </div>

              {thermalBtDeviceId || connectedPrinter ? (
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-bold text-sm">
                    <Bluetooth
                      className={`w-4 h-4 ${
                        connectedPrinter?.connected ? 'text-emerald-500' : 'text-sky-500'
                      }`}
                    />
                    <span>{connectedPrinter?.name || thermalBtDeviceName || 'Printer Thermal'}</span>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] font-mono truncate">
                    ID: {connectedPrinter?.id || thermalBtDeviceId} ·{' '}
                    {connectedPrinter?.connected ? 'Tersambung aktif' : 'Tersimpan (siap sambung otomatis)'}
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-[var(--text-muted)]">
                  Belum ada printer Bluetooth dipilih. Klik <strong>Cari Bluetooth di Lokasi</strong> untuk memindai printer terdekat.
                </div>
              )}

              {nearbyDevices.length > 0 && (
                <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
                  <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    Perangkat Bluetooth Terdeteksi di Sekitar ({nearbyDevices.length}):
                  </div>
                  <div className="space-y-1.5 max-h-32 overflow-y-auto">
                    {nearbyDevices.map((dev) => {
                      const isActive = connectedPrinter?.id === dev.id && connectedPrinter.connected;
                      return (
                        <div
                          key={dev.id}
                          className="flex items-center justify-between gap-2 p-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{dev.name}</div>
                            <div className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                              {isActive ? 'Sedang tersambung' : 'Terdeteksi di lokasi'}
                            </div>
                          </div>
                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => void handleConnectNearbyDevice(dev)}
                              disabled={scanningBt}
                              className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Hubungkan
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block font-medium mb-1 text-[var(--text-secondary)]">
                  Metode Cetak Utama
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    { id: 'bluetooth', label: 'Bluetooth ESC/POS' },
                    { id: 'browser', label: 'Browser / USB' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setThermalMode(opt.id)}
                      className={`py-2 px-2.5 rounded-lg border font-semibold cursor-pointer whitespace-nowrap ${
                        thermalMode === opt.id
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'app-surface-muted'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-medium mb-1 text-[var(--text-secondary)]">
                  Lebar Kertas Thermal
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    { id: '58mm', label: '58mm (32 kol)' },
                    { id: '80mm', label: '80mm (48 kol)' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setThermalPaperWidth(opt.id)}
                      className={`py-2 px-2.5 rounded-lg border font-semibold cursor-pointer whitespace-nowrap ${
                        thermalPaperWidth === opt.id
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'app-surface-muted'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium mb-1 text-[var(--text-secondary)]">
                  Catatan Kaki (Footer Struk Thermal)
                </label>
                <input
                  type="text"
                  value={thermalFooter}
                  onChange={(e) => setThermalFooter(e.target.value)}
                  placeholder="Terima kasih atas kepercayaan Anda..."
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                />
              </div>

              <div className="sm:col-span-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={thermalAutoPrint}
                    onChange={(e) => setThermalAutoPrint(e.target.checked)}
                    className="rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Otomatis cetak ke Bluetooth saat pembayaran disimpan</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleTestThermalPrint()}
                    disabled={testingPrint}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border app-surface-muted font-semibold hover:opacity-85 cursor-pointer whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5 text-emerald-500" />
                    <span>{testingPrint ? 'Mencetak...' : 'Tes Print Thermal'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveThermalOnly()}
                    disabled={savingThermal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingThermal ? 'Menyimpan...' : 'Simpan Pengaturan Thermal'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {isAdmin && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 p-5 rounded-xl border app-surface space-y-3.5 text-xs">
              <h3 className="text-sm font-bold">Profil ISP &amp; Tautan Invoice</h3>

              <div>
                <label className="block font-medium mb-1">Nama ISP (NAMA_ISP)</label>
                <input
                  type="text"
                  value={namaIsp}
                  onChange={(e) => setNamaIsp(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Alamat ISP (ALAMAT_ISP)</label>
                <input
                  type="text"
                  value={alamatIsp}
                  onChange={(e) => setAlamatIsp(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Kontak WA CS (KONTAK_ISP)</label>
                  <input
                    type="text"
                    value={kontakIsp}
                    onChange={(e) => setKontakIsp(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">URL Dasar Invoice (opsional)</label>
                  <input
                    type="text"
                    value={linkBase}
                    onChange={(e) => setLinkBase(e.target.value)}
                    placeholder={window.location.origin}
                    className="w-full px-3 py-2 rounded-lg border app-surface-muted font-mono"
                  />
                  <p className="text-[11px] text-[var(--text-muted)] mt-1">
                    Kosongkan untuk tautan singkat otomatis (<code className="font-mono">/n/xxxxxxxxxx</code>).
                  </p>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Info Rekening Tambahan (INFO_REKENING)</label>
                <input
                  type="text"
                  value={infoRekening}
                  onChange={(e) => setInfoRekening(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border app-surface-muted"
                />
              </div>
            </div>

            <div className="lg:col-span-6 p-5 rounded-xl border app-surface space-y-4 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Rekening Bank &amp; QRIS</h3>
                <button
                  type="button"
                  onClick={() => setBanks([...banks, { bank: '', noRek: '', atasNama: '' }])}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border app-surface-muted font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Bank</span>
                </button>
              </div>

              <div className="space-y-2 max-h-48 overflow-y-auto">
                {banks.map((b, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={b.bank}
                      onChange={(e) => {
                        const next = [...banks];
                        next[idx] = { ...b, bank: e.target.value };
                        setBanks(next);
                      }}
                      placeholder="Bank"
                      className="col-span-3 px-2.5 py-1.5 rounded-lg border app-surface-muted"
                    />
                    <input
                      type="text"
                      value={b.noRek}
                      onChange={(e) => {
                        const next = [...banks];
                        next[idx] = { ...b, noRek: e.target.value };
                        setBanks(next);
                      }}
                      placeholder="No. Rekening"
                      className="col-span-4 px-2.5 py-1.5 rounded-lg border app-surface-muted font-mono"
                    />
                    <input
                      type="text"
                      value={b.atasNama}
                      onChange={(e) => {
                        const next = [...banks];
                        next[idx] = { ...b, atasNama: e.target.value };
                        setBanks(next);
                      }}
                      placeholder="Atas Nama"
                      className="col-span-4 px-2.5 py-1.5 rounded-lg border app-surface-muted"
                    />
                    <button
                      type="button"
                      onClick={() => setBanks(banks.filter((_, i) => i !== idx))}
                      className="col-span-1 p-1.5 text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-[var(--border-hairline)] space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="font-semibold">Gambar QRIS Merchant</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Unggah gambar QRIS statis Anda. Gambar otomatis dikompres agar ringan di cloud.
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border app-surface-muted font-semibold cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{qrisImage ? 'Ganti QRIS' : 'Unggah QRIS'}</span>
                        <input type="file" accept="image/*" onChange={handleQrisUpload} className="hidden" />
                      </label>
                      {qrisImage && (
                        <button
                          type="button"
                          onClick={() => {
                            setQrisImage('');
                            setQrisStaticPayload('');
                            setQrisParsedInfo(null);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-500/30 text-red-500 font-semibold hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Hapus</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {qrisImage && (
                    <div className="relative shrink-0">
                      <img
                        src={qrisImage}
                        alt="Preview QRIS"
                        referrerPolicy="no-referrer"
                        className={`w-20 h-20 object-contain rounded-lg bg-white p-1 border border-[var(--border-hairline)] transition-opacity ${
                          qrisDisplayEnabled ? 'opacity-100' : 'opacity-40'
                        }`}
                      />
                      {!qrisDisplayEnabled && (
                        <span className="mt-1 block text-[10px] text-center font-semibold text-amber-500">
                          Tersembunyi
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <label className="flex items-start gap-2 p-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-muted)]/60 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={qrisDisplayEnabled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setQrisDisplayEnabled(next);
                      void updatePengaturanDocs(ownerUid, {
                        QRIS_DISPLAY_ENABLED: next ? 'true' : 'false',
                      }).catch((err) =>
                        setNotice({ type: 'error', text: (err as Error).message })
                      );
                    }}
                    className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span className="leading-relaxed">
                    <span className="font-semibold text-[var(--text-primary)] block">
                      Tampilkan QRIS di Nota Online
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      Jika dicentang, gambar QRIS tampil di Nota Online pelanggan. Jika tidak dicentang, tampilan dan tempat QRIS tidak ditampilkan di Nota Online.
                    </span>
                  </span>
                </label>

                {qrisImage && qrisDisplayEnabled && (
                  <div className="p-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-muted)]/60 space-y-2">
                    {qrisDetecting ? (
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        <QrCode className="w-3.5 h-3.5 animate-pulse text-emerald-500 shrink-0" />
                        <span>Membaca kode QRIS...</span>
                      </div>
                    ) : qrisParsedInfo ? (
                      <div className="flex items-start gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>
                          QRIS terbaca:{' '}
                          <strong>
                            {qrisParsedInfo.merchantName || 'Merchant QRIS'}
                            {qrisParsedInfo.merchantCity ? ` (${qrisParsedInfo.merchantCity})` : ''}
                          </strong>{' '}
                          — siap mengisi nominal otomatis.
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-start gap-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>
                          Kode QR pada gambar belum terbaca otomatis (tetap tampil sebagai QRIS statis). Unggah foto QR yang lebih jelas/terpotong rapi agar nominal otomatis bisa aktif.
                        </span>
                      </div>
                    )}

                    <label className="flex items-start gap-2 pt-1 border-t border-[var(--border-hairline)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={qrisDynamicEnabled}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setQrisDynamicEnabled(next);
                          void updatePengaturanDocs(ownerUid, {
                            QRIS_DYNAMIC_ENABLED: next ? 'true' : 'false',
                          }).catch((err) =>
                            setNotice({ type: 'error', text: (err as Error).message })
                          );
                        }}
                        className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500"
                      />
                      <span className="leading-relaxed">
                        <span className="font-semibold text-[var(--text-primary)] block">
                          Otomatis isi nominal tagihan di QRIS (QRIS Dinamis Gratis)
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          Saat aktif, Nota Online &amp; layar kasir mengubah QRIS agar nominal langsung terkunci sesuai tagihan tanpa biaya tambahan. Matikan kapan saja untuk kembali ke QRIS statis asli.
                        </span>
                      </span>
                    </label>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Semua Pengaturan'}</span>
          </button>
        </div>
      </form>

      <div className="p-5 rounded-xl border app-surface space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-emerald-500" />
              <span>Instal Aplikasi (Android, Windows &amp; iPhone)</span>
            </h3>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
              Pasang Bilink Pro sebagai aplikasi mandiri (PWA) tanpa membuka browser setiap saat.
            </p>
          </div>
          <PWAInstallButton showAlwaysInSettings />
        </div>

        {isAdmin && (
          <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2.5 text-xs">
            <div className="font-bold flex items-center gap-2">
              <Globe className="w-4 h-4 text-emerald-500" />
              <span>Koneksi &amp; Deploy ke Vercel</span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              Aplikasi ini sudah siap dihubungkan ke Vercel (SPA Vite + API Serverless untuk Suara Gemini AI &amp; Nota Online Ringkas <code className="px-1 py-0.5 rounded bg-[var(--bg-surface-muted)] font-mono">/n/</code>). Setelah deploy di Vercel, tambahkan domain Vercel Anda ke <strong>Firebase Console &rarr; Authentication &rarr; Settings &rarr; Authorized domains</strong> agar tidak muncul error <code className="px-1 py-0.5 rounded bg-[var(--bg-surface-muted)] font-mono">auth/unauthorized-domain</code>. Bila memakai project Firebase milik sendiri, isi variabel <code className="px-1 py-0.5 rounded bg-[var(--bg-surface-muted)] font-mono">VITE_FIREBASE_*</code> &amp; <code className="px-1 py-0.5 rounded bg-[var(--bg-surface-muted)] font-mono">FIREBASE_PROJECT_ID</code> di Vercel, serta <code className="px-1 py-0.5 rounded bg-[var(--bg-surface-muted)] font-mono">GEMINI_API_KEY</code> bila ingin memakai suara Gemini AI.
            </p>
            {typeof window !== 'undefined' && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-[var(--text-muted)]">Domain aktif saat ini:</span>
                <code className="px-2 py-1 rounded-md border app-surface-muted font-mono text-[11px]">
                  {window.location.host}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(window.location.host);
                    setNotice({ type: 'success', text: `Domain ${window.location.host} disalin ke clipboard.` });
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border app-surface-muted text-[11px] font-semibold hover:opacity-85 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>Salin Domain</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {isAdmin && onOpenResetMenu && (
        <div className="p-5 rounded-xl border border-red-500/35 bg-red-500/5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-red-600 dark:text-red-400 flex items-center gap-2">
              <RotateCcw className="w-4 h-4" />
              <span>Reset Aplikasi ke Kosong / Baru</span>
            </h3>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
              Kosongkan seluruh pelanggan, pembayaran, pengeluaran, dan pengaturan menjadi baru dengan verifikasi sandi reset.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenResetMenu}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg border border-red-500/40 bg-red-500/15 hover:bg-red-500/25 text-red-600 dark:text-red-400 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Buka Menu Reset</span>
          </button>
        </div>
      )}

      {showBrowserTestModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-xl border app-surface overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-hairline)] no-print">
              <h3 className="text-sm font-bold">Tes Print Thermal ({thermalPaperWidth})</h3>
              <button
                type="button"
                onClick={() => setShowBrowserTestModal(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer"
                aria-label="Tutup tes print"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex justify-center bg-[var(--bg-surface-muted)]">
              <div
                className={`print-area print-thermal ${
                  thermalPaperWidth === '58mm'
                    ? 'max-w-[260px] print-thermal-58'
                    : 'max-w-[330px] print-thermal-80'
                } w-full bg-white text-slate-900 p-4 rounded-lg border border-slate-200 font-mono text-xs text-center space-y-2`}
              >
                <div className="font-bold uppercase">{namaIsp || settings.NAMA_ISP || 'NetBill Pro'}</div>
                <div className="border-y border-dashed border-slate-400 py-2">
                  <div>TES CETAK THERMAL ({thermalPaperWidth})</div>
                  <div>Mode: Browser / USB</div>
                </div>
                <div className="text-[11px] text-slate-600">{thermalFooter}</div>
              </div>
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-[var(--border-hairline)] no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak Sekarang</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {unlockModalWs && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-xl border app-surface overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-emerald-500" />
                <span>Sandi Masuk Ruang Kerja Berbagi</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setUnlockModalWs(null);
                  setUnlockModalInput('');
                  setUnlockModalError('');
                }}
                className="p-1 rounded-lg hover:bg-[var(--bg-surface-muted)] cursor-pointer"
                aria-label="Tutup modal sandi berbagi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleVerifyUnlockAndSwitch} className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded-lg border app-surface-muted space-y-0.5">
                <div className="font-bold text-sm">{unlockModalWs.namaIsp}</div>
                <div className="text-[var(--text-muted)]">
                  Dibagikan dari {unlockModalWs.ownerEmail}
                </div>
              </div>

              <p className="text-[var(--text-secondary)] leading-relaxed">
                Pemilik ruang kerja ini mengaktifkan sandi masuk berbagi. Masukkan sandi yang dibagikan kepada Anda untuk berpindah ke ruang kerja ini.
              </p>

              {unlockModalError && (
                <div className="p-2.5 rounded-lg border border-red-500/40 bg-red-500/10 text-red-500">
                  {unlockModalError}
                </div>
              )}

              <div>
                <label className="block font-medium mb-1">Sandi Masuk Berbagi</label>
                <div className="relative">
                  <input
                    type={showUnlockModalInput ? 'text' : 'password'}
                    value={unlockModalInput}
                    onChange={(e) => setUnlockModalInput(e.target.value)}
                    required
                    autoComplete="off"
                    placeholder="Masukkan sandi berbagi"
                    className="w-full pl-3 pr-9 py-2 rounded-lg border app-surface-muted"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUnlockModalInput((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    aria-label="Tampilkan atau sembunyikan sandi berbagi"
                  >
                    {showUnlockModalInput ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => {
                    setUnlockModalWs(null);
                    setUnlockModalInput('');
                    setUnlockModalError('');
                  }}
                  className="px-4 py-2 rounded-lg border app-surface-muted font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={unlockModalChecking}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {unlockModalChecking ? 'Memeriksa...' : 'Buka & Pindah Ruang Kerja'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
