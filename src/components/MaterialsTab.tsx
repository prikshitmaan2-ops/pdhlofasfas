import { useState } from 'react';
import { MaterialCategory, SubjectWorkspace, UploadedMaterial } from '../../shared/types';
import { api } from '../api';
import { MathMarkdown } from './MathMarkdown';
import { OnboardingEmpty } from './OnboardingEmpty';

interface Props {
  subject: SubjectWorkspace;
  onSubjectUpdate: (s: SubjectWorkspace) => void;
  onNextStep?: () => void;
  onError: (msg: string) => void;
}

const CATEGORY_LABELS: Record<MaterialCategory, string> = {
  syllabus: 'Syllabus',
  notes: 'Notes',
  past_paper: 'Past Paper',
};

const CATEGORY_HINTS: Record<MaterialCategory, string> = {
  syllabus: 'Unit list / course outline (optional)',
  notes: 'Textbooks, slides, PDFs, handwritten pages',
  past_paper: 'Previous year exam question papers',
};

function guessCategoryFromFiles(selected: File[]): MaterialCategory | null {
  if (selected.length === 0) return null;
  const guesses = new Set<MaterialCategory>();
  for (const f of selected) {
    const n = f.name.toLowerCase();
    if (/\b(syllabus|curriculum|outline)\b/.test(n)) guesses.add('syllabus');
    else if (/\b(pyq|past[\s_-]*paper|question[\s_-]*paper|sample[\s_-]*paper|exam[\s_-]*paper)\b/.test(n)) {
      guesses.add('past_paper');
    } else if (/\b(notes|lesson|lecture|chapter|module|book|textbook|handout|slides)\b/.test(n) || f.size > 2 * 1024 * 1024) {
      guesses.add('notes');
    }
  }
  return guesses.size === 1 ? Array.from(guesses)[0] : null;
}

