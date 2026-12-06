import { useMemo, useState } from 'react';
import { SubjectWorkspace } from '../../shared/types';
import { api } from '../api';
import { MathMarkdown } from './MathMarkdown';

interface Props {
  subject: SubjectWorkspace;
  onSubjectUpdate: (s: SubjectWorkspace) => void;
  onError: (msg: string) => void;
}

export function FormulasTab({ subject, onSubjectUpdate, onError }: Props) {
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [topicFilter, setTopicFilter] = useState('ALL');
  const [copied, setCopied] = useState(false);

  const topics = useMemo(
    () => Array.from(new Set(subject.formulas.map((f) => f.topic))).sort(),
    [subject.formulas]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return subject.formulas.filter((f) => {
      if (topicFilter !== 'ALL' && f.topic !== topicFilter) return false;
      if (!q) return true;
      return `${f.name} ${f.topic} ${f.variables} ${f.whenToUse}`.toLowerCase().includes(q);
    });
  }, [subject.formulas, search, topicFilter]);

  async function handleGenerate() {
    setLoading(true);
    try {
      const res = await api.generateFormulas(subject.id);
      onSubjectUpdate(res.subject);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function handleCopyMarkdown() {
    const md = filtered
      .map(
        (f) =>
          `### ${f.name} (${f.topic})\n$$${f.latex}$$\n- **Variables:** ${f.variables}\n- **When to use:** ${f.whenToUse}`
      )
      .join('\n\n');
    navigator.clipboard.writeText(md);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="workspace">
      <section className="sheet">
        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">1.</span>
              <span className="q-label">Filter Formula Index</span>
            </div>
            <span className="q-meta">{filtered.length} shown</span>
          </div>

          <div style={{ marginBottom: '0.9rem' }}>
            <label className="q-meta" htmlFor="formula-search" style={{ display: 'block', marginBottom: '0.25rem' }}>
              Search by name, variable, or rule
            </label>
            <input
              id="formula-search"
              className="line"
              placeholder="Type to filter equations..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="stamps" role="group" aria-label="Filter by topic">
            <button
              type="button"
              className={`stamp ${topicFilter === 'ALL' ? 'active' : ''}`}
              onClick={() => setTopicFilter('ALL')}
            >
              All ({subject.formulas.length})
            </button>
            {topics.map((t) => (
              <button
                key={t}
                type="button"
                className={`stamp ${topicFilter === t ? 'active' : ''}`}
                onClick={() => setTopicFilter(t)}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">2.</span>
              <span className="q-label">Master Formula Reference</span>
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="empty-line">
              No formulas compiled yet. Upload notes and build the sheet from the side note.
            </p>
          ) : (
            <ol className="formula-list">
              {filtered.map((f, idx) => (
                <li key={f.id} className="formula-row">
                  <div className="between" style={{ marginBottom: '0.35rem' }}>
                    <div className="row">
                      <span className="q-num" style={{ fontSize: '1.15rem' }}>
                        {idx + 1}.
                      </span>
                      <strong><MathMarkdown inline content={f.name} /></strong>
                    </div>
                    <span className="mark-tag hl">{f.topic}</span>
                  </div>

                  <div className="formula-mono">
                    <MathMarkdown content={`$$\n${f.latex}\n$$`} />
                  </div>

                  {f.variables && (
                    <p style={{ margin: '0.35rem 0 0', fontSize: '0.92rem' }}>
                      <strong>Variables:</strong> <MathMarkdown inline content={f.variables} />
                    </p>
                  )}
                  {f.whenToUse && (
                    <p className="muted" style={{ margin: '0.2rem 0 0', fontSize: '0.9rem' }}>
                      <strong>When to use:</strong> <MathMarkdown inline content={f.whenToUse} />
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>

      <aside className="note">
        <p className="note-title">Formula Sheet</p>
        <ul className="note-list">
          <li className="note-row">
            <span className="note-key">Total</span>
            <span className="note-val">{subject.formulas.length}</span>
          </li>
          <li className="note-row">
            <span className="note-key">Topics</span>
            <span className="note-val">{topics.length}</span>
          </li>
          <li className="note-row">
            <span className="note-key">Filtered</span>
            <span className="note-val">{filtered.length}</span>
          </li>
        </ul>
        <button type="button" className="go" onClick={handleGenerate} disabled={loading}>
          {loading
            ? 'Compiling...'
            : subject.formulas.length
              ? 'Rebuild Formula Sheet'
              : 'Build Formula Sheet'}
        </button>
        {filtered.length > 0 && (
          <button type="button" className="note-secondary" onClick={handleCopyMarkdown}>
            {copied ? 'Copied Markdown!' : 'Copy Sheet as Markdown'}
          </button>
        )}
      </aside>
    </div>
  );
}
