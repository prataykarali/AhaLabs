import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PIXAR_FRAME_SETS,
  SCROLL_STORY_CHAPTERS,
  computeScrollProgress,
  computeSubframeBlend,
  formatWebpFrameUrl,
  getActiveStoryChapter,
  lerpScrollProgress,
  mapProgressToFrameIndex,
} from './scrollFrames';

test('computeScrollProgress maps container top and height cleanly to [0, 1]', () => {
  assert.equal(computeScrollProgress(200, 4800, 900), 0);
  assert.equal(computeScrollProgress(0, 4800, 900), 0);
  assert.equal(computeScrollProgress(-1950, 4800, 900), 0.5);
  assert.equal(computeScrollProgress(-3900, 4800, 900), 1);
  assert.equal(computeScrollProgress(-5000, 4800, 900), 1);
});

test('lerpScrollProgress converges smoothly toward target and snaps cleanly', () => {
  const step1 = lerpScrollProgress(0, 1, 0.25);
  assert.equal(step1, 0.25);
  const snapped = lerpScrollProgress(0.9997, 1, 0.14);
  assert.equal(snapped, 1);
});

test('mapProgressToFrameIndex clamps indices within 0..totalFrames-1 across frame sets', () => {
  const totalHome = PIXAR_FRAME_SETS.home.totalFrames;
  assert.equal(mapProgressToFrameIndex(-0.5, totalHome), 0);
  assert.equal(mapProgressToFrameIndex(0, totalHome), 0);
  assert.equal(mapProgressToFrameIndex(1, totalHome), totalHome - 1);
  assert.equal(mapProgressToFrameIndex(1.8, totalHome), totalHome - 1);

  const totalRoadmaps = PIXAR_FRAME_SETS.roadmaps.totalFrames;
  assert.equal(mapProgressToFrameIndex(1, totalRoadmaps), totalRoadmaps - 1);
});

test('computeSubframeBlend computes continuous crossfade pairs and clamps endpoints', () => {
  const start = computeSubframeBlend(0, 101);
  assert.equal(start.idx0, 0);
  assert.equal(start.idx1, 1);
  assert.equal(start.alpha, 0);

  const mid = computeSubframeBlend(0.505, 101);
  assert.equal(mid.idx0, 50);
  assert.equal(mid.idx1, 51);
  assert.ok(Math.abs(mid.alpha - 0.5) < 0.001);

  const end = computeSubframeBlend(1, 101);
  assert.equal(end.idx0, 100);
  assert.equal(end.idx1, 100);
  assert.equal(end.alpha, 0);
});

test('formatWebpFrameUrl zero-pads 4-digit WebP filenames for desktop and mobile', () => {
  assert.equal(formatWebpFrameUrl(0, 'home', false), '/frames/home/frame_0001.webp');
  assert.equal(formatWebpFrameUrl(9, 'home', false), '/frames/home/frame_0010.webp');
  assert.equal(formatWebpFrameUrl(999, 'home', false), '/frames/home/frame_0180.webp');
  assert.equal(formatWebpFrameUrl(0, 'home', true), '/frames-mobile/home/frame_0001.webp');
  assert.equal(formatWebpFrameUrl(5, 'roadmaps', false), '/frames/roadmaps/frame_0006.webp');
  assert.equal(formatWebpFrameUrl(5, 'college', false), '/frames/college/frame_0006.webp');
});

test('getActiveStoryChapter selects expected chapter across scroll boundaries', () => {
  const c0 = getActiveStoryChapter(0, SCROLL_STORY_CHAPTERS);
  assert.equal(c0.index, 0);
  assert.equal(c0.chapter.id, 'canvas');

  const c1 = getActiveStoryChapter(0.3, SCROLL_STORY_CHAPTERS);
  assert.equal(c1.index, 1);
  assert.equal(c1.chapter.id, 'pacing');

  const c2 = getActiveStoryChapter(0.62, SCROLL_STORY_CHAPTERS);
  assert.equal(c2.index, 2);
  assert.equal(c2.chapter.id, 'roadmaps');

  const c3 = getActiveStoryChapter(1, SCROLL_STORY_CHAPTERS);
  assert.equal(c3.index, 3);
  assert.equal(c3.chapter.id, 'guard');
});
