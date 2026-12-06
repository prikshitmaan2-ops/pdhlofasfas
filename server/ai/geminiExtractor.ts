import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { MaterialCategory, UploadedMaterial } from '../../shared/types.js';
import { getGeminiApiKeys, getSettings } from '../storage.js';
import { parseAiJson, runGeminiWithFallback } from './modelFallback.js';
import { generateJson } from './openaiProcessor.js';

export interface ExtractionOutput {
  extractedText: string;
  extractedStructure: NonNullable<UploadedMaterial['extractedStructure']>;
}

const PDF_PAGES_PER_CHUNK = 6;
const PDF_CHUNK_CONCURRENCY = 3;
const DIGITAL_PAGE_GROUP_SIZE = 10;

function parseJsonSafely<T>(rawText: string): T | null {
  try {
    return parseAiJson<T>(rawText);
  } catch {
    return null;
  }
}

function buildExtractionPrompt(category: MaterialCategory, fileName: string): string {
  const baseInstructions = `You are a precision academic document & visual extraction engine.
Your ONLY job is to accurately extract all text, mathematical notation (formatted in clean LaTeX using $...$ for inline and $$...$$ for display equations), tables, diagrams, and structural metadata from the provided ${category.replace('_', ' ')} ("${fileName}").
Do NOT summarize or skip sections — transcribe the full content faithfully.
Return ONLY valid JSON matching this schema:
{
  "extractedText": "Full faithful transcription of the document in clean markdown with LaTeX math preserved.",
  "summary": "2-4 sentence summary of what this file contains.",
  "detectedTopics": ["Topic 1", "Topic 2"],
  "formulas": [
    {
      "name": "Formula name",
      "latex": "LaTeX equation without surrounding $$",
      "variables": "Brief variable definitions",
      "whenToUse": "When/where this formula applies",
      "topic": "Related topic name"
    }
  ],
  "visualDescriptions": ["Description of any diagram, graph, flowchart, circuit, or handwritten figure present"]${
    category === 'past_paper'
      ? `,
  "examMetadata": {
    "yearOrTerm": "e.g. 2024 End-Sem or Unknown",
    "totalMarks": "e.g. 100 or Unknown",
    "sections": ["Section A", "Section B"],
    "questions": [
      {
        "number": "1a",
        "text": "Full transcribed question text with LaTeX math",
        "marks": "e.g. 5",
        "topicGuess": "Most likely syllabus topic",
        "questionType": "mcq | short_answer | numerical | long_answer | derivation"
      }
    ]
  }`
      : ''
  }
}`;

  if (category === 'syllabus') {
    return `${baseInstructions}\nFocus especially on preserving every unit, module, chapter, subtopic, and learning objective verbatim in extractedText and listing all units/topics in detectedTopics.`;
  }
  if (category === 'past_paper') {
    return `${baseInstructions}\nFocus especially on transcribing EVERY question, sub-question, mark allocation, and section accurately into examMetadata.questions as well as extractedText.`;
  }
  return `${baseInstructions}
Focus especially on transcribing handwritten/typed notes faithfully, and describing any visual diagrams/sketches in visualDescriptions[].
STRICT FORMULA RULE: ONLY include an entry in "formulas[]" if the complete algebraic/mathematical equation EXPLICITLY appears in readable form in the document. If the document only names a concept/metric (e.g. "Cox & Snell R-square", "Durbin-Watson", "Hosmer-Lemeshow", "Bonferroni") or only gives a plugged-in sample number (e.g. "R^2 = 0.32", "d = 1.22") or has corrupted unreadable symbols, DO NOT reconstruct or invent the formula from memory.`;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function runWorker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

async function extractMetadataWithGemini(params: {
  apiKeys: string[];
  primaryModel: string;
  category: MaterialCategory;
  fileName: string;
  totalPages: number;
  fullText: string;
}): Promise<NonNullable<UploadedMaterial['extractedStructure']>> {
  const sliceForMeta =
    params.fullText.length <= 75000
      ? params.fullText
      : `${params.fullText.slice(0, 35000)}\n\n[...middle omitted for metadata index...]\n\n${params.fullText.slice(-35000)}`;

  const metaPrompt = `Analyze this extracted ${params.category.replace('_', ' ')} ("${params.fileName}", ${params.totalPages} pages) and return ONLY valid JSON:
{
  "summary": "3-4 sentence overview of the full document.",
  "detectedTopics": ["Every major chapter/unit/topic covered"],
  "formulas": [
    {
      "name": "Formula name (ONLY if the full mathematical equation explicitly appears in EXTRACTED CONTENT)",
      "latex": "LaTeX without $$",
      "variables": "Variable meanings",
      "whenToUse": "When to use",
      "topic": "Topic name"
    }
  ],
  "visualDescriptions": ["Key figures/diagrams noted in the text"]${
    params.category === 'past_paper'
      ? `,
  "examMetadata": {
    "yearOrTerm": "e.g. 2024 or Unknown",
    "totalMarks": "e.g. 100 or Unknown",
    "sections": ["Section A"],
    "questions": [ { "number": "1", "text": string, "marks": string, "topicGuess": string, "questionType": string } ]
  }`
      : ''
  }
}

STRICT FORMULA RULE: Include a formula ONLY if its full equation actually appears in readable form in EXTRACTED CONTENT. NEVER supply or reconstruct formulas from memory when EXTRACTED CONTENT only mentions a metric/concept name (such as Cox & Snell R-square, Durbin-Watson, Hosmer-Lemeshow, etc.) or only states a sample value (like R^2 = 0.32).

EXTRACTED CONTENT:\n${sliceForMeta}`;

  const fallback: NonNullable<UploadedMaterial['extractedStructure']> = {
    summary: `Extracted all ${params.totalPages} pages from ${params.fileName}.`,
    detectedTopics: [],
    formulas: [],
    visualDescriptions: [],
  };

  try {
    let parsedMeta: NonNullable<UploadedMaterial['extractedStructure']> | null = null;
    if (params.apiKeys.length > 0) {
      try {
        const { result: metaRes } = await runGeminiWithFallback({
          apiKey: params.apiKeys,
          primaryModel: params.primaryModel,
          role: 'extraction',
          timeoutMs: 60_000,
          run: (client, model) =>
            client.models.generateContent({
              model,
              contents: metaPrompt,
              config: {
                responseMimeType: 'application/json',
                temperature: 0.1,
                maxOutputTokens: 8192,
              },
            }),
        });
        parsedMeta = parseJsonSafely<NonNullable<UploadedMaterial['extractedStructure']>>(
          metaRes.text || '{}'
        );
      } catch {
        // Fallback to any configured generation backend provider (Groq/OpenRouter/OpenAI)
        parsedMeta = await generateJson<NonNullable<UploadedMaterial['extractedStructure']>>(
          'You extract structured metadata as strict JSON.',
          metaPrompt
        );
      }
    } else {
      parsedMeta = await generateJson<NonNullable<UploadedMaterial['extractedStructure']>>(
        'You extract structured metadata as strict JSON.',
        metaPrompt
      );
    }
    if (!parsedMeta) return fallback;
    return {
      summary:
        parsedMeta.summary || `Extracted all ${params.totalPages} pages from ${params.fileName}.`,
      detectedTopics: Array.isArray(parsedMeta.detectedTopics) ? parsedMeta.detectedTopics : [],
      formulas: Array.isArray(parsedMeta.formulas) ? parsedMeta.formulas : [],
      visualDescriptions: Array.isArray(parsedMeta.visualDescriptions)
        ? parsedMeta.visualDescriptions
        : [],
      examMetadata: parsedMeta.examMetadata,
    };
  } catch {
    return fallback;
  }
}

async function extractDigitalPdfLocally(buffer: Buffer): Promise<{
  totalPages: number;
  pageTexts: string[];
  avgCharsPerPage: number;
  sparsePageNumbers: number[];
}> {
  const data = new Uint8Array(buffer);
  const doc = await pdfjsLib.getDocument({ data, verbosity: 0 }).promise;
  const pageTexts: string[] = [];
  let totalChars = 0;
  const sparsePageNumbers: number[] = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    let lastY: number | null = null;
    const lines: string[] = [];
    let currentLine = '';

    for (const item of tc.items) {
      if (!('str' in item)) continue;
      const str = item.str;
      const y = Array.isArray(item.transform) ? item.transform[5] : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = str;
      } else {
        currentLine += (currentLine && str && !currentLine.endsWith(' ') && !str.startsWith(' ') ? ' ' : '') + str;
      }
      if (y !== null) lastY = y;
    }
    if (currentLine.trim()) lines.push(currentLine.trim());

    const pageText = lines.join('\n').trim();
    pageTexts.push(pageText);
    totalChars += pageText.length;
    if (pageText.length < 60) {
      sparsePageNumbers.push(p);
    }
  }

  return {
    totalPages: doc.numPages,
    pageTexts,
    avgCharsPerPage: doc.numPages > 0 ? totalChars / doc.numPages : 0,
    sparsePageNumbers,
  };
}

