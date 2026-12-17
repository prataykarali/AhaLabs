import assert from 'node:assert/strict';
import test from 'node:test';
import { SAMPLE_ROADMAP } from '../data/demoPresets';
import { applyMilestoneCompletion, calculateDailyUsage, canCompleteMilestone } from './pacing';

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
