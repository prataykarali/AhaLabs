export type PixarFrameSetId = 'home' | 'roadmaps' | 'college';

export interface PixarFrameSetConfig {
  id: PixarFrameSetId;
  totalFrames: number;
  mobileTotalFrames: number;
  desktopDir: string;
  mobileDir: string;
  posterUrl: string;
}

export const PIXAR_FRAME_SETS: Record<PixarFrameSetId, PixarFrameSetConfig> = {
  home: {
    id: 'home',
    totalFrames: 180,
    mobileTotalFrames: 150,
    desktopDir: '/frames/home',
    mobileDir: '/frames-mobile/home',
    posterUrl: '/src/assets/images/hero_pixar_tutor_1797347788854.jpg',
  },
  roadmaps: {
    id: 'roadmaps',
    totalFrames: 139,
    mobileTotalFrames: 139,
    desktopDir: '/frames/roadmaps',
    mobileDir: '/frames/roadmaps',
    posterUrl: '/src/assets/images/pixar_roadmaps_treehouse_1797423984322.jpg',
  },
  college: {
    id: 'college',
    totalFrames: 139,
    mobileTotalFrames: 139,
    desktopDir: '/frames/college',
    mobileDir: '/frames/college',
    posterUrl: '/src/assets/images/pixar_college_library_1797423982070.jpg',
  },
};

export interface ScrollStoryChapter {
  id: string;
  stepNumber: string;
  eyebrow: string;
  title: string;
  description: string;
  detailPoints: string[];
  accentHex: string;
  actionLabel: string;
  actionType: 'sample_14' | 'sample_42' | 'roadmaps' | 'college';
}

export const TOTAL_SCROLL_FRAMES = PIXAR_FRAME_SETS.home.totalFrames;

export const SCROLL_STORY_CHAPTERS: ScrollStoryChapter[] = [
  {
    id: 'canvas',
    stepNumber: '01',
    eyebrow: 'Full-Canvas Pedagogy',
    title: 'Left-to-right 1400×840 visual explanations in under 15 seconds.',
    description:
      'Instead of cramped chat bubbles, Owlet Studio sketches labeled diagrams, mathematical curves, physics objects, and web visuals across a warm paper-crisp canvas while speaking aloud.',
    detailPoints: [
      'Progressive vector choreography draws each arrow and box alongside natural neural speech.',
      'Separate Student Scratchpad overlay lets you sketch and annotate freely without altering the AI board.',
    ],
    accentHex: '#f59e0b',
    actionLabel: 'Watch 14m Sample Lecture',
    actionType: 'sample_14',
  },
  {
    id: 'pacing',
    stepNumber: '02',
    eyebrow: 'Live Stopwatch & MCQ Pauses',
    title: 'Timed 10–60 minute sessions with interactive radio-button checkpoints.',
    description:
      'Pick 10–15 minute refreshers or 30–60 minute deep dives. Background chapter expansion prevents early cutoffs, while conceptual A/B/C/D quizzes pause playback until you master the intuition.',
    detailPoints: [
      'Real-time stopwatch warns upfront for long 30–60m sessions and tracks cumulative progress.',
      'Ask questions mid-lecture by voice or keyboard — your tutor draws an instant answer and resumes seamlessly.',
    ],
    accentHex: '#0284c7',
    actionLabel: 'Open 42m Deep Sample',
    actionType: 'sample_42',
  },
  {
    id: 'roadmaps',
    stepNumber: '03',
    eyebrow: 'Course × Project Studio',
    title: 'Build a single weekend side project or a multi-course engineering roadmap.',
    description:
      'Runs on a dedicated parallel backend lane so you can inspect study references, watch curated video walkthroughs, and ship runnable scaffolds to VS Code or GitHub.',
    detailPoints: [
      'Choose Single Side Project or Course × Project tracks tailored via our 3-question interactive builder.',
      'Built-in daily pacing caps protect focus while logging clean proof-of-work portfolio milestones.',
    ],
    accentHex: '#ea580c',
    actionLabel: 'Open Roadmaps Studio',
    actionType: 'roadmaps',
  },
  {
    id: 'guard',
    stepNumber: '04',
    eyebrow: 'Elephant-Goldfish Guard & Sync',
    title: 'Upload PDFs, handwritten images, or Moodle links gated by zero-trust checks.',
    description:
      'Every syllabus upload, OCR scan, and study URL passes Elephant-Goldfish security filtering before spinning up targeted Exam Cram boards and syncing via Firebase & MCP.',
    detailPoints: [
      'Vision OCR & unpdf extract key deadlines, formulas, and professor exam traps cleanly.',
      'VS Code MCP Bridge streams active milestones and upcoming exam targets straight to your workspace.',
    ],
    accentHex: '#059669',
    actionLabel: 'Open College MCP Hub',
    actionType: 'college',
  },
];

