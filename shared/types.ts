export type MaterialCategory = 'syllabus' | 'notes' | 'past_paper';

export interface ExtractedFormula {
  id: string;
  name: string;
  latex: string;
  variables: string;
  whenToUse: string;
  topic: string;
  sourceDocId?: string;
}

export interface UploadedMaterial {
  id: string;
  category: MaterialCategory;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  extractedBy: 'gemini';
  extractedText: string;
  extractedStructure?: {
    summary?: string;
    detectedTopics?: string[];
    formulas?: Array<{
      name: string;
      latex: string;
      variables: string;
      whenToUse: string;
      topic: string;
    }>;
    visualDescriptions?: string[];
    examMetadata?: {
      yearOrTerm?: string;
      totalMarks?: string;
      sections?: string[];
      questions?: Array<{
        number: string;
        text: string;
        marks?: string;
        topicGuess?: string;
        questionType?: string;
      }>;
    };
  };
}

export type CoverageStatus = 'covered' | 'partial' | 'not_covered';

export interface SyllabusTopic {
  id: string;
  unit: string;
  title: string;
  subtopics: string[];
  coverageStatus: CoverageStatus;
  confidenceScore: number; // 0-100
  evidenceFromNotes: string;
  missingGaps: string;
  userMastered: boolean;
}

export interface Flashcard {
  id: string;
  topic: string;
  front: string;
  back: string;
  hint?: string;
  difficulty: 'easy' | 'medium' | 'hard';
  confidence: 'new' | 'learning' | 'mastered';
  reviewCount: number;
  lastReviewedAt?: string;
}

export type TestQuestionType = 'mcq' | 'short_answer' | 'numerical' | 'long_answer';

export interface TestQuestion {
  id: string;
  type: TestQuestionType;
  topic: string;
  marks: number;
  question: string;
  options?: string[]; // for MCQ
  correctAnswer: string;
  rubricOrExplanation: string;
}

export interface CustomTest {
  id: string;
  title: string;
  createdAt: string;
  topics: string[];
  difficulty: 'easy' | 'medium' | 'hard' | 'exam_level';
  durationMinutes: number;
  questions: TestQuestion[];
  lastAttempt?: {
    submittedAt: string;
    answers: Record<string, string>;
    results: Array<{
      questionId: string;
      score: number;
      maxScore: number;
      isCorrect: boolean;
      feedback: string;
    }>;
    totalScore: number;
    maxTotalScore: number;
    overallFeedback: string;
  };
}

export interface PastPaperAnalysis {
  analyzedAt: string;
  papersCount: number;
  overview: string;
  topicWeightage: Array<{
    topic: string;
    frequencyCount: number;
    estimatedMarksShare: string;
    trend: 'rising' | 'steady' | 'occasional';
    notes: string;
  }>;
  questionTypeDistribution: Array<{
    type: string;
    percentage: number;
    patternNotes: string;
  }>;
  recurringPatterns: string[];
  predictedQuestions: Array<{
    id: string;
    probability: 'High' | 'Medium';
    topic: string;
    questionType: string;
    expectedMarks: string;
    predictedQuestion: string;
    rationale: string;
    keyPointsToInclude: string[];
  }>;
}

export interface TutorMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface TutorSession {
  topicId: string;
  topicTitle: string;
  currentStep: number;
  totalSteps: number;
  rollingSummary: string;
  messages: TutorMessage[];
}

export interface StudyFigure {
  title: string;
  caption: string;
  kind: 'flow' | 'hierarchy' | 'cycle' | 'axes' | 'comparison';
  nodes: Array<{ id: string; label: string; sublabel?: string; highlight?: boolean }>;
  edges?: Array<{ from: string; to: string; label?: string }>;
  axes?: {
    xLabel: string;
    yLabel: string;
    curveHint?: string;
    points?: Array<{ x: number; y: number; label: string }>;
  };
}

export interface NotesFollowUp {
  id: string;
  question: string;
  quotedSnippet?: string;
  answer: string;
  createdAt: string;
}

export interface SubtopicNote {
  id: string;
  title: string;
  bigIdea: string;
  explanation: string;
  formulas: Array<{
    name: string;
    latex: string;
    variables: string;
    whenToUse?: string;
    isAddOn?: boolean;
  }>;
  figure?: StudyFigure;
  workedExample?: string;
  examTips: string[];
  addOns?: string[];
  followUps: NotesFollowUp[];
}

export interface TopicStudyNotes {
  topicId: string;
  topicTitle: string;
  unit: string;
  generatedAt: string;
  overview: string;
  subtopicNotes: SubtopicNote[];
  keyTakeaways: string[];
  generalFollowUps: NotesFollowUp[];
}

export interface SubjectSummary {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  counts: {
    materials: number;
    syllabusTopics: number;
    topicNotes: number;
    formulas: number;
    flashcards: number;
    tests: number;
    hasPastPaperAnalysis: boolean;
  };
}

export interface SubjectWorkspace {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  materials: UploadedMaterial[];
  syllabusTopics: SyllabusTopic[];
  formulas: ExtractedFormula[];
  flashcards: Flashcard[];
  tests: CustomTest[];
  pastPaperAnalysis: PastPaperAnalysis | null;
  tutorSessions: Record<string, TutorSession>;
  topicNotes?: Record<string, TopicStudyNotes>;
}

export type GenerationProvider = 'gemini' | 'groq' | 'openrouter' | 'ollama' | 'openai';

export interface AppSettings {
  geminiApiKey: string;
  geminiModel: string;
  generationProvider: GenerationProvider;
  generationApiKey: string;
  generationModel: string;
  generationBaseUrl: string;
}

export interface PublicAppSettings {
  hasGeminiKey: boolean;
  geminiKeyPreview: string;
  geminiModel: string;
  generationProvider: GenerationProvider;
  hasGenerationKey: boolean;
  generationKeyPreview: string;
  generationModel: string;
  generationBaseUrl: string;
  failoverSummary?: Array<{ provider: GenerationProvider; keyCount: number }>;
  settingsLocked?: boolean;
  isManagedByServer?: boolean;
}
