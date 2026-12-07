import { GoogleGenAI } from '@google/genai';
import { jsonrepair } from 'jsonrepair';
import { GenerationProvider } from '../../shared/types.js';
import { parseApiKeyList, saveSettings } from '../storage.js';

export const GEMINI_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-4-hydrogen',
];

export const PROVIDER_FALLBACK_MODELS: Record<GenerationProvider, string[]> = {
  gemini: GEMINI_FALLBACK_MODELS,
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  openrouter: ['meta-llama/llama-3.3-70b-instruct:free', 'openrouter/free'],
  ollama: ['llama3.2', 'llama3.1', 'qwen2.5'],
  openai: ['gpt-4o-mini', 'gpt-4.1-mini'],
};

export function uniqueModels(primary: string | undefined, fallbacks: string[]): string[] {
  const list = [primary?.trim(), ...fallbacks].filter((m): m is string => Boolean(m));
  return Array.from(new Set(list));
}

export function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return 'Unknown error';
  }
}

export function isPermanentModelError(err: unknown): boolean {
  const msg = getErrorMessage(err).toLowerCase();
  return (
    msg.includes('404') ||
    msg.includes('not_found') ||
    msg.includes('not found') ||
    msg.includes('no longer available') ||
    msg.includes('deprecated') ||
    msg.includes('model_not_found') ||
    msg.includes('does not exist') ||
    msg.includes('not supported for generatecontent')
  );
}

export function isAuthOrKeyError(err: unknown): boolean {
  const msg = getErrorMessage(err).toLowerCase();
  return (
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('invalid_api_key') ||
    msg.includes('incorrect api key') ||
    msg.includes('unauthorized') ||
    msg.includes('permission_denied') ||
    msg.includes('permission denied') ||
    msg.includes('expired')
  );
}

export function isRecoverableModelError(err: unknown): boolean {
  if (isPermanentModelError(err) || isAuthOrKeyError(err)) return true;
  const msg = getErrorMessage(err).toLowerCase();
  return (
    msg.includes('400') ||
    msg.includes('402') ||
    msg.includes('408') ||
    msg.includes('413') ||
    msg.includes('429') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('529') ||
    msg.includes('bad request') ||
    msg.includes('invalid_argument') ||
    msg.includes('decommissioned') ||
    msg.includes('not supported') ||
    msg.includes('response_format') ||
    msg.includes('resource_exhausted') ||
    msg.includes('insufficient_quota') ||
    msg.includes('quota') ||
    msg.includes('billing') ||
    msg.includes('credit') ||
    msg.includes('exceeded') ||
    msg.includes('too large') ||
    msg.includes('context') ||
    msg.includes('rate limit') ||
    msg.includes('rate_limit') ||
    msg.includes('overloaded') ||
    msg.includes('unavailable') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('econnrefused') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('eai_again') ||
    msg.includes('enotfound') ||
    msg.includes('network') ||
    msg.includes('abort') ||
    msg.includes('socket hang up') ||
    msg.includes('fetch failed') ||
    msg.includes('json') ||
    msg.includes('unexpected token') ||
    msg.includes('unterminated') ||
    msg.includes('expected double-quoted') ||
    msg.includes('without answers') ||
    msg.includes('too few') ||
    msg.includes('empty')
  );
}

const USER_SAFE_PREFIXES = [
  'Upload ',
  'No syllabus ',
  'No notes ',
  'No files ',
  'Subject ',
  'Topic ',
  'Follow-up ',
  'Generate study notes ',
  'Text content is required',
  'At least one ',
  'Original binary file ',
  'The AI service is temporarily',
  'AI quota ',
  'The configured AI API key',
  'The AI response took too long',
  'Too many requests',
  'Too many AI requests',
  'Hourly AI request limit',
];

export function classifyFailoverErrors(errors: string[]): string {
  const joined = errors.join(' | ').toLowerCase();
  if (
    joined.includes('429') ||
    joined.includes('resource_exhausted') ||
    joined.includes('quota') ||
    joined.includes('rate limit') ||
    joined.includes('rate_limit')
  ) {
    return 'AI quota / rate limit reached right now. Please wait ~30-60s and try again (or add backup keys / enable billing).';
  }
  if (
    joined.includes('401') ||
    joined.includes('403') ||
    joined.includes('api_key_invalid') ||
    joined.includes('api key not valid') ||
    joined.includes('invalid_api_key') ||
    joined.includes('incorrect api key')
  ) {
    return 'The configured AI API key appears invalid or lacks permission. Please verify the key in Settings / Vercel env.';
  }
  if (joined.includes('timed out') || joined.includes('timeout')) {
    return 'The AI response took too long for a single request. Try generating one topic at a time or uploading a smaller file.';
  }
  return 'The AI service is temporarily busy right now. Please try again in a moment.';
}

