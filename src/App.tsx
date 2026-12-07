import { Check, Lock, Moon, Settings, Sun } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PublicAppSettings, SubjectSummary, SubjectWorkspace, SyllabusTopic } from '../shared/types';
import {
  api,
  forgetSubject,
  getCachedSubjects,
  rememberSubjects,
  syncSubjectToServer,
  toSubjectSummary,
} from './api';
import { FlashcardsTab } from './components/FlashcardsTab';
import { FormulasTab } from './components/FormulasTab';
import { MaterialsTab } from './components/MaterialsTab';
import { OnboardingEmpty } from './components/OnboardingEmpty';
import { PastPapersTab } from './components/PastPapersTab';
import { SettingsModal } from './components/SettingsModal';
import { SyllabusTab } from './components/SyllabusTab';
import { TestsTab } from './components/TestsTab';
import { TutorTab } from './components/TutorTab';

type TabId = 'materials' | 'syllabus' | 'tutor' | 'formulas' | 'flashcards' | 'tests' | 'past_papers';

export default function App() {
  const [settings, setSettings] = useState<PublicAppSettings | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const [subjects, setSubjects] = useState<SubjectSummary[]>([]);
  const [subjectDetails, setSubjectDetails] = useState<Record<string, SubjectWorkspace>>({});
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [loadingSubjectId, setLoadingSubjectId] = useState<string | null>(null);
  const [activeSubjectId, setActiveSubjectId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('materials');
  const [tutorTopic, setTutorTopic] = useState<SyllabusTopic | null>(null);

  const [showNewSubject, setShowNewSubject] = useState(false);
  const [confirmDeleteSubject, setConfirmDeleteSubject] = useState<SubjectSummary | null>(null);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [error, setError] = useState('');
  const [hideGuide, setHideGuide] = useState(false);
  const activeStepRef = useRef<HTMLButtonElement | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light';
    const saved = window.localStorage.getItem('studycopilot:theme');
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem('studycopilot:theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    Promise.all([api.getSettings(), api.listSubjects()])
      .then(async ([s, subs]) => {
        setSettings(s);
        if (subs.length > 0) {
          setSubjects(subs);
          setActiveSubjectId(subs[0].id);
        } else {
          const cached = getCachedSubjects();
          if (cached.length > 0) {
            const detailMap: Record<string, SubjectWorkspace> = {};
            for (const sub of cached) {
              detailMap[sub.id] = sub;
              syncSubjectToServer(sub).catch(() => {});
            }
            setSubjectDetails(detailMap);
            setSubjects(cached.map(toSubjectSummary));
            setActiveSubjectId(cached[0].id);
          } else {
            setSubjects([]);
          }
        }
        if (!s.hasGeminiKey || !s.hasGenerationKey) {
          if (s.settingsLocked) {
            setError('AI keys are not configured on this server yet. Contact the site administrator.');
          } else {
            setShowSettings(true);
          }
        }
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoadingSubjects(false));
  }, []);

  useEffect(() => {
    if (!activeSubjectId || subjectDetails[activeSubjectId]) return;
    let cancelled = false;
    setLoadingSubjectId(activeSubjectId);
    api
      .getSubject(activeSubjectId)
      .then((full) => {
        if (cancelled) return;
        setSubjectDetails((prev) => ({ ...prev, [full.id]: full }));
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoadingSubjectId((prev) => (prev === activeSubjectId ? null : prev));
      });
    return () => {
      cancelled = true;
    };
  }, [activeSubjectId, subjectDetails]);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth <= 820 && activeStepRef.current) {
      activeStepRef.current.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [activeTab, activeSubjectId]);

  const activeSummary = subjects.find((s) => s.id === activeSubjectId) || null;
  const activeSubject = activeSubjectId ? subjectDetails[activeSubjectId] || null : null;

  function updateSubjectInList(updated: SubjectWorkspace) {
    rememberSubjects([updated]);
    setSubjectDetails((prev) => ({ ...prev, [updated.id]: updated }));
    const summary = toSubjectSummary(updated);
    setSubjects((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      return exists ? prev.map((s) => (s.id === updated.id ? summary : s)) : [summary, ...prev];
    });
  }

  async function handleCreateSubject(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const created = await api.createSubject(newName.trim(), newDesc.trim());
      rememberSubjects([created]);
      setSubjectDetails((prev) => ({ ...prev, [created.id]: created }));
      setSubjects((prev) => [toSubjectSummary(created), ...prev]);
      setActiveSubjectId(created.id);
      setActiveTab('materials');
      setNewName('');
      setNewDesc('');
      setShowNewSubject(false);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDeleteSubject(id: string) {
    try {
      forgetSubject(id);
      await api.deleteSubject(id);
      setSubjectDetails((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setSubjects((prev) => {
        const next = prev.filter((s) => s.id !== id);
        if (activeSubjectId === id) {
          setActiveSubjectId(next[0]?.id || null);
        }
        return next;
      });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const materialsCount = activeSubject?.materials.length ?? 0;
  const topicsCount = activeSubject?.syllabusTopics.length ?? 0;
  const notesCount = Object.keys(activeSubject?.topicNotes || {}).length;
  const formulasCount = activeSubject?.formulas.length ?? 0;
  const flashcardsCount = activeSubject?.flashcards.length ?? 0;
  const testsCount = activeSubject?.tests.length ?? 0;
  const hasPastAnalysis = Boolean(activeSubject?.pastPaperAnalysis);

  const tabs: Array<{ id: TabId; num: string; label: string; sub: string; done?: boolean }> = [
    { id: 'materials', num: '01', label: 'Upload files', sub: 'PDFs, photos, and syllabus', done: materialsCount > 0 },
    { id: 'syllabus', num: '02', label: 'Map syllabus', sub: 'Check chapter coverage', done: topicsCount > 0 },
    { id: 'tutor', num: '03', label: 'Study notes', sub: 'Plain-language topic notes', done: notesCount > 0 },
    { id: 'formulas', num: '04', label: 'Formulas', sub: 'Key equations list', done: formulasCount > 0 },
    { id: 'flashcards', num: '05', label: 'Flashcards', sub: 'Quick flip practice', done: flashcardsCount > 0 },
    { id: 'tests', num: '06', label: 'Practice tests', sub: 'Timed mock quizzes', done: testsCount > 0 },
    { id: 'past_papers', num: '07', label: 'Paper predictor', sub: 'Likely exam questions', done: hasPastAnalysis },
  ];

  const doneCount = tabs.filter((t) => t.done).length;
  const allStepsDone = doneCount === tabs.length;

  const recommendedTab: TabId =
    materialsCount === 0
      ? 'materials'
      : topicsCount === 0
        ? 'syllabus'
        : notesCount === 0
          ? 'tutor'
          : formulasCount === 0
            ? 'formulas'
            : flashcardsCount === 0
              ? 'flashcards'
              : testsCount === 0
                ? 'tests'
                : 'past_papers';

  const activeTabInfo = tabs.find((t) => t.id === activeTab) || tabs[0];

  const nextGuide = (() => {
    if (!activeSubject) return null;
    if (allStepsDone) {
      return {
        tag: 'All set',
        text: 'All 7 study steps completed. Revisit any section anytime to revise.',
        action: null,
      };
    }
    if (materialsCount === 0) {
      return {
        tag: 'Tip',
        text: 'Start by uploading your syllabus PDF, photos, or class notes.',
        action: null,
      };
    }
    if (topicsCount === 0) {
      return {
        tag: 'Tip',
        text: 'Files ready. Map your syllabus next to check topic coverage.',
        action: activeTab !== 'syllabus' ? { label: 'Go to Map syllabus →', tab: 'syllabus' as TabId } : null,
      };
    }
    if (notesCount === 0) {
      return {
        tag: 'Tip',
        text: 'Open any syllabus topic to generate plain-language study notes.',
        action: activeTab !== 'tutor' ? { label: 'Go to Study notes →', tab: 'tutor' as TabId } : null,
      };
    }
    const nextLabel = tabs.find((t) => t.id === recommendedTab)?.label;
    return {
      tag: 'Tip',
      text: `Next up: try ${nextLabel} to keep building your exam kit.`,
      action: activeTab !== recommendedTab ? { label: `Open ${nextLabel} →`, tab: recommendedTab } : null,
    };
  })();

  const isConnected = Boolean(settings?.hasGeminiKey && settings?.hasGenerationKey);

  return (
    <div>
      <header className="exam-header">
        <div className="exam-header-inner">
          <div className="wordmark" aria-label="StudyCopilot">
            <span className="wordmark-drop">S</span>tudyCopilot
          </div>

          <nav className="subj-bar" aria-label="Subjects">
            {subjects.map((sub) => (
              <div key={sub.id} className="subj-group">
                <button
                  type="button"
                  className={`subj-btn ${sub.id === activeSubjectId ? 'active' : ''}`}
                  onClick={() => {
                    setActiveSubjectId(sub.id);
                    setTutorTopic(null);
                  }}
                >
                  {sub.name}
                </button>
                <button
                  type="button"
                  className="subj-del"
                  onClick={() => setConfirmDeleteSubject(sub)}
                  aria-label={`Delete ${sub.name}`}
                  title={`Delete ${sub.name}`}
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              className="subj-btn"
              onClick={() => setShowNewSubject(true)}
            >
              + Subject
            </button>
          </nav>

          <div className="row">
            <button
              type="button"
              className="icon-btn"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            >
              {theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="status-mono"
              onClick={() => setShowSettings(true)}
              aria-label={isConnected ? 'Settings' : 'Settings — AI connection missing'}
              title={isConnected ? 'AI settings and models' : 'AI key missing — open Settings'}
            >
              <Settings size={15} aria-hidden="true" />
              <span>Settings</span>
              {!isConnected && <span className="status-dot warn" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>

      <main className="page-shell">
        {error && (
          <div className="err-strip" role="alert">
            <span>{error}</span>
            <button type="button" className="stamp stamp-danger" onClick={() => setError('')}>
              Dismiss
            </button>
          </div>
        )}

        {loadingSubjects ? (
          <section className="sheet empty-stage" aria-label="Loading workspace">
            <h2 className="empty-stage-title">Loading your subjects...</h2>
          </section>
        ) : subjects.length === 0 ? (
          <OnboardingEmpty
            heading="Create your first subject to begin"
            description="Add a subject folder to upload your syllabus or notes and build your study kit."
            actionLabel="Create first subject"
            onAction={() => setShowNewSubject(true)}
            bubble="Ready when you are!"
          />
        ) : !activeSubject || loadingSubjectId === activeSubjectId ? (
          <section className="sheet empty-stage" aria-label="Loading subject">
            <h2 className="empty-stage-title">
              Loading {activeSummary?.name || 'subject'}...
            </h2>
          </section>
        ) : (
          <div className="app-layout">
            <aside className="side-rail" aria-label="Study sections">
              <div className="rail-card">
                <div className="rail-head">
                  <div className="rail-head-row">
                    <span className="rail-head-label">Study sections</span>
                    <span className="rail-progress-text">{doneCount} of 7 steps done</span>
                  </div>
                  <div className="meter-bar thin" aria-hidden="true">
                    <div
                      className="meter-fill"
                      style={{ width: `${Math.round((doneCount / tabs.length) * 100)}%` }}
                    />
                  </div>
                </div>
                <nav className="rail-list" aria-label="Study journey steps">
                  {tabs.map((tab) => {
                    const isActive = activeTab === tab.id;
                    const isLocked = materialsCount === 0 && tab.id !== 'materials';
                    const isNext = !isLocked && !tab.done && tab.id === recommendedTab && !isActive;
                    return (
                      <button
                        key={tab.id}
                        ref={isActive ? activeStepRef : null}
                        type="button"
                        aria-current={isActive ? 'page' : undefined}
                        aria-disabled={isLocked ? 'true' : undefined}
                        title={isLocked ? 'Upload files first' : undefined}
                        className={`rail-item ${isActive ? 'active' : ''} ${isNext ? 'next' : ''} ${tab.done ? 'done' : ''} ${isLocked ? 'locked' : ''}`}
                        onClick={() => {
                          if (!isLocked) setActiveTab(tab.id);
                        }}
                      >
                        <span className="rail-item-left">
                          <span className="rail-num">{tab.num}</span>
                          <span>
                            <span className="rail-title">{tab.label}</span>
                            <span className="rail-sub">{tab.sub}</span>
                          </span>
                        </span>
                        {isLocked ? (
                          <span className="rail-badge" title="Upload files first" aria-label="Upload files first">
                            <Lock size={13} aria-hidden="true" />
                          </span>
                        ) : tab.done ? (
                          <span className="rail-badge" title="Completed" aria-label="Completed">
                            <Check size={14} strokeWidth={2.5} aria-hidden="true" />
                          </span>
                        ) : isNext ? (
                          <span className="rail-next-tag">Next</span>
                        ) : null}
                      </button>
                    );
                  })}
                </nav>
              </div>

              {nextGuide && !hideGuide && (
                <div className="rail-guide" role="status">
                  <div className="between">
                    <span className="mark-tag">{nextGuide.tag}</span>
                    <button
                      type="button"
                      className="link-btn"
                      style={{ fontSize: '0.8rem' }}
                      onClick={() => setHideGuide(true)}
                    >
                      Hide
                    </button>
                  </div>
                  <p style={{ margin: 0, fontSize: '0.875rem', lineHeight: 1.5 }}>{nextGuide.text}</p>
                  {nextGuide.action && (
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ width: '100%', justifyContent: 'center' }}
                      onClick={() => setActiveTab(nextGuide.action!.tab)}
                    >
                      {nextGuide.action.label}
                    </button>
                  )}
                </div>
              )}
            </aside>

            <div className="main-stage">
              <div className="page-head">
                <span className="q-meta" style={{ display: 'block', marginBottom: '0.35rem' }}>
                  Section {activeTabInfo.num} — {activeTabInfo.label} · {activeSubject.materials.length} files · {activeSubject.syllabusTopics.length} topics
                </span>
                <h1 className="page-title">{activeSubject.name}</h1>
                {activeSubject.description && (
                  <p className="page-meta">{activeSubject.description}</p>
                )}
              </div>

              <div key={activeTab} className="tab-stage">
                {activeTab === 'materials' && (
                  <MaterialsTab
                    subject={activeSubject}
                    onSubjectUpdate={updateSubjectInList}
                    onNextStep={() => setActiveTab('syllabus')}
                    onError={setError}
                  />
                )}
                {activeTab === 'syllabus' && (
                  <SyllabusTab
                    subject={activeSubject}
                    onSubjectUpdate={updateSubjectInList}
                    onLearnTopic={(topic) => {
                      setTutorTopic(topic);
                      setActiveTab('tutor');
                    }}
                    onGoToMaterials={() => setActiveTab('materials')}
                    onGoToNotes={() => setActiveTab('tutor')}
                    onError={setError}
                  />
                )}
                {activeTab === 'tutor' && (
                  <TutorTab
                    subject={activeSubject}
                    selectedTopic={tutorTopic}
                    onSelectTopic={setTutorTopic}
                    onSubjectUpdate={updateSubjectInList}
                    onNavigateTab={(tab) => setActiveTab(tab)}
                    onError={setError}
                  />
                )}
                {activeTab === 'formulas' && (
                  <FormulasTab
                    subject={activeSubject}
                    onSubjectUpdate={updateSubjectInList}
                    onError={setError}
                  />
                )}
                {activeTab === 'flashcards' && (
                  <FlashcardsTab
                    subject={activeSubject}
                    onSubjectUpdate={updateSubjectInList}
                    onError={setError}
                  />
                )}
                {activeTab === 'tests' && (
                  <TestsTab
                    subject={activeSubject}
                    onSubjectUpdate={updateSubjectInList}
                    onError={setError}
                  />
                )}
                {activeTab === 'past_papers' && (
                  <PastPapersTab
                    subject={activeSubject}
                    onSubjectUpdate={updateSubjectInList}
                    onError={setError}
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {showNewSubject && (
        <div className="modal-backdrop">
          <form className="sheet modal-sheet" onSubmit={handleCreateSubject}>
            <div className="q">
              <div className="q-head">
                <div className="q-title">
                  <span className="q-num">1.</span>
                  <span className="q-label">Subject Title</span>
                </div>
                <button
                  type="button"
                  className="stamp"
                  onClick={() => setShowNewSubject(false)}
                >
                  Close
                </button>
              </div>
              <input
                className="line"
                placeholder="e.g. Signals & Systems"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                autoFocus
                required
              />
            </div>

            <div className="q">
              <div className="q-head">
                <div className="q-title">
                  <span className="q-num">2.</span>
                  <span className="q-label">Exam Target / Subtitle (optional)</span>
                </div>
              </div>
              <input
                className="line"
                placeholder="e.g. Semester 4 Finals"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
              />
            </div>

            <div className="row" style={{ justifyContent: 'flex-end', marginTop: '1rem' }}>
              <button type="button" className="stamp" onClick={() => setShowNewSubject(false)}>
                Cancel
              </button>
              <button type="submit" className="stamp active">
                Create Subject
              </button>
            </div>
          </form>
        </div>
      )}

      {confirmDeleteSubject && (
        <div className="modal-backdrop">
          <div
            className="sheet modal-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-del-title"
          >
            <div className="q">
              <div className="q-head">
                <div className="q-title">
                  <span className="q-num">!</span>
                  <span className="q-label" id="confirm-del-title">
                    Delete subject
                  </span>
                </div>
              </div>
              <p style={{ margin: 0 }}>
                Delete {confirmDeleteSubject.name} and all its files? This can&apos;t be undone.
              </p>
            </div>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: '16px' }}>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setConfirmDeleteSubject(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="stamp stamp-danger"
                onClick={() => {
                  const id = confirmDeleteSubject.id;
                  setConfirmDeleteSubject(null);
                  handleDeleteSubject(id);
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {showSettings && settings && (
        <SettingsModal
          settings={settings}
          onClose={() => setShowSettings(false)}
          onUpdated={(next) => {
            setSettings(next);
            setShowSettings(false);
          }}
        />
      )}
    </div>
  );
}
