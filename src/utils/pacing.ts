import type { RoadmapMilestone, RoadmapPlan } from '../shared/types';

export interface DailyUsageSnapshot {
  dateKey: string;
  tasksCompletedToday: number;
  minutesCompletedToday: number;
  remainingTasks: number;
  remainingMinutes: number;
  dailyLimitReached: boolean;
}

export interface WeeklyUsageSnapshot {
  weekNumber: number;
  hoursCompletedThisWeek: number;
  weeklyHourCap: number;
  remainingHours: number;
  weeklyLimitReached: boolean;
}

export interface MilestoneCompletionCheck {
  allowed: boolean;
  reason: string | null;
  dailyUsage: DailyUsageSnapshot;
  weeklyUsage: WeeklyUsageSnapshot;
}

export function getTodayDateKey(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function findMilestoneById(
  roadmap: RoadmapPlan,
  milestoneId: string
): { projectIndex: number; milestoneIndex: number; milestone: RoadmapMilestone } | null {
  for (let p = 0; p < roadmap.projects.length; p++) {
    const proj = roadmap.projects[p];
    for (let m = 0; m < proj.milestones.length; m++) {
      if (proj.milestones[m].id === milestoneId) {
        return { projectIndex: p, milestoneIndex: m, milestone: proj.milestones[m] };
      }
    }
  }
  return null;
}

export function calculateDailyUsage(
  roadmap: RoadmapPlan,
  dateKey: string = getTodayDateKey()
): DailyUsageSnapshot {
  const entry = roadmap.dailyLog?.[dateKey];
  const tasksCompletedToday = entry?.tasksCompleted ?? 0;
  const minutesCompletedToday = entry?.minutesCompleted ?? 0;
  const remainingTasks = Math.max(0, roadmap.dailyTaskCap - tasksCompletedToday);
  const remainingMinutes = Math.max(0, roadmap.dailyLimitMinutes - minutesCompletedToday);
  const dailyLimitReached =
    tasksCompletedToday >= roadmap.dailyTaskCap ||
    minutesCompletedToday >= roadmap.dailyLimitMinutes;

  return {
    dateKey,
    tasksCompletedToday,
    minutesCompletedToday,
    remainingTasks,
    remainingMinutes,
    dailyLimitReached,
  };
}

export function calculateWeeklyUsage(
  roadmap: RoadmapPlan,
  weekNumber: number
): WeeklyUsageSnapshot {
  let completedMinutes = 0;
  for (const project of roadmap.projects) {
    for (const milestone of project.milestones) {
      if (milestone.weekNumber === weekNumber && milestone.status === 'completed') {
        completedMinutes += milestone.estimatedMinutes;
      }
    }
  }
  const hoursCompletedThisWeek = Math.round((completedMinutes / 60) * 10) / 10;
  const remainingHours = Math.max(
    0,
    Math.round((roadmap.weeklyHourCap - hoursCompletedThisWeek) * 10) / 10
  );
  const weeklyLimitReached = hoursCompletedThisWeek >= roadmap.weeklyHourCap;

  return {
    weekNumber,
    hoursCompletedThisWeek,
    weeklyHourCap: roadmap.weeklyHourCap,
    remainingHours,
    weeklyLimitReached,
  };
}

export function canCompleteMilestone(
  roadmap: RoadmapPlan,
  milestoneId: string,
  dateKey: string = getTodayDateKey(),
  overrideLimit = false
): MilestoneCompletionCheck {
  const found = findMilestoneById(roadmap, milestoneId);
  const dailyUsage = calculateDailyUsage(roadmap, dateKey);
  const weekNum = found?.milestone.weekNumber ?? 1;
  const weeklyUsage = calculateWeeklyUsage(roadmap, weekNum);

  if (!found) {
    return {
      allowed: false,
      reason: 'Milestone not found in roadmap.',
      dailyUsage,
      weeklyUsage,
    };
  }

  if (found.milestone.status === 'completed') {
    return { allowed: true, reason: null, dailyUsage, weeklyUsage };
  }

  if (!overrideLimit && dailyUsage.dailyLimitReached) {
    return {
      allowed: false,
      reason: `Daily study limit reached (${dailyUsage.tasksCompletedToday}/${roadmap.dailyTaskCap} tasks, ${dailyUsage.minutesCompletedToday}/${roadmap.dailyLimitMinutes} mins). Enable "Stretch Mode" to log extra tasks today.`,
      dailyUsage,
      weeklyUsage,
    };
  }

  if (!overrideLimit && weeklyUsage.weeklyLimitReached) {
    return {
      allowed: false,
      reason: `Weekly cap reached (${weeklyUsage.hoursCompletedThisWeek}/${roadmap.weeklyHourCap} hrs in Week ${weekNum}). Enable "Stretch Mode" or move to next week.`,
      dailyUsage,
      weeklyUsage,
    };
  }

  return { allowed: true, reason: null, dailyUsage, weeklyUsage };
}

export function applyMilestoneCompletion(
  roadmap: RoadmapPlan,
  milestoneId: string,
  dateKey: string = getTodayDateKey(),
  reflectionNote?: string,
  troubleshootingNote?: string
): RoadmapPlan {
  const found = findMilestoneById(roadmap, milestoneId);
  if (!found) return roadmap;

  const wasCompleted = found.milestone.status === 'completed';
  const nextProjects = roadmap.projects.map((proj, pIdx) => {
    if (pIdx !== found.projectIndex) return proj;
    return {
      ...proj,
      milestones: proj.milestones.map((m, mIdx) => {
        if (mIdx !== found.milestoneIndex) return m;
        return {
          ...m,
          status: 'completed' as const,
          completedDate: m.completedDate || dateKey,
          reflectionNote: reflectionNote ?? m.reflectionNote,
          troubleshootingNote: troubleshootingNote ?? m.troubleshootingNote,
        };
      }),
    };
  });

  const prevLog = roadmap.dailyLog?.[dateKey] ?? {
    tasksCompleted: 0,
    minutesCompleted: 0,
    milestoneIds: [],
  };

  const nextDailyLog = wasCompleted
    ? roadmap.dailyLog
    : {
        ...roadmap.dailyLog,
        [dateKey]: {
          tasksCompleted: prevLog.tasksCompleted + 1,
          minutesCompleted: prevLog.minutesCompleted + found.milestone.estimatedMinutes,
          milestoneIds: prevLog.milestoneIds.includes(milestoneId)
            ? prevLog.milestoneIds
            : [...prevLog.milestoneIds, milestoneId],
        },
      };

  const updated: RoadmapPlan = {
    ...roadmap,
    projects: nextProjects,
    dailyLog: nextDailyLog,
  };

  return {
    ...updated,
    portfolioSummary: buildPortfolioSummary(updated),
  };
}

export function computeRoadmapProgress(roadmap: RoadmapPlan): {
  totalMilestones: number;
  completedMilestones: number;
  percent: number;
  totalMinutes: number;
  completedMinutes: number;
} {
  let totalMilestones = 0;
  let completedMilestones = 0;
  let totalMinutes = 0;
  let completedMinutes = 0;

  for (const project of roadmap.projects) {
    for (const m of project.milestones) {
      totalMilestones += 1;
      totalMinutes += m.estimatedMinutes;
      if (m.status === 'completed') {
        completedMilestones += 1;
        completedMinutes += m.estimatedMinutes;
      }
    }
  }

  const percent = totalMilestones > 0 ? Math.round((completedMilestones / totalMilestones) * 100) : 0;
  return { totalMilestones, completedMilestones, percent, totalMinutes, completedMinutes };
}

export function getNextIncompleteMilestone(roadmap: RoadmapPlan): {
  projectIndex: number;
  milestoneIndex: number;
  project: RoadmapPlan['projects'][number];
  milestone: RoadmapMilestone;
} | null {
  for (let p = 0; p < roadmap.projects.length; p++) {
    const project = roadmap.projects[p];
    for (let m = 0; m < project.milestones.length; m++) {
      const milestone = project.milestones[m];
      if (milestone.status !== 'completed') {
        return { projectIndex: p, milestoneIndex: m, project, milestone };
      }
    }
  }
  return null;
}

export function getMilestoneUiState(
  roadmap: RoadmapPlan,
  milestoneId: string,
  dateKey: string = getTodayDateKey(),
  overrideLimit = false
): { state: 'completed' | 'current' | 'locked'; lockReason: string | null } {
  const found = findMilestoneById(roadmap, milestoneId);
  if (!found) {
    return { state: 'locked', lockReason: 'Milestone not found.' };
  }
  if (found.milestone.status === 'completed') {
    return { state: 'completed', lockReason: null };
  }

  const project = roadmap.projects[found.projectIndex];
  const earlierIncompleteInModule = project.milestones
    .slice(0, found.milestoneIndex)
    .some((m) => m.status !== 'completed');

  const check = canCompleteMilestone(roadmap, milestoneId, dateKey, overrideLimit);
  if (!earlierIncompleteInModule && check.allowed) {
    return { state: 'current', lockReason: null };
  }
  if (!earlierIncompleteInModule && !check.allowed) {
    return {
      state: 'locked',
      lockReason: check.reason || 'Daily or weekly pacing limit reached.',
    };
  }
  return {
    state: 'locked',
    lockReason: `Finish Step ${found.milestoneIndex} first`,
  };
}

export function buildPortfolioSummary(roadmap: RoadmapPlan, studentName = 'Student Builder'): string {
  const stats = computeRoadmapProgress(roadmap);
  const completedItems: string[] = [];

  for (const proj of roadmap.projects) {
    const done = proj.milestones.filter((m) => m.status === 'completed');
    if (done.length > 0) {
      const notes = done
        .map((m) => `- **Day ${m.dayNumber}: ${m.title}**${m.reflectionNote ? ` — ${m.reflectionNote}` : ''}`)
        .join('\n');
      completedItems.push(`### ${proj.title} (${proj.techStack.join(', ')})\n${notes}`);
    }
  }

  return [
    `# ${roadmap.title} — Proof-of-Work Summary`,
    `**Builder:** ${studentName} | **Progress:** ${stats.completedMilestones}/${stats.totalMilestones} milestones (${stats.percent}%)`,
    `**Goal:** ${roadmap.goal}`,
    '',
    completedItems.length > 0
      ? completedItems.join('\n\n')
      : '_Complete your first milestone to build your Owlet Studio proof-of-work summary._',
  ].join('\n');
}
