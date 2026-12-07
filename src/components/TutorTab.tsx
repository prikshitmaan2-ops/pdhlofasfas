import { ChevronDown, Copy, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NotesFollowUp, SubjectWorkspace, SubtopicNote, SyllabusTopic, TopicStudyNotes } from '../../shared/types';
import { api } from '../api';
import { DiagramFigure } from './DiagramFigure';
import { MathMarkdown } from './MathMarkdown';
import { OnboardingEmpty, StatusBadge } from './OnboardingEmpty';

interface Props {
  subject: SubjectWorkspace;
  selectedTopic: SyllabusTopic | null;
  onSelectTopic: (t: SyllabusTopic | null) => void;
  onSubjectUpdate: (s: SubjectWorkspace) => void;
  onNavigateTab?: (tab: 'materials' | 'syllabus' | 'formulas' | 'flashcards' | 'tests') => void;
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

export function TutorTab({
  subject,
  selectedTopic,
  onSelectTopic,
  onSubjectUpdate,
  onNavigateTab,
  onError,
}: Props) {
  const [customTopic, setCustomTopic] = useState('');
  const [generating, setGenerating] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);

  // Per-subtopic follow-up inputs & quoted snippets
  const [followUpInputs, setFollowUpInputs] = useState<Record<string, string>>({});
  const [quotedSnippets, setQuotedSnippets] = useState<Record<string, string>>({});
  const [minimizedFollowUps, setMinimizedFollowUps] = useState<Record<string, boolean>>({});
  const [askingKey, setAskingKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  function toggleFollowUpMinimized(id: string) {
    setMinimizedFollowUps((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function setFollowUpsGroupMinimized(items: NotesFollowUp[], minimize: boolean) {
    setMinimizedFollowUps((prev) => {
      const next = { ...prev };
      for (const item of items) next[item.id] = minimize;
      return next;
    });
  }

  function renderFollowUpItems(items: NotesFollowUp[]) {
    return (
      <div className="followup-list">
        {items.map((fu) => {
          const isMinimized = Boolean(minimizedFollowUps[fu.id]);
          return (
            <div key={fu.id} className="followup-item">
              {fu.quotedSnippet && (
                <div className="q-meta" style={{ marginBottom: '4px' }}>
                  Re: {fu.quotedSnippet}
                </div>
              )}
              <button
                type="button"
                className="followup-toggle"
                aria-expanded={!isMinimized}
                aria-controls={`followup-answer-${fu.id}`}
                onClick={() => toggleFollowUpMinimized(fu.id)}
              >
                <div className="followup-q">
                  <strong>Q:</strong> <MathMarkdown inline content={fu.question} />
                </div>
                <span className="followup-toggle-hint">
                  <span>{isMinimized ? 'Show answer' : 'Minimize'}</span>
                  <ChevronDown
                    size={15}
                    className={`topic-chevron ${!isMinimized ? 'open' : ''}`}
                    style={{ marginTop: 0 }}
                    aria-hidden="true"
                  />
                </span>
              </button>
              <div
                id={`followup-answer-${fu.id}`}
                className={`accordion-grid ${!isMinimized ? 'open' : ''}`}
                aria-hidden={isMinimized}
              >
                <div className="accordion-inner">
                  <div className="followup-a">
                    <MathMarkdown content={fu.answer} />
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const activeTopicId =
    selectedTopic?.id || (customTopic.trim() ? `custom:${customTopic.trim()}` : 'general');
  const activeTopicTitle =
    selectedTopic?.title || customTopic.trim() || 'General Subject Review';
  const notesMap = subject.topicNotes || {};
  const activeNotes: TopicStudyNotes | undefined = notesMap[activeTopicId];

  useEffect(() => {
    if (!selectedTopic && !customTopic.trim() && subject.syllabusTopics.length > 0) {
      onSelectTopic(subject.syllabusTopics[0]);
    }
  }, [selectedTopic, customTopic, subject.syllabusTopics, onSelectTopic]);

  const pendingTopics = subject.syllabusTopics.filter((t) => !notesMap[t.id]);

  async function handleGenerateCurrent() {
    setGenerating(true);
    try {
      const res = await api.generateTopicNotes(subject.id, {
        topicId: activeTopicId,
        topicTitle: activeTopicTitle,
        unit: selectedTopic?.unit,
        subtopics: selectedTopic?.subtopics,
      });
      onSubjectUpdate(res.subject);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setGenerating(false);
    }
  }

  async function handleGenerateAllPending() {
    if (pendingTopics.length === 0) return;
    setGenerating(true);
    setBatchProgress({ done: 0, total: pendingTopics.length });
    try {
      for (let i = 0; i < pendingTopics.length; i++) {
        const t = pendingTopics[i];
        const res = await api.generateTopicNotes(subject.id, {
          topicId: t.id,
          topicTitle: t.title,
          unit: t.unit,
          subtopics: t.subtopics,
        });
        onSubjectUpdate(res.subject);
        setBatchProgress({ done: i + 1, total: pendingTopics.length });
      }
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setGenerating(false);
      setBatchProgress(null);
    }
  }

  async function handleAskFollowUp(subtopicId?: string) {
    const key = subtopicId || 'general';
    const question = (followUpInputs[key] || '').trim();
    if (!question) return;

    setAskingKey(key);
    try {
      const res = await api.askNotesFollowUp(subject.id, {
        topicId: activeTopicId,
        subtopicId,
        quotedSnippet: quotedSnippets[key] || undefined,
        question,
      });
      onSubjectUpdate(res.subject);
      setFollowUpInputs((prev) => ({ ...prev, [key]: '' }));
      setQuotedSnippets((prev) => ({ ...prev, [key]: '' }));
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setAskingKey(null);
    }
  }

  function primeQuote(subtopicId: string, snippet: string) {
    setQuotedSnippets((prev) => ({ ...prev, [subtopicId]: snippet }));
    const el = document.getElementById(`followup-input-${subtopicId}`);
    el?.focus();
  }

  function handleCopyNotes() {
    if (!activeNotes) return;
    const md = [
      `# ${activeNotes.topicTitle} (${activeNotes.unit})`,
      activeNotes.overview,
      ...activeNotes.subtopicNotes.map((s, idx) =>
        [
          `## ${toRoman(idx + 1)}. ${s.title}`,
          s.bigIdea ? `> **Big Idea:** ${s.bigIdea}` : '',
          s.explanation,
          ...s.formulas.map(
            (f) => `**${f.name}**\n$$${f.latex}$$\n- Variables: ${f.variables}`
          ),
          s.workedExample ? `### Worked Example\n${s.workedExample}` : '',
          s.examTips.length ? `### Exam Tips\n${s.examTips.map((t) => `- ${t}`).join('\n')}` : '',
          s.addOns?.length
            ? `### Add-Ons (Not in uploaded notes)\n${s.addOns.map((a) => `- ${a}`).join('\n')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n')
      ),
      activeNotes.keyTakeaways.length
        ? `## Key Takeaways\n${activeNotes.keyTakeaways.map((k) => `- ${k}`).join('\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n---\n\n');

    navigator.clipboard.writeText(md);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  const subtopicsCount = activeNotes?.subtopicNotes.length || 0;
  const formulasCount =
    activeNotes?.subtopicNotes.reduce((acc, s) => acc + s.formulas.length, 0) || 0;
  const figuresCount =
    activeNotes?.subtopicNotes.filter((s) => Boolean(s.figure)).length || 0;

  if (subject.materials.length === 0) {
    return <OnboardingEmpty onAction={() => onNavigateTab?.('materials')} />;
  }

  return (
    <div className={activeNotes ? 'workspace' : undefined}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', minWidth: 0 }}>
        <section className="sheet">
          <div className="q">
            <div className="q-head">
              <div className="q-title">
                <span className="q-num">1.</span>
                <span className="q-label">Topics and study booklet</span>
              </div>
              <div className="row">
                <span className="q-meta">
                  {subject.syllabusTopics.length - pendingTopics.length} of{' '}
                  {subject.syllabusTopics.length} ready
                </span>
                {pendingTopics.length > 0 && (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={handleGenerateAllPending}
                    disabled={generating}
                  >
                    {batchProgress
                      ? `Generating ${batchProgress.done} of ${batchProgress.total}...`
                      : `Generate all (${pendingTopics.length})`}
                  </button>
                )}
              </div>
            </div>

            {subject.syllabusTopics.length > 0 && (
              <ol className="toc" style={{ marginBottom: '16px' }}>
                {subject.syllabusTopics.map((t, idx) => {
                  const hasNotes = Boolean(notesMap[t.id]);
                  const isActive = selectedTopic?.id === t.id;
                  return (
                    <li
                      key={t.id}
                      className="toc-item"
                      style={{
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        borderLeft: isActive ? '4px solid var(--hl)' : '4px solid transparent',
                        background: isActive
                          ? 'color-mix(in srgb, var(--ink) 6%, var(--sheet))'
                          : 'transparent',
                        paddingLeft: '12px',
                        paddingRight: '8px',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTopic(t);
                          setCustomTopic('');
                        }}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          padding: 0,
                          textAlign: 'left',
                          display: 'flex',
                          gap: '10px',
                          alignItems: 'baseline',
                          flex: '1 1 240px',
                        }}
                      >
                        <span className="toc-roman">{toRoman(idx + 1)}.</span>
                        <div>
                          <strong>{t.title}</strong>
                          {t.subtopics.length > 0 && (
                            <div className="muted" style={{ fontSize: '0.875rem', marginTop: '2px' }}>
                              {t.subtopics.length} subtopics
                            </div>
                          )}
                        </div>
                      </button>

                      <div className="row">
                        <span className="mark-tag">{t.unit}</span>
                        {hasNotes ? (
                          <StatusBadge status="covered" label="Notes ready" />
                        ) : (
                          <span className="mark-tag">Pending</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

            <div>
              <label
                className="q-meta"
                htmlFor="notes-custom-topic"
                style={{ display: 'block', marginBottom: '4px' }}
              >
                Or enter any custom topic
              </label>
              <input
                id="notes-custom-topic"
                className="line"
                placeholder="e.g. Laplace transforms or gradient descent"
                value={customTopic}
                onChange={(e) => {
                  setCustomTopic(e.target.value);
                  if (e.target.value.trim()) onSelectTopic(null);
                }}
              />
            </div>
          </div>
        </section>

        <section className="sheet">
          {!activeNotes ? (
            <div className="q">
              <div className="q-head">
                <div className="q-title">
                  <span className="q-num">2.</span>
                  <span className="q-label">{activeTopicTitle}</span>
                </div>
              </div>
              <p className="muted" style={{ marginBottom: '24px', maxWidth: '65ch' }}>
                No study notes generated for this topic yet. Generate plain-language explanations, worked examples, and key formulas.
              </p>
              <button
                type="button"
                className="btn-cta"
                onClick={handleGenerateCurrent}
                disabled={generating}
              >
                {generating ? 'Writing study notes...' : 'Generate study notes →'}
              </button>
            </div>
          ) : (
            <>
              <div className="q">
                <div className="q-head">
                  <div className="q-title">
                    <span className="q-num">§</span>
                    <span className="q-label">{activeNotes.topicTitle}</span>
                  </div>
                  <div className="row">
                    <span className="mark-tag">{activeNotes.unit}</span>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={handleGenerateCurrent}
                      disabled={generating}
                    >
                      <RefreshCw size={14} aria-hidden="true" />
                      <span>{generating ? 'Regenerating...' : 'Regenerate'}</span>
                    </button>
                    <button type="button" className="link-btn" onClick={handleCopyNotes}>
                      <Copy size={14} aria-hidden="true" />
                      <span>{copied ? 'Copied' : 'Copy Markdown'}</span>
                    </button>
                  </div>
                </div>
                {activeNotes.overview && (
                  <div className="big-idea">
                    <span className="q-meta" style={{ display: 'block', marginBottom: '4px' }}>
                      Big picture
                    </span>
                    <MathMarkdown content={activeNotes.overview} />
                  </div>
                )}
              </div>

              {activeNotes.subtopicNotes.map((sub: SubtopicNote, idx: number) => {
                const fKey = sub.id;
                const quote = quotedSnippets[fKey];
                const isAsking = askingKey === fKey;

                return (
                  <article key={sub.id} className="q">
                    <div className="q-head">
                      <div className="q-title">
                        <span className="q-num">{toRoman(idx + 1)}.</span>
                        <span className="q-label">
                          <MathMarkdown inline content={sub.title} />
                        </span>
                      </div>
                      <button
                        type="button"
                        className="stamp"
                        onClick={() => primeQuote(sub.id, sub.title)}
                      >
                        Ask Follow-up ↓
                      </button>
                    </div>

                    {sub.bigIdea && (
                      <div className="note-callout">
                        <span className="mark-tag hl" style={{ marginBottom: '0.35rem' }}>
                          CORE IDEA
                        </span>
                        <MathMarkdown content={sub.bigIdea} />
                      </div>
                    )}

                    <div style={{ marginBottom: '1rem' }}>
                      <MathMarkdown content={sub.explanation} />
                    </div>

                    {sub.formulas.length > 0 && (
                      <div style={{ marginBottom: '1rem' }}>
                        <span className="q-meta" style={{ display: 'block', marginBottom: '0.4rem' }}>
                          Relevant Formulas
                        </span>
                        {sub.formulas.map((f, fi) => (
                          <div key={fi} className="formula-mono">
                            <div className="between" style={{ marginBottom: '0.25rem' }}>
                              <div className="row">
                                <strong><MathMarkdown inline content={f.name} /></strong>
                                {f.isAddOn && (
                                  <span className="mark-tag" title="Added for context — not in your uploaded notes">
                                    ADD-ON
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                className="stamp"
                                style={{ padding: '0.2rem 0.5rem', fontSize: '0.68rem' }}
                                onClick={() => primeQuote(sub.id, `${f.name}: ${f.latex}`)}
                              >
                                Ask about formula
                              </button>
                            </div>
                            <MathMarkdown content={`$$\n${f.latex}\n$$`} />
                            {f.variables && (
                              <div className="formula-meta">
                                <strong>Variables:</strong> <MathMarkdown inline content={f.variables} />
                              </div>
                            )}
                            {f.whenToUse && (
                              <div className="formula-meta muted">
                                <strong>When to use:</strong> <MathMarkdown inline content={f.whenToUse} />
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {sub.figure && <DiagramFigure figure={sub.figure} />}

                    {sub.workedExample && (
                      <div className="worked-box">
                        <div className="between" style={{ marginBottom: '0.35rem' }}>
                          <span className="q-meta">Worked Example</span>
                          <button
                            type="button"
                            className="stamp"
                            style={{ padding: '0.2rem 0.5rem', fontSize: '0.68rem' }}
                            onClick={() =>
                              primeQuote(
                                sub.id,
                                `Worked Example in ${sub.title}: ${sub.workedExample?.slice(0, 120)}`
                              )
                            }
                          >
                            Ask about step
                          </button>
                        </div>
                        <MathMarkdown content={sub.workedExample} />
                      </div>
                    )}

                    {sub.examTips.length > 0 && (
                      <div className="tips-box">
                        <span className="q-meta" style={{ display: 'block', marginBottom: '0.35rem' }}>
                          Exam Tips &amp; Watch-outs
                        </span>
                        <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
                          {sub.examTips.map((tip, ti) => (
                            <li key={ti} style={{ marginBottom: '0.2rem' }}>
                              <MathMarkdown inline content={tip} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {sub.addOns && sub.addOns.length > 0 && (
                      <div className="addon-box">
                        <div className="row" style={{ marginBottom: '0.35rem' }}>
                          <span className="mark-tag">ADD-ON</span>
                          <span className="q-meta">
                            Not mentioned in your uploaded notes (extra context)
                          </span>
                        </div>
                        <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
                          {sub.addOns.map((ao, ai) => (
                            <li key={ai} style={{ marginBottom: '0.2rem' }}>
                              <MathMarkdown inline content={ao} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Inline follow-up Q&As anchored to this subtopic */}
                    <div className="followup-box">
                      <div className="between" style={{ marginBottom: '8px' }}>
                        <span className="q-meta">
                          Follow-up Q&amp;A on {sub.title}
                        </span>
                        {sub.followUps.length > 1 && (() => {
                          const allMin = sub.followUps.every((fu) => minimizedFollowUps[fu.id]);
                          return (
                            <button
                              type="button"
                              className="link-btn"
                              style={{ fontSize: '0.8125rem' }}
                              onClick={() => setFollowUpsGroupMinimized(sub.followUps, !allMin)}
                            >
                              {allMin ? 'Expand all answers' : 'Minimize all answers'}
                            </button>
                          );
                        })()}
                      </div>

                      {sub.followUps.length > 0 && renderFollowUpItems(sub.followUps)}

                      {quote && (
                        <div className="between" style={{ marginBottom: '0.45rem' }}>
                          <span className="mark-tag hl">Asking about: {quote.slice(0, 60)}</span>
                          <button
                            type="button"
                            className="stamp"
                            style={{ padding: '0.15rem 0.45rem', fontSize: '0.68rem' }}
                            onClick={() =>
                              setQuotedSnippets((prev) => ({ ...prev, [fKey]: '' }))
                            }
                          >
                            Clear
                          </button>
                        </div>
                      )}

                      <form
                        className="row"
                        style={{ alignItems: 'flex-end' }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleAskFollowUp(sub.id);
                        }}
                      >
                        <input
                          id={`followup-input-${sub.id}`}
                          className="line"
                          style={{ flex: 1, fontSize: '1.05rem' }}
                          placeholder={`Ask any doubt on ${sub.title}...`}
                          value={followUpInputs[fKey] || ''}
                          onChange={(e) =>
                            setFollowUpInputs((prev) => ({ ...prev, [fKey]: e.target.value }))
                          }
                        />
                        <button
                          type="submit"
                          className="stamp active"
                          disabled={isAsking || !(followUpInputs[fKey] || '').trim()}
                        >
                          {isAsking ? 'Answering...' : 'Ask'}
                        </button>
                      </form>
                    </div>
                  </article>
                );
              })}

              {activeNotes.keyTakeaways.length > 0 && (
                <div className="q">
                  <div className="q-head">
                    <div className="q-title">
                      <span className="q-num">★</span>
                      <span className="q-label">Quick Revision Takeaways</span>
                    </div>
                  </div>
                  <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                    {activeNotes.keyTakeaways.map((kt, i) => (
                      <li key={i} style={{ marginBottom: '0.3rem' }}>
                        <MathMarkdown inline content={kt} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="q">
                <div className="q-head">
                  <div className="q-title">
                    <span className="q-num">?</span>
                    <span className="q-label">General follow-up on {activeNotes.topicTitle}</span>
                  </div>
                  {activeNotes.generalFollowUps.length > 1 && (() => {
                    const allMin = activeNotes.generalFollowUps.every(
                      (fu) => minimizedFollowUps[fu.id]
                    );
                    return (
                      <button
                        type="button"
                        className="link-btn"
                        style={{ fontSize: '0.8125rem' }}
                        onClick={() =>
                          setFollowUpsGroupMinimized(activeNotes.generalFollowUps, !allMin)
                        }
                      >
                        {allMin ? 'Expand all answers' : 'Minimize all answers'}
                      </button>
                    );
                  })()}
                </div>

                {activeNotes.generalFollowUps.length > 0 && (
                  <div style={{ marginBottom: '12px' }}>
                    {renderFollowUpItems(activeNotes.generalFollowUps)}
                  </div>
                )}

                <form
                  className="row"
                  style={{ alignItems: 'flex-end' }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAskFollowUp(undefined);
                  }}
                >
                  <input
                    className="line"
                    style={{ flex: 1, fontSize: '1.05rem' }}
                    placeholder="Ask anything else about these notes..."
                    value={followUpInputs.general || ''}
                    onChange={(e) =>
                      setFollowUpInputs((prev) => ({ ...prev, general: e.target.value }))
                    }
                  />
                  <button
                    type="submit"
                    className="stamp active"
                    disabled={askingKey === 'general' || !(followUpInputs.general || '').trim()}
                  >
                    {askingKey === 'general' ? 'Answering...' : 'Ask'}
                  </button>
                </form>
              </div>
            </>
          )}
        </section>
      </div>

      {activeNotes && (
        <aside className="note" aria-label="Next step">
          <p className="note-title">Study notes</p>
          <p style={{ margin: '0 0 16px', fontSize: '0.95rem', lineHeight: 1.5 }}>
            {subtopicsCount} subtopics covered, with {formulasCount}{' '}
            {formulasCount === 1 ? 'formula' : 'formulas'} and {figuresCount}{' '}
            {figuresCount === 1 ? 'diagram' : 'diagrams'}.
          </p>

          <button
            type="button"
            className="go"
            disabled={generating}
            onClick={() => (onNavigateTab ? onNavigateTab('flashcards') : handleGenerateCurrent())}
          >
            {onNavigateTab ? 'Next: Practice flashcards →' : 'Regenerate topic notes'}
          </button>
        </aside>
      )}
    </div>
  );
}
