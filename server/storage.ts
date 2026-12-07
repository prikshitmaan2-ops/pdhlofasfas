import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AppSettings,
  GenerationProvider,
  PublicAppSettings,
  SubjectSummary,
  SubjectWorkspace,
} from '../shared/types.js';

const IS_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR = IS_VERCEL
  ? path.join(os.tmpdir(), 'study-copilot-data')
  : path.resolve(process.cwd(), 'data');
const LEGACY_SUBJECTS_DIR = path.join(DATA_DIR, 'subjects');
const LEGACY_UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const WORKSPACES_DIR = path.join(DATA_DIR, 'workspaces');
const LEGACY_MIGRATED_MARKER = path.join(WORKSPACES_DIR, '.legacy_migrated');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const USE_REDIS = Boolean(REDIS_URL && REDIS_TOKEN);

const KEY_SETTINGS = 'studycopilot:settings';
const keyWorkspaceIndex = (workspaceId: string) => `studycopilot:ws:${workspaceId}:subjects`;
const keySubject = (workspaceId: string, id: string) =>
  `studycopilot:ws:${workspaceId}:subject:${id}`;
const keySubjectSummary = (workspaceId: string, id: string) =>
  `studycopilot:ws:${workspaceId}:summary:${id}`;

export function sanitizeWorkspaceId(raw: string | undefined): string {
  const cleaned = (raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleaned.length >= 8 && cleaned.length <= 64) return cleaned;
  return 'default-local';
}

export function sanitizeEntityId(raw: string | undefined): string {
  const cleaned = (raw || '').trim();
  if (/^[a-zA-Z0-9_-]{1,80}$/.test(cleaned)) return cleaned;
  throw new Error('Subject ID is invalid.');
}

export function isRedisEnabled(): boolean {
  return USE_REDIS;
}

export function isSettingsLocked(): boolean {
  if (process.env.LOCK_PUBLIC_SETTINGS === 'false') return false;
  return IS_VERCEL || process.env.LOCK_PUBLIC_SETTINGS === 'true' || Boolean(process.env.SETTINGS_ADMIN_TOKEN);
}

export function hasValidAdminToken(token: string | undefined): boolean {
  const expected = process.env.SETTINGS_ADMIN_TOKEN?.trim();
  if (!expected) return !IS_VERCEL && process.env.LOCK_PUBLIC_SETTINGS !== 'true';
  return Boolean(token && token.trim() === expected);
}

export function getStorageMode(): 'redis' | 'tmp_ephemeral' | 'local' {
  if (USE_REDIS) return 'redis';
  if (IS_VERCEL) return 'tmp_ephemeral';
  return 'local';
}

