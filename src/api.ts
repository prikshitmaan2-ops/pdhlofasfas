import {
  CustomTest,
  GenerationProvider,
  MaterialCategory,
  NotesFollowUp,
  PublicAppSettings,
  SubjectSummary,
  SubjectWorkspace,
  TestQuestionType,
  TopicStudyNotes,
  TutorSession,
} from '../shared/types';

const WORKSPACE_ID_KEY = 'studycopilot:workspace_id_v1';
const subjectCache = new Map<string, SubjectWorkspace>();

function generateFallbackUuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getWorkspaceId(): string {
  if (typeof window === 'undefined') return 'default-local';
  try {
    const existing = window.localStorage.getItem(WORKSPACE_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) return existing;
    const fresh =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : generateFallbackUuid();
    window.localStorage.setItem(WORKSPACE_ID_KEY, fresh);
    return fresh;
  } catch {
    return 'default-local';
  }
}

function getCacheStorageKey(): string {
  return `studycopilot:subjects_cache_v2:${getWorkspaceId()}`;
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

function loadCacheFromStorage() {
  if (subjectCache.size > 0 || typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(getCacheStorageKey());
    if (!raw) return;
    const list = JSON.parse(raw) as SubjectWorkspace[];
    if (Array.isArray(list)) {
      for (const s of list) {
        if (s?.id && Array.isArray(s.materials)) subjectCache.set(s.id, s);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function rememberSubjects(list: SubjectWorkspace[]) {
  for (const s of list) {
    if (s?.id && Array.isArray(s.materials)) subjectCache.set(s.id, s);
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        getCacheStorageKey(),
        JSON.stringify(Array.from(subjectCache.values()))
      );
    } catch {
      // ignore localStorage quota overflow on very large textbooks
    }
  }
}

export function forgetSubject(id: string) {
  subjectCache.delete(id);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        getCacheStorageKey(),
        JSON.stringify(Array.from(subjectCache.values()))
      );
    } catch {
      // ignore
    }
  }
}

export function getCachedSubjects(): SubjectWorkspace[] {
  loadCacheFromStorage();
  return Array.from(subjectCache.values());
}

export async function syncSubjectToServer(subject: SubjectWorkspace): Promise<boolean> {
  try {
    const res = await fetch(`/api/subjects/${subject.id}/sync`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Workspace-Id': getWorkspaceId(),
      },
      body: JSON.stringify({ subject }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function request<T>(url: string, options?: RequestInit, allowSyncRetry = true): Promise<T> {
  loadCacheFromStorage();
  const headers = new Headers(options?.headers);
  if (!headers.has('X-Workspace-Id')) {
    headers.set('X-Workspace-Id', getWorkspaceId());
  }
  let res = await fetch(url, { ...options, headers });

  // Transparently restore ephemeral serverless /tmp state on Vercel if container recycled
  if (res.status === 404 && allowSyncRetry) {
    const match = url.match(/^\/api\/subjects\/([^/]+)(?:\/|$)/);
    const subjectId = match?.[1];
    const cached = subjectId ? subjectCache.get(subjectId) : undefined;
    if (cached && (await syncSubjectToServer(cached))) {
      res = await fetch(url, { ...options, headers });
    }
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const serverMsg = (data as { error?: string }).error;
    if (serverMsg) throw new Error(serverMsg);
    if (res.status === 429) {
      throw new Error('Too many requests right now. Please wait a few seconds and try again.');
    }
    if (res.status === 413) {
      throw new Error('This file is too large for a single upload. Please split it or upload as text.');
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error('The AI service took too long or is temporarily busy. Please try again in a moment.');
    }
    throw new Error('Something went wrong while contacting the server. Please try again.');
  }
  const typed = data as T;
  if (typed && typeof typed === 'object' && !Array.isArray(typed)) {
    const obj = typed as Record<string, unknown>;
    if (obj.subject && typeof obj.subject === 'object') {
      rememberSubjects([obj.subject as SubjectWorkspace]);
    } else if (url.startsWith('/api/subjects/') && obj.id && Array.isArray(obj.materials)) {
      rememberSubjects([typed as unknown as SubjectWorkspace]);
    }
  }
  return typed;
}

const MAX_UPLOAD_CHUNK_BYTES = 3.2 * 1024 * 1024;

async function canvasToBlobUnderLimit(
  canvas: HTMLCanvasElement,
  maxBytes: number
): Promise<Blob> {
  for (const quality of [0.84, 0.7, 0.55, 0.4]) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality)
    );
    if (blob && (blob.size <= maxBytes || quality === 0.4)) return blob;
  }
  throw new Error('Failed to compress page image below upload limit.');
}

