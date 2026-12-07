import OpenAI from 'openai';
import { v4 as uuid } from 'uuid';
import {
  CustomTest,
  ExtractedFormula,
  Flashcard,
  GenerationProvider,
  NotesFollowUp,
  PastPaperAnalysis,
  StudyFigure,
  SubjectWorkspace,
  SubtopicNote,
  SyllabusTopic,
  TestQuestionType,
  TopicStudyNotes,
  TutorMessage,
  TutorSession,
} from '../../shared/types.js';
import {
  getGeminiApiKeys,
  getProviderKeyPool,
  getSettings,
  PROVIDER_DEFAULTS,
  saveSettings,
} from '../storage.js';
import {
  classifyFailoverErrors,
  getErrorMessage,
  isAuthOrKeyError,
  isPermanentModelError,
  isRecoverableModelError,
  parseAiJson,
  PROVIDER_FALLBACK_MODELS,
  runGeminiWithFallback,
  uniqueModels,
  withTimeout,
} from './modelFallback.js';

function parseJsonSafely<T>(raw: string): T {
  return parseAiJson<T>(raw);
}

interface GenerationTarget {
  provider: GenerationProvider;
  keys: string[];
  primaryModel: string;
  baseUrl: string;
}

async function getFailoverTargets(): Promise<{
  primaryProvider: GenerationProvider;
  targets: GenerationTarget[];
}> {
  const settings = await getSettings();
  const customChain = (process.env.FALLBACK_PROVIDERS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase() as GenerationProvider)
    .filter((p) => p in PROVIDER_DEFAULTS);

  const defaultOrder: GenerationProvider[] = ['gemini', 'groq', 'openrouter', 'openai'];
  const order = Array.from(
    new Set([settings.generationProvider, ...customChain, ...defaultOrder])
  );

  const targets: GenerationTarget[] = [];
  for (const provider of order) {
    const keys =
      provider === 'gemini'
        ? getGeminiApiKeys(settings)
        : getProviderKeyPool(provider, settings);
    if (keys.length === 0) continue;

    const defaults = PROVIDER_DEFAULTS[provider] || PROVIDER_DEFAULTS.gemini;
    const isPrimary = provider === settings.generationProvider;
    targets.push({
      provider,
      keys,
      primaryModel: isPrimary ? settings.generationModel : defaults.model,
      baseUrl: isPrimary ? settings.generationBaseUrl || defaults.baseUrl : defaults.baseUrl,
    });
  }

  return { primaryProvider: settings.generationProvider, targets };
}

function compactPromptForSmallWindow(prompt: string, maxChars = 42000): string {
  if (prompt.length <= maxChars) return prompt;
  const head = Math.floor(maxChars * 0.65);
  const tail = maxChars - head;
  return `${prompt.slice(0, head)}\n\n[...middle condensed to fit provider context limit...]\n\n${prompt.slice(-tail)}`;
}

async function runWithGenerationFailover<T>(params: {
  timeoutMs?: number;
  runGemini: (ai: import('@google/genai').GoogleGenAI, model: string) => Promise<T>;
  runOpenAI: (client: OpenAI, model: string, provider: GenerationProvider) => Promise<T>;
}): Promise<{ result: T; provider: GenerationProvider; model: string; switchedFrom?: string }> {
  const { primaryProvider, targets } = await getFailoverTargets();
  if (targets.length === 0) {
    console.error(`[AutoFailover] No API keys configured for ${primaryProvider} or any backup.`);
    throw new Error('The AI service is temporarily unavailable. Please try again shortly.');
  }

  const maxAttemptTimeout = params.timeoutMs ?? (process.env.VERCEL ? 44_000 : 90_000);
  const deadlineAt = Date.now() + (process.env.VERCEL ? 53_000 : 240_000);
  const errors: string[] = [];

  for (let tIdx = 0; tIdx < targets.length; tIdx++) {
    const remaining = deadlineAt - Date.now();
    if (remaining < 2_500) break;
    const timeoutMs = Math.min(maxAttemptTimeout, remaining);
    const target = targets[tIdx];

    if (target.provider === 'gemini') {
      try {
        const { result, usedModel, switchedFrom } = await runGeminiWithFallback({
          apiKey: target.keys,
          primaryModel: target.primaryModel,
          role: 'generation',
          timeoutMs,
          run: params.runGemini,
        });
        const switched = tIdx > 0 || Boolean(switchedFrom);
        if (tIdx > 0) {
          console.warn(
            `[AutoFailover] Generation switched provider "${primaryProvider}" -> "gemini" (${usedModel})`
          );
        }
        return {
          result,
          provider: 'gemini',
          model: usedModel,
          ...(switched ? { switchedFrom: tIdx > 0 ? primaryProvider : switchedFrom } : {}),
        };
      } catch (err) {
        errors.push(`gemini: ${getErrorMessage(err)}`);
        console.warn(`[AutoFailover] Provider "gemini" exhausted: ${getErrorMessage(err)}`);
        continue;
      }
    }

    const models = uniqueModels(
      target.primaryModel,
      PROVIDER_FALLBACK_MODELS[target.provider] || []
    );
    let primaryWasPermanent = false;

    for (let kIdx = 0; kIdx < target.keys.length; kIdx++) {
      const client = new OpenAI({
        apiKey: target.keys[kIdx],
        ...(target.baseUrl ? { baseURL: target.baseUrl } : {}),
      });

      for (let mIdx = 0; mIdx < models.length; mIdx++) {
        const model = models[mIdx];
        try {
          const result = await withTimeout(
            params.runOpenAI(client, model, target.provider),
            timeoutMs,
            `${target.provider} (${model})`
          );
          const switched = tIdx > 0 || kIdx > 0 || mIdx > 0;
          if (switched) {
            console.warn(
              `[AutoFailover] Generation succeeded on ${target.provider} key #${kIdx + 1}/${target.keys.length} (${model})`
            );
            if (tIdx === 0 && kIdx === 0 && mIdx > 0 && primaryWasPermanent) {
              await saveSettings({ generationModel: model }).catch(() => {});
            }
          }
          return {
            result,
            provider: target.provider,
            model,
            ...(switched
              ? { switchedFrom: tIdx > 0 ? primaryProvider : target.primaryModel }
              : {}),
          };
        } catch (err) {
          if (kIdx === 0 && mIdx === 0) primaryWasPermanent = isPermanentModelError(err);
          const msg = getErrorMessage(err);
          errors.push(`${target.provider}#${kIdx + 1}/${model}: ${msg}`);
          console.warn(
            `[AutoFailover] ${target.provider} key #${kIdx + 1} (${model}) failed: ${msg}`
          );
          if (isAuthOrKeyError(err)) break; // Bad key -> jump directly to next key or provider
        }
      }
    }
  }

  console.error(`[AutoFailover] All configured APIs failed: ${errors.join(' | ')}`);
  throw new Error(classifyFailoverErrors(errors));
}

async function getContextBudget(defaultChars: number): Promise<number> {
  const { targets } = await getFailoverTargets();
  return targets[0]?.provider === 'gemini' ? Math.max(defaultChars, 450000) : defaultChars;
}