export async function redisCmd<T = unknown>(command: Array<string | number>): Promise<T> {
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

/** Atomic fixed-window counter in Upstash Redis for distributed rate limiting. */
export async function incrementRateCounter(key: string, windowSeconds: number): Promise<number> {
  const count = await redisCmd<number>(['INCR', key]);
  if (count === 1) {
    await redisCmd(['EXPIRE', key, windowSeconds]);
  }
  return count;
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

function getWorkspacePaths(workspaceId: string) {
  const ws = sanitizeWorkspaceId(workspaceId);
  const root = path.join(WORKSPACES_DIR, ws);
  return {
    root,
    subjectsDir: path.join(root, 'subjects'),
    uploadsDir: path.join(root, 'uploads'),
  };
}

let legacyMigrationPromise: Promise<void> | null = null;

async function migrateLegacyLocalDataIfNeeded(workspaceId: string): Promise<void> {
  if (USE_REDIS || IS_VERCEL) return;
  if (!legacyMigrationPromise) {
    legacyMigrationPromise = (async () => {
      await fs.mkdir(WORKSPACES_DIR, { recursive: true });
      const alreadyMigrated = await fs
        .access(LEGACY_MIGRATED_MARKER)
        .then(() => true)
        .catch(() => false);
      if (alreadyMigrated) return;

      const legacyFiles = await fs.readdir(LEGACY_SUBJECTS_DIR).catch(() => [] as string[]);
      const jsonFiles = legacyFiles.filter((f) => f.endsWith('.json'));
      if (jsonFiles.length > 0) {
        const { subjectsDir, uploadsDir } = getWorkspacePaths(workspaceId);
        await fs.mkdir(subjectsDir, { recursive: true });
        await fs.mkdir(uploadsDir, { recursive: true });
        for (const f of jsonFiles) {
          const dest = path.join(subjectsDir, f);
          const exists = await fs
            .access(dest)
            .then(() => true)
            .catch(() => false);
          if (!exists) {
            await fs.copyFile(path.join(LEGACY_SUBJECTS_DIR, f), dest).catch(() => {});
          }
        }
        await fs.cp(LEGACY_UPLOADS_DIR, uploadsDir, { recursive: true, force: false }).catch(() => {});
      }
      await fs.writeFile(LEGACY_MIGRATED_MARKER, new Date().toISOString(), 'utf-8').catch(() => {});
    })();
  }
  await legacyMigrationPromise;
}

export async function ensureDataDirs(workspaceId?: string): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(WORKSPACES_DIR, { recursive: true });
  if (workspaceId) {
    await migrateLegacyLocalDataIfNeeded(workspaceId);
    const { subjectsDir, uploadsDir } = getWorkspacePaths(workspaceId);
    await fs.mkdir(subjectsDir, { recursive: true });
    await fs.mkdir(uploadsDir, { recursive: true });
  }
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

export const PROVIDER_DEFAULTS: Record<GenerationProvider, { model: string; baseUrl: string }> = {
  gemini: { model: DEFAULT_GEMINI_MODEL, baseUrl: '' },
  groq: { model: 'llama-3.3-70b-versatile', baseUrl: 'https://api.groq.com/openai/v1' },
  openrouter: { model: 'meta-llama/llama-3.3-70b-instruct:free', baseUrl: 'https://openrouter.ai/api/v1' },
  ollama: { model: 'llama3.2', baseUrl: 'http://localhost:11434/v1' },
  openai: { model: 'gpt-4o-mini', baseUrl: '' },
};

export function parseApiKeyList(raw: string | undefined): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[\r\n,;]+/)
        .map((k) => k.trim().replace(/^["']|["']$/g, '').trim())
        .filter(Boolean)
    )
  );
}

const PROVIDER_ENV_PREFIX: Record<Exclude<GenerationProvider, 'ollama'>, string> = {
  gemini: 'GEMINI',
  groq: 'GROQ',
  openrouter: 'OPENROUTER',
  openai: 'OPENAI',
};

function collectEnvKeys(prefix: string): string[] {
  const rawList: Array<string | undefined> = [
    process.env[`${prefix}_API_KEYS`],
    process.env[`${prefix}_API_KEY`],
    process.env[`${prefix}_API`],
  ];
  for (let i = 1; i <= 10; i++) {
    rawList.push(process.env[`${prefix}_API_KEY_${i}`]);
    rawList.push(process.env[`${prefix}_API_KEY${i}`]);
    rawList.push(process.env[`${prefix}_API_${i}`]);
    rawList.push(process.env[`${prefix}_API${i}`]);
  }
  return Array.from(new Set(rawList.flatMap((v) => parseApiKeyList(v))));
}

export function getProviderKeyPool(
  provider: GenerationProvider,
  settings?: Pick<AppSettings, 'geminiApiKey' | 'generationProvider' | 'generationApiKey'>
): string[] {
  if (provider === 'ollama') {
    if (
      settings?.generationProvider === 'ollama' ||
      process.env.GENERATION_PROVIDER === 'ollama' ||
      process.env.OLLAMA_BASE_URL
    ) {
      return ['ollama'];
    }
    return [];
  }

  const storedKeys =
    provider === 'gemini'
      ? parseApiKeyList(settings?.geminiApiKey)
      : settings?.generationProvider === provider
        ? parseApiKeyList(settings?.generationApiKey)
        : [];

  const envGenKeys =
    (settings?.generationProvider || process.env.GENERATION_PROVIDER) === provider
      ? parseApiKeyList(process.env.GENERATION_API_KEY)
      : [];

  const prefix = PROVIDER_ENV_PREFIX[provider];
  return Array.from(new Set([...storedKeys, ...envGenKeys, ...collectEnvKeys(prefix)]));
}

export function getGeminiApiKeys(
  settings?: Pick<AppSettings, 'geminiApiKey' | 'generationProvider' | 'generationApiKey'>
): string[] {
  return getProviderKeyPool('gemini', settings);
}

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

  const envProviders: Array<Exclude<GenerationProvider, 'ollama'>> = [
    'gemini',
    'groq',
    'openrouter',
    'openai',
  ];
  const firstEnvProvider = envProviders.find((p) => collectEnvKeys(PROVIDER_ENV_PREFIX[p]).length > 0);

  const provider: GenerationProvider =
    stored.generationProvider ||
    (process.env.GENERATION_PROVIDER as GenerationProvider) ||
    firstEnvProvider ||
    'gemini';

  const defaults = PROVIDER_DEFAULTS[provider] || PROVIDER_DEFAULTS.gemini;
  const rawGenerationModel =
    stored.generationModel ||
    (provider === 'openai' ? stored.openaiModel : '') ||
    process.env.GENERATION_MODEL ||
    defaults.model;

  const geminiKeys = Array.from(
    new Set([...parseApiKeyList(stored.geminiApiKey), ...collectEnvKeys('GEMINI')])
  );
  const genStoredOrOpenAi =
    stored.generationApiKey || (provider === 'openai' ? stored.openaiApiKey : '') || '';
  const genKeys = Array.from(
    new Set([
      ...parseApiKeyList(genStoredOrOpenAi),
      ...parseApiKeyList(process.env.GENERATION_API_KEY),
      ...(provider !== 'ollama' ? collectEnvKeys(PROVIDER_ENV_PREFIX[provider]) : []),
    ])
  );

  return {
    geminiApiKey: geminiKeys.join(', '),
    geminiModel: normalizeGeminiModel(stored.geminiModel || process.env.GEMINI_EXTRACTION_MODEL),
    generationProvider: provider,
    generationApiKey: genKeys.join(', '),
    generationModel:
      provider === 'gemini' ? normalizeGeminiModel(rawGenerationModel) : rawGenerationModel,
    generationBaseUrl:
      stored.generationBaseUrl ??
      process.env.GENERATION_BASE_URL ??
      (provider === 'ollama' ? process.env.OLLAMA_BASE_URL || defaults.baseUrl : defaults.baseUrl),
  };
}

