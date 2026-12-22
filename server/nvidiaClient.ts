import { assertSafeExternalUrl } from './urlSecurity';

export class ApiQuotaError extends Error {
  errorCode: 'QUOTA_EXCEEDED' | 'INVALID_KEY' | 'MISSING_KEY' | 'UPSTREAM_ERROR' | 'AUTH_REQUIRED';
  provider: 'nvidia' | 'tavily' | 'github' | 'host';
  status: number;

  constructor(
    message: string,
    errorCode: 'QUOTA_EXCEEDED' | 'INVALID_KEY' | 'MISSING_KEY' | 'UPSTREAM_ERROR' | 'AUTH_REQUIRED',
    provider: 'nvidia' | 'tavily' | 'github' | 'host',
    status: number
  ) {
    super(message);
    this.errorCode = errorCode;
    this.provider = provider;
    this.status = status;
  }
}

export interface NvidiaRequestContext {
  apiKey?: string;
  baseUrl?: string;
}

/**
 * Dedicated parallel NVIDIA NIM model lanes so Whiteboard tutoring,
 * Roadmap building, Vision/OCR, and Elephant-Goldfish safety checks run independently.
 */
export type NvidiaRole = 'tutor_fast' | 'tutor_expand' | 'vision_ocr' | 'roadmap_architect' | 'egm_goldfish';

const DEFAULT_NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';

function normalizeBaseUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || value.includes('?') || value.includes('#')) {
      return undefined;
    }
    return url.href.replace(/\/+$/, '');
  } catch {
    return undefined;
  }
}

interface ModelCandidate {
  id: string;
  extraBody?: Record<string, unknown>;
}

const MODEL_PRIORITY: Record<NvidiaRole, ModelCandidate[]> = {
  tutor_fast: [
    { id: 'qwen/qwen4-35b-a3b', extraBody: { chat_template_kwargs: { enable_thinking: false } } },
    { id: 'z-ai/glm-5.3-flash' },
    { id: 'minimaxai/minimax-m3.1-flash' },
    { id: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
  ],
  tutor_expand: [
    { id: 'qwen/qwen4-35b-a3b', extraBody: { chat_template_kwargs: { enable_thinking: false } } },
    { id: 'moonshotai/kimi-k3.1-pro', extraBody: { chat_template_kwargs: { enable_thinking: false } } },
    { id: 'z-ai/glm-5.3-flash' },
    { id: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
  ],
  vision_ocr: [
    { id: 'qwen/qwen4-35b-a3b', extraBody: { chat_template_kwargs: { enable_thinking: false } } },
    { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
    { id: 'moonshotai/kimi-k3.1-pro', extraBody: { chat_template_kwargs: { enable_thinking: false } } },
  ],
  roadmap_architect: [
    { id: 'qwen/qwen4-35b-a3b', extraBody: { chat_template_kwargs: { enable_thinking: false } } },
    { id: 'moonshotai/kimi-k3.1-pro', extraBody: { chat_template_kwargs: { enable_thinking: false } } },
    { id: 'z-ai/glm-5.3-flash' },
    { id: 'minimaxai/minimax-m3.1-flash' },
  ],
  egm_goldfish: [
    { id: 'qwen/qwen4-35b-a3b', extraBody: { chat_template_kwargs: { enable_thinking: false } } },
    { id: 'nvidia/llama-3.1-nemotron-safety-guard-8b-v3' },
  ],
};

let cachedLiveModels: { fetchedAt: number; ids: string[] } | null = null;

async function fetchLiveCatalogFallbacks(baseUrl: string, apiKey: string, role: NvidiaRole): Promise<ModelCandidate[]> {
  const isDefaultProvider = baseUrl === DEFAULT_NVIDIA_BASE_URL;
  if (isDefaultProvider && cachedLiveModels && Date.now() - cachedLiveModels.fetchedAt < 10 * 60_000) {
    return rankCatalogModels(cachedLiveModels.ids, role);
  }
  try {
    const res = await fetch(`${baseUrl}/models`, {
      redirect: 'manual',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: Array<{ id?: string; model_type?: string }> };
    const ids = (data.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
    if (isDefaultProvider) cachedLiveModels = { fetchedAt: Date.now(), ids };
    return rankCatalogModels(ids, role);
  } catch {
    return [];
  }
}

function rankCatalogModels(ids: string[], role: NvidiaRole): ModelCandidate[] {
  const skipRe = /embed|clip|detector|translate|calibrate|decider|pii|decision|guard|omni/i;
  const chatIds = ids.filter((id) => !skipRe.test(id));
  if (role === 'vision_ocr') {
    return chatIds
      .filter((id) => /vl|vlm|vision|qwen4|kimi/i.test(id))
      .slice(0, 4)
      .map((id) => ({ id }));
  }
  const preferredOrder = [/qwen4|glm-5\.3/i, /kimi|lightning|flash/i];
  const ranked: string[] = [];
  for (const pat of preferredOrder) {
    for (const id of chatIds) {
      if (pat.test(id) && !ranked.includes(id)) ranked.push(id);
    }
  }
  for (const id of chatIds) {
    if (!ranked.includes(id)) ranked.push(id);
  }
  return ranked.slice(0, 5).map((id) => ({ id }));
}

export function resolveNvidiaCredentials(ctx?: NvidiaRequestContext): {
  apiKey: string;
  baseUrl: string;
  usedByok: boolean;
} {
  const userKey = ctx?.apiKey?.trim();
  const hostKey = process.env.NVIDIA_API_KEY?.trim();
  const customBaseUrl = ctx?.baseUrl?.trim();
  const baseUrl = customBaseUrl ? normalizeBaseUrl(customBaseUrl) : DEFAULT_NVIDIA_BASE_URL;

  if (baseUrl !== DEFAULT_NVIDIA_BASE_URL) {
    const allowed = (process.env.NVIDIA_ALLOWED_BASE_URLS ?? '').split(',');
    if (!baseUrl || !allowed.some((entry) => normalizeBaseUrl(entry.trim()) === baseUrl)) {
      throw new ApiQuotaError(
        'This custom endpoint is not approved. Use the default NVIDIA endpoint or ask the site administrator to approve it.',
        'UPSTREAM_ERROR',
        'nvidia',
        403
      );
    }
  }

  if (baseUrl !== DEFAULT_NVIDIA_BASE_URL && !userKey) {
    throw new ApiQuotaError(
      'Custom OpenAI-compatible base URL requires your own API key.',
      'MISSING_KEY',
      'nvidia',
      401
    );
  }

  const apiKey = userKey || hostKey || '';

  if (!apiKey) {
    throw new ApiQuotaError(
      'No NVIDIA NIM API key configured. Enter your own NVIDIA API key to continue.',
      'MISSING_KEY',
      'nvidia',
      401
    );
  }

  return { apiKey, baseUrl, usedByok: Boolean(userKey) };
}

function repairTruncatedJson(candidate: string): string {
  // Remove trailing commas before closing brackets
  let fixed = candidate.replace(/,\s*([}\]])/g, '$1');
  try {
    JSON.parse(fixed);
    return fixed;
  } catch {
    // Attempt to close unclosed brackets/strings if model output stopped near max_tokens
    let inString = false;
    let escaped = false;
    const stack: string[] = [];
    for (let i = 0; i < fixed.length; i++) {
      const ch = fixed[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === '{') stack.push('}');
        else if (ch === '[') stack.push(']');
        else if ((ch === '}' || ch === ']') && stack.length > 0 && stack[stack.length - 1] === ch) {
          stack.pop();
        }
      }
    }
    if (inString) fixed += '"';
    // Trim dangling colon/comma/incomplete property before closing
    fixed = fixed.replace(/,\s*"[^"]*"\s*:\s*[^,}\]]*$/, '').replace(/,\s*$/, '');
    while (stack.length > 0) {
      fixed += stack.pop();
    }
    return fixed.replace(/,\s*([}\]])/g, '$1');
  }
}