export async function generateJson<T>(
  systemPrompt: string,
  userPrompt: string,
  validate?: (parsed: T) => void
): Promise<T> {
  const { result } = await runWithGenerationFailover<T>({
    timeoutMs: process.env.VERCEL ? 44_000 : 90_000,
    runGemini: async (ai, model) => {
      const response = await ai.models.generateContent({
        model,
        contents: userPrompt,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: 'application/json',
          temperature: 0.2,
          maxOutputTokens: 16384,
        },
      });
      const data = parseJsonSafely<T>(response.text || '{}');
      if (validate) validate(data);
      return data;
    },
    runOpenAI: async (client, model, provider) => {
      const safeUserPrompt =
        provider === 'openai' ? userPrompt : compactPromptForSmallWindow(userPrompt, 42000);
      const messages = [
        { role: 'system' as const, content: systemPrompt },
        { role: 'user' as const, content: safeUserPrompt },
      ];
      let completion;
      try {
        completion = await client.chat.completions.create({
          model,
          response_format: { type: 'json_object' },
          messages,
        });
      } catch (err) {
        const msg = getErrorMessage(err).toLowerCase();
        if (msg.includes('response_format') || msg.includes('json_object') || msg.includes('400')) {
          completion = await client.chat.completions.create({ model, messages });
        } else {
          throw err;
        }
      }
      const data = parseJsonSafely<T>(completion.choices[0]?.message?.content || '{}');
      if (validate) validate(data);
      return data;
    },
  });
  return result;
}

async function generateChat(
  systemPrompt: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
): Promise<string> {
  const { result } = await runWithGenerationFailover<string>({
    timeoutMs: process.env.VERCEL ? 35_000 : 60_000,
    runGemini: async (ai, model) => {
      const response = await ai.models.generateContent({
        model,
        contents: messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
        config: {
          systemInstruction: systemPrompt,
          temperature: 0.4,
        },
      });
      return response.text?.trim() || 'Let us continue.';
    },
    runOpenAI: async (client, model, provider) => {
      const safeSystemPrompt =
        provider === 'openai' ? systemPrompt : compactPromptForSmallWindow(systemPrompt, 36000);
      const completion = await client.chat.completions.create({
        model,
        messages: [{ role: 'system', content: safeSystemPrompt }, ...messages],
      });
      return completion.choices[0]?.message?.content?.trim() || 'Let us continue.';
    },
  });
  return result;
}

function collectMaterialText(
  subject: SubjectWorkspace,
  category: 'syllabus' | 'notes' | 'past_paper',
  maxChars = 65000
): string {
  const items = subject.materials.filter((m) => m.category === category);
  if (items.length === 0) return '';
  let combined = '';
  for (const item of items) {
    const block = `\n=== ${item.fileName} ===\n${item.extractedText}\n`;
    if (combined.length + block.length > maxChars) {
      const remaining = Math.max(0, maxChars - combined.length);
      combined += block.slice(0, remaining) + '\n[...truncated for context budget...]\n';
      break;
    }
    combined += block;
  }
  return combined.trim();
}

