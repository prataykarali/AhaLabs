import assert from 'node:assert/strict';
import test from 'node:test';
import type { BoardStep } from '../shared/types';
import {
  buildLocalMcpBridgeScript,
  buildVsCodeMcpConfig,
  BOARD_HEIGHT,
  BOARD_WIDTH,
  collectVisiblePrimitives,
  computeStepAudioWatchdogMs,
  ensureFullBoardSpread,
  estimateStepDurationSeconds,
  formatStopwatch,
  isLongLecture,
  normalizePrimitive,
  resolveStepCompletionAction,
  wrapBoardText,
} from './whiteboardMath';

test('normalizePrimitive clamps coordinates within 1400x840 board', () => {
  const p = normalizePrimitive({
    id: 'p1',
    type: 'rect',
    x: -50,
    y: 9999,
    w: 2000,
    h: 1200,
  });
  assert.equal(p.x, 24);
  assert.equal(p.y, BOARD_HEIGHT - 30);
  assert.equal(p.w, BOARD_WIDTH - 40);
});

test('wrapBoardText breaks long sentences cleanly without losing words', () => {
  const lines = wrapBoardText(
    'Convolution filters slide across raw RGB pixel arrays to detect sharp edges and textures.',
    26,
    5
  );
  assert.ok(lines.length >= 3);
  assert.ok(lines.every((l) => l.length <= 26));
});

test('formatStopwatch formats mm:ss and hh:mm:ss cleanly', () => {
  assert.equal(formatStopwatch(0), '00:00');
  assert.equal(formatStopwatch(75), '01:15');
  assert.equal(formatStopwatch(3665), '1:01:05');
});

test('isLongLecture flags 30 to 60 min lectures for user warning', () => {
  assert.equal(isLongLecture(14), false);
  assert.equal(isLongLecture(30), true);
  assert.equal(isLongLecture(45), true);
});

test('collectVisiblePrimitives reveals primitives progressively within current step', () => {
  const steps: BoardStep[] = [
    {
      id: 's1',
      stepNumber: 1,
      title: 'Step 1',
      spokenNarration: 'Welcome to this visual lecture about computer vision pipelines and convolution.',
      primitives: [
        { id: 'a', type: 'highlight', x: 40, y: 30, w: 600, h: 50, label: 'Title' },
        { id: 'b', type: 'rect', x: 60, y: 120, w: 200, h: 90, label: 'Input' },
      ],
    },
  ];
  assert.equal(collectVisiblePrimitives(steps, 0, 1).length, 1);
  assert.equal(collectVisiblePrimitives(steps, 0, 5).length, 2);
  assert.ok(estimateStepDurationSeconds(steps[0]) >= 8);
});

test('ensureFullBoardSpread expands middle-clustered primitives left-to-right across 1400px canvas', () => {
  const clustered = [
    { id: 'c1', type: 'rect' as const, x: 420, y: 120, w: 200, h: 90, label: 'Left Node' },
    { id: 'c2', type: 'arrow' as const, x: 620, y: 165, x2: 700, y2: 165 },
    { id: 'c3', type: 'rect' as const, x: 700, y: 120, w: 200, h: 90, label: 'Right Node' },
  ];
  const spread = ensureFullBoardSpread(clustered);
  const leftEdge = Math.min(...spread.map((p) => p.x));
  const rightEdge = Math.max(...spread.map((p) => (p.x2 !== undefined ? Math.max(p.x, p.x2) : p.x + (p.w ?? 0))));
  assert.ok(leftEdge <= 100, `expected leftEdge <= 100, got ${leftEdge}`);
  assert.ok(rightEdge >= 1150, `expected rightEdge >= 1150, got ${rightEdge}`);
  assert.ok(rightEdge <= BOARD_WIDTH - 20, `expected rightEdge <= ${BOARD_WIDTH - 20}, got ${rightEdge}`);
});

test('ensureFullBoardSpread preserves layouts that already span left-to-right', () => {
  const wide = [
    { id: 'w1', type: 'rect' as const, x: 48, y: 120, w: 320, h: 90, label: 'Left' },
    { id: 'w2', type: 'rect' as const, x: 980, y: 120, w: 360, h: 90, label: 'Right' },
  ];
  const spread = ensureFullBoardSpread(wide);
  assert.equal(spread[0].x, 48);
  assert.equal(spread[1].x, 980);
});