export function extractJsonFromText<T>(raw: string): T {
  let candidate = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (candidate.startsWith('```')) {
    candidate = candidate.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  const firstBrace = candidate.indexOf('{');
  const firstBracket = candidate.indexOf('[');
  let start = -1;
  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
    start = firstBrace;
  } else if (firstBracket !== -1) {
    start = firstBracket;
  }
  const slice = start >= 0 ? candidate.slice(start) : candidate;
  const lastBrace = slice.lastIndexOf('}');
  const lastBracket = slice.lastIndexOf(']');
  const end = Math.max(lastBrace, lastBracket);
  const cleanJson = end >= 0 ? slice.slice(0, end + 1) : slice;

  try {
    return JSON.parse(cleanJson) as T;
  } catch {
    return JSON.parse(repairTruncatedJson(cleanJson)) as T;
  }
}

export interface ChatMessageContentPart {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: { url: string };
}

export interface NvidiaChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatMessageContentPart[];
}

async function singleCompletionAttempt(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: NvidiaChatMessage[];
  temperature: number;
  maxTokens: number;
  useJsonMode: boolean;
  extraBody?: Record<string, unknown>;
  timeoutMs: number;
}): Promise<Response> {
  return fetch(`${params.baseUrl}/chat/completions`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
    },
    signal: AbortSignal.timeout(params.timeoutMs),
    body: JSON.stringify({
      model: params.model,
      messages: params.messages,
      temperature: params.temperature,
      max_tokens: params.maxTokens,
      ...(params.useJsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...(params.extraBody ?? {}),
    }),
  });
}

