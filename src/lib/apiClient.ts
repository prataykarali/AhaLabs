import type { ByokKeys } from '../shared/types';
import { getCurrentIdToken } from './firebaseAuth';

export interface QuotaFailurePayload {
  errorCode:
    | 'QUOTA_EXCEEDED'
    | 'INVALID_KEY'
    | 'MISSING_KEY'
    | 'UPSTREAM_ERROR'
    | 'INTERNAL_ERROR'
    | 'EGM_SECURITY_BLOCK'
    | 'VALIDATION_ERROR'
    | 'AUTH_REQUIRED';
  provider?: 'nvidia' | 'tavily' | 'github' | 'host';
  message: string;
}

export class ClientApiError extends Error {
  errorCode: QuotaFailurePayload['errorCode'];
  provider?: QuotaFailurePayload['provider'];
  status: number;

  constructor(payload: QuotaFailurePayload, status: number) {
    super(payload.message);
    this.errorCode = payload.errorCode;
    this.provider = payload.provider;
    this.status = status;
  }

  get isAuthRequired(): boolean {
    return this.errorCode === 'AUTH_REQUIRED' || this.status === 401;
  }

  get isByokRecoverable(): boolean {
    return (
      this.errorCode === 'QUOTA_EXCEEDED' ||
      this.errorCode === 'INVALID_KEY' ||
      this.errorCode === 'MISSING_KEY'
    );
  }
}

export const EMPTY_BYOK_KEYS: ByokKeys = {
  nvidiaApiKey: '',
  nvidiaBaseUrl: 'https://integrate.api.nvidia.com/v1',
  tavilyApiKey: '',
  githubToken: '',
  rememberInBrowser: false,
};

const STORAGE_KEY = 'ahaboard_byok_session_v1';

export function loadStoredByokKeys(): ByokKeys {
  try {
    const sessionRaw = sessionStorage.getItem(STORAGE_KEY);
    if (sessionRaw) {
      return { ...EMPTY_BYOK_KEYS, ...JSON.parse(sessionRaw) };
    }
    const localRaw = localStorage.getItem(STORAGE_KEY);
    if (localRaw) {
      const parsed = JSON.parse(localRaw) as Partial<ByokKeys>;
      return { ...EMPTY_BYOK_KEYS, ...parsed, githubToken: '' };
    }
  } catch {
    // Ignore storage read errors
  }
  return { ...EMPTY_BYOK_KEYS };
}

export function persistByokKeys(keys: ByokKeys): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
    if (keys.rememberInBrowser) {
      const { githubToken: _omitGithub, ...safeForLocal } = keys;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(safeForLocal));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage write errors
  }
}

export function clearStoredByokKeys(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage clear errors
  }
}

export async function apiGetJson<T>(url: string, extraHeaders: Record<string, string> = {}): Promise<T> {
  const idToken = await getCurrentIdToken();
  const headers: Record<string, string> = { ...extraHeaders };
  if (idToken) {
    headers['x-firebase-id-token'] = idToken;
  }
  const res = await fetch(url, { method: 'GET', headers });
  if (!res.ok) {
    let payload: QuotaFailurePayload = {
      errorCode: 'INTERNAL_ERROR',
      message: `Request failed (${res.status})`,
    };
    try {
      payload = (await res.json()) as QuotaFailurePayload;
    } catch {
      // Fallback
    }
    throw new ClientApiError(payload, res.status);
  }
  return (await res.json()) as T;
}

export async function apiPostJson<T>(
  url: string,
  body: unknown,
  byok: ByokKeys,
  extraHeaders: Record<string, string> = {}
): Promise<T> {
  const idToken = await getCurrentIdToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extraHeaders,
  };
  if (idToken) {
    headers['x-firebase-id-token'] = idToken;
  }
  if (byok.nvidiaApiKey.trim()) {
    headers['x-user-nvidia-key'] = byok.nvidiaApiKey.trim();
  }
  if (byok.nvidiaBaseUrl.trim() && byok.nvidiaBaseUrl.trim() !== EMPTY_BYOK_KEYS.nvidiaBaseUrl) {
    headers['x-user-nvidia-base-url'] = byok.nvidiaBaseUrl.trim();
  }
  if (byok.tavilyApiKey.trim()) {
    headers['x-user-tavily-key'] = byok.tavilyApiKey.trim();
  }
  if (byok.githubToken.trim()) {
    headers['x-user-github-token'] = byok.githubToken.trim();
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    let payload: QuotaFailurePayload = {
      errorCode: 'INTERNAL_ERROR',
      message: `Request failed (${res.status})`,
    };
    try {
      payload = (await res.json()) as QuotaFailurePayload;
    } catch {
      // Fallback
    }
    throw new ClientApiError(payload, res.status);
  }

  return (await res.json()) as T;
}

export interface ExtractedAttachmentPayload {
  fileName: string;
  kind: 'image' | 'pdf' | 'text';
  extractedText: string;
  imageDataUrl?: string;
  ocrEngine?: string;
}

export async function uploadAndExtractFile(
  file: File,
  byok: ByokKeys
): Promise<ExtractedAttachmentPayload> {
  const base64Data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });

  const res = await apiPostJson<{ ok: boolean; attachment: ExtractedAttachmentPayload }>(
    '/api/upload/extract',
    {
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      base64Data,
    },
    byok
  );
  return res.attachment;
}