async function extractLargePdfByChunks(params: {
  apiKeys: string[];
  primaryModel: string;
  category: MaterialCategory;
  fileName: string;
  pdfDoc: PDFDocument;
}): Promise<ExtractionOutput> {
  const totalPages = params.pdfDoc.getPageCount();
  const ranges: Array<{ start: number; end: number }> = [];
  for (let start = 0; start < totalPages; start += PDF_PAGES_PER_CHUNK) {
    ranges.push({ start, end: Math.min(totalPages, start + PDF_PAGES_PER_CHUNK) });
  }

  console.log(
    `[GeminiExtractor] OCR chunking scanned "${params.fileName}" (${totalPages} pages) into ${ranges.length} batches...`
  );

  const chunkTexts = await runWithConcurrency(ranges, PDF_CHUNK_CONCURRENCY, async (range) => {
    const chunkPdf = await PDFDocument.create();
    const indices = Array.from({ length: range.end - range.start }, (_, k) => range.start + k);
    const copied = await chunkPdf.copyPages(params.pdfDoc, indices);
    for (const page of copied) {
      chunkPdf.addPage(page);
    }
    const chunkBytes = await chunkPdf.save();
    const base64Chunk = Buffer.from(chunkBytes).toString('base64');

    const pageLabel = `Pages ${range.start + 1}-${range.end} of ${totalPages}`;
    const prompt = `Transcribe EVERY page of this PDF excerpt (${pageLabel} from "${params.fileName}") completely and faithfully into clean Markdown.
Rules:
- Transcribe ALL headings, definitions, body text, bullet lists, worked examples, and tables. Do NOT summarize or omit content.
- Format all math/equations in clean LaTeX ($...$ inline, $$...$$ block).
- For any diagrams, charts, or figures, include a concise "[Figure: ...]" description inline.
- Start directly with the transcribed content for ${pageLabel}.`;

    const { result: res } = await runGeminiWithFallback({
      apiKey: params.apiKeys,
      primaryModel: params.primaryModel,
      role: 'extraction',
      timeoutMs: 150_000,
      run: (client, model) =>
        client.models.generateContent({
          model,
          contents: [
            { inlineData: { mimeType: 'application/pdf', data: base64Chunk } },
            { text: prompt },
          ] as never,
          config: {
            temperature: 0.1,
            maxOutputTokens: 16384,
          },
        }),
    });

    const body = (res.text || '').trim();
    return `## ${pageLabel}\n\n${body}`;
  });

  const fullText = chunkTexts.join('\n\n---\n\n');
  const structure = await extractMetadataWithGemini({
    apiKeys: params.apiKeys,
    primaryModel: params.primaryModel,
    category: params.category,
    fileName: params.fileName,
    totalPages,
    fullText,
  });

  return {
    extractedText: fullText,
    extractedStructure: structure,
  };
}

