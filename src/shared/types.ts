export type LessonMode = 'topic' | 'exam' | 'homework';
export type LectureDepth = 'auto' | 'quick' | 'standard' | 'deep';
export type ConceptScope = 'small' | 'medium' | 'big';

export type BoardPrimitiveType =
  | 'axes'
  | 'curve'
  | 'barChart'
  | 'pieChart'
  | 'timeline'
  | 'venn'
  | 'flowchart'
  | 'equation'
  | 'arrow'
  | 'line'
  | 'rect'
  | 'circle'
  | 'text'
  | 'highlight'
  | 'grid'
  | 'codebox'
  | 'callout'
  | 'object'
  | 'image';

export type BoardObjectKind =
  | 'cpu'
  | 'cloud'
  | 'database'
  | 'neural_net'
  | 'molecule'
  | 'rocket'
  | 'browser'
  | 'cell'
  | 'circuit'
  | 'force_block'
  | 'server'
  | 'user';

export interface BoardBarDatum {
  label: string;
  value: number;
  color?: string;
}

export interface BoardPrimitive {
  id: string;
  type: BoardPrimitiveType;
  x: number; // Normalized 0..1400 full-board coordinate
  y: number; // Normalized 0..1280 dynamic-board coordinate
  x2?: number;
  y2?: number;
  cx?: number;
  cy?: number;
  w?: number;
  h?: number;
  r?: number;
  rows?: number;
  cols?: number;
  cells?: string[];
  bars?: BoardBarDatum[];
  objectKind?: BoardObjectKind;
  url?: string;
  fontSize?: number;
  label?: string;
  sublabel?: string;
  color?: string;
  strokeWidth?: number;
  dashed?: boolean;
  handwritten?: boolean;
}

export interface BoardStep {
  id: string;
  stepNumber: number;
  title: string;
  spokenNarration: string;
  socraticPrompt?: string;
  checkpointQuizId?: string;
  isRemediation?: boolean;
  returnToStepTitle?: string;
  primitives: BoardPrimitive[];
}

export interface BoardAnnotation {
  id: string;
  kind: 'pen' | 'highlighter' | 'sticky';
  color: string;
  points?: Array<{ x: number; y: number }>;
  x?: number;
  y?: number;
  text?: string;
}

export interface UserScratchpad {
  id: string;
  boardId?: string;
  title: string;
  annotations: BoardAnnotation[];
  updatedAt?: string;
}

export interface TranscriptEntry {
  id: string;
  speaker: 'tutor' | 'student';
  text: string;
  stepIndex?: number;
  timestamp: string;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  trapNote: string;
  explanation: string;
  selectedIndex?: number;
}

export interface WhiteboardLesson {
  id: string;
  mode: LessonMode;
  lectureDepth?: LectureDepth;
  conceptScope?: ConceptScope;
  plannedChapters?: number;
  estimatedMinutes: number;
  longLectureWarning?: boolean;
  elapsedSeconds?: number;
  syllabusOutline?: string[];
  hasMoreChapters?: boolean;
  title: string;
  subject: string;
  language: string;
  prompt: string;
  steps: BoardStep[];
  transcript: TranscriptEntry[];
  quiz?: QuizQuestion[];
  traps?: string[];
  modelUsed?: string;
  egmAudit?: { safe: boolean; checksRun: string[]; auditedBy: string };
}

export type CourseSourceType = 'moodle' | 'canvas' | 'ics' | 'url' | 'pdf' | 'sample';

export interface CourseDeadline {
  id: string;
  title: string;
  dueDate: string;
  kind: 'exam' | 'assignment' | 'lab' | 'quiz';
  notes?: string;
}

export interface CollegeCourse {
  id: string;
  title: string;
  code: string;
  sourceType: CourseSourceType;
  sourceUrl?: string;
  deadlines: CourseDeadline[];
  topics: string[];
  traps: string[];
  egmAudit?: { safe: boolean; checksRun: string[]; auditedBy: string };
}

export interface StudyResource {
  id: string;
  title: string;
  url: string;
  type: 'video' | 'docs' | 'article' | 'exercise';
  source: string;
  summary: string;
  durationMinutes?: number;
}

export interface ScaffoldFile {
  path: string;
  content: string;
  language: string;
}

export interface RoadmapMilestone {
  id: string;
  dayNumber: number;
  weekNumber: number;
  title: string;
  estimatedMinutes: number;
  status: 'pending' | 'in_progress' | 'completed';
  completedDate?: string;
  teachingConcept: string;
  teachingKeyPoints: string[];
  codingTasks: string[];
  checkQuestion: string;
  checkAnswerHint: string;
  resources: StudyResource[];
  reflectionNote?: string;
  troubleshootingNote?: string;
  boardPrompt: string;
}

export interface RoadmapProject {
  id: string;
  order: number;
  title: string;
  summary: string;
  techStack: string[];
  weekRange: string;
  coverImage?: string;
  milestones: RoadmapMilestone[];
  scaffoldFiles: ScaffoldFile[];
}

export interface DailyLogEntry {
  tasksCompleted: number;
  minutesCompleted: number;
  milestoneIds: string[];
}

export type RoadmapPlanMode = 'single_project' | 'course_x_project' | 'multi_project';

export interface RoadmapPlan {
  id: string;
  planMode?: RoadmapPlanMode;
  difficulty?: 'Beginner' | 'Intermediate' | 'Advanced';
  title: string;
  goal: string;
  dailyLimitMinutes: number;
  dailyTaskCap: number;
  weeklyHourCap: number;
  projects: RoadmapProject[];
  dailyLog: Record<string, DailyLogEntry>;
  bookmarked?: boolean;
  portfolioSummary?: string;
  modelUsed?: string;
}

export interface NextWorkCatalogItem {
  id: string;
  title: string;
  author: string;
  completions: number;
  publishedDate: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  durationLabel: string;
  category: string;
  planMode: RoadmapPlanMode;
  coverImage: string;
  roadmap: RoadmapPlan;
}

export interface ByokKeys {
  nvidiaApiKey: string;
  nvidiaBaseUrl: string;
  tavilyApiKey: string;
  githubToken: string;
  rememberInBrowser: boolean;
}

export interface McpToolSpec {
  name: string;
  description: string;
  category: 'college' | 'whiteboard' | 'roadmap';
  inputSchema: Record<string, unknown>;
}

export type MascotTone = 'orbit' | 'celebrate' | 'thinking' | 'speaking' | 'warning' | 'auth';

export interface NovaReaction {
  id: number;
  mood: string;
  message: string;
  tone: MascotTone;
  category?: string;
}
