import { useEffect, useState } from 'react';
import { CustomTest, SubjectWorkspace, TestQuestionType } from '../../shared/types';
import { api } from '../api';
import { MathMarkdown } from './MathMarkdown';
import { OnboardingEmpty, StatusBadge } from './OnboardingEmpty';

interface Props {
  subject: SubjectWorkspace;
  onSubjectUpdate: (s: SubjectWorkspace) => void;
  onError: (msg: string) => void;
}

const QUESTION_TYPE_LABELS: Record<TestQuestionType, string> = {
  mcq: 'Multiple Choice',
  short_answer: 'Short Answer',
  numerical: 'Numerical / Problem',
  long_answer: 'Long Answer / Derivation',
};

const DIFFICULTIES: Array<{ id: 'easy' | 'medium' | 'hard' | 'exam_level'; label: string }> = [
  { id: 'easy', label: 'Easy' },
  { id: 'medium', label: 'Medium' },
  { id: 'hard', label: 'Hard' },
  { id: 'exam_level', label: 'Exam-Level' },
];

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

export function TestsTab({ subject, onSubjectUpdate, onError }: Props) {
  const [title, setTitle] = useState('Practice Mock Test');
  const [selectedTopics, setSelectedTopics] = useState<string[]>([]);
  const [questionTypes, setQuestionTypes] = useState<TestQuestionType[]>(['mcq', 'short_answer', 'numerical']);
  const [questionCount, setQuestionCount] = useState(6);
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard' | 'exam_level'>('exam_level');
  const [durationMinutes, setDurationMinutes] = useState(20);
  const [generating, setGenerating] = useState(false);

  const [activeTestId, setActiveTestId] = useState<string | null>(subject.tests[0]?.id || null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [grading, setGrading] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  const activeTest: CustomTest | null =
    subject.tests.find((t) => t.id === activeTestId) || subject.tests[0] || null;

  useEffect(() => {
    if (secondsLeft === null || secondsLeft <= 0) return;
    const timer = setInterval(() => {
      setSecondsLeft((s) => (s !== null && s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [secondsLeft]);

  function toggleType(t: TestQuestionType) {
    setQuestionTypes((prev) =>
      prev.includes(t) ? (prev.length > 1 ? prev.filter((x) => x !== t) : prev) : [...prev, t]
    );
  }

  function toggleTopic(titleStr: string) {
    setSelectedTopics((prev) =>
      prev.includes(titleStr) ? prev.filter((t) => t !== titleStr) : [...prev, titleStr]
    );
  }

  async function handleGenerate() {
    setGenerating(true);
    try {
      const res = await api.generateTest(subject.id, {
        title,
        topics: selectedTopics,
        questionTypes,
        questionCount,
        difficulty,
        durationMinutes,
      });
      onSubjectUpdate(res.subject);
      setActiveTestId(res.test.id);
      setAnswers({});
      setSecondsLeft(res.test.durationMinutes * 60);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setGenerating(false);
    }
  }

  async function handleSubmitGrade() {
    if (!activeTest) return;
    setGrading(true);
    try {
      const res = await api.gradeTest(subject.id, activeTest.id, answers);
      onSubjectUpdate(res.subject);
      setSecondsLeft(null);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setGrading(false);
    }
  }

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  if (subject.materials.length === 0) {
    return <OnboardingEmpty />;
  }

  return (
    <div className={subject.tests.length > 0 ? 'workspace' : undefined}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', minWidth: 0 }}>
        <section className="sheet">
          <div className="q">
            <div className="q-head">
              <div className="q-title">
                <span className="q-num">1.</span>
                <span className="q-label">Test paper title</span>
              </div>
            </div>
            <input
              aria-label="Test Title"
              className="line"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="q">
            <div className="q-head">
              <div className="q-title">
                <span className="q-num">2.</span>
                <span className="q-label">Length &amp; Time Allowance</span>
              </div>
            </div>
            <p className="sentence-blank" style={{ margin: 0 }}>
              Generate
              <input
                type="number"
                aria-label="Number of questions"
                className="line line-inline"
                min={1}
                max={25}
                value={questionCount}
                onChange={(e) => setQuestionCount(Number(e.target.value))}
              />
              questions in
              <input
                type="number"
                aria-label="Duration in minutes"
                className="line line-inline"
                min={5}
                max={180}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
              />
              minutes.
            </p>
          </div>

          <div className="q">
            <div className="q-head">
              <div className="q-title">
                <span className="q-num">3.</span>
                <span className="q-label">Difficulty Standard</span>
              </div>
            </div>
            <div className="stamps" role="group" aria-label="Difficulty">
              {DIFFICULTIES.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className={`stamp ${difficulty === d.id ? 'active' : ''}`}
                  aria-pressed={difficulty === d.id}
                  onClick={() => setDifficulty(d.id)}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div className="q">
            <div className="q-head">
              <div className="q-title">
                <span className="q-num">4.</span>
                <span className="q-label">Question Formats</span>
              </div>
            </div>
            <div className="row" style={{ gap: '1.15rem' }}>
              {(Object.keys(QUESTION_TYPE_LABELS) as TestQuestionType[]).map((qt) => {
                const checked = questionTypes.includes(qt);
                return (
                  <label key={qt} className="tick">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleType(qt)}
                    />
                    <span className="tick-box" aria-hidden="true">
                      {checked ? '✓' : ''}
                    </span>
                    <span className="tick-text">{QUESTION_TYPE_LABELS[qt]}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {subject.syllabusTopics.length > 0 && (
            <div className="q">
              <div className="q-head">
                <div className="q-title">
                  <span className="q-num">5.</span>
                  <span className="q-label">Topics Included</span>
                </div>
                <span className="q-meta">
                  {selectedTopics.length === 0 ? 'All syllabus topics' : `${selectedTopics.length} selected`}
                </span>
              </div>

              <ol className="toc">
                {subject.syllabusTopics.map((t, idx) => {
                  const checked = selectedTopics.includes(t.title);
                  return (
                    <li key={t.id} className="toc-item">
                      <span className="toc-roman">{toRoman(idx + 1)}.</span>
                      <label className="tick" style={{ flex: 1 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTopic(t.title)}
                        />
                        <span className="tick-box" aria-hidden="true">
                          {checked ? '✓' : ''}
                        </span>
                        <span className="tick-text">{t.title}</span>
                      </label>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          {subject.tests.length === 0 && (
            <div className="q">
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn-cta" onClick={handleGenerate} disabled={generating}>
                  {generating ? 'Printing paper...' : 'Generate practice test →'}
                </button>
              </div>
            </div>
          )}
        </section>

        {subject.tests.length > 0 && activeTest && (
          <section className="sheet">
            <div className="q">
              <div className="between">
                <div className="row">
                  <select
                    aria-label="Select test"
                    className="exam-select"
                    style={{ width: 'auto', minWidth: 230 }}
                    value={activeTest.id}
                    onChange={(e) => {
                      setActiveTestId(e.target.value);
                      setAnswers({});
                      setSecondsLeft(null);
                    }}
                  >
                    {subject.tests.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title} ({t.questions.length} Qs)
                      </option>
                    ))}
                  </select>
                  <span className="mark-tag">{activeTest.difficulty}</span>
                </div>

                {secondsLeft !== null ? (
                  <span className="mark-tag">Time left: {formatTimer(secondsLeft)}</span>
                ) : (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setSecondsLeft(activeTest.durationMinutes * 60)}
                  >
                    Start {activeTest.durationMinutes}m timer
                  </button>
                )}
              </div>

              {activeTest.lastAttempt && (
                <div
                  style={{
                    marginTop: '16px',
                    padding: '16px',
                    border: '2px solid var(--ink)',
                    background: 'color-mix(in srgb, var(--ink) 6%, var(--sheet))',
                  }}
                >
                  <div className="between">
                    <strong>
                      Graded score: {activeTest.lastAttempt.totalScore} of{' '}
                      {activeTest.lastAttempt.maxTotalScore}
                    </strong>
                    <span className="mark-tag">
                      {Math.round(
                        (activeTest.lastAttempt.totalScore /
                          Math.max(1, activeTest.lastAttempt.maxTotalScore)) *
                          100
                      )}
                      %
                    </span>
                  </div>
                  <p style={{ margin: '8px 0 0', fontSize: '0.9375rem', maxWidth: '65ch' }}>
                    {activeTest.lastAttempt.overallFeedback}
                  </p>
                </div>
              )}
            </div>

            {activeTest.questions.map((q, idx) => {
              const graded = activeTest.lastAttempt?.results.find((r) => r.questionId === q.id);
              return (
                <div key={q.id} className="q">
                  <div className="q-head">
                    <div className="q-title">
                      <span className="q-num">Q{idx + 1}.</span>
                      <span className="q-label">{q.topic}</span>
                    </div>
                    <span className="q-meta">
                      {QUESTION_TYPE_LABELS[q.type]} · {q.marks} marks
                    </span>
                  </div>

                  <MathMarkdown content={q.question} />

                  <div style={{ marginTop: '0.85rem' }}>
                    {q.type === 'mcq' && q.options ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {q.options.map((opt, oi) => {
                          const selected = answers[q.id] === opt;
                          return (
                            <label
                              key={oi}
                              className="tick"
                              style={{
                                border: '1.5px solid var(--ink)',
                                padding: '0.55rem 0.75rem',
                                background: selected ? 'var(--hl)' : 'transparent',
                                color: selected ? 'var(--on-hl)' : 'var(--ink)',
                              }}
                            >
                              <input
                                type="radio"
                                name={`q-${q.id}`}
                                checked={selected}
                                onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                              />
                              <span className="tick-box" aria-hidden="true">
                                {selected ? '✓' : ''}
                              </span>
                              <span className="tick-text" style={{ color: 'inherit' }}>
                                <MathMarkdown content={opt} />
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <textarea
                        className="exam-textarea"
                        placeholder="Write your answer or derivation steps here..."
                        value={answers[q.id] || ''}
                        onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      />
                    )}
                  </div>

                  {graded && (
                    <div
                      style={{
                        marginTop: '0.85rem',
                        padding: '0.75rem 0.9rem',
                        border: `2px solid ${graded.isCorrect ? 'var(--ink)' : 'var(--red)'}`,
                      }}
                    >
                      <div className="row" style={{ marginBottom: '8px' }}>
                        <StatusBadge
                          status={graded.isCorrect ? 'covered' : 'missing'}
                          label={`${graded.isCorrect ? 'Correct' : 'Review'} · ${graded.score} of ${graded.maxScore}`}
                        />
                      </div>
                      <p style={{ margin: '6px 0' }}>
                        <MathMarkdown inline content={graded.feedback} />
                      </p>
                      <div className="muted" style={{ fontSize: '0.9375rem', maxWidth: '65ch' }}>
                        <strong>Model answer:</strong> <MathMarkdown content={q.correctAnswer} />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            <div className="q">
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn-row-primary"
                  onClick={handleSubmitGrade}
                  disabled={grading}
                >
                  {grading ? 'Grading answers...' : 'Submit and grade paper'}
                </button>
              </div>
            </div>
          </section>
        )}
      </div>

      {subject.tests.length > 0 && (
        <aside className="note" aria-label="Paper blueprint actions">
          <p className="note-title">Paper blueprint</p>
          <p style={{ margin: '0 0 16px', fontSize: '0.95rem', lineHeight: 1.5 }}>
            {questionCount} questions, {durationMinutes} minutes,{' '}
            {DIFFICULTIES.find((d) => d.id === difficulty)?.label.toLowerCase()} level.
          </p>
          <button type="button" className="go" onClick={handleGenerate} disabled={generating}>
            {generating ? 'Printing paper...' : 'Generate custom test'}
          </button>
        </aside>
      )}
    </div>
  );
}