test('computeStepAudioWatchdogMs keeps step timing strictly bounded for silent and spoken playback', () => {
  const shortStep: BoardStep = {
    id: 's_short',
    stepNumber: 1,
    title: 'Intro',
    spokenNarration: 'HTTP sends plain text over the wire.',
    primitives: [],
  };
  const silentMs = computeStepAudioWatchdogMs(shortStep, false);
  const spokenMs = computeStepAudioWatchdogMs(shortStep, true);
  assert.ok(silentMs >= 5500 && silentMs <= 13500);
  assert.ok(spokenMs >= 8000 && spokenMs <= 32000);
});

test('resolveStepCompletionAction triggers quiz first, then socratic, then auto-advances smoothly', () => {
  const step: BoardStep = {
    id: 's1',
    stepNumber: 1,
    title: 'Step 1',
    spokenNarration: 'Explaining HTTPS encryption.',
    checkpointQuizId: 'q1',
    socraticPrompt: 'Why is a public key safe to share?',
    primitives: [],
  };
  const quizList = [
    {
      id: 'q1',
      question: 'What protects HTTPS traffic?',
      options: ['Plaintext', 'TLS Encryption', 'DNS', 'HTML'],
      correctIndex: 1,
      trapNote: 'DNS resolves names.',
      explanation: 'TLS encrypts payloads in transit.',
    },
  ];

  // 1. Unanswered checkpoint quiz pauses and shows quiz
  const r1 = resolveStepCompletionAction(step, 0, 3, quizList, {}, false);
  assert.equal(r1.action, 'show_quiz');

  // 2. After quiz triggered, Homework Socratic check waits for student
  const r2 = resolveStepCompletionAction(step, 0, 3, quizList, { q1: true }, false);
  assert.equal(r2.action, 'show_socratic');

  // 3. After Socratic cleared, automatically advances to step 1 -> 2
  const r3 = resolveStepCompletionAction(step, 0, 3, quizList, { q1: true }, true);
  assert.deepEqual(r3, { action: 'advance', nextStepIndex: 1 });

  // 4. On final step, cleanly marks complete
  const r4 = resolveStepCompletionAction(step, 2, 3, quizList, { q1: true }, true);
  assert.deepEqual(r4, { action: 'complete' });
});

test('classifyLectureSize auto-sizes small, medium, and big concepts up to 40 minutes without chapter spam', async () => {
  const { classifyLectureSize, sanitizeSectionLabel } = await import('./whiteboardMath');
  const small = classifyLectureSize({ prompt: 'What is a variable in Python?' });
  assert.equal(small.scope, 'small');
  assert.ok(small.estimatedMinutes >= 10 && small.estimatedMinutes <= 15);
  assert.ok(small.plannedChapters >= 3 && small.plannedChapters <= 4);
  assert.ok(!/chapter/i.test(small.depthBadge));

  const big = classifyLectureSize({ prompt: 'Explain Operating Systems Kernel and Distributed Consensus Architecture' });
  assert.equal(big.scope, 'big');
  assert.ok(big.estimatedMinutes >= 28 && big.estimatedMinutes <= 40);
  assert.ok(big.plannedChapters >= 6 && big.plannedChapters <= 8);
  assert.ok(!/chapter/i.test(big.depthBadge));

  const aiBig = classifyLectureSize({
    prompt: 'Transformers',
    aiScope: 'big',
    aiEstimatedMinutes: 38,
    aiPlannedChapters: 7,
  });
  assert.equal(aiBig.scope, 'big');
  assert.equal(aiBig.estimatedMinutes, 38);
  assert.equal(aiBig.plannedChapters, 7);

  assert.equal(sanitizeSectionLabel('Chapter 2: Raft Consensus'), 'Raft Consensus');
  assert.equal(sanitizeSectionLabel('Ch. 3 - Backprop'), 'Backprop');
});