async function compressImageFile(file: File, maxBytes: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable for image compression.');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvasToBlobUnderLimit(canvas, maxBytes);
}

async function tryExtractDigitalPdfInBrowser(srcBytes: ArrayBuffer) {
  const pdfjsLib = await import('pdfjs-dist');
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/assets/pdf.worker.min.mjs';
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(srcBytes.slice(0)) }).promise;
  const pageTexts: string[] = [];
  let totalChars = 0;

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const strings = tc.items
      .map((item) => ('str' in item ? item.str : ''))
      .filter(Boolean);
    const pageText = strings.join(' ').replace(/[ \t]{2,}/g, ' ').trim();
    pageTexts.push(pageText);
    totalChars += pageText.length;
  }

  return {
    doc,
    totalPages: doc.numPages,
    pageTexts,
    avgCharsPerPage: doc.numPages > 0 ? totalChars / doc.numPages : 0,
  };
}

async function renderPdfPageAsJpegBlob(
  pdfjsDoc: Awaited<ReturnType<typeof tryExtractDigitalPdfInBrowser>>['doc'],
  pageNum: number,
  maxBytes: number
): Promise<Blob> {
  const page = await pdfjsDoc.getPage(pageNum);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 1600 / Math.max(baseViewport.width, 1));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable for PDF page rendering.');
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  return canvasToBlobUnderLimit(canvas, maxBytes);
}