function filterNotesForTopics(subject: SubjectWorkspace, topics: string[], maxChars = 65000): string {
  const notes = subject.materials.filter((m) => m.category === 'notes');
  if (notes.length === 0) return '';
  if (topics.length === 0) return collectMaterialText(subject, 'notes', maxChars);

  const keywords = Array.from(
    new Set(
      topics
        .flatMap((t) => [t.toLowerCase(), ...t.toLowerCase().split(/[^a-z0-9]+/)])
        .filter((w) => w.length >= 3)
    )
  );

  // Split large extracted PDFs into page/section chunks so later lessons (e.g. pages 120-200) are found!
  const chunks: Array<{ fileName: string; text: string; score: number; order: number }> = [];
  let order = 0;

  for (const n of notes) {
    const rawParts = n.extractedText.split(/\n(?=## Pages \d+-\d+)/g);
    for (const part of rawParts) {
      const subParts =
        part.length > 10000
          ? part.match(/[\s\S]{1,8000}(?:\n|$)/g) || [part]
          : [part];
      for (const sp of subParts) {
        const lower = sp.toLowerCase();
        const phraseBonus = topics.reduce(
          (acc, t) => (lower.includes(t.toLowerCase()) ? acc + 12 : acc),
          0
        );
        const wordHits = keywords.reduce((acc, w) => (lower.includes(w) ? acc + 1 : acc), 0);
        chunks.push({
          fileName: n.fileName,
          text: sp,
          score: phraseBonus + wordHits,
          order: order++,
        });
      }
    }
  }

  chunks.sort((a, b) => b.score - a.score || a.order - b.order);

  const picked: typeof chunks = [];
  let total = 0;
  for (const c of chunks) {
    const blockLen = c.text.length + c.fileName.length + 16;
    if (total + blockLen > maxChars) {
      if (picked.length === 0) {
        picked.push({ ...c, text: c.text.slice(0, maxChars - 50) });
      }
      break;
    }
    picked.push(c);
    total += blockLen;
  }

  // Restore original document reading order for coherence
  picked.sort((a, b) => a.order - b.order);
  return picked.map((c) => `\n=== ${c.fileName} ===\n${c.text}`).join('\n').trim();
}

export async function analyzeSyllabusCoverageWithOpenAI(subject: SubjectWorkspace): Promise<SyllabusTopic[]> {
  const notesBudget = await getContextBudget(65000);
  const syllabusText = collectMaterialText(subject, 'syllabus', 45000);
  const notesText = collectMaterialText(subject, 'notes', notesBudget);

  if (!syllabusText && !notesText) {
    throw new Error('Upload at least a syllabus or notes first so we can map topic coverage.');
  }

  const existingMastered = new Map(subject.syllabusTopics.map((t) => [t.title.toLowerCase(), t.userMastered]));

  const result = await generateJson<{
    topics?: Array<{
      unit?: string;
      title?: string;
      subtopics?: string[];
      coverageStatus?: 'covered' | 'partial' | 'not_covered';
      confidenceScore?: number;
      evidenceFromNotes?: string;
      missingGaps?: string;
    }>;
  }>(
    `You are an expert academic curriculum analyst.
Compare the ENTIRE course SYLLABUS against ALL pages of the student's uploaded NOTES.
Return JSON: { "topics": [ { "unit": string, "title": string, "subtopics": string[], "coverageStatus": "covered"|"partial"|"not_covered", "confidenceScore": 0-100, "evidenceFromNotes": string, "missingGaps": string } ] }.
CRITICAL RULES:
1. List EVERY distinct unit/topic from the syllabus.
2. Break comma-separated or semicolon-separated syllabus items into granular individual strings in "subtopics" (do NOT lump 5-7 distinct concepts into a single long string).
3. Check the ENTIRE uploaded notes text from start to end before marking coverageStatus; cite specific page numbers/sections in "evidenceFromNotes" and list any uncovered subtopics in "missingGaps".
4. If no explicit syllabus was uploaded, infer a clean granular syllabus from the notes.`,
    `SYLLABUS:\n${syllabusText || '(No separate syllabus uploaded — infer syllabus structure from notes)'}\n\nNOTES:\n${notesText || '(No notes uploaded yet — mark topics as not_covered)'}`
  );

  return (result.topics || []).map((t) => {
    const title = t.title?.trim() || 'Untitled Topic';
    const status =
      t.coverageStatus === 'covered' || t.coverageStatus === 'partial' || t.coverageStatus === 'not_covered'
        ? t.coverageStatus
        : 'not_covered';
    return {
      id: uuid(),
      unit: t.unit?.trim() || 'General',
      title,
      subtopics: Array.isArray(t.subtopics) ? t.subtopics : [],
      coverageStatus: status,
      confidenceScore: Math.max(0, Math.min(100, Number(t.confidenceScore ?? 0))),
      evidenceFromNotes: t.evidenceFromNotes?.trim() || '',
      missingGaps: t.missingGaps?.trim() || '',
      userMastered: existingMastered.get(title.toLowerCase()) ?? false,
    };
  });
}

const FORMULA_BOILERPLATE = new Set([
  'frac', 'sum', 'int', 'prod', 'sqrt', 'left', 'right', 'text', 'mathrm', 'mathbf', 'operatorname',
  'textit', 'mathsf', 'times', 'cdot', 'dots', 'ldots', 'cdots', 'exp', 'log', 'ln', 'max', 'min',
  'approx', 'propto', 'le', 'ge', 'neq', 'implies', 'iff', 'and', 'or', 'for', 'the', 'of', 'in', 'at',
  'to', 'from', 'if', 'else', 'bar', 'hat', 'tilde', 'vec', 'tag', 'begin', 'end', 'aligned', 'cases',
  'pm', 'mp', 'model', 'only', 'total', 'observations', 'adjusted', 'expected', 'cost',
]);

function normalizeTextForFormulaMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/\\(?:hat|bar|tilde|vec)\{([^}]+)\}/g, '$1')
    .replace(/\\(?:text|mathrm|mathbf|operatorname|textit|mathsf)\{([^}]*)\}/g, ' $1 ')
    .replace(/\\left|\\right/g, ' ')
    .replace(
      /\\(?:beta|alpha|chi|mu|sigma|pi|theta|varepsilon|epsilon|lambda|delta|gamma|rho)\b/gi,
      (m) => ` ${m.slice(1).toLowerCase()} `
    )
    .replace(/β/g, ' beta ')
    .replace(/α/g, ' alpha ')
    .replace(/χ/g, ' chi ')
    .replace(/μ/g, ' mu ')
    .replace(/σ/g, ' sigma ')
    .replace(/π/g, ' pi ')
    .replace(/θ/g, ' theta ')
    .replace(/ε/g, ' epsilon ')
    .replace(/λ/g, ' lambda ')
    .replace(/Δ/g, ' delta ')
    .replace(/∑|Σ/g, ' sum ')
    .replace(/\b([a-z]{1,2})\s+([0-9ijknt])\b/g, '$1$2')
    .replace(/([a-z]+)_\{?([a-z0-9-]+)\}?/g, '$1$2')
    .replace(/[^a-z0-9=<>+\-*/^]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasWholeToken(haystack: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(haystack);
}

function stripSumBounds(latex: string): string {
  return latex.replace(/\\(?:sum|prod|int|lim)(?:_\{[^{}]*\}|_[A-Za-z0-9])?(?:\^\{[^{}]*\}|\^[A-Za-z0-9])?/g, ' ');
}

function extractDistinctiveRhsTokens(latex: string): string[] {
  const rhs = latex.includes('=') ? latex.split('=').slice(1).join('=') : latex;
  const withoutBounds = stripSumBounds(rhs);
  const prepped = withoutBounds
    .replace(/\\(?:hat|bar|tilde|vec|text|mathrm|mathbf|operatorname)\{([^}]*)\}/g, ' $1 ')
    .replace(/([A-Za-z]+)_\{([^{}]+)\}/g, (_m, a, b) => `${a}${b.replace(/[^A-Za-z0-9]/g, '')}`)
    .replace(/([A-Za-z]+)_([A-Za-z0-9])/g, '$1$2')
    .replace(/\\[a-zA-Z]+/g, (m) => ` ${m.slice(1)} `);

  const parts = prepped.toLowerCase().match(/[a-z][a-z0-9]*/g) || [];
  const filtered = parts.filter((t) => !FORMULA_BOILERPLATE.has(t));
  const multi = Array.from(new Set(filtered.filter((t) => t.length >= 2)));
  if (multi.length >= 2) return multi;
  return Array.from(new Set(filtered));
}