test('preventColumnOverlaps separates stacked handwritten callouts inside the same column', async () => {
  const { preventColumnOverlaps } = await import('./whiteboardMath');
  const overlapping = [
    {
      id: 'top_note',
      type: 'callout' as const,
      x: 32,
      y: 120,
      w: 420,
      label: 'Core Definition',
      sublabel: '• Point one explains the main formula cleanly.\n• Point two walks through every variable.\n• Point three contrasts common mistakes.',
    },
    {
      id: 'bottom_note',
      type: 'callout' as const,
      x: 32,
      y: 190,
      w: 420,
      label: 'Worked Example',
      sublabel: 'Step 1: Plug numbers into the equation.',
    },
  ];
  const resolved = preventColumnOverlaps(overlapping);
  assert.ok(resolved[1].y > resolved[0].y + 120, `expected bottom_note y > top_note y + 120, got ${resolved[1].y}`);
});

test('sliceLinesByProgress writes characters smoothly from start to completion', async () => {
  const { sliceLinesByProgress } = await import('./whiteboardMath');
  const lines = ['Hello World', 'Live Notes'];
  const mid = sliceLinesByProgress(lines, 0.5);
  assert.equal(mid.visibleLines.join('').length, 11);
  assert.equal(mid.activeLineIdx, 0);

  const done = sliceLinesByProgress(lines, 1);
  assert.deepEqual(done.visibleLines, lines);
});

test('preventColumnOverlaps separates top banners, prevents column bleed, and expands cleanly past 840px', async () => {
  const { computeStepBoardHeight, estimatePrimitiveRenderedHeight, preventColumnOverlaps } = await import(
    './whiteboardMath'
  );
  const packed = [
    {
      id: 'banner',
      type: 'highlight' as const,
      x: 40,
      y: 28,
      w: 1320,
      h: 54,
      label: 'Universal Top Banner',
    },
    {
      id: 'heading',
      type: 'text' as const,
      x: 28,
      y: 52,
      fontSize: 32,
      label: 'Left Column Heading That Should Never Bleed Right',
    },
    {
      id: 'c1',
      type: 'callout' as const,
      x: 28,
      y: 120,
      w: 425,
      label: 'Block 1',
      sublabel: '• Bullet 1\n• Bullet 2\n• Bullet 3\n• Bullet 4\n• Bullet 5',
    },
    {
      id: 'c2',
      type: 'callout' as const,
      x: 28,
      y: 260,
      w: 425,
      label: 'Block 2',
      sublabel: '• Bullet 1\n• Bullet 2\n• Bullet 3\n• Bullet 4',
    },
    {
      id: 'c3',
      type: 'callout' as const,
      x: 28,
      y: 420,
      w: 425,
      label: 'Block 3',
      sublabel: '• Bullet 1\n• Bullet 2\n• Bullet 3\n• Bullet 4',
    },
  ];
  const resolved = preventColumnOverlaps(packed);
  assert.ok(resolved[1].y > 85, `expected heading pushed below top banner, got ${resolved[1].y}`);
  assert.ok((resolved[1].w ?? 999) <= 450, `expected left heading width contained <= 450, got ${resolved[1].w}`);
  const c2Bottom = resolved[3].y + estimatePrimitiveRenderedHeight(resolved[3]);
  assert.ok(resolved[4].y >= c2Bottom + 16, `expected c3 (${resolved[4].y}) below c2Bottom (${c2Bottom})`);
  assert.ok(computeStepBoardHeight(resolved) > 840, 'expected dynamic board height to grow beyond 840px when needed');
});


test('MCP exports use a private token input and keep the token out of generated files', () => {
  const origin = 'https://owlet.example.net';
  const config = JSON.parse(buildVsCodeMcpConfig(origin));
  assert.equal(config.servers.ahaboard.url, origin + '/api/mcp');
  assert.equal(config.servers.ahaboard.headers.Authorization, 'Bearer ${input:owlet-mcp-token}');
  assert.equal(config.inputs[0].password, true);
  assert.match(buildLocalMcpBridgeScript(origin), /const MCP_TOKEN = process\.env\.AHABOARD_MCP_TOKEN;/);
});
