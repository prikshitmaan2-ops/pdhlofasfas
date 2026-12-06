import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AppSettings, GenerationProvider, PublicAppSettings, SubjectWorkspace } from '../shared/types.js';

const IS_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR = IS_VERCEL
  ? path.join(os.tmpdir(), 'study-copilot-data')
  : path.resolve(process.cwd(), 'data');
const SUBJECTS_DIR = path.join(DATA_DIR, 'subjects');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const USE_REDIS = Boolean(REDIS_URL && REDIS_TOKEN);

const KEY_SETTINGS = 'studycopilot:settings';
const KEY_SUBJECTS_INDEX = 'studycopilot:subjects:index';
const keySubject = (id: string) => `studycopilot:subject:${id}`;

export function getStorageMode(): 'redis' | 'tmp_ephemeral' | 'local' {
  if (USE_REDIS) return 'redis';
  if (IS_VERCEL) return 'tmp_ephemeral';
  return 'local';
}

async function redisCmd<T = unknown>(command: Array<string>): Promise<T> {
  const res = await fetch(REDIS_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });
  if (!res.ok) {
    throw new Error(`Redis storage error (${res.status})`);
  }
  const data = (await res.json()) as { result?: T; error?: string };
  if (data.error) throw new Error(data.error);
  return data.result as T;
}

