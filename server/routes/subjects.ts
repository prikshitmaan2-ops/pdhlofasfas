import { Router } from 'express';
import multer from 'multer';
import { v4 as uuid } from 'uuid';
import { MaterialCategory, SubjectWorkspace, TestQuestionType } from '../../shared/types.js';
import {
  detectMaterialCategory,
  extractMaterialWithGemini,
  extractMetadataOnly,
} from '../ai/geminiExtractor.js';
import { toUserFacingError } from '../ai/modelFallback.js';
import {
  analyzePastPapersWithOpenAI,
  analyzeSyllabusCoverageWithOpenAI,
  askNotesFollowUpWithAI,
  consolidateFormulasWithOpenAI,
  generateCustomTestWithOpenAI,
  generateFlashcardsWithOpenAI,
  generateTopicNotesWithAI,
  gradeCustomTestWithOpenAI,
  runStepByStepTutorWithOpenAI,
} from '../ai/openaiProcessor.js';
import {
  deleteSubject,
  getSubject,
  listSubjectSummaries,
  readUploadedFile,
  saveSubject,
  saveUploadedFile,
} from '../storage.js';
import { getWorkspaceId, rateLimit } from '../middleware/requestContext.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 45 * 1024 * 1024 }, // 45MB max per upload
});

export const subjectsRouter = Router();

const crudLimiter = rateLimit({
  bucket: 'subjects_crud',
  maxRequests: 120,
  windowSeconds: 60,
});

const aiBurstLimiter = rateLimit({
  bucket: 'ai_min',
  maxRequests: 25,
  windowSeconds: 60,
  message: 'Too many AI requests in a short time.',
});

const aiHourlyLimiter = rateLimit({
  bucket: 'ai_hour',
  maxRequests: 180,
  windowSeconds: 3600,
  message: 'Hourly AI request limit reached for this workspace.',
});

const aiGuard = [aiBurstLimiter, aiHourlyLimiter];

subjectsRouter.use(crudLimiter);

function paramStr(val: string | string[] | undefined): string {
  return Array.isArray(val) ? val[0] || '' : val || '';
}

subjectsRouter.param('id', (_req, res, next, val) => {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(String(val || ''))) {
    res.status(400).json({ error: 'Subject ID is invalid.' });
    return;
  }
  next();
});

subjectsRouter.param('materialId', (_req, res, next, val) => {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(String(val || ''))) {
    res.status(400).json({ error: 'Material ID is invalid.' });
    return;
  }
  next();
});

subjectsRouter.get('/', async (req, res) => {
  try {
    const summaries = await listSubjectSummaries(getWorkspaceId(req));
    res.json(summaries);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

subjectsRouter.post('/', async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    if (!name) {
      res.status(400).json({ error: 'Subject name is required.' });
      return;
    }
    const now = new Date().toISOString();
    const subject: SubjectWorkspace = {
      id: uuid(),
      name,
      description,
      createdAt: now,
      updatedAt: now,
      materials: [],
      syllabusTopics: [],
      formulas: [],
      flashcards: [],
      tests: [],
      pastPaperAnalysis: null,
      tutorSessions: {},
    };
    await saveSubject(ws, subject);
    res.status(201).json(subject);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

subjectsRouter.get('/:id', async (req, res) => {
  const subject = await getSubject(getWorkspaceId(req), paramStr(req.params.id));
  if (!subject) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  res.json(subject);
});

// Restore subject state to current serverless container if /tmp was cold-started
subjectsRouter.put('/:id/sync', async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const id = paramStr(req.params.id);
    const incoming = req.body?.subject as SubjectWorkspace | undefined;
    if (
      !incoming ||
      typeof incoming !== 'object' ||
      incoming.id !== id ||
      typeof incoming.name !== 'string' ||
      !incoming.name.trim() ||
      !Array.isArray(incoming.materials) ||
      !Array.isArray(incoming.syllabusTopics)
    ) {
      res.status(400).json({ error: 'Valid subject payload is required.' });
      return;
    }
    if (JSON.stringify(incoming).length > 4 * 1024 * 1024) {
      res.status(413).json({ error: 'Subject sync payload exceeds 4MB limit.' });
      return;
    }
    const existing = await getSubject(ws, id);
    if (existing) {
      res.json({ subject: existing });
      return;
    }
    await saveSubject(ws, incoming);
    res.json({ subject: incoming });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err) });
  }
});