export async function extractMaterialWithGemini(params: {
  category: MaterialCategory;
  fileName: string;
  mimeType: string;
  buffer?: Buffer;
  rawText?: string;
}): Promise<ExtractionOutput> {
  const settings = await getSettings();
  const geminiKeys = getGeminiApiKeys(settings);

  const isPdf =
    Boolean(params.buffer) &&
    (params.mimeType === 'application/pdf' || params.fileName.toLowerCase().endsWith('.pdf'));

  if (isPdf && params.buffer) {
    try {
      // Fast local text check first: digital PDFs extract in ~1-4s instead of 2-3 minutes of OCR!
      const local = await extractDigitalPdfLocally(params.buffer);

      if (local.totalPages > 6 && local.avgCharsPerPage >= 100) {
        console.log(
          `[GeminiExtractor] Digital PDF detected for "${params.fileName}" (${local.totalPages} pages, avg ${Math.round(local.avgCharsPerPage)} chars/page). Formatting locally + metadata pass...`
        );
        const sections: string[] = [];
        for (let i = 0; i < local.totalPages; i += DIGITAL_PAGE_GROUP_SIZE) {
          const end = Math.min(local.totalPages, i + DIGITAL_PAGE_GROUP_SIZE);
          const groupBody = local.pageTexts
            .slice(i, end)
            .map((t, offset) => `### Page ${i + offset + 1}\n${t}`)
            .join('\n\n');
          sections.push(`## Pages ${i + 1}-${end} of ${local.totalPages}\n\n${groupBody}`);
        }
        const fullText = sections.join('\n\n---\n\n');
        const structure = await extractMetadataWithGemini({
          apiKeys: geminiKeys,
          primaryModel: settings.geminiModel,
          category: params.category,
          fileName: params.fileName,
          totalPages: local.totalPages,
          fullText,
        });
        return { extractedText: fullText, extractedStructure: structure };
      }

      // Scanned / image-heavy multi-page PDF -> use Gemini Vision chunked OCR
      if (local.totalPages > 6) {
        if (geminiKeys.length === 0) {
          throw new Error(
            'Gemini API key is required for scanned PDF/image OCR. Add GEMINI_API_KEY in Settings or Environment Variables.'
          );
        }
        const pdfDoc = await PDFDocument.load(params.buffer, { ignoreEncryption: true });
        return await extractLargePdfByChunks({
          apiKeys: geminiKeys,
          primaryModel: settings.geminiModel,
          category: params.category,
          fileName: params.fileName,
          pdfDoc,
        });
      }
    } catch (err) {
      console.warn(`[GeminiExtractor] Fast PDF pipeline fallback for "${params.fileName}":`, err);
    }
  }

  const prompt = buildExtractionPrompt(params.category, params.fileName);

  const isTextLike =
    params.rawText !== undefined ||
    (Boolean(params.buffer) &&
      (params.mimeType.startsWith('text/') ||
        params.fileName.endsWith('.md') ||
        params.fileName.endsWith('.txt')));

  if (!params.buffer && params.rawText === undefined) {
    throw new Error('No file buffer or text provided for document extraction.');
  }

  let text = '';
  if (isTextLike) {
    const plain = params.rawText ?? params.buffer!.toString('utf-8');
    const textPrompt = `${prompt}\n\n--- SOURCE CONTENT ---\n${plain}`;
    if (geminiKeys.length > 0) {
      try {
        const { result: response } = await runGeminiWithFallback({
          apiKey: geminiKeys,
          primaryModel: settings.geminiModel,
          role: 'extraction',
          run: (client, model) =>
            client.models.generateContent({
              model,
              contents: [{ text: textPrompt }] as never,
              config: { responseMimeType: 'application/json', temperature: 0.1, maxOutputTokens: 16384 },
            }),
        });
        text = response.text ?? '';
      } catch {
        const parsedAlt = await generateJson<Record<string, unknown>>(
          'You extract structured document contents as strict JSON.',
          textPrompt
        );
        text = JSON.stringify(parsedAlt);
      }
    } else {
      const parsedAlt = await generateJson<Record<string, unknown>>(
        'You extract structured document contents as strict JSON.',
        textPrompt
      );
      text = JSON.stringify(parsedAlt);
    }
  } else {
    if (geminiKeys.length === 0) {
      throw new Error(
        'Gemini API key is missing. Add GEMINI_API_KEY in Settings or Environment Variables for PDF/image vision extraction.'
      );
    }
    const { result: response } = await runGeminiWithFallback({
      apiKey: geminiKeys,
      primaryModel: settings.geminiModel,
      role: 'extraction',
      run: async (client, model) => {
        const contents: Array<Record<string, unknown>> = [];
        if (params.buffer!.byteLength <= 15 * 1024 * 1024) {
          contents.push({
            inlineData: {
              mimeType: params.mimeType || 'application/octet-stream',
              data: params.buffer!.toString('base64'),
            },
          });
        } else {
          const blob = new Blob([new Uint8Array(params.buffer!)], {
            type: params.mimeType || 'application/pdf',
          });
          const uploaded = await client.files.upload({
            file: blob,
            config: { mimeType: params.mimeType || 'application/pdf', displayName: params.fileName },
          });
          contents.push({
            fileData: {
              fileUri: uploaded.uri,
              mimeType: uploaded.mimeType || params.mimeType || 'application/pdf',
            },
          });
        }
        contents.push({ text: prompt });
        return client.models.generateContent({
          model,
          contents: contents as never,
          config: {
            responseMimeType: 'application/json',
            temperature: 0.1,
            maxOutputTokens: 16384,
          },
        });
      },
    });
    text = response.text ?? '';
  }
  const parsed = parseJsonSafely<{
    extractedText?: string;
    summary?: string;
    detectedTopics?: string[];
    formulas?: Array<{
      name: string;
      latex: string;
      variables: string;
      whenToUse: string;
      topic: string;
    }>;
    visualDescriptions?: string[];
    examMetadata?: NonNullable<UploadedMaterial['extractedStructure']>['examMetadata'];
  }>(text);

  if (!parsed || !parsed.extractedText) {
    return {
      extractedText:
        params.rawText || text || 'Unable to parse structured output; raw extraction saved.',
      extractedStructure: {
        summary: 'Extracted raw content.',
        detectedTopics: [],
        formulas: [],
        visualDescriptions: [],
      },
    };
  }

  return {
    extractedText: parsed.extractedText,
    extractedStructure: {
      summary: parsed.summary || '',
      detectedTopics: Array.isArray(parsed.detectedTopics) ? parsed.detectedTopics : [],
      formulas: Array.isArray(parsed.formulas) ? parsed.formulas : [],
      visualDescriptions: Array.isArray(parsed.visualDescriptions)
        ? parsed.visualDescriptions
        : [],
      examMetadata: parsed.examMetadata,
    },
  };
}