export function isFormulaGroundedInText(
  formula: { name?: string; latex?: string },
  sourceText: string
): boolean {
  const latex = (formula.latex || '').trim();
  if (!latex) return false;

  // Reject prose sentences disguised inside LaTeX blocks (e.g. "IS(Y,r) \text{ and } LM(Y,r) \text{ intersect at } ...")
  const noText = latex.replace(/\\(?:text|mathrm|mathbf|operatorname|textit)\{[^{}]*\}/g, ' ').trim();
  const hasMathRelOrOp = /[=<>]|\\(?:approx|propto|le|ge|pm|frac|sum|int|prod|sqrt)/.test(noText);
  if (!hasMathRelOrOp) return false;
  const textWords = [...latex.matchAll(/\\(?:text|mathrm)\{([^{}]*)\}/g)]
    .map((m) => m[1])
    .join(' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const hasRel = /[=<>]|\\(?:approx|propto|le|ge|pm)/.test(noText);
  if (!hasRel && textWords >= 4) return false;

  if (!sourceText.trim()) return false;
  const normText = normalizeTextForFormulaMatch(sourceText);
  const tokens = extractDistinctiveRhsTokens(latex);
  if (tokens.length === 0) return hasRel;

  const tokenMatches = (tok: string): boolean => {
    if (hasWholeToken(normText, tok)) return true;
    if (/^(beta|alpha|theta|gamma|lambda|sigma|pi)/.test(tok)) {
      const bare = tok.replace(/^(beta|alpha|theta|gamma|lambda|sigma|pi)/, (m) => m[0]);
      if (hasWholeToken(normText, bare) || hasWholeToken(normText, tok.replace(/[0-9]+$/, ''))) return true;
    }
    if (/^r[a-z0-9]$/.test(tok)) return hasWholeToken(normText, 'r2') || hasWholeToken(normText, 'r');
    if (tok === 'ssr') return hasWholeToken(normText, 'rss') || hasWholeToken(normText, 'sse');
    if (tok === 'sse' || tok === 'ssep') return hasWholeToken(normText, 'rss') || hasWholeToken(normText, 'sse');
    if (tok === 'tss') return hasWholeToken(normText, 'sst');
    if (tok === 'sst') return hasWholeToken(normText, 'tss');
    if (tok === 'mpc') return hasWholeToken(normText, 'c') || hasWholeToken(normText, 'b');
    if (tok === 'mps') return hasWholeToken(normText, 's');
    if (tok === 'interceptonly' || tok === 'fullmodel') {
      return hasWholeToken(normText, 'intercept') && hasWholeToken(normText, 'full');
    }
    if (tok.startsWith('xi') || tok.startsWith('yi') || tok.startsWith('pi')) {
      return hasWholeToken(normText, tok[0]);
    }
    if (tok === 'varepsiloni' || tok === 'varepsilon') return hasWholeToken(normText, 'e') || hasWholeToken(normText, 'epsilon');
    if (tok === 'betap') return hasWholeToken(normText, 'beta') || hasWholeToken(normText, 'b');
    return false;
  };

  const matched = tokens.filter(tokenMatches);
  const minRequired = tokens.length <= 2 ? tokens.length : Math.ceil(tokens.length * 0.65);
  return matched.length >= minRequired;
}

export async function consolidateFormulasWithOpenAI(subject: SubjectWorkspace): Promise<ExtractedFormula[]> {
  const rawExtractedFormulas = subject.materials.flatMap((m) =>
    (m.extractedStructure?.formulas || []).map((f) => ({ ...f, sourceDocId: m.id, sourceFile: m.fileName }))
  );
  const allNotesText = collectMaterialText(subject, 'notes', 500000);

  if (rawExtractedFormulas.length === 0 && !allNotesText) {
    throw new Error('Upload notes first so formulas can be extracted and consolidated.');
  }

  // Split long notes into ~42k char chunks so ALL sections are scanned quickly within serverless limits
  const chunkSize = 42000;
  const overlap = 1500;
  const textChunks: string[] = [];
  if (allNotesText.length <= chunkSize) {
    if (allNotesText) textChunks.push(allNotesText);
  } else {
    for (let pos = 0; pos < allNotesText.length && textChunks.length < 12; pos += chunkSize - overlap) {
      textChunks.push(allNotesText.slice(pos, pos + chunkSize));
    }
  }
  if (textChunks.length === 0) textChunks.push('');

  type RawFormulaList = {
    formulas?: Array<{
      name?: string;
      latex?: string;
      variables?: string;
      whenToUse?: string;
      topic?: string;
    }>;
  };

  const formulaSystemPrompt = `You are a mathematical and scientific formula curator.
Extract EVERY distinct mathematical, statistical, or economic formula, equation, or identity whose full algebraic equation EXPLICITLY appears in readable form in NOTES CONTEXT (and/or RAW EXTRACTED FORMULAS verified against NOTES CONTEXT).
STRICT RULES:
- Include ALL explicit formulas present in the chunk (do NOT stop after 1 formula — capture every distinct equation in this section).
- NEVER invent, fabricate, reconstruct from memory, or formalize qualitative prose into equations.
- If a metric or concept (e.g. "Cox & Snell R-square", "Durbin-Watson", "Hosmer-Lemeshow", "Bonferroni") is ONLY named in prose, or only shown with a plugged-in numeric result (e.g. "R^2 = 0.32", "d = 1.22"), or uses garbled unreadable PDF symbols, DO NOT include it.
- If the section truly contains zero readable mathematical equations, return { "formulas": [] }.
Return JSON: { "formulas": [ { "name": string, "latex": string, "variables": string, "whenToUse": string, "topic": string } ] }.
In "latex", provide clean KaTeX-compatible LaTeX WITHOUT surrounding $$ or $ delimiters.`;

  const batchSize = 4;
  const collected: ExtractedFormula[] = [];
  for (let i = 0; i < textChunks.length; i += batchSize) {
    const slice = textChunks.slice(i, i + batchSize);
    const chunkResults = await Promise.all(
      slice.map(async (chunk, offset) => {
        const chunkIdx = i + offset;
        const rawBlock =
          chunkIdx === 0 && rawExtractedFormulas.length > 0
            ? `RAW EXTRACTED FORMULAS (verify against notes):\n${JSON.stringify(rawExtractedFormulas.slice(0, 60), null, 2)}\n\n`
            : '';
        const resp = await generateJson<RawFormulaList>(
          formulaSystemPrompt,
          `${rawBlock}NOTES CONTEXT (Section ${chunkIdx + 1}/${textChunks.length}):\n${chunk}`
        );
        return (resp.formulas || []).map((f) => ({
          id: uuid(),
          name: f.name?.trim() || 'Formula',
          latex: (f.latex || '').replace(/^\$\$?|\$\$?$/g, '').trim(),
          variables: f.variables?.trim() || '',
          whenToUse: f.whenToUse?.trim() || '',
          topic: f.topic?.trim() || 'General',
        }));
      })
    );
    for (const list of chunkResults) {
      collected.push(...list);
    }
  }

  // Deduplicate by normalized LaTeX and verify grounding against full notes text
  const seen = new Set<string>();
  const unique: ExtractedFormula[] = [];
  for (const f of collected) {
    if (!f.latex || !isFormulaGroundedInText(f, allNotesText)) continue;
    const normKey = f.latex.replace(/\s+|\\text\{|\}/g, '').toLowerCase();
    if (seen.has(normKey)) continue;
    seen.add(normKey);
    unique.push(f);
  }
  return unique;
}

export async function generateFlashcardsWithOpenAI(params: {
  subject: SubjectWorkspace;
  topics: string[];
  count: number;
  focusMode: 'balanced' | 'formulas' | 'definitions' | 'exam_traps';
}): Promise<Flashcard[]> {
  const budget = await getContextBudget(55000);
  const notesText = filterNotesForTopics(params.subject, params.topics, Math.min(budget, 120000));
  const syllabusText = collectMaterialText(params.subject, 'syllabus', 15000);

  if (!notesText && !syllabusText) {
    throw new Error('Upload notes or a syllabus before generating flashcards.');
  }

  type RawFlashcardsResp = {
    flashcards?: Array<{
      topic?: string;
      front?: string;
      question?: string;
      back?: string;
      answer?: string;
      explanation?: string;
      hint?: string;
      difficulty?: 'easy' | 'medium' | 'hard';
    }>;
  };

  const mapValid = (raw: RawFlashcardsResp): Flashcard[] =>
    (raw.flashcards || [])
      .map((fc) => {
        const front = (fc.front || fc.question || '').trim();
        const back = (fc.back || fc.answer || fc.explanation || '').trim();
        const difficulty: Flashcard['difficulty'] =
          fc.difficulty === 'easy' || fc.difficulty === 'hard' ? fc.difficulty : 'medium';
        return {
          id: uuid(),
          topic: fc.topic?.trim() || params.topics[0] || 'General',
          front,
          back,
          hint: fc.hint?.trim() || '',
          difficulty,
          confidence: 'new' as const,
          reviewCount: 0,
        };
      })
      .filter((c) => Boolean(c.front && c.back));

  const minAcceptable = Math.min(params.count, Math.max(2, Math.floor(params.count * 0.5)));
  const result = await generateJson<RawFlashcardsResp>(
    `You are an active-recall flashcard designer.
Generate EXACTLY ${params.count} distinct high-yield flashcards grounded strictly in the provided notes using clean markdown and KaTeX math ($...$ inline, $$...$$ block).
Focus mode: ${params.focusMode}.
CRITICAL: Generate all ${params.count} cards (do not stop after 1 card), and give EVERY single flashcard BOTH a non-empty "front" question AND a non-empty, thorough "back" answer.
Return JSON: { "flashcards": [ { "topic": string, "front": string, "back": string, "hint": string, "difficulty": "easy"|"medium"|"hard" } ] }.`,
    `TARGET TOPICS: ${params.topics.length ? params.topics.join(', ') : 'All covered topics'}\n\nSYLLABUS:\n${syllabusText}\n\nNOTES:\n${notesText}`,
    (parsed) => {
      const valid = mapValid(parsed);
      if (valid.length === 0) {
        throw new Error('The AI returned flashcards without answers.');
      }
      if (valid.length < minAcceptable) {
        throw new Error(`The AI returned too few flashcards (${valid.length}/${params.count}).`);
      }
    }
  );

  return mapValid(result);
}

export async function generateCustomTestWithOpenAI(params: {
  subject: SubjectWorkspace;
  title: string;
  topics: string[];
  questionTypes: TestQuestionType[];
  questionCount: number;
  difficulty: 'easy' | 'medium' | 'hard' | 'exam_level';
  durationMinutes: number;
}): Promise<CustomTest> {
  const notesText = filterNotesForTopics(params.subject, params.topics, 50000);
  const pastPapersText = collectMaterialText(params.subject, 'past_paper', 20000);
  const syllabusText = collectMaterialText(params.subject, 'syllabus', 10000);

  if (!notesText && !pastPapersText && !syllabusText) {
    throw new Error('Upload notes, syllabus, or past papers before generating a custom test.');
  }

  const result = await generateJson<{
    questions?: Array<{
      type?: TestQuestionType;
      topic?: string;
      marks?: number;
      question?: string;
      options?: string[];
      correctAnswer?: string;
      rubricOrExplanation?: string;
    }>;
  }>(
    `You are an exam-paper author creating a customized practice test.
Generate exactly ${params.questionCount} questions across these types: ${params.questionTypes.join(', ')}.
Difficulty: ${params.difficulty}.
Use clean markdown and KaTeX math ($...$ / $$...$$).
For "mcq" questions, include 4 clear options in "options" and put the exact matching option text in "correctAnswer".
Return JSON: { "questions": [ { "type": "mcq"|"short_answer"|"numerical"|"long_answer", "topic": string, "marks": number, "question": string, "options": string[] (only for mcq), "correctAnswer": string, "rubricOrExplanation": string } ] }.`,
    `TOPICS: ${params.topics.length ? params.topics.join(', ') : 'All subject topics'}\n\nSYLLABUS:\n${syllabusText}\n\nNOTES:\n${notesText}\n\nPAST PAPER STYLE REFERENCE:\n${pastPapersText}`
  );

  return {
    id: uuid(),
    title: params.title.trim() || `Custom Test (${params.difficulty})`,
    createdAt: new Date().toISOString(),
    topics: params.topics,
    difficulty: params.difficulty,
    durationMinutes: params.durationMinutes,
    questions: (result.questions || []).map((q) => ({
      id: uuid(),
      type: q.type || 'short_answer',
      topic: q.topic?.trim() || params.topics[0] || 'General',
      marks: Number(q.marks || (q.type === 'mcq' ? 1 : q.type === 'long_answer' ? 5 : 2)),
      question: q.question?.trim() || '',
      options: q.type === 'mcq' && Array.isArray(q.options) ? q.options : undefined,
      correctAnswer: q.correctAnswer?.trim() || '',
      rubricOrExplanation: q.rubricOrExplanation?.trim() || '',
    })),
  };
}

export async function gradeCustomTestWithOpenAI(params: {
  test: CustomTest;
  answers: Record<string, string>;
}): Promise<NonNullable<CustomTest['lastAttempt']>> {
  const payload = params.test.questions.map((q) => ({
    questionId: q.id,
    type: q.type,
    marks: q.marks,
    question: q.question,
    correctAnswer: q.correctAnswer,
    rubricOrExplanation: q.rubricOrExplanation,
    studentAnswer: params.answers[q.id] || '',
  }));

  const result = await generateJson<{
    results?: Array<{
      questionId?: string;
      score?: number;
      maxScore?: number;
      isCorrect?: boolean;
      feedback?: string;
    }>;
    overallFeedback?: string;
  }>(
    `You are a fair, encouraging exam grader.
Grade each student answer against the correct answer & rubric. Give partial credit where deserved on short/numerical/long answers.
Return JSON: { "results": [ { "questionId": string, "score": number, "maxScore": number, "isCorrect": boolean, "feedback": string } ], "overallFeedback": string }.`,
    JSON.stringify(payload, null, 2)
  );

  const mappedResults = params.test.questions.map((q) => {
    const found = result.results?.find((r) => r.questionId === q.id);
    const maxScore = q.marks;
    const score = Math.max(0, Math.min(maxScore, Number(found?.score ?? 0)));
    return {
      questionId: q.id,
      score,
      maxScore,
      isCorrect: Boolean(found?.isCorrect ?? score >= maxScore * 0.75),
      feedback: found?.feedback?.trim() || q.rubricOrExplanation,
    };
  });

  const totalScore = mappedResults.reduce((sum, r) => sum + r.score, 0);
  const maxTotalScore = mappedResults.reduce((sum, r) => sum + r.maxScore, 0);

  return {
    submittedAt: new Date().toISOString(),
    answers: params.answers,
    results: mappedResults,
    totalScore,
    maxTotalScore,
    overallFeedback: result.overallFeedback?.trim() || 'Test graded.',
  };
}

export async function analyzePastPapersWithOpenAI(subject: SubjectWorkspace): Promise<PastPaperAnalysis> {
  const papers = subject.materials.filter((m) => m.category === 'past_paper');
  if (papers.length === 0) {
    throw new Error('Upload at least one past year paper first.');
  }

  const papersPayload = papers.map((p) => ({
    fileName: p.fileName,
    examMetadata: p.extractedStructure?.examMetadata,
    extractedText: p.extractedText.slice(0, 18000),
  }));
  const syllabusSummary = subject.syllabusTopics.map((t) => `${t.unit}: ${t.title} (${t.coverageStatus})`).join('\n');

  const result = await generateJson<{
    overview?: string;
    topicWeightage?: PastPaperAnalysis['topicWeightage'];
    questionTypeDistribution?: PastPaperAnalysis['questionTypeDistribution'];
    recurringPatterns?: string[];
    predictedQuestions?: Array<{
      probability?: 'High' | 'Medium';
      topic?: string;
      questionType?: string;
      expectedMarks?: string;
      predictedQuestion?: string;
      rationale?: string;
      keyPointsToInclude?: string[];
    }>;
  }>(
    `You are an exam pattern analyst.
Analyze the uploaded past year papers and syllabus to identify topic weightage, question formats, recurring patterns, and predict likely upcoming exam questions.
Use clean markdown and KaTeX math ($...$) where relevant.
Return JSON:
{
  "overview": string,
  "topicWeightage": [ { "topic": string, "frequencyCount": number, "estimatedMarksShare": string, "trend": "rising"|"steady"|"occasional", "notes": string } ],
  "questionTypeDistribution": [ { "type": string, "percentage": number, "patternNotes": string } ],
  "recurringPatterns": [ string ],
  "predictedQuestions": [ { "probability": "High"|"Medium", "topic": string, "questionType": string, "expectedMarks": string, "predictedQuestion": string, "rationale": string, "keyPointsToInclude": [string] } ]
}`,
    `SYLLABUS TOPICS:\n${syllabusSummary || '(Not yet analyzed)'}\n\nPAST PAPERS (${papers.length}):\n${JSON.stringify(papersPayload, null, 2)}`
  );

  return {
    analyzedAt: new Date().toISOString(),
    papersCount: papers.length,
    overview: result.overview?.trim() || 'Analysis complete.',
    topicWeightage: Array.isArray(result.topicWeightage) ? result.topicWeightage : [],
    questionTypeDistribution: Array.isArray(result.questionTypeDistribution) ? result.questionTypeDistribution : [],
    recurringPatterns: Array.isArray(result.recurringPatterns) ? result.recurringPatterns : [],
    predictedQuestions: (result.predictedQuestions || []).map((pq) => ({
      id: uuid(),
      probability: pq.probability === 'High' ? 'High' : 'Medium',
      topic: pq.topic?.trim() || 'General',
      questionType: pq.questionType?.trim() || 'Short/Long Answer',
      expectedMarks: pq.expectedMarks?.trim() || '5',
      predictedQuestion: pq.predictedQuestion?.trim() || '',
      rationale: pq.rationale?.trim() || '',
      keyPointsToInclude: Array.isArray(pq.keyPointsToInclude) ? pq.keyPointsToInclude : [],
    })),
  };
}

export async function runStepByStepTutorWithOpenAI(params: {
  subject: SubjectWorkspace;
  topicId: string;
  topicTitle: string;
  existingSession?: TutorSession;
  userMessage?: string;
  action?: 'start' | 'next_step' | 'message';
}): Promise<TutorSession> {
  const topicNotes = filterNotesForTopics(params.subject, [params.topicTitle], 35000);
  const relatedFormulas = params.subject.formulas
    .filter((f) => f.topic.toLowerCase().includes(params.topicTitle.toLowerCase()))
    .map((f) => `- ${f.name}: $$${f.latex}$$ (${f.variables})`)
    .join('\n');

  const session: TutorSession = params.existingSession
    ? { ...params.existingSession, messages: [...params.existingSession.messages] }
    : {
        topicId: params.topicId,
        topicTitle: params.topicTitle,
        currentStep: 1,
        totalSteps: 5,
        rollingSummary: '',
        messages: [],
      };

  // Rolling context compaction so the tutor never hits context-window bloat!
  if (session.messages.length > 8) {
    const older = session.messages.slice(0, session.messages.length - 4);
    const recent = session.messages.slice(session.messages.length - 4);
    const compacted = await generateChat(
      'Condense the prior tutoring turns into a tight factual summary of concepts covered, student understanding, and misconceptions.',
      [
        {
          role: 'user',
          content: `Existing summary:\n${session.rollingSummary}\n\nTurns to fold in:\n${older
            .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
            .join('\n\n')}`,
        },
      ]
    );
    session.rollingSummary = compacted || session.rollingSummary;
    session.messages = recent;
  }

  let effectiveUserPrompt = params.userMessage?.trim() || '';
  if (params.action === 'start' && session.messages.length === 0) {
    effectiveUserPrompt = `Start teaching "${params.topicTitle}" step by step. Lay out a clear 5-step roadmap first, then teach Step 1 thoroughly with an intuitive explanation, any relevant formula, and end with 1 quick check-in question before we move to Step 2.`;
  } else if (params.action === 'next_step') {
    session.currentStep = Math.min(session.totalSteps, session.currentStep + 1);
    effectiveUserPrompt = `I'm ready to move to Step ${session.currentStep} of ${session.totalSteps} for "${params.topicTitle}". Teach this step clearly and end with a quick check-in question.`;
  }

  const userMsg: TutorMessage = {
    id: uuid(),
    role: 'user',
    content: effectiveUserPrompt,
    createdAt: new Date().toISOString(),
  };
  session.messages.push(userMsg);

  const systemPrompt = `You are a patient, crystal-clear step-by-step tutor teaching the topic: "${params.topicTitle}".
Guidelines:
- Break learning into ${session.totalSteps} logical steps (currently on Step ${session.currentStep}/${session.totalSteps}).
- Ground explanations in the student's uploaded notes and formulas below.
- Use clear intuition, worked examples, and KaTeX math ($...$ inline, $$...$$ display).
- Keep each response focused on ONE step or answering the student's specific doubt, ending with a brief check-in question or prompt to advance.
${session.rollingSummary ? `\nPRIOR SESSION SUMMARY:\n${session.rollingSummary}` : ''}
${relatedFormulas ? `\nRELEVANT FORMULAS:\n${relatedFormulas}` : ''}
\nUPLOADED NOTES FOR CONTEXT:\n${topicNotes || '(No specific notes uploaded for this topic yet—teach from core principles and flag anything missing from notes.)'}`;

  const replyText = await generateChat(
    systemPrompt,
    session.messages.map((m) => ({ role: m.role, content: m.content }))
  );

  session.messages.push({
    id: uuid(),
    role: 'assistant',
    content: replyText,
    createdAt: new Date().toISOString(),
  });

  return session;
}

export async function testOpenAIConnection(): Promise<{
  ok: boolean;
  provider: string;
  model: string;
  message: string;
}> {
  const { result: text, provider, model, switchedFrom } = await runWithGenerationFailover<string>({
    timeoutMs: 30_000,
    runGemini: async (ai, m) => {
      const res = await ai.models.generateContent({
        model: m,
        contents: 'Reply with exactly: OK',
      });
      return res.text?.trim() || 'Connected';
    },
    runOpenAI: async (client, m) => {
      const res = await client.chat.completions.create({
        model: m,
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
        max_tokens: 10,
      });
      return res.choices[0]?.message?.content?.trim() || 'Connected';
    },
  });

  return {
    ok: Boolean(text),
    provider,
    model,
    message: switchedFrom ? `${text} (auto-switched from ${switchedFrom})` : text,
  };
}


function expandSubtopics(rawList: string[]): string[] {
  const expanded: string[] = [];
  for (const item of rawList) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    // If a syllabus line packs many subtopics after a colon (e.g. "Topic: A, B, C, D"), split cleanly
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx > 0 && colonIdx < 50) {
      const prefix = trimmed.slice(0, colonIdx).trim();
      const rest = trimmed.slice(colonIdx + 1).trim();
      const parts = rest.split(/[,;]+/).map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 3) {
        for (const p of parts) {
          expanded.push(`${prefix}: ${p}`);
        }
        continue;
      }
    }
    if (trimmed.includes(';') && trimmed.split(';').length >= 2) {
      for (const p of trimmed.split(';').map((x) => x.trim()).filter(Boolean)) {
        expanded.push(p);
      }
      continue;
    }
    expanded.push(trimmed);
  }
  return Array.from(new Set(expanded));
}

