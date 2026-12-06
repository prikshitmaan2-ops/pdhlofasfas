import { GoogleGenAI } from '@google/genai';
import { jsonrepair } from 'jsonrepair';
import { GenerationProvider } from '../../shared/types.js';
import { saveSettings } from '../storage.js';

export const GEMINI_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-4-hydrogen',
];

export const PROVIDER_FALLBACK_MODELS: Record<GenerationProvider, string[]> = {
  gemini: GEMINI_FALLBACK_MODELS,
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  openrouter: [
    'meta-llama/llama-3.3-70b-instruct:free',
    'qwen/qwen-2.5-72b-instruct:free',
  ],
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

export function isRecoverableModelError(err: unknown): boolean {
  if (isPermanentModelError(err)) return true;
  const msg = getErrorMessage(err).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('rate_limit') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('overloaded') ||
    msg.includes('unavailable') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('econnrefused') ||
    msg.includes('fetch failed') ||
    msg.includes('json') ||
    msg.includes('unexpected token') ||
    msg.includes('unterminated') ||
    msg.includes('expected double-quoted') ||
    msg.includes('without answers')
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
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
  apiKey: string;
  primaryModel: string;
  role: 'extraction' | 'generation';
  timeoutMs?: number;
  run: (ai: GoogleGenAI, model: string) => Promise<T>;
}): Promise<{ result: T; usedModel: string; switchedFrom?: string }> {
  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const candidates = uniqueModels(params.primaryModel, GEMINI_FALLBACK_MODELS);
  const timeoutMs = params.timeoutMs ?? 90_000;
  let lastError: unknown;
  let primaryWasPermanent = false;

  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    try {
      const result = await withTimeout(
        params.run(ai, model),
        timeoutMs,
        `Gemini ${params.role} (${model})`
      );
      if (i > 0) {
        console.warn(
          `[AutoFallback] Gemini ${params.role} switched from "${params.primaryModel}" -> "${model}"`
        );
        // Only overwrite the user's configured model if the old one was permanently unavailable (404/deprecated)
        if (primaryWasPermanent) {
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
        ...(i > 0 ? { switchedFrom: params.primaryModel } : {}),
      };
    } catch (err) {
      lastError = err;
      if (i === 0) primaryWasPermanent = isPermanentModelError(err);
      const canRetry = isRecoverableModelError(err) && i < candidates.length - 1;
      console.warn(
        `[AutoFallback] Gemini ${params.role} model "${model}" failed: ${getErrorMessage(err)}`
      );
      if (!canRetry) break;
    }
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