subjectsRouter.delete('/:id', async (req, res) => {
  try {
    await deleteSubject(getWorkspaceId(req), paramStr(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Upload file(s) -> Gemini API handles ALL visual/PDF/OCR extraction
subjectsRouter.post('/:id/materials/upload', ...aiGuard, upload.array('files', 10), async (req, res) => {
  req.setTimeout(0);
  res.setTimeout(0);
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const category = (req.body?.category as MaterialCategory) || 'notes';
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'No files uploaded.' });
      return;
    }

    const added = [];
    const notices: string[] = [];
    for (const file of files) {
      const materialId = uuid();
      await saveUploadedFile(ws, subject.id, materialId, file.originalname, file.buffer);
      const extraction = await extractMaterialWithGemini({
        category,
        fileName: file.originalname,
        mimeType: file.mimetype || 'application/octet-stream',
        buffer: file.buffer,
      });

      const detected = detectMaterialCategory({
        fileName: file.originalname,
        extractedText: extraction.extractedText,
        requestedCategory: category,
      });
      if (detected.reason) notices.push(detected.reason);

      const material = {
        id: materialId,
        category: detected.category,
        fileName: file.originalname,
        mimeType: file.mimetype || 'application/octet-stream',
        sizeBytes: file.size,
        uploadedAt: new Date().toISOString(),
        extractedBy: 'gemini' as const,
        extractedText: extraction.extractedText,
        extractedStructure: extraction.extractedStructure,
      };
      subject.materials.push(material);
      added.push(material);
    }

    await saveSubject(ws, subject);
    res.json({
      subject,
      addedCount: added.length,
      materialId: added[added.length - 1]?.id,
      ...(notices.length > 0 ? { notice: notices.join(' ') } : {}),
    });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err, 'Unable to process this file right now. Please try again.') });
  }
});

// Append an additional PDF chunk to an existing material (used for >3.2MB PDFs on serverless hosts)
subjectsRouter.post(
  '/:id/materials/:materialId/append-upload',
  ...aiGuard,
  upload.single('file'),
  async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    try {
      const ws = getWorkspaceId(req);
      const subject = await getSubject(ws, paramStr(req.params.id));
      if (!subject) {
        res.status(404).json({ error: 'Subject not found.' });
        return;
      }
      const materialId = paramStr(req.params.materialId);
      const material = subject.materials.find((m) => m.id === materialId);
      if (!material) {
        res.status(404).json({ error: 'Material not found.' });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No chunk file uploaded.' });
        return;
      }

      const extraction = await extractMaterialWithGemini({
        category: material.category,
        fileName: material.fileName,
        mimeType: file.mimetype || material.mimeType,
        buffer: file.buffer,
      });

      material.extractedText = `${material.extractedText}\n\n---\n\n${extraction.extractedText}`;
      material.sizeBytes += file.size;
      const prev = material.extractedStructure || {
        summary: '',
        detectedTopics: [],
        formulas: [],
        visualDescriptions: [],
      };
      material.extractedStructure = {
        summary: prev.summary || extraction.extractedStructure.summary || '',
        detectedTopics: Array.from(
          new Set([
            ...(prev.detectedTopics || []),
            ...(extraction.extractedStructure.detectedTopics || []),
          ])
        ),
        formulas: [...(prev.formulas || []), ...(extraction.extractedStructure.formulas || [])],
        visualDescriptions: [
          ...(prev.visualDescriptions || []),
          ...(extraction.extractedStructure.visualDescriptions || []),
        ],
        examMetadata: prev.examMetadata || extraction.extractedStructure.examMetadata,
      };

      await saveSubject(ws, subject);
      res.json({ subject, materialId: material.id });
    } catch (err) {
      res.status(500).json({ error: toUserFacingError(err, 'Unable to process this file right now. Please try again.') });
    }
  }
);

