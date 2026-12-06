import { useState } from 'react';
import { SubjectWorkspace } from '../../shared/types';
import { api } from '../api';
import { MathMarkdown } from './MathMarkdown';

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

  return (
    <div className="workspace">
      <section className="sheet">
        {!analysis ? (
          <div className="q">
            <div className="q-head">
              <div className="q-title">
                <span className="q-num">1.</span>
                <span className="q-label">Past Paper Pattern Analysis</span>
              </div>
              <span className="q-meta">{paperCount} uploaded</span>
            </div>
            <p className="empty-line">
              {paperCount === 0
                ? 'Upload one or more past year papers in 01 Materials first.'
                : 'Run the predictor from the sticky note to analyze weightage and forecast questions.'}
            </p>
          </div>
        ) : (
          <>
            <div className="q">
              <div className="q-head">
                <div className="q-title">
                  <span className="q-num">1.</span>
                  <span className="q-label">Exam Pattern Overview</span>
                </div>
                <span className="q-meta">{analysis.papersCount} paper(s) analyzed</span>
              </div>

              <MathMarkdown content={analysis.overview} />

              {analysis.recurringPatterns.length > 0 && (
                <ul style={{ margin: '0.85rem 0 0', paddingLeft: '1.25rem' }}>
                  {analysis.recurringPatterns.map((p, i) => (
                    <li key={i} style={{ marginBottom: '0.3rem' }}>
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
                  <span className="q-label">Topic Frequency &amp; Format Breakdown</span>
                </div>
              </div>

              <ol className="formula-list" style={{ marginBottom: '1.25rem' }}>
                {analysis.topicWeightage.map((tw, i) => (
                  <li key={i} className="formula-row">
                    <div className="between" style={{ marginBottom: '0.25rem' }}>
                      <strong>{tw.topic}</strong>
                      <div className="row">
                        <span className="mark-tag">{tw.frequencyCount}x</span>
                        <span className="mark-tag hl">{tw.estimatedMarksShare}</span>
                        <span className="mark-tag">{tw.trend}</span>
                      </div>
                    </div>
                    <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
                      {tw.notes}
                    </p>
                  </li>
                ))}
              </ol>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                {analysis.questionTypeDistribution.map((qt, i) => (
                  <div key={i}>
                    <div className="between" style={{ marginBottom: '0.25rem' }}>
                      <strong>{qt.type}</strong>
                      <span className="q-meta">{qt.percentage}%</span>
                    </div>
                    <div className="meter-bar" style={{ marginBottom: '0.25rem' }}>
                      <div
                        className="meter-fill"
                        style={{ width: `${Math.min(100, qt.percentage)}%` }}
                      />
                    </div>
                    <p className="muted" style={{ margin: 0, fontSize: '0.84rem' }}>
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
                  <span className="q-label">Predicted High-Yield Questions</span>
                </div>
                <span className="q-meta">{analysis.predictedQuestions.length} forecasts</span>
              </div>

              <ol className="formula-list">
                {analysis.predictedQuestions.map((pq, idx) => (
                  <li key={pq.id} className="formula-row">
                    <div className="between" style={{ marginBottom: '0.4rem' }}>
                      <div className="row">
                        <span className="q-num" style={{ fontSize: '1.15rem' }}>
                          {idx + 1}.
                        </span>
                        <span className={`mark-tag ${pq.probability === 'High' ? 'hl' : ''}`}>
                          {pq.probability} Probability
                        </span>
                        <span className="mark-tag">{pq.topic}</span>
                        <span className="mark-tag">{pq.questionType}</span>
                      </div>
                      <span className="q-meta">~{pq.expectedMarks} marks</span>
                    </div>

                    <MathMarkdown content={pq.predictedQuestion} />

                    <p className="muted" style={{ margin: '0.5rem 0 0.35rem', fontSize: '0.88rem' }}>
                      <strong>Why likely:</strong> <MathMarkdown inline content={pq.rationale} />
                    </p>

                    {pq.keyPointsToInclude.length > 0 && (
                      <div style={{ fontSize: '0.88rem' }}>
                        <strong>Marking points:</strong>
                        <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.25rem' }}>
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
          </>
        )}
      </section>

      <aside className="note">
        <p className="note-title">Exam Forecast</p>
        <ul className="note-list">
          <li className="note-row">
            <span className="note-key">Past Papers</span>
            <span className="note-val">{paperCount}</span>
          </li>
          <li className="note-row">
            <span className="note-key">Topics Ranked</span>
            <span className="note-val">{analysis?.topicWeightage.length ?? 0}</span>
          </li>
          <li className="note-row">
            <span className="note-key">Predictions</span>
            <span className="note-val">{analysis?.predictedQuestions.length ?? 0}</span>
          </li>
        </ul>
        <button
          type="button"
          className="go"
          onClick={handleAnalyze}
          disabled={loading || paperCount === 0}
        >
          {loading
            ? 'Analyzing...'
            : analysis
              ? 'Re-Analyze Past Papers'
              : 'Analyze & Predict'}
        </button>
      </aside>
    </div>
  );
}
