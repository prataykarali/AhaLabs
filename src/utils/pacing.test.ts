import assert from 'node:assert/strict';
import test from 'node:test';
import { SAMPLE_ROADMAP } from '../data/demoPresets';
import {
  applyMilestoneCompletion,
  calculateDailyUsage,
  canCompleteMilestone,
  getMilestoneUiState,
  getNextIncompleteMilestone,
} from './pacing';

test('pacing enforces daily task cap and accumulates minutes cleanly', () => {
  const today = '2026-12-16';
  const m1 = SAMPLE_ROADMAP.projects[0].milestones[0];
  const m2 = SAMPLE_ROADMAP.projects[0].milestones[1];

  const afterOne = applyMilestoneCompletion(SAMPLE_ROADMAP, m1.id, today, 'Shipped scraper');
  const usage1 = calculateDailyUsage(afterOne, today);
  assert.equal(usage1.tasksCompletedToday, 1);
  assert.equal(usage1.minutesCompletedToday, m1.estimatedMinutes);

  const afterTwo = applyMilestoneCompletion(afterOne, m2.id, today);
  const checkThird = canCompleteMilestone(afterTwo, SAMPLE_ROADMAP.projects[1].milestones[0].id, today, false);
  assert.equal(checkThird.allowed, false);
  assert.ok(checkThird.reason?.includes('Daily study limit reached'));
});

test('milestone UI state distinguishes completed, current, prerequisite-locked, and pacing-locked steps', () => {
  const today = '2026-12-16';
  const p0m0 = SAMPLE_ROADMAP.projects[0].milestones[0];
  const p0m1 = SAMPLE_ROADMAP.projects[0].milestones[1];
  const p1m0 = SAMPLE_ROADMAP.projects[1].milestones[0];

  assert.equal(getNextIncompleteMilestone(SAMPLE_ROADMAP)?.milestone.id, p0m0.id);
  assert.equal(getMilestoneUiState(SAMPLE_ROADMAP, p0m0.id, today, false).state, 'current');
  assert.equal(getMilestoneUiState(SAMPLE_ROADMAP, p0m1.id, today, false).state, 'locked');
  assert.match(getMilestoneUiState(SAMPLE_ROADMAP, p0m1.id, today, false).lockReason ?? '', /Step 1/i);

  const afterOne = applyMilestoneCompletion(SAMPLE_ROADMAP, p0m0.id, today);
  assert.equal(getMilestoneUiState(afterOne, p0m0.id, today, false).state, 'completed');
  assert.equal(getMilestoneUiState(afterOne, p0m1.id, today, false).state, 'current');
  assert.equal(getNextIncompleteMilestone(afterOne)?.milestone.id, p0m1.id);

  const afterTwo = applyMilestoneCompletion(afterOne, p0m1.id, today);
  assert.equal(getMilestoneUiState(afterTwo, p1m0.id, today, false).state, 'locked');
  assert.match(getMilestoneUiState(afterTwo, p1m0.id, today, false).lockReason ?? '', /Daily study limit/i);
  assert.equal(getMilestoneUiState(afterTwo, p1m0.id, today, true).state, 'current');
});
