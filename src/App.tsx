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

  const tabs: Array<{ id: TabId; label: string }> = [
    { id: 'materials', label: '01 Materials' },
    { id: 'syllabus', label: '02 Syllabus' },
    { id: 'tutor', label: '03 Tutor' },
    { id: 'formulas', label: '04 Formulas' },
    { id: 'flashcards', label: '05 Flashcards' },
    { id: 'tests', label: '06 Custom Tests' },
    { id: 'past_papers', label: '07 Paper Predictor' },
  ];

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

          <button
            type="button"
            className="status-mono"
            onClick={() => setShowSettings(true)}
          >
            <span className={`status-dot ${isConnected ? '' : 'warn'}`} aria-hidden="true" />
            {isConnected ? 'Gemini connected' : 'Key missing'}
          </button>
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
                    <span className="q-label">Examination Workspace Setup</span>
                  </div>
                </div>
                <h1 className="page-title" style={{ marginBottom: '1rem' }}>
                  No active subject paper.
                </h1>
                <p className="empty-line">
                  Create a subject booklet to upload your syllabus, notes, and past year papers.
                </p>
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
                Create First Subject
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
                  {tab.label}
                </button>
              ))}
            </div>

            {activeTab === 'materials' && (
              <MaterialsTab
                subject={activeSubject}
                onSubjectUpdate={updateSubjectInList}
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
                onError={setError}
              />
            )}
            {activeTab === 'tutor' && (
              <TutorTab
                subject={activeSubject}
                selectedTopic={tutorTopic}
                onSelectTopic={setTutorTopic}
                onSubjectUpdate={updateSubjectInList}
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
