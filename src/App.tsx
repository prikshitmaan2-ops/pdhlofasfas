import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PublicAppSettings, SubjectWorkspace, SyllabusTopic } from '../shared/types';
import { api, forgetSubject, getCachedSubjects, rememberSubjects } from './api';
import { FlashcardsTab } from './components/FlashcardsTab';
import { FormulasTab } from './components/FormulasTab';
import { MaterialsTab } from './components/MaterialsTab';
import { PastPapersTab } from './components/PastPapersTab';
import { SettingsModal } from './components/SettingsModal';
import { SyllabusTab } from './components/SyllabusTab';
import { TestsTab } from './components/TestsTab';
import { TutorTab } from './components/TutorTab';

type TabId = 'materials' | 'syllabus' | 'tutor' | 'formulas' | 'flashcards' | 'tests' | 'past_papers';

export default function App() {
  const [settings, setSettings] = useState<PublicAppSettings | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const [subjects, setSubjects] = useState<SubjectWorkspace[]>([]);
  const [activeSubjectId, setActiveSubjectId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('materials');
  const [tutorTopic, setTutorTopic] = useState<SyllabusTopic | null>(null);

  const [showNewSubject, setShowNewSubject] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [error, setError] = useState('');
  const [hideGuide, setHideGuide] = useState(false);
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
      .then(([s, subs]) => {
        setSettings(s);
        if (subs.length > 0) {
          rememberSubjects(subs);
          setSubjects(subs);
          setActiveSubjectId(subs[0].id);
        } else {
          const cached = getCachedSubjects();
          if (cached.length > 0) {
            setSubjects(cached);
            setActiveSubjectId(cached[0].id);
            cached.forEach((sub) => {
              fetch(`/api/subjects/${sub.id}/sync`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ subject: sub }),
              }).catch(() => {});
            });
          } else {
            setSubjects(subs);
          }
        }
        if (!s.hasGeminiKey || !s.hasGenerationKey) setShowSettings(true);
      })
      .catch((err) => setError((err as Error).message));
  }, []);

  const activeSubject = subjects.find((s) => s.id === activeSubjectId) || null;

  function updateSubjectInList(updated: SubjectWorkspace) {
    rememberSubjects([updated]);
    setSubjects((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      return exists ? prev.map((s) => (s.id === updated.id ? updated : s)) : [updated, ...prev];
    });
  }

  async function handleCreateSubject(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const created = await api.createSubject(newName.trim(), newDesc.trim());
      rememberSubjects([created]);
      setSubjects((prev) => [created, ...prev]);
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

  const tabs: Array<{ id: TabId; label: string; done?: boolean }> = [
    { id: 'materials', label: '01 Upload Files', done: materialsCount > 0 },
    { id: 'syllabus', label: '02 Map Syllabus', done: topicsCount > 0 },
    { id: 'tutor', label: '03 Study Notes', done: notesCount > 0 },
    { id: 'formulas', label: '04 Formulas', done: formulasCount > 0 },
    { id: 'flashcards', label: '05 Flashcards', done: flashcardsCount > 0 },
    { id: 'tests', label: '06 Practice Tests', done: testsCount > 0 },
    { id: 'past_papers', label: '07 Paper Predictor', done: hasPastAnalysis },
  ];

  const nextGuide = (() => {
    if (!activeSubject) return null;
    if (materialsCount === 0) {
      return {
        step: 'STEP 1 OF 4',
        text: 'Upload your syllabus, notes, or past papers below: pick a file type, drop files (or paste text), then click Extract on the right.',
        actions: activeTab !== 'materials' ? [{ label: 'Go to 01 Upload Files →', tab: 'materials' as TabId }] : [],
      };
    }
    if (topicsCount === 0) {
      return {
        step: 'STEP 2 OF 4',
        text: 'Files extracted! Next, map your syllabus topics so StudyCopilot checks what your notes cover and structures every chapter.',
        actions:
          activeTab !== 'syllabus'
            ? [{ label: 'Next: 02 Map Syllabus →', tab: 'syllabus' as TabId }]
            : [],
      };
    }
    if (notesCount === 0) {
      return {
        step: 'STEP 3 OF 4',
        text: 'Syllabus mapped! Now open Study Notes, pick any topic, and generate detailed exam-ready explanations with formulas & diagrams.',
        actions:
          activeTab !== 'tutor'
            ? [{ label: 'Next: 03 Study Notes →', tab: 'tutor' as TabId }]
            : [],
      };
    }
    if (formulasCount === 0 || flashcardsCount === 0 || testsCount === 0) {
      return {
        step: 'STEP 4 OF 4',
        text: 'Study notes ready! Build your Formula Sheet, drill with Flashcards, take a Practice Test, or analyze Past Papers.',
        actions: [
          ...(formulasCount === 0 && activeTab !== 'formulas'
            ? [{ label: '04 Formulas →', tab: 'formulas' as TabId }]
            : []),
          ...(flashcardsCount === 0 && activeTab !== 'flashcards'
            ? [{ label: '05 Flashcards →', tab: 'flashcards' as TabId }]
            : []),
          ...(testsCount === 0 && activeTab !== 'tests'
            ? [{ label: '06 Practice Tests →', tab: 'tests' as TabId }]
            : []),
        ],
      };
    }
    return {
      step: 'READY',
      text: 'All study tools are set up — switch any tab above to revise notes, formulas, flashcards, tests, or past-paper predictions.',
      actions: [],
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
                  onClick={() => handleDeleteSubject(sub.id)}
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
              className="status-mono"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            >
              {theme === 'dark' ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
            <button
              type="button"
              className="status-mono"
              onClick={() => setShowSettings(true)}
            >
              <span className={`status-dot ${isConnected ? '' : 'warn'}`} aria-hidden="true" />
              {isConnected ? 'Gemini connected' : 'Key missing'}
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

        {!activeSubject ? (
          <div className="workspace">
            <section className="sheet">
              <div className="q">
                <div className="q-head">
                  <div className="q-title">
                    <span className="q-num">0.</span>
                    <span className="q-label">How StudyCopilot Works (Start Here)</span>
                  </div>
                </div>
                <h1 className="page-title" style={{ marginBottom: '0.75rem' }}>
                  Create your first subject to begin.
                </h1>
                <p className="empty-line" style={{ marginBottom: '1rem' }}>
                  Follow these 4 simple steps to turn your PDFs and notes into an exam-ready toolkit:
                </p>
                <ol className="guide-steps">
                  <li className="guide-step-row">
                    <span className="mark-tag hl">STEP 1</span>
                    <span>
                      <strong>Create a Subject</strong> using the yellow button on the right (e.g. Macroeconomics, Business Analytics).
                    </span>
                  </li>
                  <li className="guide-step-row">
                    <span className="mark-tag">STEP 2</span>
                    <span>
                      <strong>01 Upload Files:</strong> Add your Syllabus, Notes, or Past Papers (PDF, photo, or pasted text).
                    </span>
                  </li>
                  <li className="guide-step-row">
                    <span className="mark-tag">STEP 3</span>
                    <span>
                      <strong>02 Map Syllabus &amp; 03 Study Notes:</strong> Auto-map chapters and generate topic-by-topic study notes.
                    </span>
                  </li>
                  <li className="guide-step-row">
                    <span className="mark-tag">STEP 4</span>
                    <span>
                      <strong>Revise &amp; Test:</strong> Open <strong>04 Formulas</strong>, <strong>05 Flashcards</strong>, <strong>06 Practice Tests</strong>, and <strong>07 Paper Predictor</strong>.
                    </span>
                  </li>
                </ol>
              </div>
            </section>
            <aside className="note">
              <p className="note-title">Proctor Note</p>
              <ul className="note-list">
                <li className="note-row">
                  <span className="note-key">Subjects</span>
                  <span className="note-val">0</span>
                </li>
                <li className="note-row">
                  <span className="note-key">Status</span>
                  <span className="note-val">{isConnected ? 'Ready' : 'Needs Key'}</span>
                </li>
              </ul>
              <button
                type="button"
                className="go"
                onClick={() => setShowNewSubject(true)}
              >
                + Create First Subject
              </button>
            </aside>
          </div>
        ) : (
          <>
            <div className="page-head">
              <h1 className="page-title">{activeSubject.name}</h1>
              <p className="page-meta">
                {activeSubject.materials.length} files / {activeSubject.syllabusTopics.length} topics
                {activeSubject.description ? ` — ${activeSubject.description}` : ''}
              </p>
            </div>

            {nextGuide && !hideGuide && (
              <div className="guide-strip" role="status">
                <div className="row" style={{ flex: '1 1 320px' }}>
                  <span className="mark-tag hl">{nextGuide.step}</span>
                  <span style={{ fontSize: '0.94rem' }}>{nextGuide.text}</span>
                </div>
                <div className="row">
                  {nextGuide.actions.map((act) => (
                    <button
                      key={act.tab}
                      type="button"
                      className="stamp active"
                      onClick={() => setActiveTab(act.tab)}
                    >
                      {act.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="stamp"
                    onClick={() => setHideGuide(true)}
                    title="Hide step guide"
                  >
                    Hide
                  </button>
                </div>
              </div>
            )}

            <div className="tab-row" role="tablist" aria-label="Study tools">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  className={`tab-item ${activeTab === tab.id ? 'active' : ''}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}{tab.done ? ' ✓' : ''}
                </button>
              ))}
            </div>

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
          </>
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
