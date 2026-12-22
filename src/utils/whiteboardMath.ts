import type { BoardPrimitive, BoardStep, CourseDeadline } from '../shared/types';

export const BOARD_WIDTH = 1400;
export const BOARD_HEIGHT = 840;
export const BOARD_MAX_HEIGHT = 1280;

export function clampCoord(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

/**
 * Normalizes primitives onto the full 1400px canvas (and up to 1280px dynamic height).
 * If an older or LLM-emitted step sits inside legacy 1000x600 bounds,
 * callers can optionally scale it cleanly to fill the full wide board.
 */
export function normalizePrimitive(p: BoardPrimitive, scaleFromLegacy = false): BoardPrimitive {
  const sx = scaleFromLegacy ? 1.4 : 1;
  const sy = scaleFromLegacy ? 1.4 : 1;
  return {
    ...p,
    x: clampCoord(p.x * sx, 24, BOARD_WIDTH - 40),
    y: clampCoord(p.y * sy, 20, BOARD_HEIGHT - 30),
    ...(p.x2 !== undefined ? { x2: clampCoord(p.x2 * sx, 24, BOARD_WIDTH - 24) } : {}),
    ...(p.y2 !== undefined ? { y2: clampCoord(p.y2 * sy, 20, BOARD_MAX_HEIGHT - 20) } : {}),
    ...(p.cx !== undefined ? { cx: clampCoord(p.cx * sx, 24, BOARD_WIDTH - 24) } : {}),
    ...(p.cy !== undefined ? { cy: clampCoord(p.cy * sy, 20, BOARD_MAX_HEIGHT - 20) } : {}),
    ...(p.w !== undefined ? { w: clampCoord(p.w * sx, 36, BOARD_WIDTH - 40) } : {}),
    ...(p.h !== undefined ? { h: clampCoord(p.h * sy, 28, BOARD_HEIGHT - 40) } : {}),
    ...(p.r !== undefined ? { r: clampCoord(p.r * sx, 10, 260) } : {}),
  };
}

/**
 * Wraps long text into clean multi-line chunks for SVG <tspan> rendering
 * so labels never clip or overflow boxes.
 */
export function wrapBoardText(text: string, maxCharsPerLine = 38, maxLines = 6): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (word.length > maxCharsPerLine) {
      if (current) {
        lines.push(current);
        current = '';
      }
      for (let i = 0; i < word.length; i += maxCharsPerLine) {
        lines.push(word.slice(i, i + maxCharsPerLine));
      }
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
    if (lines.length >= maxLines) break;
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

export function formatStopwatch(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function estimateStepDurationSeconds(step: BoardStep): number {
  const words = (step.spokenNarration || '').trim().split(/\s+/).filter(Boolean).length;
  // ~2.3 words/sec speaking speed + 2.5s visual absorb buffer
  return Math.max(8, Math.min(45, Math.round(words / 2.3) + 3));
}

export function isLongLecture(estimatedMinutes: number): boolean {
  return estimatedMinutes >= 30;
}

export interface LectureSizePlan {
  scope: 'small' | 'medium' | 'big';
  estimatedMinutes: number;
  plannedChapters: number;
  sizeLabel: string;
  depthBadge: string;
}

const BIG_CONCEPT_REGEX =
  /\b(architecture|operating system|kernel|distributed|consensus|raft|compiler|database|dbms|machine learning|deep learning|neural network|transformer|kubernetes|microservices|full[- ]?stack|system design|cryptography|networking|tcp\/ip|blockchain|quantum|organic chemistry|thermodynamics|calculus|linear algebra|data structures|algorithms|electromagnetism|complete|from scratch|deep dive|mastery|everything about)\b/i;

const SMALL_CONCEPT_REGEX =
  /\b(what is a |define |definition of|quick|summary|shortcut|formula for|syntax of|difference between|vs\.?\s|example of|how to write a )\b/i;

/**
 * Automatically sizes a lecture from 10 to 40 minutes based on concept breadth
 * (unless the student explicitly chose a manual duration override).
 */
export function sanitizeSectionLabel(raw: string): string {
  return (raw || '').replace(/^(?:chapter|ch\.?)\s*\d+\s*[:.\-–]?\s*/i, '').trim();
}

export function classifyLectureSize(options: {
  prompt: string;
  manualDepth?: 'auto' | 'quick' | 'standard' | 'deep';
  aiScope?: string;
  aiEstimatedMinutes?: number;
  aiPlannedChapters?: number;
  hasAttachment?: boolean;
}): LectureSizePlan {
  const { prompt, manualDepth = 'auto', aiScope, aiEstimatedMinutes, aiPlannedChapters, hasAttachment } = options;

  if (manualDepth === 'quick') {
    const mins = Math.max(10, Math.min(15, Math.round(aiEstimatedMinutes || 12)));
    return {
      scope: 'small',
      estimatedMinutes: mins,
      plannedChapters: 4,
      sizeLabel: 'Focused Concept',
      depthBadge: `Focused · ~${mins} min · 4 sections`,
    };
  }
  if (manualDepth === 'standard') {
    const mins = Math.max(16, Math.min(25, Math.round(aiEstimatedMinutes || 22)));
    return {
      scope: 'medium',
      estimatedMinutes: mins,
      plannedChapters: 6,
      sizeLabel: 'Core Lecture',
      depthBadge: `Core · ~${mins} min · 6 sections`,
    };
  }
  if (manualDepth === 'deep') {
    const mins = Math.max(30, Math.min(40, Math.round(aiEstimatedMinutes || 36)));
    return {
      scope: 'big',
      estimatedMinutes: mins,
      plannedChapters: 8,
      sizeLabel: 'Deep-Dive Concept',
      depthBadge: `Deep-Dive · ~${mins} min · 8 sections`,
    };
  }

  // Auto mode: combine AI scope judgment + prompt complexity heuristic
  const clean = (prompt || '').trim();
  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  const normalizedAiScope = (aiScope || '').toLowerCase();

  let scope: 'small' | 'medium' | 'big' = 'medium';
  if (normalizedAiScope === 'big' || normalizedAiScope === 'deep' || normalizedAiScope === 'large') {
    scope = 'big';
  } else if (normalizedAiScope === 'small' || normalizedAiScope === 'focused' || normalizedAiScope === 'quick') {
    scope = 'small';
  } else if (normalizedAiScope === 'medium' || normalizedAiScope === 'standard') {
    scope = 'medium';
  } else if (hasAttachment || BIG_CONCEPT_REGEX.test(clean) || wordCount >= 14) {
    scope = 'big';
  } else if (SMALL_CONCEPT_REGEX.test(clean) && wordCount <= 8) {
    scope = 'small';
  }

  if (scope === 'big') {
    const raw = typeof aiEstimatedMinutes === 'number' && aiEstimatedMinutes >= 26 ? aiEstimatedMinutes : 34;
    const mins = Math.max(28, Math.min(40, Math.round(raw)));
    const sections = Math.max(6, Math.min(8, Math.round(aiPlannedChapters || 7)));
    return {
      scope: 'big',
      estimatedMinutes: mins,
      plannedChapters: sections,
      sizeLabel: 'Deep-Dive Concept',
      depthBadge: `Deep-Dive · ~${mins} min · ${sections} sections`,
    };
  }

  if (scope === 'small') {
    const raw = typeof aiEstimatedMinutes === 'number' && aiEstimatedMinutes >= 8 && aiEstimatedMinutes <= 16 ? aiEstimatedMinutes : 12;
    const mins = Math.max(10, Math.min(15, Math.round(raw)));
    const sections = Math.max(3, Math.min(4, Math.round(aiPlannedChapters || 4)));
    return {
      scope: 'small',
      estimatedMinutes: mins,
      plannedChapters: sections,
      sizeLabel: 'Focused Concept',
      depthBadge: `Focused · ~${mins} min · ${sections} sections`,
    };
  }

  const raw = typeof aiEstimatedMinutes === 'number' && aiEstimatedMinutes >= 15 && aiEstimatedMinutes <= 27 ? aiEstimatedMinutes : 20;
  const mins = Math.max(16, Math.min(26, Math.round(raw)));
  const sections = Math.max(5, Math.min(6, Math.round(aiPlannedChapters || 5)));
  return {
    scope: 'medium',
    estimatedMinutes: mins,
    plannedChapters: sections,
    sizeLabel: 'Core Lecture',
    depthBadge: `Core · ~${mins} min · ${sections} sections`,
  };
}

/**
 * Slices wrapped text lines progressively for smooth character-by-character
 * live handwriting animation on the SVG whiteboard.
 */
export function sliceLinesByProgress(
  lines: string[],
  progress: number
): { visibleLines: string[]; activeLineIdx: number; activeCharCol: number } {
  if (progress >= 0.999) {
    const lastIdx = Math.max(0, lines.length - 1);
    return { visibleLines: lines, activeLineIdx: lastIdx, activeCharCol: lines[lastIdx]?.length ?? 0 };
  }
  const totalChars = lines.reduce((sum, l) => sum + l.length, 0);
  if (totalChars === 0) return { visibleLines: [], activeLineIdx: 0, activeCharCol: 0 };

  let remaining = Math.max(1, Math.ceil(totalChars * Math.max(0, progress)));
  const visibleLines: string[] = [];
  let activeLineIdx = 0;
  let activeCharCol = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (remaining <= 0) break;
    if (remaining >= line.length) {
      visibleLines.push(line);
      remaining -= line.length;
      activeLineIdx = i;
      activeCharCol = line.length;
    } else {
      visibleLines.push(line.slice(0, remaining));
      activeLineIdx = i;
      activeCharCol = remaining;
      remaining = 0;
    }
  }
  return { visibleLines, activeLineIdx, activeCharCol };
}

/**
 * Computes a bounded watchdog duration (in ms) so TTS / SpeechSynthesis failures
 * or browser autoplay blocks can NEVER stall whiteboard auto-continuation.
 */
export function computeStepAudioWatchdogMs(step: BoardStep, audioEnabled: boolean): number {
  const words = (step.spokenNarration || '').trim().split(/\s+/).filter(Boolean).length;
  if (!audioEnabled) {
    // Smooth readable silent pace: 5.5s to 13.5s
    return Math.max(5500, Math.min(13500, words * 210 + 2500));
  }
  // Bounded audio watchdog: 8s to 32s max for rich 75-120 word narration
  return Math.max(8000, Math.min(32000, words * 450 + 3500));
}

export type StepCompletionAction =
  | { action: 'show_quiz'; quiz: import('../shared/types').QuizQuestion }
  | { action: 'show_socratic' }
  | { action: 'advance'; nextStepIndex: number }
  | { action: 'complete' };

/**
 * Pure state-machine resolver determining what happens the moment a step finishes
 * drawing & speaking: triggers an unanswered checkpoint quiz, pauses for a Homework
 * Socratic prompt, or automatically continues to the next step.
 */
export function resolveStepCompletionAction(
  step: BoardStep,
  stepIndex: number,
  totalSteps: number,
  quizList: import('../shared/types').QuizQuestion[],
  triggeredQuizIds: Record<string, boolean>,
  socraticCleared: boolean
): StepCompletionAction {
  if (step.checkpointQuizId && !triggeredQuizIds[step.checkpointQuizId]) {
    const foundQuiz = quizList.find(
      (q) => q.id === step.checkpointQuizId && q.selectedIndex === undefined
    );
    if (foundQuiz) {
      return { action: 'show_quiz', quiz: foundQuiz };
    }
  }

  if (step.socraticPrompt && step.socraticPrompt.trim().length > 0 && !socraticCleared) {
    return { action: 'show_socratic' };
  }

  if (stepIndex < totalSteps - 1) {
    return { action: 'advance', nextStepIndex: stepIndex + 1 };
  }

  return { action: 'complete' };
}

export function estimatePrimitiveRenderedHeight(p: BoardPrimitive): number {
  if (p.type === 'highlight') {
    const w = p.w ?? 430;
    const fs = p.fontSize ? Math.max(22, Math.min(30, p.fontSize)) : 26;
    const charsPerLine = Math.max(24, Math.floor((w - 24) / (fs * 0.5)));
    const lines = wrapBoardText(p.label || '', charsPerLine, 2);
    return lines.length > 1 ? 74 : 52;
  }
  if (p.type === 'text') {
    const w = p.w ?? 430;
    const fs = p.fontSize ? Math.max(22, Math.min(36, Math.round(p.fontSize * 1.15))) : 26;
    const charsPerLine = Math.max(16, Math.floor(w / (fs * 0.48)));
    const lines = (p.label || '')
      .split('\n')
      .flatMap((seg) => wrapBoardText(seg, charsPerLine, 6))
      .slice(0, 14);
    return Math.max(46, lines.length * Math.round(fs * 1.34) + 18);
  }
  if (p.type === 'callout') {
    const w = p.w ?? 440;
    const hasSublabel = Boolean(p.sublabel && p.sublabel.trim().length > 0);
    const rawLabel = (p.label || '').trim();
    let heading = rawLabel;
    let bodyText = (p.sublabel || '').trim();
    if (!hasSublabel && rawLabel.includes(':') && rawLabel.indexOf(':') <= 32) {
      const idx = rawLabel.indexOf(':');
      heading = rawLabel.slice(0, idx + 1).trim();
      bodyText = rawLabel.slice(idx + 1).trim();
    }
    const titleLines = wrapBoardText(heading, Math.max(18, Math.floor((w - 16) / 12.2)), bodyText ? 2 : 5);
    const bodyLines = bodyText
      ? bodyText
          .split('\n')
          .flatMap((seg) => wrapBoardText(seg, Math.max(20, Math.floor((w - 16) / 10.8)), 5))
          .slice(0, 14)
      : [];
    return Math.max(84, 34 + titleLines.length * 30 + bodyLines.length * 29 + 18);
  }
  if (p.type === 'codebox') {
    const w = p.w ?? 430;
    const maxChars = Math.max(24, Math.floor((w - 36) / 8.8));
    const wrappedLines = (p.label || '')
      .split('\n')
      .flatMap((line) => wrapBoardText(line, maxChars, 3))
      .slice(0, 12);
    return Math.max(145, p.h ?? 185, 60 + wrappedLines.length * 24);
  }
  if (p.type === 'equation') {
    const eqLines = (p.sublabel || p.label || '')
      .split('\n')
      .filter((l) => l.trim().length > 0).length;
    return Math.max(132, p.h ?? 140, 56 + eqLines * 34);
  }
  if (p.type === 'pieChart') {
    return Math.max(240, p.h ?? 270);
  }
  if (p.type === 'venn') {
    return Math.max(230, p.h ?? 260);
  }
  if (p.type === 'timeline') {
    return Math.max(175, p.h ?? 210);
  }
  if (p.type === 'flowchart') {
    const stepsCount = Math.max(2, (p.cells ?? []).length || 3);
    return Math.max(195, p.h ?? (stepsCount > 3 ? 250 : 210));
  }
  if (p.type === 'circle') {
    return (p.r ?? 36) * 2 + 44;
  }
  if (p.type === 'object') {
    return Math.max(138, p.h ?? 148);
  }
  if (p.type === 'rect') {
    return Math.max(106, p.h ?? 116);
  }
  return Math.max(60, p.h ?? 220);
}

/**
 * Computes safe bounding box and prevents horizontal column bleed as well as
 * vertical collisions — separating top full-width banners, 3-column stacked blocks,
 * and bottom full-width callouts across an expandable 1280px board height.
 */
export function preventColumnOverlaps(primitives: BoardPrimitive[]): BoardPrimitive[] {
  if (primitives.length <= 1) return primitives;

  const cloned = primitives.map((p) => ({ ...p }));
  const isConnector = (p: BoardPrimitive) => p.type === 'arrow' || p.type === 'line' || p.type === 'curve';

  // Constrain single-column text/notes so they never bleed into adjacent columns
  const isTextOrNote = (p: BoardPrimitive) =>
    p.type === 'text' || p.type === 'callout' || p.type === 'codebox' || p.type === 'highlight';

  for (const p of cloned) {
    if (isConnector(p)) continue;
    const rawW = p.w ?? (p.type === 'text' ? 430 : p.type === 'circle' ? (p.r ?? 36) * 2 : 380);
    if (rawW <= 560) {
      let maxAllowed = rawW;
      if (isTextOrNote(p) && p.x < 455 && p.x + rawW > 475) {
        maxAllowed = Math.max(200, 472 - p.x);
      } else if (isTextOrNote(p) && p.x >= 475 && p.x < 760 && p.x + rawW > 948) {
        maxAllowed = Math.max(220, 944 - p.x);
      } else if (p.x + rawW > BOARD_WIDTH - 24) {
        maxAllowed = Math.max(180, BOARD_WIDTH - 24 - p.x);
      }
      if (p.type === 'text' || p.w !== undefined) {
        p.w = clampCoord(maxAllowed, 160, BOARD_WIDTH - 40);
      }
    }
  }

  const getBox = (p: BoardPrimitive) => {
    const fs = p.fontSize ? Math.max(22, Math.min(36, Math.round(p.fontSize * 1.15))) : 26;
    const left = p.type === 'circle' ? p.x - (p.r ?? 36) : p.x;
    const width = p.w ?? (p.type === 'circle' ? (p.r ?? 36) * 2 : p.type === 'text' ? 430 : 340);
    const right = left + width;
    const top =
      p.type === 'text'
        ? Math.max(16, p.y - Math.round(fs * 0.9))
        : p.type === 'circle'
          ? Math.max(16, p.y - (p.r ?? 36) - 24)
          : p.y;
    const h = estimatePrimitiveRenderedHeight(p);
    return { left, right, top, bottom: top + h };
  };

  const topBanners = cloned
    .map((p, index) => ({ p, index, box: getBox(p) }))
    .filter(({ p }) => !isConnector(p) && (p.w ?? 0) >= 840 && p.y < 140);

  const bottomBanners = cloned
    .map((p, index) => ({ p, index, box: getBox(p) }))
    .filter(({ p }) => !isConnector(p) && (p.w ?? 0) >= 840 && p.y >= 140)
    .sort((a, b) => a.box.top - b.box.top);

  const items = cloned
    .map((p, index) => ({ p, index, box: getBox(p) }))
    .filter(({ p }) => !isConnector(p) && (p.w ?? 0) < 840)
    .sort((a, b) => a.box.top - b.box.top);

  const placed: Array<{ left: number; right: number; top: number; bottom: number }> = topBanners.map((b) => ({
    ...b.box,
  }));

  for (const item of items) {
    let curTop = item.box.top;
    const h = item.box.bottom - item.box.top;
    for (const prev of placed) {
      const horizOverlap = Math.min(item.box.right, prev.right) - Math.max(item.box.left, prev.left);
      if (horizOverlap > 24) {
        if (curTop < prev.bottom + 18 && curTop + h > prev.top) {
          curTop = prev.bottom + 18;
        }
      }
    }
    const deltaY = curTop - item.box.top;
    if (deltaY > 0) {
      const maxTop = BOARD_MAX_HEIGHT - 24 - h;
      const clampedDelta = Math.max(0, Math.min(deltaY, maxTop - item.box.top));
      cloned[item.index].y = clampCoord(cloned[item.index].y + clampedDelta, 20, BOARD_MAX_HEIGHT - 28);
      item.box.top += clampedDelta;
      item.box.bottom = item.box.top + h;
    }
    placed.push({ ...item.box });
  }

  for (const banner of bottomBanners) {
    let curTop = banner.box.top;
    const h = banner.box.bottom - banner.box.top;
    for (const prev of placed) {
      const horizOverlap = Math.min(banner.box.right, prev.right) - Math.max(banner.box.left, prev.left);
      if (horizOverlap > 24 && curTop < prev.bottom + 20 && curTop + h > prev.top) {
        curTop = prev.bottom + 20;
      }
    }
    const deltaY = curTop - banner.box.top;
    if (deltaY > 0) {
      const maxTop = BOARD_MAX_HEIGHT - 24 - h;
      const clampedDelta = Math.max(0, Math.min(deltaY, maxTop - banner.box.top));
      cloned[banner.index].y = clampCoord(cloned[banner.index].y + clampedDelta, 20, BOARD_MAX_HEIGHT - 28);
      banner.box.top += clampedDelta;
      banner.box.bottom = banner.box.top + h;
    }
    placed.push({ ...banner.box });
  }

  return cloned;
}

export function computeStepBoardHeight(primitives: BoardPrimitive[]): number {
  let maxBottom = 380;
  for (const p of primitives) {
    if (p.type === 'circle') {
      maxBottom = Math.max(maxBottom, p.y + (p.r ?? 36) + 28);
    } else if (p.type === 'arrow' || p.type === 'line' || p.type === 'curve') {
      maxBottom = Math.max(maxBottom, p.y, p.y2 ?? p.y, p.cy ?? p.y);
    } else if (p.type === 'text') {
      const fs = p.fontSize ? Math.max(22, Math.min(36, Math.round(p.fontSize * 1.15))) : 26;
      const top = Math.max(16, p.y - Math.round(fs * 0.9));
      maxBottom = Math.max(maxBottom, top + estimatePrimitiveRenderedHeight(p));
    } else {
      maxBottom = Math.max(maxBottom, p.y + estimatePrimitiveRenderedHeight(p));
    }
  }
  return Math.max(400, Math.min(BOARD_MAX_HEIGHT, Math.round(maxBottom + 28)));
}

/**
 * Measures the horizontal bounding box of a step's primitives and ensures the
 * entire 1400x840 whiteboard is used cleanly from left edge to right edge
 * (instead of clustering only in the middle), while preventing column overlaps.
 */
export function ensureFullBoardSpread(primitives: BoardPrimitive[]): BoardPrimitive[] {
  if (!primitives || primitives.length === 0) return [];
  const normalized = primitives.map((p) => normalizePrimitive(p));

  const getBounds = (p: BoardPrimitive): { left: number; right: number; top: number; bottom: number } => {
    if (p.type === 'circle') {
      const r = p.r ?? 32;
      return { left: p.x - r, right: p.x + r, top: p.y - r, bottom: p.y + r };
    }
    if (p.type === 'arrow' || p.type === 'line' || p.type === 'curve') {
      const x2 = p.x2 ?? p.x + 140;
      const y2 = p.y2 ?? p.y;
      return {
        left: Math.min(p.x, x2, p.cx ?? p.x),
        right: Math.max(p.x, x2, p.cx ?? x2),
        top: Math.min(p.y, y2, p.cy ?? p.y),
        bottom: Math.max(p.y, y2, p.cy ?? y2),
      };
    }
    const w = p.w ?? (p.type === 'text' ? 320 : 200);
    const h = p.h ?? (p.type === 'text' ? 50 : 100);
    return { left: p.x, right: p.x + w, top: p.y, bottom: p.y + h };
  };

  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of normalized) {
    const b = getBounds(p);
    if (b.left < minX) minX = b.left;
    if (b.right > maxX) maxX = b.right;
  }

  const currentSpan = maxX - minX;
  const targetLeft = 36;
  const targetRight = BOARD_WIDTH - 36; // 1364
  const targetSpan = targetRight - targetLeft; // 1328

  // Already well spread across the board (>= 76% width and starts near left)
  if (!Number.isFinite(currentSpan) || currentSpan < 80 || (currentSpan >= targetSpan * 0.76 && minX <= 120)) {
    return preventColumnOverlaps(normalized);
  }

  // Scale and shift cleanly across left-to-right full width while keeping arrows & boxes aligned
  const scaleX = Math.min(2.5, targetSpan / currentSpan);
  const scaledWidth = currentSpan * scaleX;
  const startOffset = targetLeft + Math.max(0, (targetSpan - scaledWidth) / 2);

  const mapX = (val: number) => clampCoord(startOffset + (val - minX) * scaleX, 24, BOARD_WIDTH - 28);

  const spread = normalized.map((p) => {
    const mapped: BoardPrimitive = {
      ...p,
      x: mapX(p.x),
    };
    if (p.x2 !== undefined) mapped.x2 = mapX(p.x2);
    if (p.cx !== undefined) mapped.cx = mapX(p.cx);
    if (p.w !== undefined) {
      const maxAllowedW = Math.max(80, BOARD_WIDTH - 24 - mapped.x);
      mapped.w = clampCoord(Math.min(p.w * scaleX, maxAllowedW), 60, BOARD_WIDTH - 48);
    }
    return mapped;
  });

  return preventColumnOverlaps(spread);
}

export function collectVisiblePrimitives(
  steps: BoardStep[],
  activeStepIndex: number,
  revealedInCurrentStep: number
): Array<BoardPrimitive & { isCurrentStep: boolean }> {
  const result: Array<BoardPrimitive & { isCurrentStep: boolean }> = [];
  const clampedStep = Math.max(0, Math.min(steps.length - 1, activeStepIndex));
  const current = steps[clampedStep];
  if (!current) return result;

  const spreadPrimitives = ensureFullBoardSpread(current.primitives);
  const maxIdx = Math.max(0, Math.min(spreadPrimitives.length, revealedInCurrentStep));
  for (let i = 0; i < maxIdx; i++) {
    result.push({
      ...spreadPrimitives[i],
      isCurrentStep: true,
    });
  }
  return result;
}

export function parseIcsDeadlines(icsText: string, referenceDate: Date = new Date()): CourseDeadline[] {
  const normalized = icsText.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const eventBlocks = normalized.split(/BEGIN:VEVENT/i).slice(1);
  const deadlines: CourseDeadline[] = [];

  for (let i = 0; i < eventBlocks.length; i++) {
    const block = eventBlocks[i].split(/END:VEVENT/i)[0] ?? '';
    const summaryMatch = block.match(/^SUMMARY(?:;[^:]*)?:(.*)$/im);
    const dtStartMatch = block.match(/^DTSTART(?:;[^:]*)?:(\d{8}(?:T\d{6}Z?)?)/im);
    const descMatch = block.match(/^DESCRIPTION(?:;[^:]*)?:(.*)$/im);
    if (!summaryMatch) continue;

    const title = summaryMatch[1].trim();
    const rawDate = dtStartMatch?.[1] ?? '';
    let isoDate = referenceDate.toISOString().slice(0, 10);
    if (/^\d{8}/.test(rawDate)) {
      const yyyy = rawDate.slice(0, 4);
      const mm = rawDate.slice(4, 6);
      const dd = rawDate.slice(6, 8);
      isoDate = `${yyyy}-${mm}-${dd}`;
    }

    const lower = title.toLowerCase();
    const kind: CourseDeadline['kind'] =
      lower.includes('exam') || lower.includes('midterm') || lower.includes('final')
        ? 'exam'
        : lower.includes('quiz')
          ? 'quiz'
          : lower.includes('lab')
            ? 'lab'
            : 'assignment';

    deadlines.push({
      id: `ics_${i + 1}`,
      title,
      dueDate: isoDate,
      kind,
      notes: descMatch?.[1]?.replace(/\\n/g, ' ').trim(),
    });
  }

  return deadlines.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export function buildVsCodeMcpConfig(serverOrigin: string): string {
  const cleanOrigin = serverOrigin.replace(/\/$/, '');
  return JSON.stringify(
    {
      inputs: [{
        type: 'promptString',
        id: 'owlet-mcp-token',
        description: 'Owlet workspace token (copy from Owlet settings)',
        password: true,
      }],
      servers: {
        ahaboard: {
          type: 'http',
          url: `${cleanOrigin}/api/mcp`,
          headers: {
            Authorization: 'Bearer ${input:owlet-mcp-token}',
          },
        },
      },
    },
    null,
    2
  );
}

export function buildLocalMcpBridgeScript(serverOrigin: string): string {
  const cleanOrigin = serverOrigin.replace(/\/$/, '');
  return `#!/usr/bin/env node
/**
 * Ahaboard Studio Local MCP Bridge (stdio <-> HTTP JSON-RPC 2.0)
 * Usage in .vscode/mcp.json:
 *   { "servers": { "ahaboard-local": { "command": "node", "args": ["./ahaboard-mcp-bridge.mjs"] } } }
 */
import readline from 'node:readline';

const MCP_ENDPOINT = process.env.AHABOARD_MCP_URL || ${JSON.stringify(`${cleanOrigin}/api/mcp`)};
const MCP_TOKEN = process.env.AHABOARD_MCP_TOKEN;
if (!MCP_TOKEN) {
  console.error('Set AHABOARD_MCP_TOKEN to the workspace token from Owlet settings.');
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const payload = JSON.parse(trimmed);
    const res = await fetch(MCP_ENDPOINT, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + MCP_TOKEN,
      },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    process.stdout.write(JSON.stringify(json) + '\\n');
  } catch (err) {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
      }) + '\\n'
    );
  }
});
`;
}

export function toSafeHttpUrl(rawUrl?: string): string {
  if (!rawUrl) return '#';
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Reject invalid URLs
  }
  return '#';
}

export function sanitizeRelativeFilePath(rawPath: string): string {
  const clean = rawPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  const segments = clean.split('/').filter((s) => s.length > 0 && s !== '.' && s !== '..');
  return segments.length > 0 ? segments.join('/') : 'file.txt';
}

export function generateCryptoMcpToken(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  let token = 'aha_';
  for (let i = 0; i < bytes.length; i++) {
    token += alphabet[bytes[i] % alphabet.length];
  }
  return token;
}