export function toUserFacingError(
  err: unknown,
  fallback = 'The AI service is temporarily busy right now. Please try again in a moment.'
): string {
  const raw = getErrorMessage(err).trim();
  console.error('[StudyCopilot Error]', raw);
  if (USER_SAFE_PREFIXES.some((prefix) => raw.startsWith(prefix))) {
    return raw;
  }
  return fallback;
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function runGeminiWithFallback<T>(params: {
  apiKey: string | string[];
  primaryModel: string;
  role: 'extraction' | 'generation';
  timeoutMs?: number;
  run: (ai: GoogleGenAI, model: string) => Promise<T>;
}): Promise<{ result: T; usedModel: string; usedKeyIndex: number; switchedFrom?: string }> {
  const keys = Array.isArray(params.apiKey)
    ? Array.from(new Set(params.apiKey.map((k) => k.trim()).filter(Boolean)))
    : parseApiKeyList(params.apiKey);
  if (keys.length === 0) {
    throw new Error('Gemini API key is missing. Add GEMINI_API_KEY in Settings or .env.');
  }

  const candidates = uniqueModels(params.primaryModel, GEMINI_FALLBACK_MODELS);
  const defaultTimeout = process.env.VERCEL ? 44_000 : 90_000;
  const maxAttemptTimeout = params.timeoutMs ?? defaultTimeout;
  const maxAttemptsPerKey = candidates.length;
  const deadlineAt = Date.now() + (process.env.VERCEL ? 53_000 : 240_000);
  const errors: string[] = [];
  let lastError: unknown;
  let primaryWasPermanent = false;

  for (let keyIdx = 0; keyIdx < keys.length; keyIdx++) {
    const ai = new GoogleGenAI({ apiKey: keys[keyIdx] });
    for (let i = 0; i < Math.min(candidates.length, maxAttemptsPerKey); i++) {
      const remaining = deadlineAt - Date.now();
      if (remaining < 2_500) break;
      const attemptTimeout = Math.min(maxAttemptTimeout, remaining);
      const model = candidates[i];
      try {
        const result = await withTimeout(
          params.run(ai, model),
          attemptTimeout,
          `Gemini ${params.role} (${model})`
        );
        const switched = keyIdx > 0 || i > 0;
        if (switched) {
          console.warn(
            `[AutoFallback] Gemini ${params.role} succeeded on key #${keyIdx + 1}/${keys.length}, model "${model}"`
          );
          if (keyIdx === 0 && i > 0 && primaryWasPermanent) {
            await saveSettings(
              params.role === 'extraction'
                ? { geminiModel: model }
                : { generationModel: model }
            ).catch(() => {});
          }
        }
        return {
          result,
          usedModel: model,
          usedKeyIndex: keyIdx,
          ...(switched
            ? {
                switchedFrom:
                  keyIdx > 0
                    ? `Gemini key #1 (${params.primaryModel})`
                    : params.primaryModel,
              }
            : {}),
        };
      } catch (err) {
        lastError = err;
        const msg = getErrorMessage(err);
        errors.push(msg);
        if (keyIdx === 0 && i === 0) primaryWasPermanent = isPermanentModelError(err);
        const keyErr = isAuthOrKeyError(err);
        console.warn(
          `[AutoFallback] Gemini ${params.role} key #${keyIdx + 1} (${model}) failed: ${msg}`
        );
        if (keyErr) break; // Dead/invalid key -> skip remaining models on this key and try next key
        if (!isRecoverableModelError(err) && keyIdx === keys.length - 1) throw err;
      }
    }
    if (deadlineAt - Date.now() < 2_500) break;
  }

  if (errors.length > 0) {
    throw new Error(classifyFailoverErrors(errors));
  }
  throw lastError;
}


function repairJsonString(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      continue;
    }

    if (escaped) {
      escaped = false;
      if (ch === 'u') {
        const hex = input.slice(i + 1, i + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += '\\u';
        } else {
          out += '\\\\u';
        }
      } else if (
        (ch === 't' && /^(ext|heta|imes|au|an|o\b|riangle)/.test(input.slice(i + 1))) ||
        (ch === 'r' && /^(ho|ight|angle)/.test(input.slice(i + 1))) ||
        (ch === 'n' && /^(eq|abla|u\b|ot|less|gtr|mid|subseteq)/.test(input.slice(i + 1)))
      ) {
        out += '\\\\' + ch;
      } else if (ch === '"' || ch === '\\' || ch === '/' || ch === 'n' || ch === 'r' || ch === 't') {
        out += '\\' + ch;
      } else {
        // Double-escape invalid JSON escapes (e.g. \s, \D, \a, \p) and LaTeX \f/\b (\frac, \beta)
        out += '\\\\' + ch;
      }
      continue;
    }

    if (ch === '\\') {
      escaped = true;
      continue;
    }

    if (ch === '"') {
      inString = false;
      out += ch;
      continue;
    }

    if (ch === '\n') {
      out += '\\n';
    } else if (ch === '\r') {
      out += '\\r';
    } else if (ch === '\t') {
      out += '\\t';
    } else if (ch.charCodeAt(0) < 0x20) {
      out += ' ';
    } else {
      out += ch;
    }
  }

  if (escaped) out += '\\\\';
  if (inString) out += '"';
  return out;
}

export function healLatexControlChars(s: string): string {
  return s
    .replace(/\f/g, '\\f')
    .replace(/\u0008/g, '\\b')
    .replace(/\t(ext|heta|imes|au|an|o\b|riangle|ilde|op|race)/g, '\\t$1')
    .replace(/\r(ho|ight|angle|m\b)/g, '\\r$1');
}

function healStringsRecursively<T>(val: T): T {
  if (typeof val === 'string') return healLatexControlChars(val) as unknown as T;
  if (Array.isArray(val)) return val.map(healStringsRecursively) as unknown as T;
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = healStringsRecursively(v);
    }
    return out as T;
  }
  return val;
}

export function parseAiJson<T>(raw: string): T {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const tryParse = (candidate: string): T => {
    try {
      return healStringsRecursively(JSON.parse(candidate) as T);
    } catch {
      const repairedEscapes = repairJsonString(candidate).replace(/,\s*([}\]])/g, '$1');
      try {
        return healStringsRecursively(JSON.parse(repairedEscapes) as T);
      } catch {
        const repairedStructure = jsonrepair(repairedEscapes);
        return healStringsRecursively(JSON.parse(repairedStructure) as T);
      }
    }
  };

  try {
    return tryParse(cleaned);
  } catch (err) {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return tryParse(cleaned.slice(start, end + 1));
    }
    if (start !== -1) {
      return tryParse(cleaned.slice(start));
    }
    throw err;
  }
}
