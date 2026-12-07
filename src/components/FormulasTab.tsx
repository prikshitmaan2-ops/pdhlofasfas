import { Copy } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SubjectWorkspace } from '../../shared/types';
import { api } from '../api';
import { MathMarkdown } from './MathMarkdown';
import { OnboardingEmpty } from './OnboardingEmpty';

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

  if (subject.materials.length === 0) {
    return <OnboardingEmpty />;
  }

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

  if (subject.formulas.length === 0) {
    return (
      <OnboardingEmpty
        heading="Compile your key formulas"
        description="Extract every important equation, variable definition, and rule of thumb from your notes."
        actionLabel={loading ? 'Compiling formulas...' : 'Build formula sheet'}
        onAction={handleGenerate}
        showStepsStrip={false}
        bubble="Let's pull every equation into one place!"
      />
    );
  }

  return (
    <div className="workspace">
      <section className="sheet">
        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">1.</span>
              <span className="q-label">Filter formulas</span>
            </div>
            <span className="q-meta">{filtered.length} shown</span>
          </div>

          <div style={{ marginBottom: '16px' }}>
            <label className="q-meta" htmlFor="formula-search" style={{ display: 'block', marginBottom: '4px' }}>
              Search by name or variable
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
              <span className="q-label">Formula reference</span>
            </div>
            {filtered.length > 0 && (
              <button type="button" className="link-btn" onClick={handleCopyMarkdown}>
                <Copy size={14} aria-hidden="true" />
                <span>{copied ? 'Copied Markdown' : 'Copy as Markdown'}</span>
              </button>
            )}
          </div>

          {filtered.length === 0 ? (
            <p className="empty-line">No formulas match your filter.</p>
          ) : (
            <ol className="formula-list">
              {filtered.map((f, idx) => (
                <li key={f.id} className="formula-row">
                  <div className="between" style={{ marginBottom: '8px' }}>
                    <div className="row">
                      <span className="q-num">{idx + 1}.</span>
                      <strong><MathMarkdown inline content={f.name} /></strong>
                    </div>
                    <span className="mark-tag">{f.topic}</span>
                  </div>

                  <div className="formula-mono">
                    <MathMarkdown content={`$$\n${f.latex}\n$$`} />
                  </div>

                  {f.variables && (
                    <p style={{ margin: '8px 0 0', fontSize: '0.9375rem', maxWidth: '65ch' }}>
                      <strong>Variables:</strong> <MathMarkdown inline content={f.variables} />
                    </p>
                  )}
                  {f.whenToUse && (
                    <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.9375rem', maxWidth: '65ch' }}>
                      <strong>When to use:</strong> <MathMarkdown inline content={f.whenToUse} />
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>

      <aside className="note" aria-label="Formula sheet actions">
        <p className="note-title">Formula sheet</p>
        <p style={{ margin: '0 0 16px', fontSize: '0.95rem', lineHeight: 1.5 }}>
          {subject.formulas.length} {subject.formulas.length === 1 ? 'formula' : 'formulas'} across {topics.length} {topics.length === 1 ? 'topic' : 'topics'}.
        </p>
        <button type="button" className="go" onClick={handleGenerate} disabled={loading}>
          {loading ? 'Rebuilding...' : 'Rebuild formula sheet'}
        </button>
      </aside>
    </div>
  );
}
