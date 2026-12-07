let keepAliveAudio: HTMLAudioElement | null = null;
let silentWavUrl: string | null = null;
let runtimeActive = false;
let currentIspName = 'Bilink.net Pro';
let listenersAttached = false;
let wakeLockSentinel: WakeLockSentinel | null = null;
let notifRequestedThisSession = false;

function buildSilentWavObjectUrl(): string {
  if (silentWavUrl) return silentWavUrl;
  const sampleRate = 8000;
  const durationSeconds = 2;
  const numSamples = sampleRate * durationSeconds;
  const dataSize = numSamples * 2; // 16-bit mono PCM
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM header size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const blob = new Blob([buffer], { type: 'audio/wav' });
  silentWavUrl = URL.createObjectURL(blob);
  return silentWavUrl;
}

function updateMediaSession(ispName: string): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    if (typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: 'Siaga Suara AI Real-Time',
        artist: ispName || 'Bilink.net Pro',
        album: 'Aplikasi Aktif di Latar Belakang',
        artwork: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        ],
      });
    }
    navigator.mediaSession.playbackState = 'playing';
    navigator.mediaSession.setActionHandler('play', () => {
      void ensureKeepAlivePlaying();
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      // Keep session alive as long as app is not closed
      void ensureKeepAlivePlaying();
    });
  } catch {
    // Ignore MediaSession errors on unsupported browsers
  }
}

async function acquireWakeLock(): Promise<void> {
  if (!runtimeActive) return;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
  if (wakeLockSentinel && !wakeLockSentinel.released) return;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    wakeLockSentinel = sentinel;
    sentinel.addEventListener('release', () => {
      if (wakeLockSentinel === sentinel) {
        wakeLockSentinel = null;
      }
    });
  } catch {
    // Ignore if low-battery mode or platform restricts WakeLock
  }
}

async function ensureKeepAlivePlaying(): Promise<void> {
  if (!runtimeActive || typeof window === 'undefined') return;
  try {
    if (!keepAliveAudio) {
      const url = buildSilentWavObjectUrl();
      const audio = new Audio(url);
      audio.loop = true;
      audio.volume = 0.005;
      audio.setAttribute('playsinline', '');
      audio.preload = 'auto';
      keepAliveAudio = audio;
    }
    if (keepAliveAudio.paused) {
      await keepAliveAudio.play();
    }
    updateMediaSession(currentIspName);
  } catch {
    // Autoplay may wait until next user interaction
  }
}

function requestNotificationPermissionOnce(): void {
  if (notifRequestedThisSession) return;
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'default') {
    notifRequestedThisSession = true;
    return;
  }
  try {
    if (window.sessionStorage.getItem('netbill_notif_asked') === '1') {
      notifRequestedThisSession = true;
      return;
    }
    window.sessionStorage.setItem('netbill_notif_asked', '1');
  } catch {
    // Ignore storage restriction
  }
  notifRequestedThisSession = true;
  try {
    void Notification.requestPermission().catch(() => {});
  } catch {
    // Ignore permission prompt errors
  }
}

const handleVisibilityOrFocus = (): void => {
  if (!runtimeActive) return;
  void ensureKeepAlivePlaying();
  if (document.visibilityState === 'visible') {
    void acquireWakeLock();
  }
};

function attachLifecycleListeners(): void {
  if (listenersAttached || typeof document === 'undefined') return;
  listenersAttached = true;
  document.addEventListener('visibilitychange', handleVisibilityOrFocus);
  window.addEventListener('focus', handleVisibilityOrFocus, { passive: true });
  window.addEventListener('pageshow', handleVisibilityOrFocus, { passive: true });
}

export function startBackgroundRuntime(ispName?: string): void {
  if (ispName && ispName.trim()) {
    currentIspName = ispName.trim();
  }
  runtimeActive = true;
  attachLifecycleListeners();
  requestNotificationPermissionOnce();
  void ensureKeepAlivePlaying();
  void acquireWakeLock();
}

export function updateBackgroundRuntimeName(ispName?: string): void {
  if (ispName && ispName.trim()) {
    currentIspName = ispName.trim();
    if (runtimeActive) {
      updateMediaSession(currentIspName);
    }
  }
}

export function stopBackgroundRuntime(): void {
  runtimeActive = false;
  if (keepAliveAudio) {
    try {
      keepAliveAudio.pause();
      keepAliveAudio.src = '';
    } catch {
      // Ignore cleanup errors
    }
    keepAliveAudio = null;
  }
  if (wakeLockSentinel) {
    try {
      void wakeLockSentinel.release();
    } catch {
      // Ignore release errors
    }
    wakeLockSentinel = null;
  }
  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.playbackState = 'none';
    } catch {
      // Ignore MediaSession errors
    }
  }
}

export function showBackgroundNotification(title: string, body: string, tag?: string): void {
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return;
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const cleanTitle = title.trim() || currentIspName;
  const cleanBody = body.trim();
  if (!cleanBody) return;

  const options: NotificationOptions = {
    body: cleanBody,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: tag || `bilink-voice-${Date.now()}`,
  };

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready
      .then((reg) => {
        if (reg && typeof reg.showNotification === 'function') {
          return reg.showNotification(cleanTitle, options);
        }
        new Notification(cleanTitle, options);
        return undefined;
      })
      .catch(() => {
        try {
          new Notification(cleanTitle, options);
        } catch {
          // Ignore notification failures
        }
      });
    return;
  }

  try {
    new Notification(cleanTitle, options);
  } catch {
    // Ignore notification failures
  }
}