export function detectMaterialCategory(params: {
  fileName: string;
  extractedText: string;
  requestedCategory: MaterialCategory;
}): { category: MaterialCategory; reason?: string } {
  const name = params.fileName.toLowerCase();
  const text = params.extractedText || '';
  const sample = text.slice(0, 25000).toLowerCase();
  const len = text.length;

  const hasSyllabusName = /\b(syllabus|curriculum|course[\s_-]*outline|scheme[\s_-]*of[\s_-]*studies)\b/.test(name);
  const hasPastPaperName =
    /\b(pyq|past[\s_-]*paper|question[\s_-]*paper|sample[\s_-]*paper|mid[\s_-]*sem|end[\s_-]*sem|exam[\s_-]*paper)\b/.test(
      name
    );
  const hasNotesName = /\b(notes|lesson|lecture|chapter|module|book|textbook|handout|slides)\b/.test(name);

  // Content signals
  const syllabusHeadingHits = (
    sample.match(/\b(unit\s*[ivx0-9]+|module\s*[ivx0-9]+|learning\s*outcomes?|course\s*objectives?|suggested\s*readings?|recommended\s*books?|contact\s*hours?|\(\d+\s*hours?\))\b/g) ||
    []
  ).length;
  const examQuestionHits = (
    sample.match(/\b(max\.?\s*marks|time\s*:\s*\d|attempt\s+any|all\s+questions\s+carry|\(\d+\s*marks?\)|\[\d+\s*marks?\]|section\s*[a-c]\b|q\.?\s*1\b|q\.?\s*2\b)\b/g) ||
    []
  ).length;

  // 1. Huge file (>35k chars) cannot realistically be a syllabus or a single question paper -> Notes
  if (len > 35000 && params.requestedCategory === 'syllabus' && !hasSyllabusName) {
    return {
      category: 'notes',
      reason: `"${params.fileName}" is a full textbook/notes document (${Math.round(len / 1000)}k chars), so it was automatically filed under Notes instead of Syllabus.`,
    };
  }

  // 2. Strong past paper match
  if ((hasPastPaperName || examQuestionHits >= 3) && len < 60000 && !hasNotesName) {
    if (params.requestedCategory !== 'past_paper') {
      return {
        category: 'past_paper',
        reason: `"${params.fileName}" looks like an exam question paper, so it was automatically filed under Past Paper.`,
      };
    }
    return { category: 'past_paper' };
  }

  // 3. Strong syllabus match (explicit filename or compact structured outline)
  if ((hasSyllabusName && len < 45000) || (syllabusHeadingHits >= 4 && len < 22000 && !hasNotesName)) {
    if (params.requestedCategory !== 'syllabus') {
      return {
        category: 'syllabus',
        reason: `"${params.fileName}" looks like a course syllabus, so it was automatically filed under Syllabus.`,
      };
    }
    return { category: 'syllabus' };
  }

  // 4. Compact document tagged as syllabus that is actually short lecture notes
  if (hasNotesName && !hasSyllabusName && params.requestedCategory === 'syllabus') {
    return {
      category: 'notes',
      reason: `"${params.fileName}" looks like lecture notes, so it was automatically filed under Notes.`,
    };
  }

  return { category: params.requestedCategory };
}