// Paste raw text -> Gemini API still handles structured extraction (topics/formulas/questions)
subjectsRouter.post('/:id/materials/text', ...aiGuard, async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const category = (req.body?.category as MaterialCategory) || 'notes';
    const title = String(req.body?.title || `${category}-pasted.txt`).trim();
    const rawText = String(req.body?.text || '').trim();
    const preExtracted = Boolean(req.body?.preExtracted);
    const mimeType = String(req.body?.mimeType || 'text/plain');
    const sizeBytes = Number(req.body?.sizeBytes) || Buffer.byteLength(rawText, 'utf-8');
    const totalPages = Math.max(1, Number(req.body?.totalPages) || 1);

    if (!rawText) {
      res.status(400).json({ error: 'Text content is required.' });
      return;
    }

    const materialId = uuid();
    const extraction = preExtracted
      ? {
          extractedText: rawText,
          extractedStructure: await extractMetadataOnly({
            category,
            fileName: title,
            totalPages,
            fullText: rawText,
          }),
        }
      : await extractMaterialWithGemini({
          category,
          fileName: title,
          mimeType: 'text/plain',
          rawText,
        });

    const detected = detectMaterialCategory({
      fileName: title,
      extractedText: extraction.extractedText,
      requestedCategory: category,
    });

    subject.materials.push({
      id: materialId,
      category: detected.category,
      fileName: title,
      mimeType,
      sizeBytes,
      uploadedAt: new Date().toISOString(),
      extractedBy: 'gemini',
      extractedText: extraction.extractedText,
      extractedStructure: extraction.extractedStructure,
    });

    await saveSubject(ws, subject);
    res.json({
      subject,
      materialId,
      ...(detected.reason ? { notice: detected.reason } : {}),
    });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err) });
  }
});

subjectsRouter.patch('/:id/materials/:materialId', async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const materialId = paramStr(req.params.materialId);
    const material = subject.materials.find((m) => m.id === materialId);
    if (!material) {
      res.status(404).json({ error: 'Material not found.' });
      return;
    }
    const nextCategory = req.body?.category as MaterialCategory | undefined;
    if (nextCategory === 'syllabus' || nextCategory === 'notes' || nextCategory === 'past_paper') {
      material.category = nextCategory;
    }
    await saveSubject(ws, subject);
    res.json({ subject, material });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err) });
  }
});

subjectsRouter.delete('/:id/materials/:materialId', async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const materialId = paramStr(req.params.materialId);
    subject.materials = subject.materials.filter((m) => m.id !== materialId);
    await saveSubject(ws, subject);
    res.json({ subject });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Re-extract an already-uploaded file (useful for large multi-page PDFs)
subjectsRouter.post('/:id/materials/:materialId/re-extract', ...aiGuard, async (req, res) => {
  req.setTimeout(0);
  res.setTimeout(0);
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const materialId = paramStr(req.params.materialId);
    const material = subject.materials.find((m) => m.id === materialId);
    if (!material) {
      res.status(404).json({ error: 'Material not found.' });
      return;
    }
    const buffer = await readUploadedFile(ws, subject.id, material.id);
    if (!buffer) {
      res.status(404).json({
        error: 'Original binary file not found on disk (pasted text or serverless instance recycled).',
      });
      return;
    }

    const extraction = await extractMaterialWithGemini({
      category: material.category,
      fileName: material.fileName,
      mimeType: material.mimeType,
      buffer,
    });

    material.extractedText = extraction.extractedText;
    material.extractedStructure = extraction.extractedStructure;
    material.uploadedAt = new Date().toISOString();

    await saveSubject(ws, subject);
    res.json({ subject, material });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err, 'Unable to extract this file right now. Please try again.') });
  }
});