export const api = {
  getSettings: () => request<PublicAppSettings>('/api/settings'),
  saveSettings: (
    payload: {
      geminiApiKey?: string;
      geminiModel?: string;
      generationProvider?: GenerationProvider;
      generationApiKey?: string;
      generationModel?: string;
      generationBaseUrl?: string;
    },
    adminToken?: string
  ) =>
    request<PublicAppSettings>('/api/settings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(adminToken ? { 'X-Admin-Token': adminToken } : {}),
      },
      body: JSON.stringify(payload),
    }),
  testConnections: () =>
    request<{
      gemini: { ok: boolean; model: string; message: string };
      generation: { ok: boolean; provider: string; model: string; message: string };
    }>('/api/settings/test', { method: 'POST' }),

  listSubjects: () => request<SubjectSummary[]>('/api/subjects'),
  getSubject: (id: string) => request<SubjectWorkspace>(`/api/subjects/${id}`),
  createSubject: (name: string, description: string) =>
    request<SubjectWorkspace>('/api/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description }),
    }),
  deleteSubject: (id: string) =>
    request<{ ok: boolean }>(`/api/subjects/${id}`, { method: 'DELETE' }),

  uploadFiles: async (subjectId: string, category: MaterialCategory, files: File[]) => {
    let lastRes: {
      subject: SubjectWorkspace;
      addedCount: number;
      materialId?: string;
      notice?: string;
    } | null = null;
    const notices: string[] = [];

    const uploadPart = async (
      partBlob: Blob,
      partName: string,
      originalName: string,
      targetMaterialId: string | undefined
    ): Promise<string | undefined> => {
      if (!targetMaterialId) {
        const form = new FormData();
        form.append('category', category);
        form.append('files', partBlob, originalName);
        lastRes = await request<{
          subject: SubjectWorkspace;
          addedCount: number;
          materialId?: string;
          notice?: string;
        }>(`/api/subjects/${subjectId}/materials/upload`, { method: 'POST', body: form });
        if (lastRes.notice) notices.push(lastRes.notice);
        return lastRes.materialId;
      }
      const form = new FormData();
      form.append('file', partBlob, partName);
      const appendRes = await request<{ subject: SubjectWorkspace; materialId: string }>(
        `/api/subjects/${subjectId}/materials/${targetMaterialId}/append-upload`,
        { method: 'POST', body: form }
      );
      lastRes = { subject: appendRes.subject, addedCount: 1, materialId: appendRes.materialId };
      return appendRes.materialId;
    };

    for (const file of files) {
      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      const isImage = file.type.startsWith('image/');

      if (file.size <= MAX_UPLOAD_CHUNK_BYTES) {
        await uploadPart(file, file.name, file.name, undefined);
        continue;
      }

      if (isImage) {
        const compressed = await compressImageFile(file, MAX_UPLOAD_CHUNK_BYTES);
        await uploadPart(compressed, file.name.replace(/\.[^.]+$/, '.jpg'), file.name, undefined);
        continue;
      }

      if (!isPdf) {
        throw new Error(
          `"${file.name}" is ${(file.size / 1024 / 1024).toFixed(1)} MB, which exceeds the 3.2 MB upload chunk limit.`
        );
      }

      // 1. Try fast client-side text extraction for large digital PDFs (avoids 4.5MB serverless limits even with huge cover images)
      const srcBytes = await file.arrayBuffer();
      let pdfjsParsed: Awaited<ReturnType<typeof tryExtractDigitalPdfInBrowser>> | null = null;
      try {
        pdfjsParsed = await tryExtractDigitalPdfInBrowser(srcBytes);
        if (pdfjsParsed.totalPages > 0 && pdfjsParsed.avgCharsPerPage >= 100) {
          const sections: string[] = [];
          for (let i = 0; i < pdfjsParsed.totalPages; i += 10) {
            const end = Math.min(pdfjsParsed.totalPages, i + 10);
            const body = pdfjsParsed.pageTexts
              .slice(i, end)
              .map((t, offset) => `### Page ${i + offset + 1}\n${t}`)
              .join('\n\n');
            sections.push(`## Pages ${i + 1}-${end} of ${pdfjsParsed.totalPages}\n\n${body}`);
          }
          const fullText = sections.join('\n\n---\n\n');
          if (new Blob([fullText]).size <= MAX_UPLOAD_CHUNK_BYTES) {
            const res = await request<{
              subject: SubjectWorkspace;
              materialId?: string;
              notice?: string;
            }>(
              `/api/subjects/${subjectId}/materials/text`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  category,
                  title: file.name,
                  text: fullText,
                  preExtracted: true,
                  mimeType: 'application/pdf',
                  sizeBytes: file.size,
                  totalPages: pdfjsParsed.totalPages,
                }),
              }
            );
            if (res.notice) notices.push(res.notice);
            lastRes = { subject: res.subject, addedCount: 1, materialId: res.materialId };
            continue;
          }
        }
      } catch {
        // Fall through to pdf-lib chunking if browser text extraction fails
      }

      // 2. Scanned / oversized PDFs: split with pdf-lib and compress any single oversized page to JPEG
      const { PDFDocument } = await import('pdf-lib');
      const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
      const totalPages = srcDoc.getPageCount();

      type UploadChunk = { blob: Blob; partName: string };
      const chunks: UploadChunk[] = [];
      let start = 0;
      const pagesPerChunk = 30;
      while (start < totalPages) {
        let count = Math.min(pagesPerChunk, totalPages - start);
        let chunkBytes: Uint8Array;
        while (true) {
          const chunkPdf = await PDFDocument.create();
          const indices = Array.from({ length: count }, (_, k) => start + k);
          const copied = await chunkPdf.copyPages(srcDoc, indices);
          for (const page of copied) chunkPdf.addPage(page);
          chunkBytes = await chunkPdf.save();
          if (chunkBytes.byteLength <= MAX_UPLOAD_CHUNK_BYTES || count === 1) break;
          count = Math.max(1, Math.floor(count / 2));
        }

        if (chunkBytes.byteLength > MAX_UPLOAD_CHUNK_BYTES && pdfjsParsed) {
          // Single page (e.g., 4.9MB cover image) exceeded 3.2MB -> rasterize page cleanly to JPEG
          const jpgBlob = await renderPdfPageAsJpegBlob(
            pdfjsParsed.doc,
            start + 1,
            MAX_UPLOAD_CHUNK_BYTES
          );
          chunks.push({ blob: jpgBlob, partName: `${file.name}.page${start + 1}.jpg` });
        } else {
          chunks.push({
            blob: new Blob([new Uint8Array(chunkBytes)], { type: 'application/pdf' }),
            partName: `${file.name}.part${chunks.length + 1}.pdf`,
          });
        }
        start += count;
      }

      let targetMaterialId: string | undefined;
      for (let i = 0; i < chunks.length; i++) {
        targetMaterialId = await uploadPart(
          chunks[i].blob,
          chunks[i].partName,
          i === 0 && chunks[i].blob.type === 'image/jpeg' ? `${file.name}.jpg` : file.name,
          targetMaterialId
        );
      }
    }

    if (!lastRes) {
      throw new Error('No files uploaded.');
    }
    return {
      ...lastRes,
      ...(notices.length > 0 ? { notice: Array.from(new Set(notices)).join(' ') } : {}),
    };
  },

  addTextMaterial: (subjectId: string, category: MaterialCategory, title: string, text: string) =>
    request<{ subject: SubjectWorkspace; notice?: string }>(
      `/api/subjects/${subjectId}/materials/text`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, title, text }),
      }
    ),

  updateMaterialCategory: (subjectId: string, materialId: string, category: MaterialCategory) =>
    request<{ subject: SubjectWorkspace }>(
      `/api/subjects/${subjectId}/materials/${materialId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category }),
      }
    ),

  deleteMaterial: (subjectId: string, materialId: string) =>
    request<{ subject: SubjectWorkspace }>(
      `/api/subjects/${subjectId}/materials/${materialId}`,
      { method: 'DELETE' }
    ),

  reextractMaterial: (subjectId: string, materialId: string) =>
    request<{ subject: SubjectWorkspace }>(
      `/api/subjects/${subjectId}/materials/${materialId}/re-extract`,
      { method: 'POST' }
    ),

  analyzeCoverage: (subjectId: string) =>
    request<{ subject: SubjectWorkspace }>(`/api/subjects/${subjectId}/analyze-coverage`, {
      method: 'POST',
    }),

  toggleTopicMastered: (subjectId: string, topicId: string, userMastered: boolean) =>
    request<{ subject: SubjectWorkspace }>(`/api/subjects/${subjectId}/topics/${topicId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userMastered }),
    }),

  generateFormulas: (subjectId: string) =>
    request<{ subject: SubjectWorkspace }>(`/api/subjects/${subjectId}/formulas/generate`, {
      method: 'POST',
    }),

  generateFlashcards: (
    subjectId: string,
    payload: {
      topics: string[];
      count: number;
      focusMode: 'balanced' | 'formulas' | 'definitions' | 'exam_traps';
      replaceExisting: boolean;
    }
  ) =>
    request<{ subject: SubjectWorkspace }>(`/api/subjects/${subjectId}/flashcards/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateFlashcardConfidence: (
    subjectId: string,
    cardId: string,
    confidence: 'new' | 'learning' | 'mastered'
  ) =>
    request<{ subject: SubjectWorkspace }>(
      `/api/subjects/${subjectId}/flashcards/${cardId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confidence }),
      }
    ),

  generateTest: (
    subjectId: string,
    payload: {
      title: string;
      topics: string[];
      questionTypes: TestQuestionType[];
      questionCount: number;
      difficulty: 'easy' | 'medium' | 'hard' | 'exam_level';
      durationMinutes: number;
    }
  ) =>
    request<{ subject: SubjectWorkspace; test: CustomTest }>(
      `/api/subjects/${subjectId}/tests/generate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),

  gradeTest: (subjectId: string, testId: string, answers: Record<string, string>) =>
    request<{ subject: SubjectWorkspace; test: CustomTest }>(
      `/api/subjects/${subjectId}/tests/${testId}/grade`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers }),
      }
    ),

  analyzePastPapers: (subjectId: string) =>
    request<{ subject: SubjectWorkspace }>(`/api/subjects/${subjectId}/past-papers/analyze`, {
      method: 'POST',
    }),

  tutorStep: (
    subjectId: string,
    payload: {
      topicId: string;
      topicTitle: string;
      action: 'start' | 'next_step' | 'message';
      message?: string;
      reset?: boolean;
    }
  ) =>
    request<{ subject: SubjectWorkspace; session: TutorSession }>(
      `/api/subjects/${subjectId}/tutor`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),

  generateTopicNotes: (
    subjectId: string,
    payload: {
      topicId: string;
      topicTitle: string;
      unit?: string;
      subtopics?: string[];
    }
  ) =>
    request<{ subject: SubjectWorkspace; notes: TopicStudyNotes }>(
      `/api/subjects/${subjectId}/notes/generate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),

  askNotesFollowUp: (
    subjectId: string,
    payload: {
      topicId: string;
      subtopicId?: string;
      quotedSnippet?: string;
      question: string;
    }
  ) =>
    request<{ subject: SubjectWorkspace; notes: TopicStudyNotes; followUp: NotesFollowUp }>(
      `/api/subjects/${subjectId}/notes/followup`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),
};