export async function getPublicSettings(): Promise<PublicAppSettings> {
  const s = await getSettings();
  const usesGeminiKey = s.generationProvider === 'gemini';
  const noKeyNeeded = s.generationProvider === 'ollama';
  const geminiKeys = getGeminiApiKeys(s);
  const activeGenKeys = usesGeminiKey ? geminiKeys : getProviderKeyPool(s.generationProvider, s);
  const effectiveKey = activeGenKeys[0] || '';
  const locked = isSettingsLocked();

  const allProviders: GenerationProvider[] = ['gemini', 'groq', 'openrouter', 'openai', 'ollama'];
  const failoverSummary = allProviders
    .map((p) => ({ provider: p, keyCount: getProviderKeyPool(p, s).length }))
    .filter((entry) => entry.keyCount > 0);

  return {
    hasGeminiKey: geminiKeys.length > 0,
    geminiKeyPreview: locked
      ? geminiKeys.length > 0
        ? 'Managed by server'
        : ''
      : geminiKeys.length > 1
        ? `${maskKey(geminiKeys[0])} (+${geminiKeys.length - 1} backup)`
        : maskKey(geminiKeys[0] || ''),
    geminiModel: s.geminiModel,
    generationProvider: s.generationProvider,
    hasGenerationKey: noKeyNeeded
      ? true
      : activeGenKeys.length > 0 || failoverSummary.length > 0,
    generationKeyPreview: noKeyNeeded
      ? 'Local (no key)'
      : locked
        ? activeGenKeys.length > 0 || failoverSummary.length > 0
          ? 'Managed by server'
          : ''
        : activeGenKeys.length > 1
          ? `${maskKey(effectiveKey)} (+${activeGenKeys.length - 1} backup)`
          : effectiveKey
            ? maskKey(effectiveKey)
            : failoverSummary[0]
              ? `Auto -> ${failoverSummary[0].provider}`
              : '',
    generationModel: s.generationModel,
    generationBaseUrl: locked ? '' : s.generationBaseUrl,
    failoverSummary: locked ? undefined : failoverSummary,
    settingsLocked: locked,
    isManagedByServer: locked,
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

export function toSubjectSummary(subject: SubjectWorkspace): SubjectSummary {
  return {
    id: subject.id,
    name: subject.name,
    description: subject.description,
    createdAt: subject.createdAt,
    updatedAt: subject.updatedAt,
    counts: {
      materials: subject.materials.length,
      syllabusTopics: subject.syllabusTopics.length,
      topicNotes: Object.keys(subject.topicNotes || {}).length,
      formulas: subject.formulas.length,
      flashcards: subject.flashcards.length,
      tests: subject.tests.length,
      hasPastPaperAnalysis: Boolean(subject.pastPaperAnalysis),
    },
  };
}

export async function listSubjects(workspaceId: string): Promise<SubjectWorkspace[]> {
  const ws = sanitizeWorkspaceId(workspaceId);
  if (USE_REDIS) {
    const ids = (await redisCmd<string[]>(['SMEMBERS', keyWorkspaceIndex(ws)])) || [];
    if (ids.length === 0) return [];
    const results = await Promise.all(
      ids.map((id) => redisGetJson<SubjectWorkspace>(keySubject(ws, id)))
    );
    return results
      .filter((s): s is SubjectWorkspace => Boolean(s))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  await ensureDataDirs(ws);
  const { subjectsDir } = getWorkspacePaths(ws);
  const files = await fs.readdir(subjectsDir);
  const subjects: SubjectWorkspace[] = [];
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const raw = await fs.readFile(path.join(subjectsDir, file), 'utf-8');
      subjects.push(JSON.parse(raw) as SubjectWorkspace);
    } catch {
      // Skip malformed subject file
    }
  }
  return subjects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listSubjectSummaries(workspaceId: string): Promise<SubjectSummary[]> {
  const ws = sanitizeWorkspaceId(workspaceId);
  if (USE_REDIS) {
    const ids = (await redisCmd<string[]>(['SMEMBERS', keyWorkspaceIndex(ws)])) || [];
    if (ids.length === 0) return [];
    const results = await Promise.all(
      ids.map(async (id) => {
        const cached = await redisGetJson<SubjectSummary>(keySubjectSummary(ws, id));
        if (cached) return cached;
        const full = await redisGetJson<SubjectWorkspace>(keySubject(ws, id));
        if (!full) return null;
        const summary = toSubjectSummary(full);
        await redisSetJson(keySubjectSummary(ws, id), summary).catch(() => {});
        return summary;
      })
    );
    return results
      .filter((s): s is SubjectSummary => Boolean(s))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  const fullList = await listSubjects(workspaceId);
  return fullList.map(toSubjectSummary);
}

export async function getSubject(workspaceId: string, id: string): Promise<SubjectWorkspace | null> {
  const ws = sanitizeWorkspaceId(workspaceId);
  const safeId = sanitizeEntityId(id);
  if (USE_REDIS) {
    return redisGetJson<SubjectWorkspace>(keySubject(ws, safeId));
  }

  await ensureDataDirs(ws);
  const { subjectsDir } = getWorkspacePaths(ws);
  const filePath = path.join(subjectsDir, `${safeId}.json`);
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(raw) as SubjectWorkspace;
  } catch {
    return null;
  }
}

export async function saveSubject(
  workspaceId: string,
  subject: SubjectWorkspace
): Promise<SubjectWorkspace> {
  const ws = sanitizeWorkspaceId(workspaceId);
  const safeId = sanitizeEntityId(subject.id);
  subject.id = safeId;
  subject.updatedAt = new Date().toISOString();

  if (USE_REDIS) {
    await Promise.all([
      redisSetJson(keySubject(ws, safeId), subject),
      redisSetJson(keySubjectSummary(ws, safeId), toSubjectSummary(subject)),
      redisCmd(['SADD', keyWorkspaceIndex(ws), safeId]),
    ]);
    return subject;
  }

  await ensureDataDirs(ws);
  const { subjectsDir } = getWorkspacePaths(ws);
  const filePath = path.join(subjectsDir, `${safeId}.json`);
  await fs.writeFile(filePath, JSON.stringify(subject, null, 2), 'utf-8');
  return subject;
}

export async function deleteSubject(workspaceId: string, id: string): Promise<void> {
  const ws = sanitizeWorkspaceId(workspaceId);
  const safeId = sanitizeEntityId(id);
  if (USE_REDIS) {
    await Promise.all([
      redisCmd(['DEL', keySubject(ws, safeId)]),
      redisCmd(['DEL', keySubjectSummary(ws, safeId)]),
      redisCmd(['SREM', keyWorkspaceIndex(ws), safeId]),
    ]);
    return;
  }

  await ensureDataDirs(ws);
  const { subjectsDir, uploadsDir } = getWorkspacePaths(ws);
  await fs.rm(path.join(subjectsDir, `${safeId}.json`), { force: true });
  await fs.rm(path.join(uploadsDir, safeId), { recursive: true, force: true });
}

export async function saveUploadedFile(
  workspaceId: string,
  subjectId: string,
  fileId: string,
  originalName: string,
  buffer: Buffer
): Promise<string> {
  const ws = sanitizeWorkspaceId(workspaceId);
  const safeSubjectId = sanitizeEntityId(subjectId);
  const safeFileId = sanitizeEntityId(fileId);
  await ensureDataDirs(ws);
  const { uploadsDir } = getWorkspacePaths(ws);
  const dir = path.join(uploadsDir, safeSubjectId);
  await fs.mkdir(dir, { recursive: true });
  const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const target = path.join(dir, `${safeFileId}_${safeName}`);
  await fs.writeFile(target, buffer);
  return target;
}

export async function readUploadedFile(
  workspaceId: string,
  subjectId: string,
  materialId: string
): Promise<Buffer | null> {
  const ws = sanitizeWorkspaceId(workspaceId);
  const safeSubjectId = sanitizeEntityId(subjectId);
  const safeMaterialId = sanitizeEntityId(materialId);
  const { uploadsDir } = getWorkspacePaths(ws);
  const dir = path.join(uploadsDir, safeSubjectId);
  try {
    const entries = await fs.readdir(dir);
    const match = entries.find((e) => e.startsWith(`${safeMaterialId}_`));
    if (!match) return null;
    return await fs.readFile(path.join(dir, match));
  } catch {
    return null;
  }
}