async function redisGetJson<T>(key: string): Promise<T | null> {
  const raw = await redisCmd<string | null>(['GET', key]);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function redisSetJson(key: string, value: unknown): Promise<void> {
  await redisCmd(['SET', key, JSON.stringify(value)]);
}

export async function ensureDataDirs(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(SUBJECTS_DIR, { recursive: true });
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
}

function maskKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}...${key.slice(-4)}`;
}

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEPRECATED_GEMINI_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-2.0-flash',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
]);

function normalizeGeminiModel(model: string | undefined): string {
  const m = model?.trim();
  if (!m || DEPRECATED_GEMINI_MODELS.has(m)) return DEFAULT_GEMINI_MODEL;
  return m;
}

const PROVIDER_DEFAULTS: Record<GenerationProvider, { model: string; baseUrl: string }> = {
  gemini: { model: DEFAULT_GEMINI_MODEL, baseUrl: '' },
  groq: { model: 'llama-3.3-70b-versatile', baseUrl: 'https://api.groq.com/openai/v1' },
  openrouter: { model: 'meta-llama/llama-3.3-70b-instruct:free', baseUrl: 'https://openrouter.ai/api/v1' },
  ollama: { model: 'llama3.2', baseUrl: 'http://localhost:11434/v1' },
  openai: { model: 'gpt-4o-mini', baseUrl: '' },
};

export async function getSettings(): Promise<AppSettings> {
  let stored: Partial<AppSettings> & { openaiApiKey?: string; openaiModel?: string } = {};

  if (USE_REDIS) {
    stored = (await redisGetJson<Partial<AppSettings>>(KEY_SETTINGS).catch(() => null)) || {};
  } else {
    await ensureDataDirs();
    try {
      const raw = await fs.readFile(SETTINGS_PATH, 'utf-8');
      stored = JSON.parse(raw) as Partial<AppSettings> & { openaiApiKey?: string; openaiModel?: string };
    } catch {
      // Settings file may not exist yet
    }
  }

  const provider: GenerationProvider =
    stored.generationProvider ||
    (process.env.GENERATION_PROVIDER as GenerationProvider) ||
    (process.env.OPENAI_API_KEY && !process.env.GEMINI_API_KEY ? 'openai' : 'gemini');

  const defaults = PROVIDER_DEFAULTS[provider] || PROVIDER_DEFAULTS.gemini;
  const rawGenerationModel =
    stored.generationModel ||
    (provider === 'openai' ? stored.openaiModel : '') ||
    process.env.GENERATION_MODEL ||
    defaults.model;

  return {
    geminiApiKey: stored.geminiApiKey || process.env.GEMINI_API_KEY || '',
    geminiModel: normalizeGeminiModel(stored.geminiModel || process.env.GEMINI_EXTRACTION_MODEL),
    generationProvider: provider,
    generationApiKey:
      stored.generationApiKey ||
      (provider === 'openai' ? stored.openaiApiKey : '') ||
      process.env.GENERATION_API_KEY ||
      (provider === 'groq' ? process.env.GROQ_API_KEY : '') ||
      (provider === 'openai' ? process.env.OPENAI_API_KEY : '') ||
      '',
    generationModel:
      provider === 'gemini' ? normalizeGeminiModel(rawGenerationModel) : rawGenerationModel,
    generationBaseUrl: stored.generationBaseUrl ?? process.env.GENERATION_BASE_URL ?? defaults.baseUrl,
  };
}

export async function getPublicSettings(): Promise<PublicAppSettings> {
  const s = await getSettings();
  const usesGeminiKey = s.generationProvider === 'gemini';
  const noKeyNeeded = s.generationProvider === 'ollama';
  const effectiveKey = usesGeminiKey ? s.geminiApiKey.trim() : s.generationApiKey.trim();

  return {
    hasGeminiKey: Boolean(s.geminiApiKey.trim()),
    geminiKeyPreview: maskKey(s.geminiApiKey.trim()),
    geminiModel: s.geminiModel,
    generationProvider: s.generationProvider,
    hasGenerationKey: noKeyNeeded ? true : Boolean(effectiveKey),
    generationKeyPreview: noKeyNeeded ? 'Local (no key)' : maskKey(effectiveKey),
    generationModel: s.generationModel,
    generationBaseUrl: s.generationBaseUrl,
  };
}

let settingsWriteQueue: Promise<PublicAppSettings> = Promise.resolve({} as PublicAppSettings);

export function saveSettings(patch: Partial<AppSettings>): Promise<PublicAppSettings> {
  const task = settingsWriteQueue.catch(() => {}).then(async () => {
    const current = await getSettings();
    const nextProvider = patch.generationProvider || current.generationProvider;
    const providerChanged = Boolean(
      patch.generationProvider && patch.generationProvider !== current.generationProvider
    );
    const defaults = PROVIDER_DEFAULTS[nextProvider] || PROVIDER_DEFAULTS.gemini;

    const next: AppSettings = {
      geminiApiKey:
        patch.geminiApiKey !== undefined ? patch.geminiApiKey.trim() : current.geminiApiKey,
      geminiModel: patch.geminiModel?.trim() || current.geminiModel,
      generationProvider: nextProvider,
      generationApiKey:
        patch.generationApiKey !== undefined
          ? patch.generationApiKey.trim()
          : current.generationApiKey,
      generationModel:
        patch.generationModel?.trim() ||
        (providerChanged ? defaults.model : current.generationModel),
      generationBaseUrl:
        patch.generationBaseUrl !== undefined
          ? patch.generationBaseUrl.trim()
          : providerChanged
            ? defaults.baseUrl
            : current.generationBaseUrl,
    };

    if (USE_REDIS) {
      await redisSetJson(KEY_SETTINGS, next);
    } else {
      await ensureDataDirs();
      await fs.writeFile(SETTINGS_PATH, JSON.stringify(next, null, 2), 'utf-8');
    }
    return getPublicSettings();
  });
  settingsWriteQueue = task;
  return task;
}

export async function listSubjects(): Promise<SubjectWorkspace[]> {
  if (USE_REDIS) {
    const ids = (await redisGetJson<string[]>(KEY_SUBJECTS_INDEX)) || [];
    const results = await Promise.all(ids.map((id) => redisGetJson<SubjectWorkspace>(keySubject(id))));
    return results
      .filter((s): s is SubjectWorkspace => Boolean(s))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  await ensureDataDirs();
  const files = await fs.readdir(SUBJECTS_DIR);
  const subjects: SubjectWorkspace[] = [];
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const raw = await fs.readFile(path.join(SUBJECTS_DIR, file), 'utf-8');
      subjects.push(JSON.parse(raw) as SubjectWorkspace);
    } catch {
      // Skip malformed subject file
    }
  }
  return subjects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getSubject(id: string): Promise<SubjectWorkspace | null> {
  if (USE_REDIS) {
    return redisGetJson<SubjectWorkspace>(keySubject(id));
  }

  await ensureDataDirs();
  const filePath = path.join(SUBJECTS_DIR, `${id}.json`);
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(raw) as SubjectWorkspace;
  } catch {
    return null;
  }
}

export async function saveSubject(subject: SubjectWorkspace): Promise<SubjectWorkspace> {
  subject.updatedAt = new Date().toISOString();

  if (USE_REDIS) {
    await redisSetJson(keySubject(subject.id), subject);
    const ids = (await redisGetJson<string[]>(KEY_SUBJECTS_INDEX)) || [];
    if (!ids.includes(subject.id)) {
      await redisSetJson(KEY_SUBJECTS_INDEX, [subject.id, ...ids]);
    }
    return subject;
  }

  await ensureDataDirs();
  const filePath = path.join(SUBJECTS_DIR, `${subject.id}.json`);
  await fs.writeFile(filePath, JSON.stringify(subject, null, 2), 'utf-8');
  return subject;
}

export async function deleteSubject(id: string): Promise<void> {
  if (USE_REDIS) {
    await redisCmd(['DEL', keySubject(id)]);
    const ids = (await redisGetJson<string[]>(KEY_SUBJECTS_INDEX)) || [];
    await redisSetJson(
      KEY_SUBJECTS_INDEX,
      ids.filter((x) => x !== id)
    );
    return;
  }

  await ensureDataDirs();
  await fs.rm(path.join(SUBJECTS_DIR, `${id}.json`), { force: true });
  await fs.rm(path.join(UPLOADS_DIR, id), { recursive: true, force: true });
}

export async function saveUploadedFile(
  subjectId: string,
  fileId: string,
  originalName: string,
  buffer: Buffer
): Promise<string> {
  const dir = path.join(UPLOADS_DIR, subjectId);
  await fs.mkdir(dir, { recursive: true });
  const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const target = path.join(dir, `${fileId}_${safeName}`);
  await fs.writeFile(target, buffer);
  return target;
}

export async function readUploadedFile(
  subjectId: string,
  materialId: string
): Promise<Buffer | null> {
  const dir = path.join(UPLOADS_DIR, subjectId);
  try {
    const entries = await fs.readdir(dir);
    const match = entries.find((e) => e.startsWith(`${materialId}_`));
    if (!match) return null;
    return await fs.readFile(path.join(dir, match));
  } catch {
    return null;
  }
}
