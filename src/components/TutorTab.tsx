import { useEffect, useState } from 'react';
import { SubjectWorkspace, SubtopicNote, SyllabusTopic, TopicStudyNotes } from '../../shared/types';
import { api } from '../api';
import { DiagramFigure } from './DiagramFigure';
import { MathMarkdown } from './MathMarkdown';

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
  const [askingKey, setAskingKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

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

  return (
    <div className="workspace">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem', minWidth: 0 }}>
        <section className="sheet">
          <div className="q">
            <div className="q-head">
              <div className="q-title">
                <span className="q-num">1.</span>
                <span className="q-label">Topics &amp; Study Booklet Coverage</span>
              </div>
              <span className="q-meta">
                {subject.syllabusTopics.length - pendingTopics.length}/
                {subject.syllabusTopics.length} topics have notes
              </span>
            </div>

            {subject.syllabusTopics.length > 0 && (
              <ol className="toc" style={{ marginBottom: '1rem' }}>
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
                        background: isActive
                          ? 'color-mix(in srgb, var(--hl) 26%, transparent)'
                          : 'transparent',
                        paddingLeft: '0.45rem',
                        paddingRight: '0.45rem',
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
                          gap: '0.65rem',
                          alignItems: 'baseline',
                          flex: '1 1 240px',
                        }}
                      >
                        <span className="toc-roman">{toRoman(idx + 1)}.</span>
                        <div>
                          <strong className={isActive ? 'hl-underline' : ''}>{t.title}</strong>
                          {t.subtopics.length > 0 && (
                            <div className="q-meta" style={{ marginTop: '0.15rem' }}>
                              {t.subtopics.length} subtopics: {t.subtopics.slice(0, 3).join(', ')}
                              {t.subtopics.length > 3 ? '...' : ''}
                            </div>
                          )}
                        </div>
                      </button>

                      <div className="row">
                        <span className="mark-tag">{t.unit}</span>
                        <span className={`mark-tag ${hasNotes ? 'hl' : ''}`}>
                          {hasNotes ? 'NOTES READY' : 'PENDING'}
                        </span>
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
                style={{ display: 'block', marginBottom: '0.25rem' }}
              >
                Or write any custom topic for full study notes
              </label>
              <input
                id="notes-custom-topic"
                className="line"
                placeholder="e.g. Laplace Transforms or Neural Network Backpropagation"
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
              <p className="empty-line" style={{ marginBottom: '0.85rem' }}>
                {subject.materials.length === 0
                  ? 'Upload your notes or syllabus first in 01 Upload Files, then come back to generate structured study notes.'
                  : 'No study notes generated for this topic yet. Click below to build complete subtopic explanations with formulas and diagrams.'}
              </p>
              {subject.materials.length === 0 ? (
                onNavigateTab && (
                  <button
                    type="button"
                    className="stamp active"
                    onClick={() => onNavigateTab('materials')}
                  >
                    ← Go to 01 Upload Files
                  </button>
                )
              ) : (
                <button
                  type="button"
                  className="stamp active"
                  onClick={handleGenerateCurrent}
                  disabled={generating}
                >
                  {generating ? 'Writing Study Notes...' : 'Generate Study Notes for This Topic →'}
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="q">
                <div className="q-head">
                  <div className="q-title">
                    <span className="q-num">§</span>
                    <span className="q-label">{activeNotes.topicTitle}</span>
                  </div>
                  <span className="mark-tag hl">{activeNotes.unit}</span>
                </div>
                {activeNotes.overview && (
                  <div className="big-idea">
                    <span className="q-meta" style={{ display: 'block', marginBottom: '0.25rem' }}>
                      Big Picture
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
                      <span className="q-meta" style={{ display: 'block', marginBottom: '0.5rem' }}>
                        Follow-up Q&amp;A on {sub.title}
                      </span>

                      {sub.followUps.length > 0 && (
                        <div className="followup-list">
                          {sub.followUps.map((fu) => (
                            <div key={fu.id} className="followup-item">
                              {fu.quotedSnippet && (
                                <div className="q-meta" style={{ marginBottom: '0.25rem' }}>
                                  Re: {fu.quotedSnippet}
                                </div>
                              )}
                              <div className="followup-q">
                                <strong>Q:</strong> <MathMarkdown inline content={fu.question} />
                              </div>
                              <div className="followup-a">
                                <MathMarkdown content={fu.answer} />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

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
                    <span className="q-label">General Follow-up on {activeNotes.topicTitle}</span>
                  </div>
                </div>

                {activeNotes.generalFollowUps.length > 0 && (
                  <div className="followup-list" style={{ marginBottom: '0.75rem' }}>
                    {activeNotes.generalFollowUps.map((fu) => (
                      <div key={fu.id} className="followup-item">
                        <div className="followup-q">
                          <strong>Q:</strong> {fu.question}
                        </div>
                        <div className="followup-a">
                          <MathMarkdown content={fu.answer} />
                        </div>
                      </div>
                    ))}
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

      <aside className="note">
        <p className="note-title">Study Notes</p>
        <ul className="note-list">
          <li className="note-row">
            <span className="note-key">Topic</span>
            <span className="note-val">{activeTopicTitle}</span>
          </li>
          <li className="note-row">
            <span className="note-key">Subtopics</span>
            <span className="note-val">{subtopicsCount}</span>
          </li>
          <li className="note-row">
            <span className="note-key">Formulas</span>
            <span className="note-val">{formulasCount}</span>
          </li>
          <li className="note-row">
            <span className="note-key">Figures</span>
            <span className="note-val">{figuresCount}</span>
          </li>
        </ul>

        <button
          type="button"
          className="go"
          onClick={handleGenerateCurrent}
          disabled={generating}
        >
          {batchProgress
            ? `Generating ${batchProgress.done}/${batchProgress.total}...`
            : generating
              ? 'Writing Notes...'
              : activeNotes
                ? 'Regenerate Topic Notes'
                : 'Generate Study Notes'}
        </button>

        {pendingTopics.length > 0 && (
          <button
            type="button"
            className="note-secondary"
            onClick={handleGenerateAllPending}
            disabled={generating}
          >
            Generate All Pending ({pendingTopics.length})
          </button>
        )}

        {activeNotes && (
          <button type="button" className="note-secondary" onClick={handleCopyNotes}>
            {copied ? 'Copied Notes!' : 'Copy Notes as Markdown'}
          </button>
        )}

        {activeNotes && onNavigateTab && (
          <button
            type="button"
            className="note-secondary"
            onClick={() => onNavigateTab('flashcards')}
          >
            Next: Practice Flashcards →
          </button>
        )}
      </aside>
    </div>
  );
}
