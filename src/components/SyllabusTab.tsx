import { useState } from 'react';
import { SubjectWorkspace, SyllabusTopic } from '../../shared/types';
import { api } from '../api';
import { MathMarkdown } from './MathMarkdown';

interface Props {
  subject: SubjectWorkspace;
  onSubjectUpdate: (s: SubjectWorkspace) => void;
  onLearnTopic: (topic: SyllabusTopic) => void;
  onGoToMaterials?: () => void;
  onGoToNotes?: () => void;
  onError: (msg: string) => void;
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

export function SyllabusTab({
  subject,
  onSubjectUpdate,
  onLearnTopic,
  onGoToMaterials,
  onGoToNotes,
  onError,
}: Props) {
  const [loading, setLoading] = useState(false);

  const topics = subject.syllabusTopics;
  const coveredCount = topics.filter((t) => t.coverageStatus === 'covered').length;
  const partialCount = topics.filter((t) => t.coverageStatus === 'partial').length;
  const uncoveredCount = topics.filter((t) => t.coverageStatus === 'not_covered').length;
  const masteredCount = topics.filter((t) => t.userMastered).length;
  const coveragePct = topics.length
    ? Math.round(((coveredCount + partialCount * 0.5) / topics.length) * 100)
    : 0;

  async function handleAnalyze() {
    setLoading(true);
    try {
      const res = await api.analyzeCoverage(subject.id);
      onSubjectUpdate(res.subject);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleToggleMastered(topic: SyllabusTopic) {
    try {
      const res = await api.toggleTopicMastered(subject.id, topic.id, !topic.userMastered);
      onSubjectUpdate(res.subject);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  return (
    <div className="workspace">
      <section className="sheet">
        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">1.</span>
              <span className="q-label">Curriculum Readiness Summary</span>
            </div>
            <span className="q-meta">{coveragePct}% notes coverage</span>
          </div>

          <div className="stat-strip">
            <div className="stat-cell">
              <div className="stat-big">{coveragePct}%</div>
              <div className="stat-cap">Notes Match</div>
            </div>
            <div className="stat-cell">
              <div className="stat-big">
                {coveredCount} / {partialCount} / {uncoveredCount}
              </div>
              <div className="stat-cap">Covered / Partial / Missing</div>
            </div>
            <div className="stat-cell">
              <div className="stat-big">
                {masteredCount} / {topics.length}
              </div>
              <div className="stat-cap">Marked Learned</div>
            </div>
          </div>

          <div className="meter-bar" aria-label={`Coverage ${coveragePct}%`}>
            <div className="meter-fill" style={{ width: `${coveragePct}%` }} />
          </div>
        </div>

        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">2.</span>
              <span className="q-label">Syllabus Checklist</span>
            </div>
            <span className="q-meta">{topics.length} topics</span>
          </div>

          {topics.length === 0 ? (
            <div>
              <p className="empty-line" style={{ marginBottom: '0.85rem' }}>
                {subject.materials.length === 0
                  ? 'Upload your syllabus or notes first in 01 Upload Files, then come back here to map your chapters.'
                  : 'Your files are uploaded! Click below to automatically build your topic checklist and see what your notes cover.'}
              </p>
              {subject.materials.length === 0 ? (
                onGoToMaterials && (
                  <button type="button" className="stamp active" onClick={onGoToMaterials}>
                    ← Go to 01 Upload Files First
                  </button>
                )
              ) : (
                <button
                  type="button"
                  className="stamp active"
                  onClick={handleAnalyze}
                  disabled={loading}
                >
                  {loading ? 'Mapping Syllabus...' : 'Map Syllabus vs Notes Now →'}
                </button>
              )}
            </div>
          ) : (
            <ol className="toc">
              {topics.map((topic, idx) => {
                const statusLabel =
                  topic.coverageStatus === 'covered'
                    ? 'COVERED'
                    : topic.coverageStatus === 'partial'
                      ? 'PARTIAL'
                      : 'MISSING';
                const tagClass =
                  topic.coverageStatus === 'covered'
                    ? 'hl'
                    : topic.coverageStatus === 'not_covered'
                      ? 'red'
                      : '';

                return (
                  <li key={topic.id} className="toc-item" style={{ flexDirection: 'column', gap: '0.55rem' }}>
                    <div className="between" style={{ width: '100%' }}>
                      <label className="tick" style={{ flex: '1 1 260px' }}>
                        <input
                          type="checkbox"
                          checked={topic.userMastered}
                          onChange={() => handleToggleMastered(topic)}
                        />
                        <span className="tick-box" aria-hidden="true">
                          {topic.userMastered ? '✓' : ''}
                        </span>
                        <span className="toc-roman">{toRoman(idx + 1)}.</span>
                        <span className="tick-text">
                          <strong>{topic.title}</strong>
                        </span>
                      </label>

                      <div className="row">
                        <span className="mark-tag">{topic.unit}</span>
                        <span className={`mark-tag ${tagClass}`}>{statusLabel}</span>
                        <span className="q-meta">{topic.confidenceScore}%</span>
                        <button
                          type="button"
                          className="stamp active"
                          onClick={() => onLearnTopic(topic)}
                        >
                          Study Notes →
                        </button>
                      </div>
                    </div>

                    {topic.subtopics.length > 0 && (
                      <div className="q-meta" style={{ paddingLeft: '2.6rem' }}>
                        Subtopics: {topic.subtopics.join(' · ')}
                      </div>
                    )}

                    {topic.evidenceFromNotes && (
                      <p style={{ margin: 0, paddingLeft: '2.6rem', fontSize: '0.9rem' }}>
                        <strong>Notes evidence:</strong>{' '}
                        <MathMarkdown inline content={topic.evidenceFromNotes} />
                      </p>
                    )}

                    {topic.missingGaps && (
                      <p style={{ margin: 0, paddingLeft: '2.6rem', fontSize: '0.9rem', color: 'var(--red)' }}>
                        <strong>Missing gaps:</strong>{' '}
                        <MathMarkdown inline content={topic.missingGaps} />
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </section>

      <aside className="note">
        <p className="note-title">Coverage Audit</p>
        <ul className="note-list">
          <li className="note-row">
            <span className="note-key">Topics</span>
            <span className="note-val">{topics.length}</span>
          </li>
          <li className="note-row">
            <span className="note-key">Readiness</span>
            <span className="note-val">{coveragePct}%</span>
          </li>
          <li className="note-row">
            <span className="note-key">Missing</span>
            <span className="note-val">{uncoveredCount}</span>
          </li>
          <li className="note-row">
            <span className="note-key">Learned</span>
            <span className="note-val">
              {masteredCount}/{topics.length}
            </span>
          </li>
        </ul>
        <button type="button" className="go" onClick={handleAnalyze} disabled={loading}>
          {loading
            ? 'Mapping...'
            : topics.length
              ? 'Re-Analyze Coverage'
              : 'Map Syllabus vs Notes'}
        </button>
        {topics.length > 0 && onGoToNotes && (
          <button type="button" className="note-secondary" onClick={onGoToNotes}>
            Next Step: Study Notes →
          </button>
        )}
      </aside>
    </div>
  );
}