export async function generateTopicNotesWithAI(params: {
  subject: SubjectWorkspace;
  topicId: string;
  topicTitle: string;
  unit?: string;
  subtopics?: string[];
}): Promise<TopicStudyNotes> {
  const syllabusTopic = params.subject.syllabusTopics.find(
    (t) => t.id === params.topicId || t.title.toLowerCase() === params.topicTitle.toLowerCase()
  );
  const rawSubtopics =
    params.subtopics && params.subtopics.length > 0
      ? params.subtopics
      : syllabusTopic?.subtopics || [];
  const subtopicsList = expandSubtopics(rawSubtopics);
  const unit = params.unit || syllabusTopic?.unit || 'Core Unit';

  const notesBudget = await getContextBudget(36000);
  const batchBudget = Math.min(notesBudget, 85000);
  const syllabusText = collectMaterialText(params.subject, 'syllabus', 12000);

  const visualNotes = params.subject.materials
    .flatMap((m) =>
      (m.extractedStructure?.visualDescriptions || []).map((v) => `[${m.fileName}] ${v}`)
    )
    .slice(0, 20)
    .join('\n');

  type RawNotesResponse = {
    overview?: string;
    subtopicNotes?: Array<{
      title?: string;
      bigIdea?: string;
      explanation?: string;
      formulas?: Array<{
        name?: string;
        latex?: string;
        variables?: string;
        whenToUse?: string;
      }>;
      figure?: StudyFigure;
      workedExample?: string;
      examTips?: string[];
      addOns?: string[];
    }>;
    keyTakeaways?: string[];
  };

  // Batch into small groups of 2 subtopics so EVERY subtopic gets deep, comprehensive, layman-friendly coverage
  const subtopicBatches: string[][] = [];
  if (subtopicsList.length <= 2) {
    subtopicBatches.push(subtopicsList);
  } else {
    for (let i = 0; i < subtopicsList.length; i += 2) {
      subtopicBatches.push(subtopicsList.slice(i, i + 2));
    }
  }

  const batchResults: RawNotesResponse[] = new Array(subtopicBatches.length);
  const concurrencyLimit = 3;
  let nextBatchIdx = 0;

  async function processBatchWorker() {
    while (true) {
      const batchIdx = nextBatchIdx++;
      if (batchIdx >= subtopicBatches.length) return;
      const batchSubs = subtopicBatches[batchIdx];
      const searchTerms = batchSubs.length > 0 ? [params.topicTitle, ...batchSubs] : [params.topicTitle];
      const topicNotesText = filterNotesForTopics(params.subject, searchTerms, batchBudget);

      const relatedFormulas = params.subject.formulas
        .filter((f) => {
          const hay = `${f.topic} ${f.name}`.toLowerCase();
          const topicMatch =
            hay.includes(params.topicTitle.toLowerCase()) ||
            batchSubs.some((s) => hay.includes(s.toLowerCase()));
          return topicMatch && isFormulaGroundedInText(f, topicNotesText);
        })
        .map((f) => `- ${f.name}: $$${f.latex}$$ | Variables: ${f.variables} | Use: ${f.whenToUse}`)
        .join('\n');

      const resp = await generateJson<RawNotesResponse>(
        `You are an extraordinary teacher who turns dense academic notes into comprehensive, crystal-clear, layman-friendly study notes.
Your twin goals:
1. LEAVE NOTHING OUT from UPLOADED NOTES (cover every definition, concept, rule, assumption, step, interpretation, advantage, limitation, comparison, and real-world/case example present for each assigned subtopic).
2. EXPLAIN EVERYTHING IN PLAIN, EVERYDAY LAYMAN LANGUAGE — as if explaining to a smart friend for the first time, NOT copying dry textbook jargon.

Teaching, Clarity & Grounding Rules:
1. **Comprehensive Depth (No Skimming!):**
   - Create a dedicated "subtopicNotes" entry for EVERY assigned subtopic. If ASSIGNED SUBTOPICS is empty or broad, split the uploaded material into 3-6 complete, well-structured subtopics covering every section in UPLOADED NOTES.
   - Include ALL details from UPLOADED NOTES: key definitions, why it matters, how it works step-by-step, assumptions/conditions, how to read/interpret values or outputs, pros/cons, and any examples/case studies.
2. **Layman Language Rule (Super Easy to Understand):**
   - In "bigIdea", open with a super clear 1-2 sentence plain-English intuition or real-life analogy ("In simple words..." / "Think of this like...").
   - In "explanation", write in warm, straightforward, conversational English. Whenever you mention a technical term from the notes, **immediately explain what it actually means in simple everyday words** (e.g., *"multicollinearity (simply when two predictor variables tell the same story and confuse the model)"*).
   - Break explanations up cleanly with short paragraphs, **bold key takeaways**, subheadings (\`#### ...\`), and bullet/numbered lists so it's easy to scan and never a wall of dense prose.
3. **STRICT FORMULA RULE (CRITICAL):**
   - ONLY include a formula in "formulas[]" if that full algebraic/statistical equation EXPLICITLY appears in readable form in UPLOADED NOTES for that subtopic.
   - If UPLOADED NOTES only name a concept/metric (e.g., "Cox & Snell R-square", "Nagelkerke", "Durbin-Watson", "Hosmer-Lemeshow", "Bonferroni"), or only give a numerical sample value (e.g. "R^2 = 0.32", "d = 1.22"), or show garbled PDF characters, return "formulas": [].
   - NEVER reconstruct formulas from memory, and NEVER put descriptive prose (e.g. "IS and LM intersect at (Y*, r*)") inside "formulas[]".
4. **Add-ons Separation:** If a helpful outside analogy/background point or missing subtopic isn't mentioned in UPLOADED NOTES, keep outside facts cleanly inside "addOns": [...].
5. **Formatting:** Use clean markdown + KaTeX math ($...$ inline, $$...$$ block on its own line with blank lines around it). Never cram multiple block equations onto one line.
6. **Worked Examples & Exam Tips:**
   - In "workedExample", walk through any numerical/case/code example from UPLOADED NOTES step by step in plain words explaining *what each number tells us*. (Omit only if no example exists.)
   - In "examTips", give practical, plain-English tips on how to interpret numbers, spot traps, and answer exam questions accurately.
7. Include a "figure" object when a visual helps:
   - kind: "flow" | "hierarchy" | "cycle" | "axes" | "comparison"
   - nodes: 2 to 5 concise labeled nodes ({ "id": "n1", "label": "Short title", "sublabel": "Brief note", "highlight": true/false })
   - edges: optional connections ([{ "from": "n1", "to": "n2", "label": "step" }])
   - axes (only if kind="axes"): { "xLabel": string, "yLabel": string, "curveHint": "rising"|"falling"|"bell"|"wave"|"u_shape", "points": [{ "x": 0-100, "y": 0-100, "label": string }] }
8. Return ONLY valid JSON:
{
  ${batchIdx === 0 ? '"overview": "2-3 plain-English sentences explaining what this whole topic is about and why it matters.",' : ''}
  "subtopicNotes": [
    {
      "title": "Subtopic title",
      "bigIdea": "1-2 simple layman sentences capturing the core idea / real-world intuition.",
      "explanation": "Thorough, easy-to-read breakdown in layman language with subheadings and bullets covering every detail in the uploaded notes.",
      "formulas": [ { "name": string, "latex": string, "variables": string, "whenToUse": string } ],
      "figure": { "title": string, "caption": string, "kind": "flow"|"hierarchy"|"cycle"|"axes"|"comparison", "nodes": [...], "edges": [...], "axes": {...} },
      "workedExample": "Plain-English step-by-step walkthrough of the example from the notes (omit if none).",
      "examTips": ["Practical plain-English exam tip or interpretation rule from the notes"],
      "addOns": ["Any helpful point NOT mentioned in uploaded notes (or empty [])"]
    }
  ]${batchIdx === 0 ? ',\n  "keyTakeaways": ["Plain-English revision bullet 1", "Plain-English revision bullet 2"]' : ''}
}`,
        `SUBJECT: ${params.subject.name}
UNIT: ${unit}
TOPIC: ${params.topicTitle}
ASSIGNED SUBTOPICS FOR THIS BATCH (${batchIdx + 1}/${subtopicBatches.length}): ${
          batchSubs.length ? batchSubs.join(' | ') : '(Break the uploaded notes for this topic into 3-6 thorough, complete subtopics)'
        }

${syllabusText ? `SYLLABUS CONTEXT:\n${syllabusText}\n` : ''}
${relatedFormulas ? `EXTRACTED FORMULAS FROM NOTES:\n${relatedFormulas}\n` : ''}
${visualNotes ? `DIAGRAMS / VISUALS FOUND IN UPLOADED FILES:\n${visualNotes}\n` : ''}
UPLOADED NOTES:\n${topicNotesText || '(No notes uploaded for this topic yet — clearly put outside explanations in addOns.)'}`
      );
      if (Array.isArray(resp.subtopicNotes)) {
        for (const sn of resp.subtopicNotes) {
          if (Array.isArray(sn.formulas)) {
            sn.formulas = sn.formulas.filter((f) =>
              isFormulaGroundedInText(
                { name: f.name, latex: (f.latex || '').replace(/^\$\$?|\$\$?$/g, '').trim() },
                topicNotesText
              )
            );
          }
        }
      }
      batchResults[batchIdx] = resp;
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrencyLimit, subtopicBatches.length) }, () =>
      processBatchWorker()
    )
  );

  const combinedRawSubs = batchResults.flatMap((r) => r.subtopicNotes || []);
  const subtopicNotes: SubtopicNote[] = combinedRawSubs.map((sn) => ({
    id: uuid(),
    title: sn.title?.trim() || 'Subtopic',
    bigIdea: sn.bigIdea?.trim() || '',
    explanation: sn.explanation?.trim() || '',
    formulas: Array.isArray(sn.formulas)
      ? sn.formulas
          .map((f) => ({
            name: f.name?.trim() || 'Formula',
            latex: (f.latex || '').replace(/^\$\$?|\$\$?$/g, '').trim(),
            variables: f.variables?.trim() || '',
            whenToUse: f.whenToUse?.trim() || '',
          }))
          .filter((f) => Boolean(f.latex))
      : [],
    figure:
      sn.figure && Array.isArray(sn.figure.nodes) && sn.figure.nodes.length > 0
        ? sn.figure
        : undefined,
    workedExample: sn.workedExample?.trim() || undefined,
    examTips: Array.isArray(sn.examTips) ? sn.examTips : [],
    addOns: Array.isArray(sn.addOns) ? sn.addOns.filter((a) => Boolean(a?.trim())) : [],
    followUps: [],
  }));

  return {
    topicId: params.topicId,
    topicTitle: params.topicTitle,
    unit,
    generatedAt: new Date().toISOString(),
    overview: batchResults[0]?.overview?.trim() || '',
    subtopicNotes,
    keyTakeaways: Array.isArray(batchResults[0]?.keyTakeaways) ? batchResults[0]!.keyTakeaways! : [],
    generalFollowUps: [],
  };
}