export function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function computeScrollProgress(
  containerTop: number,
  containerHeight: number,
  viewportHeight: number
): number {
  const scrollableDistance = containerHeight - viewportHeight;
  if (!Number.isFinite(scrollableDistance) || scrollableDistance <= 0) {
    return containerTop <= 0 ? 1 : 0;
  }
  return clampUnit(-containerTop / scrollableDistance);
}

export function lerpScrollProgress(current: number, target: number, factor = 0.14): number {
  const next = current + (clampUnit(target) - current) * factor;
  if (Math.abs(clampUnit(target) - next) < 0.0005) {
    return clampUnit(target);
  }
  return clampUnit(next);
}

export function mapProgressToFrameIndex(progress: number, totalFrames = TOTAL_SCROLL_FRAMES): number {
  const safeTotal = Math.max(1, Math.floor(totalFrames));
  const clamped = clampUnit(progress);
  return Math.min(safeTotal - 1, Math.floor(clamped * (safeTotal - 1) + 0.0001));
}

export function computeSubframeBlend(
  progress: number,
  totalFrames = TOTAL_SCROLL_FRAMES
): { idx0: number; idx1: number; alpha: number; quantizedKey: number } {
  const safeTotal = Math.max(1, Math.floor(totalFrames));
  const floatFrame = clampUnit(progress) * (safeTotal - 1);
  const idx0 = Math.min(safeTotal - 1, Math.floor(floatFrame));
  const idx1 = Math.min(safeTotal - 1, idx0 + 1);
  const alpha = idx1 === idx0 ? 0 : Math.max(0, Math.min(1, floatFrame - idx0));
  const quantizedKey = Math.round(floatFrame * 24);
  return { idx0, idx1, alpha, quantizedKey };
}

export function formatWebpFrameUrl(
  frameIndex: number,
  frameSet: PixarFrameSetId = 'home',
  isMobile = false
): string {
  const cfg = PIXAR_FRAME_SETS[frameSet];
  const count = isMobile ? cfg.mobileTotalFrames : cfg.totalFrames;
  const dir = isMobile ? cfg.mobileDir : cfg.desktopDir;
  const safeIndex = Math.max(0, Math.min(count - 1, Math.floor(frameIndex)));
  const oneBased = String(safeIndex + 1).padStart(4, '0');
  return `${dir}/frame_${oneBased}.webp`;
}

export function getActiveStoryChapter<T>(
  progress: number,
  chapters: readonly T[]
): { index: number; chapter: T; localProgress: number } {
  if (chapters.length === 0) {
    throw new Error('Chapters array must not be empty');
  }
  const clamped = clampUnit(progress);
  const scaled = clamped * chapters.length;
  const index = Math.min(chapters.length - 1, Math.floor(scaled));
  const localProgress = Math.max(0, Math.min(1, scaled - index));
  return {
    index,
    chapter: chapters[index],
    localProgress,
  };
}
