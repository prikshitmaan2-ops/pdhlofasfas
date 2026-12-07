import { ChevronDown, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { SubjectWorkspace, SyllabusTopic } from '../../shared/types';
import { api } from '../api';
import { MathMarkdown } from './MathMarkdown';
import { OnboardingEmpty, StatusBadge, toSentenceCaseText } from './OnboardingEmpty';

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
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  if (subject.materials.length === 0) {
    return <OnboardingEmpty onAction={onGoToMaterials} />;
  }

  const topics = subject.syllabusTopics;
  const coveredCount = topics.filter((t) => t.coverageStatus === 'covered').length;
  const partialCount = topics.filter((t) => t.coverageStatus === 'partial').length;
  const uncoveredCount = topics.filter((t) => t.coverageStatus === 'not_covered').length;
  const foundCount = coveredCount + partialCount;
  const masteredCount = topics.filter((t) => t.userMastered).length;
  const coveragePct = topics.length
    ? Math.round(((coveredCount + partialCount * 0.5) / topics.length) * 100)
    : 0;

  const focusTopic =
    topics.find((t) => t.coverageStatus === 'not_covered') ||
    topics.find((t) => t.coverageStatus === 'partial') ||
    topics.find((t) => !t.userMastered) ||
    topics[0] ||
    null;

  function toggleExpanded(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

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

  if (topics.length === 0) {
    return (
      <OnboardingEmpty
        heading="Map your syllabus against your notes"
        description="Your files are uploaded. Build your topic checklist now to see which chapters are covered and what is missing."
        actionLabel={loading ? 'Mapping syllabus...' : 'Map syllabus vs notes'}
        onAction={handleAnalyze}
        showStepsStrip={false}
        bubble="Step 2 of 3. Let's map topics!"
      />
    );
  }

  const summaryHeadline =
    uncoveredCount === 0 && partialCount === 0
      ? `All ${topics.length} ${topics.length === 1 ? 'topic' : 'topics'} found in your notes`
      : `${foundCount} of ${topics.length} ${topics.length === 1 ? 'topic' : 'topics'} found in your notes`;

  return (
    <div className="workspace">
      <section className="sheet">
        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">1.</span>
              <span className="q-label">Coverage summary</span>
            </div>
          </div>

          <div className="summary-panel">
            <p className="summary-headline">{summaryHeadline}</p>

            <div className="meter-bar" aria-label={`Coverage ${coveragePct}%`}>
              <div className="meter-fill" style={{ width: `${coveragePct}%` }} />
            </div>

            <div className="summary-stats-line">
              <span>
                <strong>{coveredCount}</strong> fully covered
              </span>
              <span>
                <strong>{partialCount}</strong> partly covered
              </span>
              <span style={{ color: uncoveredCount > 0 ? 'var(--red)' : undefined }}>
                <strong>{uncoveredCount}</strong> missing
              </span>
            </div>

            <div className="summary-meta-line">
              <span>
                {masteredCount} of {topics.length} learned so far
              </span>
              <button
                type="button"
                className="link-btn"
                onClick={handleAnalyze}
                disabled={loading}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>{loading ? 'Re-analyzing...' : 'Re-analyze coverage'}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">2.</span>
              <span className="q-label">Syllabus checklist</span>
            </div>
            <span className="q-meta">{topics.length} topics</span>
          </div>

          <ol className="topic-stack" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {topics.map((topic, idx) => {
              const isExpanded = Boolean(expandedIds[topic.id]);
              const isAttentionRow = focusTopic?.id === topic.id;
              const badgeStatus: 'covered' | 'partial' | 'missing' =
                topic.coverageStatus === 'covered'
                  ? 'covered'
                  : topic.coverageStatus === 'partial'
                    ? 'partial'
                    : 'missing';

              const rawSubtopics = topic.subtopics.flatMap((s) =>
                s
                  .split(/\s*·\s*/)
                  .map((part) => toSentenceCaseText(part))
                  .filter(Boolean)
              );

              const oneLineSummary =
                rawSubtopics[0] ||
                (topic.missingGaps ? toSentenceCaseText(topic.missingGaps) : '') ||
                (topic.evidenceFromNotes ? toSentenceCaseText(topic.evidenceFromNotes) : '') ||
                'Open to see subtopics and note coverage';

              return (
                <li key={topic.id} className="topic-card">
                  <div className="topic-row-top">
                    <div className="topic-row-main">
                      <label
                        className="tick"
                        style={{ paddingTop: '2px' }}
                        aria-label={`Mark ${topic.title} as learned`}
                      >
                        <input
                          type="checkbox"
                          checked={topic.userMastered}
                          onChange={() => handleToggleMastered(topic)}
                        />
                        <span className="tick-box" aria-hidden="true">
                          {topic.userMastered ? '✓' : ''}
                        </span>
                      </label>

                      <button
                        type="button"
                        className="topic-trigger"
                        aria-expanded={isExpanded}
                        aria-controls={`topic-panel-${topic.id}`}
                        onClick={() => toggleExpanded(topic.id)}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div className="topic-title-line">
                            <span className="toc-roman">{toRoman(idx + 1)}.</span>
                            <span className="topic-name">{topic.title}</span>
                          </div>
                          <p className="topic-oneline">{oneLineSummary}</p>
                        </div>
                        <ChevronDown
                          size={18}
                          className={`topic-chevron ${isExpanded ? 'open' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                    </div>

                    <div className="topic-row-actions">
                      <span className="mark-tag">{topic.unit}</span>
                      <StatusBadge status={badgeStatus} />
                      <button
                        type="button"
                        className={isAttentionRow ? 'btn-row-primary' : 'btn-ghost'}
                        onClick={() => onLearnTopic(topic)}
                      >
                        {isAttentionRow ? 'Study notes →' : 'Study notes'}
                      </button>
                    </div>
                  </div>

                  <div
                    id={`topic-panel-${topic.id}`}
                    className={`accordion-grid ${isExpanded ? 'open' : ''}`}
                    aria-hidden={!isExpanded}
                  >
                    <div className="accordion-inner">
                      <div className="topic-details">
                        {rawSubtopics.length > 0 && (
                          <div>
                            <span className="q-meta">Subtopics</span>
                            <ul className="subtopic-list">
                              {rawSubtopics.map((item, sIdx) => (
                                <li key={sIdx}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {topic.evidenceFromNotes && (
                          <p className="topic-detail-copy">
                            <strong>Found in your notes:</strong>{' '}
                            <MathMarkdown inline content={topic.evidenceFromNotes} />
                          </p>
                        )}

                        {topic.missingGaps && (
                          <p className="topic-detail-copy" style={{ color: 'var(--red)' }}>
                            <strong>Missing from notes:</strong>{' '}
                            <MathMarkdown inline content={topic.missingGaps} />
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      <aside className="note" aria-label="Recommended next step">
        <p className="note-title">Next step</p>
        <p style={{ margin: '0 0 16px', fontSize: '0.95rem', lineHeight: 1.5 }}>
          {focusTopic
            ? focusTopic.coverageStatus === 'not_covered'
              ? `Fill the gap first: read notes for "${focusTopic.title}".`
              : `Up next: study "${focusTopic.title}" and check it off as learned.`
            : 'Open Study notes to generate clear chapter explanations.'}
        </p>
        <button
          type="button"
          className="go"
          onClick={() => (focusTopic ? onLearnTopic(focusTopic) : onGoToNotes?.())}
        >
          Study next topic →
        </button>
      </aside>
    </div>
  );
}
