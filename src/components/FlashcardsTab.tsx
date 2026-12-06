import { useEffect, useMemo, useState } from 'react';
import { SubjectWorkspace } from '../../shared/types';
import { api } from '../api';
import { MathMarkdown } from './MathMarkdown';

interface Props {
  subject: SubjectWorkspace;
  onSubjectUpdate: (s: SubjectWorkspace) => void;
  onError: (msg: string) => void;
}

const FOCUS_OPTIONS: Array<{
  id: 'balanced' | 'formulas' | 'definitions' | 'exam_traps';
  label: string;
}> = [
  { id: 'balanced', label: 'Balanced' },
  { id: 'formulas', label: 'Formulas' },
  { id: 'definitions', label: 'Definitions' },
  { id: 'exam_traps', label: 'Exam Traps' },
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

export function FlashcardsTab({ subject, onSubjectUpdate, onError }: Props) {
  const [selectedTopics, setSelectedTopics] = useState<string[]>([]);
  const [count, setCount] = useState(10);
  const [focusMode, setFocusMode] = useState<'balanced' | 'formulas' | 'definitions' | 'exam_traps'>('balanced');
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [loading, setLoading] = useState(false);

  const [filterTopic, setFilterTopic] = useState('ALL');
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);

  useEffect(() => {
    setSelectedTopics([]);
    setFilterTopic('ALL');
    setIndex(0);
    setFlipped(false);
    setShowHint(false);
  }, [subject.id]);

  const availableTopics = useMemo(
    () => subject.syllabusTopics.map((t) => t.title),
    [subject.syllabusTopics]
  );

  const deck = useMemo(() => {
    if (filterTopic === 'ALL') return subject.flashcards;
    return subject.flashcards.filter((c) => c.topic === filterTopic);
  }, [subject.flashcards, filterTopic]);

  const safeIndex = deck.length > 0 ? Math.min(index, deck.length - 1) : 0;
  const currentCard = deck[safeIndex] || null;
  const masteredCount = subject.flashcards.filter((c) => c.confidence === 'mastered').length;

  function toggleTopic(title: string) {
    setSelectedTopics((prev) =>
      prev.includes(title) ? prev.filter((t) => t !== title) : [...prev, title]
    );
  }

  async function handleGenerate() {
    setLoading(true);
    try {
      const res = await api.generateFlashcards(subject.id, {
        topics: selectedTopics,
        count,
        focusMode,
        replaceExisting,
      });
      onSubjectUpdate(res.subject);
      setIndex(0);
      setFlipped(false);
      setShowHint(false);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function markConfidence(confidence: 'learning' | 'mastered') {
    if (!currentCard) return;
    try {
      const res = await api.updateFlashcardConfidence(subject.id, currentCard.id, confidence);
      onSubjectUpdate(res.subject);
      setFlipped(false);
      setShowHint(false);
      if (safeIndex < deck.length - 1) setIndex(safeIndex + 1);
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
              <span className="q-label">Deck Size &amp; Focus</span>
            </div>
          </div>

          <p className="sentence-blank" style={{ margin: '0 0 1rem' }}>
            Prepare
            <input
              type="number"
              aria-label="Number of cards"
              className="line line-inline"
              min={3}
              max={30}
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
            />
            active-recall flashcards.
          </p>

          <div className="stamps" role="group" aria-label="Focus style" style={{ marginBottom: '1rem' }}>
            {FOCUS_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`stamp ${focusMode === opt.id ? 'active' : ''}`}
                aria-pressed={focusMode === opt.id}
                onClick={() => setFocusMode(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="tick">
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => setReplaceExisting(e.target.checked)}
            />
            <span className="tick-box" aria-hidden="true">
              {replaceExisting ? '✓' : ''}
            </span>
            <span className="tick-text">Replace existing deck when generating</span>
          </label>
        </div>

        {availableTopics.length > 0 && (
          <div className="q">
            <div className="q-head">
              <div className="q-title">
                <span className="q-num">2.</span>
                <span className="q-label">Target Topics</span>
              </div>
              <span className="q-meta">
                {selectedTopics.length === 0 ? 'All covered topics' : `${selectedTopics.length} selected`}
              </span>
            </div>

            <ol className="toc">
              {availableTopics.map((t, idx) => {
                const checked = selectedTopics.includes(t);
                return (
                  <li key={t} className="toc-item">
                    <span className="toc-roman">{toRoman(idx + 1)}.</span>
                    <label className="tick" style={{ flex: 1 }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleTopic(t)}
                      />
                      <span className="tick-box" aria-hidden="true">
                        {checked ? '✓' : ''}
                      </span>
                      <span className="tick-text">{t}</span>
                    </label>
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">{availableTopics.length > 0 ? '3.' : '2.'}</span>
              <span className="q-label">
                Study Deck ({deck.length} cards · {masteredCount}/{subject.flashcards.length} mastered)
              </span>
            </div>

            <select
              aria-label="Filter deck by topic"
              className="exam-select"
              style={{ width: 'auto', minWidth: 210 }}
              value={filterTopic}
              onChange={(e) => {
                setFilterTopic(e.target.value);
                setIndex(0);
                setFlipped(false);
              }}
            >
              <option value="ALL">All Topics</option>
              {Array.from(new Set(subject.flashcards.map((c) => c.topic))).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          {!currentCard ? (
            <p className="empty-line">
              No flashcards in this deck yet. Generate a deck from the sticky note.
            </p>
          ) : (
            <div>
              <div className="between" style={{ marginBottom: '0.6rem' }}>
                <div className="row">
                  <span className="mark-tag hl">{currentCard.topic}</span>
                  <span className="mark-tag">{currentCard.difficulty}</span>
                  <span className={`mark-tag ${currentCard.confidence === 'mastered' ? 'hl' : ''}`}>
                    {currentCard.confidence}
                  </span>
                </div>
                <span className="q-meta">
                  Card {safeIndex + 1} of {deck.length}
                </span>
              </div>

              <div className="fc-perspective">
                <div
                  className={`fc-card ${flipped ? 'flipped' : ''}`}
                  onClick={() => setFlipped((f) => !f)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setFlipped((f) => !f);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  aria-label={flipped ? 'Flashcard answer, click to show question' : 'Flashcard question, click to reveal answer'}
                >
                  <div className="fc-face fc-front">
                    <span className="q-meta" style={{ marginBottom: '0.65rem' }}>
                      Question — click or press Space to flip
                    </span>
                    <div style={{ fontSize: '1.1rem', maxWidth: 640 }}>
                      <MathMarkdown content={currentCard.front} />
                    </div>
                    {showHint && currentCard.hint && (
                      <p className="muted" style={{ marginTop: '0.85rem', fontSize: '0.9rem' }}>
                        Hint: <MathMarkdown inline content={currentCard.hint} />
                      </p>
                    )}
                  </div>

                  <div className="fc-face fc-back">
                    <span className="q-meta" style={{ marginBottom: '0.65rem', color: 'var(--on-hl)' }}>
                      Answer
                    </span>
                    <div style={{ fontSize: '1.1rem', maxWidth: 640, color: 'var(--on-hl)' }}>
                      {currentCard.back ? (
                        <MathMarkdown content={currentCard.back} />
                      ) : (
                        <p className="empty-line" style={{ color: 'var(--on-hl)' }}>
                          No answer was saved for this card. Regenerate flashcards to fill answers.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="between" style={{ marginTop: '0.75rem' }}>
                <div className="stamps">
                  <button
                    type="button"
                    className="stamp"
                    disabled={safeIndex === 0}
                    onClick={() => {
                      setIndex(Math.max(0, safeIndex - 1));
                      setFlipped(false);
                      setShowHint(false);
                    }}
                  >
                    ← Prev
                  </button>
                  <button
                    type="button"
                    className="stamp"
                    disabled={safeIndex >= deck.length - 1}
                    onClick={() => {
                      setIndex(Math.min(deck.length - 1, safeIndex + 1));
                      setFlipped(false);
                      setShowHint(false);
                    }}
                  >
                    Next →
                  </button>
                  {!flipped && currentCard.hint && (
                    <button type="button" className="stamp" onClick={() => setShowHint((h) => !h)}>
                      {showHint ? 'Hide Hint' : 'Hint'}
                    </button>
                  )}
                </div>

                <div className="stamps">
                  <button type="button" className="stamp" onClick={() => setFlipped((f) => !f)}>
                    Flip
                  </button>
                  <button
                    type="button"
                    className={`stamp ${currentCard.confidence === 'learning' ? 'active' : ''}`}
                    onClick={() => markConfidence('learning')}
                  >
                    Still Learning
                  </button>
                  <button
                    type="button"
                    className={`stamp ${currentCard.confidence === 'mastered' ? 'active' : ''}`}
                    onClick={() => markConfidence('mastered')}
                  >
                    Mastered
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      <aside className="note">
        <p className="note-title">Deck Spec</p>
        <ul className="note-list">
          <li className="note-row">
            <span className="note-key">Cards</span>
            <span className="note-val">{count}</span>
          </li>
          <li className="note-row">
            <span className="note-key">Focus</span>
            <span className="note-val">
              {FOCUS_OPTIONS.find((o) => o.id === focusMode)?.label}
            </span>
          </li>
          <li className="note-row">
            <span className="note-key">Topics</span>
            <span className="note-val">
              {selectedTopics.length === 0 ? 'All' : selectedTopics.length}
            </span>
          </li>
          <li className="note-row">
            <span className="note-key">Mastered</span>
            <span className="note-val">
              {masteredCount}/{subject.flashcards.length}
            </span>
          </li>
        </ul>
        <button type="button" className="go" onClick={handleGenerate} disabled={loading}>
          {loading ? 'Generating...' : 'Generate Flashcards'}
        </button>
      </aside>
    </div>
  );
}