// OpenAI: Syllabus vs Notes Coverage Analysis
subjectsRouter.post('/:id/analyze-coverage', ...aiGuard, async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    subject.syllabusTopics = await analyzeSyllabusCoverageWithOpenAI(subject);
    await saveSubject(ws, subject);
    res.json({ subject });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err) });
  }
});

// Toggle student mastery checkbox on a syllabus topic
subjectsRouter.patch('/:id/topics/:topicId', async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const topicId = paramStr(req.params.topicId);
    const topic = subject.syllabusTopics.find((t) => t.id === topicId);
    if (!topic) {
      res.status(404).json({ error: 'Topic not found.' });
      return;
    }
    if (typeof req.body?.userMastered === 'boolean') {
      topic.userMastered = req.body.userMastered;
    }
    await saveSubject(ws, subject);
    res.json({ subject });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// OpenAI: Consolidate & Explain Formula Sheet
subjectsRouter.post('/:id/formulas/generate', ...aiGuard, async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    subject.formulas = await consolidateFormulasWithOpenAI(subject);
    await saveSubject(ws, subject);
    res.json({ subject });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err) });
  }
});

// OpenAI: Generate Flashcards
subjectsRouter.post('/:id/flashcards/generate', ...aiGuard, async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const topics = Array.isArray(req.body?.topics) ? (req.body.topics as string[]) : [];
    const count = Math.max(3, Math.min(30, Number(req.body?.count || 10)));
    const focusMode = req.body?.focusMode || 'balanced';
    const replaceExisting = Boolean(req.body?.replaceExisting);

    const cards = await generateFlashcardsWithOpenAI({ subject, topics, count, focusMode });
    subject.flashcards = replaceExisting ? cards : [...cards, ...subject.flashcards];
    await saveSubject(ws, subject);
    res.json({ subject });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err) });
  }
});

subjectsRouter.patch('/:id/flashcards/:cardId', async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const cardId = paramStr(req.params.cardId);
    const card = subject.flashcards.find((c) => c.id === cardId);
    if (!card) {
      res.status(404).json({ error: 'Flashcard not found.' });
      return;
    }
    if (req.body?.confidence) {
      card.confidence = req.body.confidence;
      card.reviewCount += 1;
      card.lastReviewedAt = new Date().toISOString();
    }
    await saveSubject(ws, subject);
    res.json({ subject });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// OpenAI: Generate Custom Test
subjectsRouter.post('/:id/tests/generate', ...aiGuard, async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const title = String(req.body?.title || 'Custom Practice Test');
    const topics = Array.isArray(req.body?.topics) ? (req.body.topics as string[]) : [];
    const questionTypes = Array.isArray(req.body?.questionTypes) && req.body.questionTypes.length
      ? (req.body.questionTypes as TestQuestionType[])
      : (['mcq', 'short_answer'] as TestQuestionType[]);
    const questionCount = Math.max(1, Math.min(25, Number(req.body?.questionCount || 8)));
    const difficulty = req.body?.difficulty || 'medium';
    const durationMinutes = Math.max(5, Math.min(180, Number(req.body?.durationMinutes || 20)));

    const test = await generateCustomTestWithOpenAI({
      subject,
      title,
      topics,
      questionTypes,
      questionCount,
      difficulty,
      durationMinutes,
    });

    subject.tests.unshift(test);
    await saveSubject(ws, subject);
    res.json({ subject, test });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err) });
  }
});

