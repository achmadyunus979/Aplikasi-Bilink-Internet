import { auth } from '../firebase.ts';

let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export async function apiFetchRaw(url: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'NetBillPro');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  } else if (auth.currentUser) {
    try {
      const idToken = await auth.currentUser.getIdToken();
      headers.set('Authorization', `Bearer ${idToken}`);
    } catch {
      // ignore if token unavailable
    }
  }

  return fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await apiFetchRaw(url, options);

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((data as { error?: string }).error || `HTTP ${res.status}`) as Error & {
      status?: number;
      lockRemainingSec?: number;
    };
    err.status = res.status;
    err.lockRemainingSec = (data as { lockRemainingSec?: number }).lockRemainingSec;
    throw err;
  }

  return data as T;
}
