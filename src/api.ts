import {
  CustomTest,
  GenerationProvider,
  MaterialCategory,
  NotesFollowUp,
  PublicAppSettings,
  SubjectWorkspace,
  TestQuestionType,
  TopicStudyNotes,
  TutorSession,
} from '../shared/types';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getSettings: () => request<PublicAppSettings>('/api/settings'),
  saveSettings: (payload: {
    geminiApiKey?: string;
    geminiModel?: string;
    generationProvider?: GenerationProvider;
    generationApiKey?: string;
    generationModel?: string;
    generationBaseUrl?: string;
  }) =>
    request<PublicAppSettings>('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  testConnections: () =>
    request<{
      gemini: { ok: boolean; model: string; message: string };
      generation: { ok: boolean; provider: string; model: string; message: string };
    }>('/api/settings/test', { method: 'POST' }),

  listSubjects: () => request<SubjectWorkspace[]>('/api/subjects'),
  createSubject: (name: string, description: string) =>
    request<SubjectWorkspace>('/api/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description }),
    }),
  deleteSubject: (id: string) =>
    request<{ ok: boolean }>(`/api/subjects/${id}`, { method: 'DELETE' }),

  uploadFiles: async (subjectId: string, category: MaterialCategory, files: File[]) => {
    const MAX_CHUNK_BYTES = 3.2 * 1024 * 1024;
    let lastRes: { subject: SubjectWorkspace; addedCount: number; materialId?: string } | null = null;

    for (const file of files) {
      const isLargePdf =
        file.size > MAX_CHUNK_BYTES &&
        (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'));

      if (!isLargePdf) {
        const form = new FormData();
        form.append('category', category);
        form.append('files', file);
        lastRes = await request<{ subject: SubjectWorkspace; addedCount: number; materialId?: string }>(
          `/api/subjects/${subjectId}/materials/upload`,
          { method: 'POST', body: form }
        );
        continue;
      }

      // Split large PDFs in-browser so serverless limits (e.g., Vercel 4.5MB) never block big textbooks
      const { PDFDocument } = await import('pdf-lib');
      const srcBytes = await file.arrayBuffer();
      const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
      const totalPages = srcDoc.getPageCount();

      const chunks: Uint8Array[] = [];
      let start = 0;
      let pagesPerChunk = 30;
      while (start < totalPages) {
        let count = Math.min(pagesPerChunk, totalPages - start);
        let chunkBytes: Uint8Array;
        while (true) {
          const chunkPdf = await PDFDocument.create();
          const indices = Array.from({ length: count }, (_, k) => start + k);
          const copied = await chunkPdf.copyPages(srcDoc, indices);
          for (const page of copied) chunkPdf.addPage(page);
          chunkBytes = await chunkPdf.save();
          if (chunkBytes.byteLength <= MAX_CHUNK_BYTES || count === 1) break;
          count = Math.max(1, Math.floor(count / 2));
        }
        chunks.push(chunkBytes);
        start += count;
      }

      let targetMaterialId: string | undefined;
      for (let i = 0; i < chunks.length; i++) {
        const blob = new Blob([new Uint8Array(chunks[i])], { type: 'application/pdf' });
        if (i === 0) {
          const form = new FormData();
          form.append('category', category);
          form.append('files', blob, file.name);
          lastRes = await request<{ subject: SubjectWorkspace; addedCount: number; materialId?: string }>(
            `/api/subjects/${subjectId}/materials/upload`,
            { method: 'POST', body: form }
          );
          targetMaterialId = lastRes.materialId;
        } else if (targetMaterialId) {
          const form = new FormData();
          form.append('file', blob, `${file.name}.part${i + 1}.pdf`);
          const appendRes = await request<{ subject: SubjectWorkspace; materialId: string }>(
            `/api/subjects/${subjectId}/materials/${targetMaterialId}/append-upload`,
            { method: 'POST', body: form }
          );
          lastRes = { subject: appendRes.subject, addedCount: 1, materialId: appendRes.materialId };
        }
      }
    }

    if (!lastRes) {
      throw new Error('No files uploaded.');
    }
    return lastRes;
  },

  addTextMaterial: (subjectId: string, category: MaterialCategory, title: string, text: string) =>
    request<{ subject: SubjectWorkspace }>(`/api/subjects/${subjectId}/materials/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, title, text }),
    }),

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