// OpenAI: Grade Custom Test
subjectsRouter.post('/:id/tests/:testId/grade', ...aiGuard, async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const testId = paramStr(req.params.testId);
    const test = subject.tests.find((t) => t.id === testId);
    if (!test) {
      res.status(404).json({ error: 'Test not found.' });
      return;
    }
    const answers = (req.body?.answers || {}) as Record<string, string>;
    test.lastAttempt = await gradeCustomTestWithOpenAI({ test, answers });
    await saveSubject(ws, subject);
    res.json({ subject, test });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err) });
  }
});

// OpenAI: Past Year Paper Pattern Analysis & Question Prediction
subjectsRouter.post('/:id/past-papers/analyze', ...aiGuard, async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    subject.pastPaperAnalysis = await analyzePastPapersWithOpenAI(subject);
    await saveSubject(ws, subject);
    res.json({ subject });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err) });
  }
});

// OpenAI: Step-by-Step Interactive Tutor
subjectsRouter.post('/:id/tutor', ...aiGuard, async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const topicId = String(req.body?.topicId || 'general');
    const topicTitle = String(req.body?.topicTitle || 'General Subject Review');
    const action = (req.body?.action as 'start' | 'next_step' | 'message') || 'message';
    const userMessage = String(req.body?.message || '');
    const reset = Boolean(req.body?.reset);

    const existing = reset ? undefined : subject.tutorSessions[topicId];
    const updatedSession = await runStepByStepTutorWithOpenAI({
      subject,
      topicId,
      topicTitle,
      existingSession: existing,
      userMessage,
      action,
    });

    subject.tutorSessions[topicId] = updatedSession;
    await saveSubject(ws, subject);
    res.json({ subject, session: updatedSession });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err) });
  }
});

// Generate structured study notes (with subtopics, formulas, figures, examples)
subjectsRouter.post('/:id/notes/generate', ...aiGuard, async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const topicId = String(req.body?.topicId || 'general');
    const topicTitle = String(req.body?.topicTitle || 'General Subject Review');
    const unit = typeof req.body?.unit === 'string' ? req.body.unit : undefined;
    const subtopics = Array.isArray(req.body?.subtopics) ? (req.body.subtopics as string[]) : undefined;

    const notes = await generateTopicNotesWithAI({
      subject,
      topicId,
      topicTitle,
      unit,
      subtopics,
    });

    if (!subject.topicNotes) subject.topicNotes = {};
    subject.topicNotes[topicId] = notes;
    await saveSubject(ws, subject);
    res.json({ subject, notes });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err) });
  }
});

// Ask a follow-up question anchored to a topic or specific subtopic/snippet in the notes
subjectsRouter.post('/:id/notes/followup', ...aiGuard, async (req, res) => {
  try {
    const ws = getWorkspaceId(req);
    const subject = await getSubject(ws, paramStr(req.params.id));
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const topicId = String(req.body?.topicId || 'general');
    const subtopicId = typeof req.body?.subtopicId === 'string' ? req.body.subtopicId : undefined;
    const quotedSnippet =
      typeof req.body?.quotedSnippet === 'string' ? req.body.quotedSnippet : undefined;
    const question = String(req.body?.question || '').trim();
    if (!question) {
      res.status(400).json({ error: 'Follow-up question is required.' });
      return;
    }

    const notes = subject.topicNotes?.[topicId];
    if (!notes) {
      res.status(404).json({ error: 'Generate study notes for this topic first.' });
      return;
    }

    const followUp = await askNotesFollowUpWithAI({
      subject,
      notes,
      subtopicId,
      quotedSnippet,
      question,
    });

    if (subtopicId) {
      const sub = notes.subtopicNotes.find((s) => s.id === subtopicId);
      if (sub) {
        sub.followUps.push(followUp);
      } else {
        notes.generalFollowUps.push(followUp);
      }
    } else {
      notes.generalFollowUps.push(followUp);
    }

    await saveSubject(ws, subject);
    res.json({ subject, notes, followUp });
  } catch (err) {
    res.status(500).json({ error: toUserFacingError(err) });
  }
});