export async function callNvidiaChat(options: {
  role: NvidiaRole;
  messages: NvidiaChatMessage[];
  maxTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
  ctx?: NvidiaRequestContext;
}): Promise<{ content: string; modelUsed: string; usedByok: boolean }> {
  const { apiKey, baseUrl, usedByok } = resolveNvidiaCredentials(options.ctx);
  if (baseUrl !== DEFAULT_NVIDIA_BASE_URL) {
    await assertSafeExternalUrl(baseUrl, { allowHttp: false });
  }

  const baseCandidates = [...MODEL_PRIORITY[options.role]];
  const totalDeadlineMs = options.timeoutMs ?? (options.role === 'tutor_fast' ? 14_000 : 48_000);
  const perAttemptCap = options.role === 'tutor_fast' ? 11_500 : 38_000;
  const startedAt = Date.now();
  let lastError: Error | null = null;
  const triedIds = new Set<string>();
  const attemptTrace: string[] = [];

  const runCandidateList = async (candidates: ModelCandidate[]): Promise<{ content: string; modelUsed: string; usedByok: boolean } | null> => {
    for (const candidate of candidates) {
      if (triedIds.has(candidate.id)) continue;
      triedIds.add(candidate.id);

      const elapsed = Date.now() - startedAt;
      const remaining = totalDeadlineMs - elapsed;
      if (remaining < 1400) break;

      const wantJsonMode = options.jsonMode !== false && options.role !== 'vision_ocr';
      const attemptTimeout = Math.min(remaining, perAttemptCap);
      const attemptStart = Date.now();

      try {
        let response = await singleCompletionAttempt({
          baseUrl,
          apiKey,
          model: candidate.id,
          messages: options.messages,
          temperature: options.temperature ?? 0.35,
          maxTokens: options.maxTokens ?? 3000,
          useJsonMode: wantJsonMode,
          extraBody: candidate.extraBody,
          timeoutMs: attemptTimeout,
        });

        if (response.status === 400 && (wantJsonMode || candidate.extraBody)) {
          const leftMs = totalDeadlineMs - (Date.now() - startedAt);
          if (leftMs >= 1500) {
            response = await singleCompletionAttempt({
              baseUrl,
              apiKey,
              model: candidate.id,
              messages: options.messages,
              temperature: options.temperature ?? 0.35,
              maxTokens: options.maxTokens ?? 3000,
              useJsonMode: false,
              timeoutMs: Math.min(leftMs, perAttemptCap),
            });
          }
        }

        if (response.status === 429) {
          throw new ApiQuotaError(
            'NVIDIA API rate limit or free credits reached. Enter your own NVIDIA NIM key to continue seamlessly.',
            'QUOTA_EXCEEDED',
            'nvidia',
            429
          );
        }
        if (response.status === 402) {
          throw new ApiQuotaError(
            'NVIDIA API quota exhausted. Enter your own NVIDIA NIM key to continue seamlessly.',
            'QUOTA_EXCEEDED',
            'nvidia',
            402
          );
        }
        if (response.status === 401 || response.status === 403) {
          throw new ApiQuotaError(
            'NVIDIA API key was rejected or expired. Please enter a valid NVIDIA NIM key.',
            'INVALID_KEY',
            'nvidia',
            401
          );
        }
        if (!response.ok) {
          const errText = await response.text().catch(() => '');
          attemptTrace.push(`${candidate.id}:HTTP_${response.status}(${Date.now() - attemptStart}ms)`);
          if (response.status === 404 || response.status === 400 || response.status === 410 || response.status === 422) {
            lastError = new Error(`Model ${candidate.id} unavailable (${response.status}): ${errText.slice(0, 120)}`);
            continue;
          }
          throw new ApiQuotaError(
            `NVIDIA NIM error (${response.status}): ${errText.slice(0, 180)}`,
            'UPSTREAM_ERROR',
            'nvidia',
            response.status
          );
        }

        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
        };
        const msg = data.choices?.[0]?.message;
        const content = msg?.content?.trim() || msg?.reasoning_content?.trim() || '';
        if (!content) {
          attemptTrace.push(`${candidate.id}:EMPTY(${Date.now() - attemptStart}ms)`);
          lastError = new Error(`Empty response from ${candidate.id}`);
          continue;
        }
        return { content, modelUsed: candidate.id, usedByok };
      } catch (err) {
        if (
          err instanceof ApiQuotaError &&
          (err.errorCode === 'QUOTA_EXCEEDED' || err.errorCode === 'INVALID_KEY' || err.errorCode === 'MISSING_KEY')
        ) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        attemptTrace.push(`${candidate.id}:${msg.slice(0, 40)}(${Date.now() - attemptStart}ms)`);
        lastError = err instanceof Error ? err : new Error(msg);
      }
    }
    return null;
  };

  const primaryResult = await runCandidateList(baseCandidates);
  if (primaryResult) return primaryResult;

  if (totalDeadlineMs - (Date.now() - startedAt) > 2500) {
    const discovered = await fetchLiveCatalogFallbacks(baseUrl, apiKey, options.role);
    const dynamicResult = await runCandidateList(discovered);
    if (dynamicResult) return dynamicResult;
  }

  const finalError = lastError as Error | null;
  throw new Error(`${finalError?.message || 'All NVIDIA NIM candidates failed'} [${attemptTrace.join(', ')}]`);
}