export async function extractMetadataOnly(params: {
  category: MaterialCategory;
  fileName: string;
  totalPages: number;
  fullText: string;
}): Promise<NonNullable<UploadedMaterial['extractedStructure']>> {
  const settings = await getSettings();
  const geminiKeys = getGeminiApiKeys(settings);
  return extractMetadataWithGemini({
    apiKeys: geminiKeys,
    primaryModel: settings.geminiModel,
    category: params.category,
    fileName: params.fileName,
    totalPages: params.totalPages,
    fullText: params.fullText,
  });
}

export async function testGeminiConnection(): Promise<{
  ok: boolean;
  model: string;
  message: string;
}> {
  const settings = await getSettings();
  const geminiKeys = getGeminiApiKeys(settings);
  if (geminiKeys.length === 0) {
    return { ok: false, model: settings.geminiModel, message: 'Missing Gemini API key.' };
  }
  const { result: res, usedModel, usedKeyIndex, switchedFrom } = await runGeminiWithFallback({
    apiKey: geminiKeys,
    primaryModel: settings.geminiModel,
    role: 'extraction',
    run: (client, model) =>
      client.models.generateContent({
        model,
        contents: 'Reply with exactly: OK',
      }),
  });
  return {
    ok: Boolean(res.text),
    model: usedModel,
    message: switchedFrom
      ? `${res.text?.trim() || 'Connected'} (key #${usedKeyIndex + 1}, switched from ${switchedFrom})`
      : `${res.text?.trim() || 'Connected'}${geminiKeys.length > 1 ? ` (${geminiKeys.length} keys ready)` : ''}`,
  };
}