export async function askNotesFollowUpWithAI(params: {
  subject: SubjectWorkspace;
  notes: TopicStudyNotes;
  subtopicId?: string;
  quotedSnippet?: string;
  question: string;
}): Promise<NotesFollowUp> {
  const subtopic = params.subtopicId
    ? params.notes.subtopicNotes.find((s) => s.id === params.subtopicId)
    : undefined;

  const topicNotesText = filterNotesForTopics(
    params.subject,
    [params.notes.topicTitle, ...(subtopic ? [subtopic.title] : [])],
    25000
  );

  const priorFollowUps = subtopic ? subtopic.followUps : params.notes.generalFollowUps;
  const noteContext = subtopic
    ? `SUBTOPIC: ${subtopic.title}\nBIG IDEA: ${subtopic.bigIdea}\nEXPLANATION:\n${subtopic.explanation}\nFORMULAS: ${JSON.stringify(
        subtopic.formulas
      )}\nWORKED EXAMPLE: ${subtopic.workedExample || 'None'}`
    : `TOPIC OVERVIEW: ${params.notes.overview}\nSUBTOPICS COVERED: ${params.notes.subtopicNotes
        .map((s) => s.title)
        .join(', ')}`;

  const systemPrompt = `You are a helpful study-notes assistant answering a specific follow-up question on the student's study notes.
Keep your answer clear, direct, intuitive, and focused specifically on what the student asked—using KaTeX math ($...$ / $$...$$) where helpful.

STUDY NOTES CONTEXT (${params.notes.topicTitle}):
${noteContext}

${params.quotedSnippet ? `STUDENT HIGHLIGHTED / REFERENCED:\n"${params.quotedSnippet}"\n` : ''}
${
  priorFollowUps.length > 0
    ? `PRIOR FOLLOW-UP Q&AS IN THIS SECTION:\n${priorFollowUps
        .slice(-4)
        .map((f) => `Q: ${f.question}\nA: ${f.answer}`)
        .join('\n\n')}\n`
    : ''
}
UPLOADED SOURCE NOTES:\n${topicNotesText || '(No additional raw notes)'}`;

  const answer = await generateChat(systemPrompt, [
    { role: 'user', content: params.question.trim() },
  ]);

  return {
    id: uuid(),
    question: params.question.trim(),
    ...(params.quotedSnippet?.trim() ? { quotedSnippet: params.quotedSnippet.trim() } : {}),
    answer,
    createdAt: new Date().toISOString(),
  };
}
