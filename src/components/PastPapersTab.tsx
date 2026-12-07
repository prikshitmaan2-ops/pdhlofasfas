import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { SubjectWorkspace } from '../../shared/types';
import { api } from '../api';
import { MathMarkdown } from './MathMarkdown';
import { OnboardingEmpty } from './OnboardingEmpty';

interface Props {
  subject: SubjectWorkspace;
  onSubjectUpdate: (s: SubjectWorkspace) => void;
  onError: (msg: string) => void;
}

export function PastPapersTab({ subject, onSubjectUpdate, onError }: Props) {
  const [loading, setLoading] = useState(false);

  const paperCount = subject.materials.filter((m) => m.category === 'past_paper').length;
  const analysis = subject.pastPaperAnalysis;

  async function handleAnalyze() {
    setLoading(true);
    try {
      const res = await api.analyzePastPapers(subject.id);
      onSubjectUpdate(res.subject);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  if (subject.materials.length === 0) {
    return <OnboardingEmpty />;
  }

  if (!analysis) {
    return (
      <OnboardingEmpty
        heading="Predict likely exam questions"
        description={
          paperCount === 0
            ? 'Upload at least one past exam paper in Upload files (tag it as Past paper) to spot recurring topics and likely questions.'
            : `${paperCount} past paper${paperCount === 1 ? '' : 's'} uploaded. Run the pattern analysis to see topic frequency and predicted questions.`
        }
        actionLabel={paperCount > 0 ? (loading ? 'Analyzing...' : 'Analyze past papers') : undefined}
        onAction={paperCount > 0 ? handleAnalyze : undefined}
        showStepsStrip={false}
        bubble={paperCount === 0 ? 'Add a past exam paper first!' : 'Ready to spot patterns!'}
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
              <span className="q-label">Exam pattern overview</span>
            </div>
            <div className="row">
              <span className="q-meta">{analysis.papersCount} papers analyzed</span>
              <button type="button" className="link-btn" onClick={handleAnalyze} disabled={loading}>
                <RefreshCw size={14} aria-hidden="true" />
                <span>{loading ? 'Analyzing...' : 'Re-analyze'}</span>
              </button>
            </div>
          </div>

          <div style={{ maxWidth: '65ch' }}>
            <MathMarkdown content={analysis.overview} />
          </div>

          {analysis.recurringPatterns.length > 0 && (
            <ul style={{ margin: '16px 0 0', paddingLeft: '20px', maxWidth: '65ch' }}>
              {analysis.recurringPatterns.map((p, i) => (
                <li key={i} style={{ marginBottom: '6px' }}>
                  {p}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">2.</span>
              <span className="q-label">Topic frequency and marks breakdown</span>
            </div>
          </div>

          <ol className="formula-list" style={{ marginBottom: '24px' }}>
            {analysis.topicWeightage.map((tw, i) => (
              <li key={i} className="formula-row">
                <div className="between" style={{ marginBottom: '4px' }}>
                  <strong>{tw.topic}</strong>
                  <div className="row">
                    <span className="mark-tag">{tw.frequencyCount} times</span>
                    <span className="mark-tag">{tw.estimatedMarksShare}</span>
                    <span className="mark-tag">{tw.trend}</span>
                  </div>
                </div>
                <p className="muted" style={{ margin: 0, fontSize: '0.9375rem', maxWidth: '65ch' }}>
                  {tw.notes}
                </p>
              </li>
            ))}
          </ol>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {analysis.questionTypeDistribution.map((qt, i) => (
              <div key={i}>
                <div className="between" style={{ marginBottom: '4px' }}>
                  <strong>{qt.type}</strong>
                  <span className="q-meta">{qt.percentage}% of marks</span>
                </div>
                <div className="meter-bar" style={{ marginBottom: '4px' }}>
                  <div
                    className="meter-fill"
                    style={{ width: `${Math.min(100, qt.percentage)}%` }}
                  />
                </div>
                <p className="muted" style={{ margin: 0, fontSize: '0.875rem', maxWidth: '65ch' }}>
                  {qt.patternNotes}
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">3.</span>
              <span className="q-label">Predicted high-yield questions</span>
            </div>
            <span className="q-meta">{analysis.predictedQuestions.length} forecasts</span>
          </div>

          <ol className="formula-list">
            {analysis.predictedQuestions.map((pq, idx) => (
              <li key={pq.id} className="formula-row">
                <div className="between" style={{ marginBottom: '8px' }}>
                  <div className="row">
                    <span className="q-num">{idx + 1}.</span>
                    <span className={`mark-tag ${pq.probability === 'High' ? 'red' : ''}`}>
                      {pq.probability} chance
                    </span>
                    <span className="mark-tag">{pq.topic}</span>
                    <span className="mark-tag">{pq.questionType}</span>
                  </div>
                  <span className="q-meta">~{pq.expectedMarks} marks</span>
                </div>

                <div style={{ maxWidth: '65ch' }}>
                  <MathMarkdown content={pq.predictedQuestion} />
                </div>

                <p className="muted" style={{ margin: '8px 0 6px', fontSize: '0.9375rem', maxWidth: '65ch' }}>
                  <strong>Why likely:</strong> <MathMarkdown inline content={pq.rationale} />
                </p>

                {pq.keyPointsToInclude.length > 0 && (
                  <div style={{ fontSize: '0.9375rem', maxWidth: '65ch' }}>
                    <strong>Marking points:</strong>
                    <ul style={{ margin: '4px 0 0', paddingLeft: '20px' }}>
                      {pq.keyPointsToInclude.map((kp, k) => (
                        <li key={k}>
                          <MathMarkdown inline content={kp} />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <aside className="note" aria-label="Exam forecast actions">
        <p className="note-title">Exam forecast</p>
        <p style={{ margin: '0 0 16px', fontSize: '0.95rem', lineHeight: 1.5 }}>
          {analysis.predictedQuestions.length} likely questions ranked from {analysis.papersCount}{' '}
          {analysis.papersCount === 1 ? 'past paper' : 'past papers'}.
        </p>
        <button
          type="button"
          className="go"
          onClick={handleAnalyze}
          disabled={loading || paperCount === 0}
        >
          {loading ? 'Analyzing...' : 'Re-analyze past papers'}
        </button>
      </aside>
    </div>
  );
}