const toRoman = (n: number) => {
  const map: Array<[number, string]> = [
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let rem = n;
  let out = '';
  for (const [val, sym] of map) {
    while (rem >= val) {
      out += sym;
      rem -= val;
    }
  }
  return out || String(n);
};

export function MaterialsTab({ subject, onSubjectUpdate, onNextStep, onError }: Props) {
  const [category, setCategory] = useState<MaterialCategory>('notes');
  const [files, setFiles] = useState<File[]>([]);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [reextractingId, setReextractingId] = useState<string | null>(null);
  const [previewMaterial, setPreviewMaterial] = useState<UploadedMaterial | null>(null);
  const [notice, setNotice] = useState('');
  const [showUploader, setShowUploader] = useState(false);

  if (subject.materials.length === 0 && !showUploader) {
    return <OnboardingEmpty onAction={() => setShowUploader(true)} />;
  }

  function handleFilesSelected(picked: File[]) {
    setFiles(picked);
    const guessed = guessCategoryFromFiles(picked);
    if (guessed && guessed !== category) {
      setCategory(guessed);
      setNotice(
        `Auto-selected "${CATEGORY_LABELS[guessed]}" based on your file name/size. Switch above if needed.`
      );
    } else {
      setNotice('');
    }
  }

  async function handleFileUpload(e?: React.FormEvent) {
    e?.preventDefault();
    if (files.length === 0) return;
    setUploading(true);
    setNotice('');
    try {
      const res = await api.uploadFiles(subject.id, category, files);
      onSubjectUpdate(res.subject);
      setFiles([]);
      if (res.notice) setNotice(res.notice);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function handlePasteSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!pasteText.trim()) return;
    setUploading(true);
    setNotice('');
    try {
      const res = await api.addTextMaterial(
        subject.id,
        category,
        pasteTitle.trim() || `${category}-notes.txt`,
        pasteText
      );
      onSubjectUpdate(res.subject);
      setPasteTitle('');
      setPasteText('');
      if (res.notice) setNotice(res.notice);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function handleChangeCategory(materialId: string, nextCat: MaterialCategory) {
    try {
      const res = await api.updateMaterialCategory(subject.id, materialId, nextCat);
      onSubjectUpdate(res.subject);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleDelete(materialId: string) {
    try {
      const res = await api.deleteMaterial(subject.id, materialId);
      onSubjectUpdate(res.subject);
      if (previewMaterial?.id === materialId) setPreviewMaterial(null);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleReextract(materialId: string) {
    setReextractingId(materialId);
    try {
      const res = await api.reextractMaterial(subject.id, materialId);
      onSubjectUpdate(res.subject);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setReextractingId(null);
    }
  }

  const syllabusCount = subject.materials.filter((m) => m.category === 'syllabus').length;
  const notesCount = subject.materials.filter((m) => m.category === 'notes').length;
  const paperCount = subject.materials.filter((m) => m.category === 'past_paper').length;
  const canSubmit = files.length > 0 || Boolean(pasteText.trim());

  function handlePrimaryExtract() {
    if (files.length > 0) {
      handleFileUpload();
    } else if (pasteText.trim()) {
      handlePasteSubmit();
    }
  }

  return (
    <div className={subject.materials.length > 0 ? 'workspace' : undefined}>
      <section className="sheet">
        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">1.</span>
              <span className="q-label">Select document category</span>
            </div>
            <span className="q-meta">Type, file, then extract</span>
          </div>
          <div className="stamps" role="group" aria-label="Material type">
            {(['syllabus', 'notes', 'past_paper'] as MaterialCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                className={`stamp ${category === cat ? 'active' : ''}`}
                aria-pressed={category === cat}
                onClick={() => setCategory(cat)}
              >
                {CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>
          <p className="muted" style={{ margin: '8px 0 0', fontSize: '0.9375rem' }}>
            <strong>{CATEGORY_LABELS[category]}:</strong> {CATEGORY_HINTS[category]}. StudyCopilot auto-checks and lets you adjust anytime.
          </p>
        </div>

        {notice && (
          <div className="guide-strip" role="status" style={{ marginBottom: '16px' }}>
            <div className="row">
              <span className="mark-tag">Auto-check</span>
              <span style={{ fontSize: '0.9375rem' }}>{notice}</span>
            </div>
            <button type="button" className="btn-ghost" onClick={() => setNotice('')}>
              Dismiss
            </button>
          </div>
        )}

        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">2.</span>
              <span className="q-label">Upload PDF, handwritten photo, or Markdown</span>
            </div>
          </div>
          <form onSubmit={handleFileUpload}>
            <label className="file-drop">
              <span className="q-meta" style={{ display: 'block', marginBottom: '8px' }}>
                Accepted: .pdf, .png, .jpg, .jpeg, .webp, .txt, .md
              </span>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md"
                onChange={(e) => handleFilesSelected(Array.from(e.target.files || []))}
              />
            </label>
            {files.length > 0 && (
              <p className="muted" style={{ marginTop: '8px', fontSize: '0.875rem' }}>
                Queued ({files.length}): {files.map((f) => f.name).join(', ')}
              </p>
            )}
          </form>
        </div>

        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">3.</span>
              <span className="q-label">Or paste raw text</span>
            </div>
          </div>
          <form onSubmit={handlePasteSubmit}>
            <input
              className="line"
              placeholder="Document title (e.g. Unit 3 notes or 2024 paper)"
              value={pasteTitle}
              onChange={(e) => setPasteTitle(e.target.value)}
              style={{ marginBottom: '16px' }}
            />
            <textarea
              className="exam-textarea"
              placeholder="Paste syllabus, lecture notes, or past paper questions here..."
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
            />
          </form>

          {subject.materials.length === 0 && (
            <div className="row" style={{ marginTop: '24px', justifyContent: 'space-between' }}>
              <button
                type="button"
                className="link-btn"
                onClick={() => setShowUploader(false)}
              >
                ← Back
              </button>
              <button
                type="button"
                className="btn-cta"
                disabled={uploading || !canSubmit}
                onClick={handlePrimaryExtract}
              >
                {uploading
                  ? 'Extracting...'
                  : files.length > 0
                    ? `Upload & extract ${files.length} file${files.length === 1 ? '' : 's'}`
                    : pasteText.trim()
                      ? 'Save pasted text'
                      : 'Select a file or paste text'}
              </button>
            </div>
          )}
        </div>

        {subject.materials.length > 0 && (
          <div className="q">
            <div className="q-head">
              <div className="q-title">
                <span className="q-num">4.</span>
                <span className="q-label">Uploaded files</span>
              </div>
              <span className="q-meta">{subject.materials.length} files</span>
            </div>

            <ol className="toc">
              {subject.materials.map((m, idx) => (
                <li key={m.id} className="toc-item" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', gap: '12px', flex: '1 1 260px', minWidth: 0 }}>
                    <span className="toc-roman">{toRoman(idx + 1)}.</span>
                    <div style={{ minWidth: 0 }}>
                      <div className="row" style={{ marginBottom: '4px' }}>
                        <strong>{m.fileName}</strong>
                        <span className="mark-tag">{CATEGORY_LABELS[m.category]}</span>
                        <span className="q-meta">
                          {m.extractedText.length.toLocaleString()} chars
                        </span>
                      </div>
                      <div className="muted" style={{ fontSize: '0.875rem' }}>
                        {m.extractedStructure?.summary || `${m.extractedText.slice(0, 140)}...`}
                      </div>
                    </div>
                  </div>
                  <div className="row">
                    <select
                      aria-label={`Document type for ${m.fileName}`}
                      className="exam-select"
                      style={{ width: 'auto', padding: '6px 8px', fontSize: '0.875rem' }}
                      value={m.category}
                      onChange={(e) => handleChangeCategory(m.id, e.target.value as MaterialCategory)}
                    >
                      <option value="syllabus">Syllabus</option>
                      <option value="notes">Notes</option>
                      <option value="past_paper">Past paper</option>
                    </select>
                    <button type="button" className="btn-ghost" onClick={() => setPreviewMaterial(m)}>
                      Inspect
                    </button>
                    {m.mimeType !== 'text/plain' && (
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={reextractingId === m.id}
                        onClick={() => handleReextract(m.id)}
                      >
                        {reextractingId === m.id ? 'Re-extracting...' : 'Re-extract'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="stamp stamp-danger"
                      onClick={() => handleDelete(m.id)}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>

      {subject.materials.length > 0 && (
        <aside className="note" aria-label="Next action">
          <p className="note-title">Next step</p>
          <ul className="note-list">
            <li className="note-row">
              <span className="note-key">Syllabus files</span>
              <span className="note-val">{syllabusCount}</span>
            </li>
            <li className="note-row">
              <span className="note-key">Note files</span>
              <span className="note-val">{notesCount}</span>
            </li>
            <li className="note-row">
              <span className="note-key">Past papers</span>
              <span className="note-val">{paperCount}</span>
            </li>
          </ul>
          <button
            type="button"
            className="go"
            disabled={uploading || (!canSubmit && !onNextStep)}
            onClick={() => {
              if (canSubmit) handlePrimaryExtract();
              else onNextStep?.();
            }}
          >
            {uploading
              ? 'Extracting...'
              : files.length > 0
                ? `Extract ${files.length} file${files.length === 1 ? '' : 's'}`
                : pasteText.trim()
                  ? 'Extract pasted text'
                  : 'Next: Map syllabus →'}
          </button>
        </aside>
      )}

      {previewMaterial && (
        <div className="modal-backdrop">
          <div className="sheet modal-sheet" style={{ maxWidth: 780 }}>
            <div className="q">
              <div className="q-head">
                <div className="q-title">
                  <span className="q-num">§</span>
                  <span className="q-label">{previewMaterial.fileName}</span>
                </div>
                <button
                  type="button"
                  className="stamp"
                  onClick={() => setPreviewMaterial(null)}
                >
                  Close
                </button>
              </div>
              <span className="mark-tag hl">{CATEGORY_LABELS[previewMaterial.category]}</span>
            </div>

            {previewMaterial.extractedStructure?.visualDescriptions?.length ? (
              <div className="q">
                <span className="q-meta" style={{ display: 'block', marginBottom: '0.4rem' }}>
                  Visuals &amp; Diagrams Transcribed
                </span>
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {previewMaterial.extractedStructure.visualDescriptions.map((v, i) => (
                    <li key={i}>{v}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="q" style={{ maxHeight: '55vh', overflowY: 'auto' }}>
              <MathMarkdown content={previewMaterial.extractedText} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
