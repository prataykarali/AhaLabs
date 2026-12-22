import type { Request } from 'express';
import { verifyFirebaseIdToken } from './authSecurity';
import { ApiQuotaError } from './nvidiaClient';

export type HostAiAuthResult =
  | {
      allowed: true;
      mode: 'byok' | 'host';
      subject: string;
      uid?: string;
    }
  | {
      allowed: false;
      status: 401 | 429;
      errorCode: 'AUTH_REQUIRED' | 'QUOTA_EXCEEDED';
      message: string;
    };

export interface HostAiAuthOptions {
  hasByokKey?: boolean;
  consumeQuota?: boolean;
  verifyToken?: (token: string) => Promise<{ uid: string }>;
  nowMs?: number;
}

const DEFAULT_USER_DAILY_LIMIT = 40;
const DEFAULT_GLOBAL_DAILY_LIMIT = 500;
const MAX_QUOTA_ENTRIES = 10_000;

interface DailyQuotaState {
  dayKey: string;
  globalCount: number;
  bySubject: Map<string, number>;
}

const quotaState: DailyQuotaState = {
  dayKey: '',
  globalCount: 0,
  bySubject: new Map(),
};

function getUtcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function parseLimit(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return parsed;
}

export function isAuthRequiredForHostAi(): boolean {
  const explicit = process.env.REQUIRE_AUTH_FOR_HOST_AI?.trim().toLowerCase();
  if (explicit === 'true' || explicit === '1') return true;
  if (explicit === 'false' || explicit === '0') return false;
  return process.env.NODE_ENV === 'production';
}

function rotateDayIfNeeded(nowMs: number): void {
  const today = getUtcDayKey(nowMs);
  if (quotaState.dayKey !== today) {
    quotaState.dayKey = today;
    quotaState.globalCount = 0;
    quotaState.bySubject.clear();
  }
}

export function resetHostAiQuotaForTests(): void {
  quotaState.dayKey = '';
  quotaState.globalCount = 0;
  quotaState.bySubject.clear();
}

function checkAndConsumeQuota(subject: string, nowMs: number, consume: boolean): HostAiAuthResult {
  rotateDayIfNeeded(nowMs);

  const userLimit = parseLimit(process.env.HOST_AI_DAILY_LIMIT_PER_USER, DEFAULT_USER_DAILY_LIMIT);
  const globalLimit = parseLimit(process.env.HOST_AI_DAILY_GLOBAL_LIMIT, DEFAULT_GLOBAL_DAILY_LIMIT);

  if (userLimit === 0 || globalLimit === 0) {
    return {
      allowed: false,
      status: 429,
      errorCode: 'QUOTA_EXCEEDED',
      message: 'Hosted AI generation is currently disabled. Add your own API key in API Keys to run live generation.',
    };
  }

  const currentUserCount = quotaState.bySubject.get(subject) ?? 0;
  if (currentUserCount >= userLimit || quotaState.globalCount >= globalLimit) {
    return {
      allowed: false,
      status: 429,
      errorCode: 'QUOTA_EXCEEDED',
      message: 'Daily hosted AI usage limit reached. Try again tomorrow or add your own API key in API Keys.',
    };
  }

  if (consume) {
    if (!quotaState.bySubject.has(subject) && quotaState.bySubject.size >= MAX_QUOTA_ENTRIES) {
      const oldestKey = quotaState.bySubject.keys().next().value;
      if (oldestKey) quotaState.bySubject.delete(oldestKey);
    }
    quotaState.bySubject.set(subject, currentUserCount + 1);
    quotaState.globalCount += 1;
  }

  return {
    allowed: true,
    mode: 'host',
    subject,
  };
}

export async function resolveHostAiAuthorization(
  req: Pick<Request, 'header' | 'ip' | 'socket'>,
  options: HostAiAuthOptions = {}
): Promise<HostAiAuthResult> {
  if (options.hasByokKey) {
    return { allowed: true, mode: 'byok', subject: 'byok' };
  }

  const nowMs = options.nowMs ?? Date.now();
  const consume = options.consumeQuota !== false;
  const requireAuth = isAuthRequiredForHostAi();

  if (requireAuth) {
    const rawToken = req.header('x-firebase-id-token')?.trim();
    if (!rawToken) {
      return {
        allowed: false,
        status: 401,
        errorCode: 'AUTH_REQUIRED',
        message: 'Sign in with Google or configure your own API key to run live AI generation.',
      };
    }

    const verify = options.verifyToken ?? verifyFirebaseIdToken;
    let uid: string;
    try {
      const identity = await verify(rawToken);
      uid = identity.uid;
    } catch {
      return {
        allowed: false,
        status: 401,
        errorCode: 'AUTH_REQUIRED',
        message: 'Your sign-in session could not be verified. Sign in again or add your own API key in API Keys.',
      };
    }

    const quotaRes = checkAndConsumeQuota(`uid:${uid}`, nowMs, consume);
    if (!quotaRes.allowed) return quotaRes;
    return { ...quotaRes, uid };
  }

  const ip = req.ip || req.socket?.remoteAddress || 'local';
  return checkAndConsumeQuota(`ip:${ip}`, nowMs, consume);
}

export async function assertHostAiAllowed(
  req: Pick<Request, 'header' | 'ip' | 'socket'>,
  options: HostAiAuthOptions = {}
): Promise<Extract<HostAiAuthResult, { allowed: true }>> {
  const result = await resolveHostAiAuthorization(req, options);
  if (!result.allowed) {
    throw new ApiQuotaError(result.message, result.errorCode, 'host', result.status);
  }
  return result;
}

export async function canUseHostAiQuietly(
  req: Pick<Request, 'header' | 'ip' | 'socket'>,
  options: HostAiAuthOptions = {}
): Promise<boolean> {
  const result = await resolveHostAiAuthorization(req, options);
  return result.allowed;
}
