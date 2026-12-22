import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Moon, ShieldCheck, Sun } from 'lucide-react';
import type {
  BoardAnnotation,
  ByokKeys,
  CollegeCourse,
  LectureDepth,
  LessonMode,
  MascotTone,
  NovaReaction,
  RoadmapPlan,
  UserScratchpad,
  WhiteboardLesson,
} from './shared/types';
import {
  ClientApiError,
  apiGetJson,
  apiPostJson,
  loadStoredByokKeys,
  persistByokKeys,
} from './lib/apiClient';
import { signInWithGoogle, signOutUser, subscribeToAuth } from './lib/firebaseAuth';
import { SAMPLE_LESSONS } from './data/demoPresets';
import { generateCryptoMcpToken } from './utils/whiteboardMath';
import { AnimatedCursor } from './components/AnimatedCursor';
import { AstroMascot } from './components/AstroMascot';
import { AuthModal } from './components/AuthModal';
import { ByokModal } from './components/ByokModal';
import { PreppingScreen } from './components/PreppingScreen';
import { SpaceBackdrop } from './components/SpaceBackdrop';

const CollegeMcpHub = lazy(() => import('./components/CollegeMcpHub').then(({ CollegeMcpHub }) => ({ default: CollegeMcpHub })));
const HeroComposer = lazy(() => import('./components/HeroComposer').then(({ HeroComposer }) => ({ default: HeroComposer })));
const RoadmapStudio = lazy(() => import('./components/RoadmapStudio').then(({ RoadmapStudio }) => ({ default: RoadmapStudio })));
const WhiteboardStage = lazy(() => import('./components/WhiteboardStage').then(({ WhiteboardStage }) => ({ default: WhiteboardStage })));
const loadCloudStorage = () => import('./lib/firebase');

type AppView = 'home' | 'board' | 'college' | 'roadmaps' | 'vscode';
type ThemeMode = 'dark' | 'light';

const LOCAL_STATE_KEY = 'ahaboard_workspace_v2';
const THEME_STORAGE_KEY = 'ahaboard_theme_v1';
const WHITEBOARD_DEMO = 'whiteboard';

function createSampleLesson(sampleIndex = 0): WhiteboardLesson {
  return structuredClone(SAMPLE_LESSONS[sampleIndex] ?? SAMPLE_LESSONS[0]);
}

interface LocalWorkspaceSnapshot {
  boards: WhiteboardLesson[];
  scratchpads: Record<string, UserScratchpad>;
  courses: CollegeCourse[];
  roadmap: RoadmapPlan | null;
}

function loadLocalWorkspace(): LocalWorkspaceSnapshot {
  try {
    const raw = localStorage.getItem(LOCAL_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalWorkspaceSnapshot>;
      return {
        boards: parsed.boards ?? [],
        scratchpads: parsed.scratchpads ?? {},
        courses: parsed.courses ?? [],
        roadmap: parsed.roadmap ?? null,
      };
    }
  } catch {
    // Ignore storage read failures
  }
  return { boards: [], scratchpads: {}, courses: [], roadmap: null };
}

function loadInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore
  }
  return 'dark';
}

export default function App() {
  const initialLocal = useRef<LocalWorkspaceSnapshot>(loadLocalWorkspace());
  const [openSharedDemo, setOpenSharedDemo] = useState(
    () => new URLSearchParams(window.location.search).get('demo') === WHITEBOARD_DEMO
  );

  const [theme, setTheme] = useState<ThemeMode>(loadInitialTheme);
  const [view, setView] = useState<AppView>(() => {
    if (openSharedDemo) return 'board';
    const requestedView = new URLSearchParams(window.location.search).get('view');
    if (requestedView === 'roadmaps' || requestedView === 'college' || requestedView === 'vscode') {
      return requestedView;
    }
    return 'home';
  });
  const [mode, setMode] = useState<LessonMode>('topic');
  const [boards, setBoards] = useState<WhiteboardLesson[]>(initialLocal.current.boards);
  const [scratchpads, setScratchpads] = useState<Record<string, UserScratchpad>>(initialLocal.current.scratchpads);
  const [activeLesson, setActiveLesson] = useState<WhiteboardLesson | null>(
    () => openSharedDemo ? createSampleLesson() : initialLocal.current.boards[0] ?? null
  );
  const [courses, setCourses] = useState<CollegeCourse[]>(initialLocal.current.courses);
  const [roadmap, setRoadmap] = useState<RoadmapPlan | null>(initialLocal.current.roadmap);

  // Independent parallel lanes: Whiteboard Lesson vs Roadmap Architect can run simultaneously
  const [isGeneratingLesson, setIsGeneratingLesson] = useState(false);
  const [pendingLessonTopic, setPendingLessonTopic] = useState('');
  const [pendingLessonLanguage, setPendingLessonLanguage] = useState('English');
  const [pendingAutoLaunch, setPendingAutoLaunch] = useState(false);
  const [pendingReadyLesson, setPendingReadyLesson] = useState<WhiteboardLesson | null>(null);
  const lessonGenTokenRef = useRef(0);
  const [isGeneratingRoadmap, setIsGeneratingRoadmap] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authReason, setAuthReason] = useState<string | null>(null);
  const [serverSession, setServerSession] = useState<{ authenticated: boolean; error?: string }>({
    authenticated: false,
  });

  const [mcpToken, setMcpToken] = useState<string>(() => generateCryptoMcpToken());
  const [byok, setByok] = useState<ByokKeys>(() => loadStoredByokKeys());
  const [byokOpen, setByokOpen] = useState(false);
  const [byokReason, setByokReason] = useState<string | null>(null);
  const [byokHighlight, setByokHighlight] = useState<'nvidia' | 'tavily' | 'github' | null>(null);
  const [pendingRetry, setPendingRetry] = useState<(() => void) | null>(null);
  const pendingRetryRef = useRef<(() => void) | null>(null);
  pendingRetryRef.current = pendingRetry;

  const [latestReaction, setLatestReaction] = useState<NovaReaction | null>(null);
  const [reactionHistory, setReactionHistory] = useState<NovaReaction[]>([]);
  const reactionIdRef = useRef(1);

  const emitMascotReaction = useCallback((mood: string, message: string, tone: MascotTone = 'orbit') => {
    const next: NovaReaction = {
      id: reactionIdRef.current++,
      mood,
      message,
      tone,
    };
    setLatestReaction(next);
    setReactionHistory((prev) => [next, ...prev].slice(0, 6));
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore
    }
  }, [theme]);

  const toggleTheme = () => {
    const apply = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
    const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
    if (typeof doc.startViewTransition === 'function') {
      doc.startViewTransition(apply);
    } else {
      apply();
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STATE_KEY, JSON.stringify({ boards, scratchpads, courses, roadmap }));
    } catch {
      // Ignore quota errors
    }
  }, [boards, scratchpads, courses, roadmap]);

  useEffect(() => {
    if (!mcpToken) return;
    void apiPostJson(
      '/api/mcp/sync',
      { courses, roadmap, activeLesson },
      byok,
      { Authorization: `Bearer ${mcpToken}` }
    ).catch(() => {});
  }, [courses, roadmap, activeLesson, byok, mcpToken]);

  const verifyServerAuthSession = useCallback(async () => {
    try {
      const res = await apiGetJson<{ authenticated: boolean; message?: string }>('/api/auth/session');
      setServerSession({ authenticated: res.authenticated, error: res.message });
    } catch (err) {
      setServerSession({
        authenticated: false,
        error: err instanceof Error ? err.message : 'Unable to verify backend session.',
      });
    }
  }, []);

  useEffect(() => {
    let restoreVersion = 0;
    const unsub = subscribeToAuth(async (nextUser) => {
      const version = ++restoreVersion;
      setUser(nextUser);
      if (!nextUser) {
        setServerSession({ authenticated: false });
        return;
      }
      setAuthError(null);
      setAuthReason(null);
      if (pendingRetryRef.current) {
        const retryFn = pendingRetryRef.current;
        pendingRetryRef.current = null;
        setPendingRetry(null);
        setAuthOpen(false);
        window.setTimeout(retryFn, 150);
      }
      emitMascotReaction('Signed In', `Welcome back, ${nextUser.displayName?.split(' ')[0] || 'Student'}! Cloud Sync active.`, 'celebrate');
      void verifyServerAuthSession();
      try {
        const cloud = await loadCloudStorage();
        if (version !== restoreVersion) return;
        await cloud.ensureUserProfile(nextUser, mcpToken);
        if (version !== restoreVersion) return;
        const [cloudBoards, cloudPads, cloudCourses, cloudRoadmaps] = await Promise.all([
          cloud.loadBoardsFromCloud(nextUser),
          cloud.loadScratchpadsFromCloud(nextUser),
          cloud.loadCoursesFromCloud(nextUser),
          cloud.loadRoadmapsFromCloud(nextUser),
        ]);
        if (version !== restoreVersion) return;
        if (cloudBoards.length > 0) {
          setBoards(cloudBoards);
          setActiveLesson((prev) => prev ?? cloudBoards[0]);
        }
        if (cloudPads.length > 0) {
          const padMap: Record<string, UserScratchpad> = {};
          for (const p of cloudPads) {
            if (p.boardId) padMap[p.boardId] = p;
          }
          setScratchpads((prev) => ({ ...padMap, ...prev }));
        }
        if (cloudCourses.length > 0) setCourses(cloudCourses);
        if (cloudRoadmaps.length > 0) setRoadmap(cloudRoadmaps[0]);
      } catch (err) {
        console.warn('Firestore cloud load notice:', err);
      }
    });
    return () => {
      restoreVersion++;
      unsub();
    };
  }, [mcpToken, emitMascotReaction, verifyServerAuthSession]);

  const navigate = (nextView: AppView) => {
    const apply = () => {
      const url = new URL(window.location.href);
      let changed = false;
      if (nextView !== 'board') {
        setOpenSharedDemo(false);
        if (url.searchParams.get('demo') === WHITEBOARD_DEMO) {
          url.searchParams.delete('demo');
          changed = true;
        }
      }
      if (url.searchParams.has('view') && url.searchParams.get('view') !== nextView) {
        url.searchParams.delete('view');
        changed = true;
      }
      if (changed) {
        window.history.replaceState(window.history.state, '', url);
      }
      setView(nextView);
      window.scrollTo(0, 0);
    };
    const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
    if (typeof doc.startViewTransition === 'function') {
      doc.startViewTransition(apply);
    } else {
      apply();
    }
  };

  const handleByokNeeded = (
    err: ClientApiError,
    retry: () => void,
    highlight?: 'nvidia' | 'tavily' | 'github'
  ) => {
    if (err.isAuthRequired) {
      setAuthReason(err.message);
      setByokReason(err.message);
      setByokHighlight(highlight ?? 'nvidia');
      setPendingRetry(() => retry);
      setAuthOpen(true);
      emitMascotReaction('Sign in required', err.message, 'warning');
      return;
    }
    setByokReason(err.message);
    const fallbackHighlight = err.provider === 'host' ? 'nvidia' : err.provider;
    setByokHighlight(highlight ?? fallbackHighlight ?? 'nvidia');
    setPendingRetry(() => retry);
    setByokOpen(true);
    emitMascotReaction('API Key Needed', err.message, 'warning');
  };

  const handleSaveByok = (next: ByokKeys) => {
    setByok(next);
    persistByokKeys(next);
    if (pendingRetry) {
      const fn = pendingRetry;
      setPendingRetry(null);
      window.setTimeout(fn, 150);
    }
  };

  const handleSignInGoogle = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOutUser();
      setAuthOpen(false);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-Out failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleUpdateLesson = (updated: WhiteboardLesson) => {
    setActiveLesson(updated);
    setBoards((prev) => [updated, ...prev.filter((b) => b.id !== updated.id)].slice(0, 15));
    if (user) void loadCloudStorage().then((cloud) => cloud.saveBoardToCloud(user, updated)).catch(() => {});
  };

  const handleUpdateScratchpad = (lessonId: string, lessonTitle: string, annotations: BoardAnnotation[]) => {
    const nextPad: UserScratchpad = {
      id: `pad_${lessonId}`,
      boardId: lessonId,
      title: `${lessonTitle} — Student Notes`,
      annotations,
      updatedAt: new Date().toISOString(),
    };
    setScratchpads((prev) => ({ ...prev, [lessonId]: nextPad }));
    if (user) void loadCloudStorage().then((cloud) => cloud.saveScratchpadToCloud(user, nextPad)).catch(() => {});
  };

  const handleStartLesson = async (payload: {
    mode: LessonMode;
    lectureDepth: LectureDepth;
    autoLaunch?: boolean;
    prompt: string;
    language: string;
    sourceUrl?: string;
    attachmentName?: string;
    attachmentText?: string;
    attachmentImageDataUrl?: string;
  }) => {
    if (isGeneratingLesson) return;
    const token = ++lessonGenTokenRef.current;
    setPendingLessonTopic(payload.prompt || payload.attachmentName || 'Interactive Visual Lecture');
    setPendingLessonLanguage(payload.language || 'English');
    setPendingAutoLaunch(Boolean(payload.autoLaunch));
    setPendingReadyLesson(null);
    setIsGeneratingLesson(true);
    setComposerError(null);
    setView('home');

    const run = async () => {
      try {
        const res = await apiPostJson<{ lesson: WhiteboardLesson }>('/api/tutor/lesson', payload, byok);
        if (token !== lessonGenTokenRef.current) return;
        setActiveLesson(res.lesson);
        setBoards((prev) => [res.lesson, ...prev.filter((b) => b.id !== res.lesson.id)].slice(0, 15));
        if (user) void loadCloudStorage().then((cloud) => cloud.saveBoardToCloud(user, res.lesson)).catch(() => {});
        // Keep the warm-ivory Pre-Lecture Ready Card open with "Continue" unlocked!
        setPendingReadyLesson(res.lesson);
        emitMascotReaction(
          res.lesson.longLectureWarning ? 'Deep Lecture Ready' : 'Lecture Ready',
          `"${res.lesson.title}" is ready — click Continue to start drawing live!`,
          res.lesson.longLectureWarning ? 'warning' : 'celebrate'
        );
      } catch (err) {
        if (token !== lessonGenTokenRef.current) return;
        if (err instanceof ClientApiError && err.isAuthRequired) {
          setComposerError(err.message);
          setAuthOpen(true);
          emitMascotReaction('Sign in to generate', err.message, 'warning');
        } else if (err instanceof ClientApiError && err.isByokRecoverable) {
          handleByokNeeded(err, () => void run(), 'nvidia');
        } else {
          const msg = err instanceof Error ? err.message : 'Unable to start whiteboard lesson.';
          setComposerError(msg);
          emitMascotReaction('Guard / Notice', msg, 'warning');
        }
      } finally {
        if (token === lessonGenTokenRef.current) {
          setIsGeneratingLesson(false);
        }
      }
    };
    await run();
  };

  const handleConfirmReadyCard = () => {
    if (!pendingReadyLesson) return;
    setActiveLesson(pendingReadyLesson);
    setPendingReadyLesson(null);
    navigate('board');
  };

  const handleOpenSampleLesson = (sampleIndex = 0) => {
    const cloned = createSampleLesson(sampleIndex);
    setActiveLesson(cloned);
    setBoards((prev) => [cloned, ...prev.filter((b) => b.id !== cloned.id)].slice(0, 15));
    navigate('board');
    emitMascotReaction(
      cloned.longLectureWarning ? 'Deep Sample Ready' : 'Sample Ready',
      `Opened "${cloned.title}" (~${cloned.estimatedMinutes} min).`,
      cloned.longLectureWarning ? 'warning' : 'celebrate'
    );
  };

  const handleAddCourse = (course: CollegeCourse) => {
    setCourses((prev) => [course, ...prev.filter((c) => c.id !== course.id)]);
    if (user) void loadCloudStorage().then((cloud) => cloud.saveCourseToCloud(user, course)).catch(() => {});
  };

  const handleLaunchCramBoard = async (course: CollegeCourse, focusTopic?: string) => {
    const prompt = focusTopic
      ? `Last-minute visual exam cram for ${course.code} (${course.title}) on "${focusTopic}". Highlight traps: ${course.traps.join('; ')}`
      : `Last-minute visual exam review for ${course.code} (${course.title}). Cover ${course.topics.slice(0, 4).join(', ')} and warn about exam traps.`;
    await handleStartLesson({
      mode: 'exam',
      lectureDepth: 'auto',
      prompt,
      language: 'English',
    });
  };

  const handleSetRoadmap = (next: RoadmapPlan) => {
    setRoadmap(next);
    if (user) void loadCloudStorage().then((cloud) => cloud.saveRoadmapToCloud(user, next)).catch(() => {});
  };

  const handleTeachMilestoneOnBoard = async (boardPrompt: string) => {
    await handleStartLesson({
      mode: 'topic',
      lectureDepth: 'auto',
      prompt: boardPrompt,
      language: 'English',
    });
  };

  const activeScratchpad: UserScratchpad | null = activeLesson
    ? scratchpads[activeLesson.id] ?? {
        id: `pad_${activeLesson.id}`,
        boardId: activeLesson.id,
        title: `${activeLesson.title} — Student Notes`,
        annotations: [],
      }
    : null;

  const isFullScreenBoard = view === 'board' && Boolean(activeLesson && activeScratchpad);
  const isEditorialView = view === 'roadmaps' || view === 'college' || view === 'vscode';
  const showWhiteboardReadyCard = isGeneratingLesson || Boolean(pendingReadyLesson);

  return (
    <div className={`min-h-screen flex flex-col ${isEditorialView ? 'nw-shell' : ''}`}>
      {!isFullScreenBoard && <AnimatedCursor />}
      {view === 'home' && <SpaceBackdrop theme={theme} />}

      {/* Top Bar Contract: Hidden during Full-Screen AI Whiteboard so board covers 100% viewport */}
      {!isFullScreenBoard && (
      <header
        className="sticky top-0 z-30 border-b border-[var(--hairline)] backdrop-blur-xl transition-colors"
        style={{ backgroundColor: 'var(--bg-header)' }}
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <button
            type="button"
            onClick={() => navigate('home')}
            className="flex items-center gap-2.5 min-h-[44px] text-left whitespace-nowrap shrink-0 rounded-xl pr-1"
          >
            <img
              src="/src/assets/images/owl_tutor_whiteboard_1797482880152.jpg"
              alt="Owlet Studio"
              className="w-8 h-8 rounded-full object-cover object-top border border-[var(--accent-amber)] shadow-xs"
            />
            <span className="font-display text-base sm:text-lg font-bold tracking-tight">Owlet Studio</span>
          </button>

          <nav className="hidden md:flex items-center gap-2 text-sm font-semibold" aria-label="Primary navigation">
            {[
              { id: 'board' as const, label: 'Whiteboard' },
              { id: 'roadmaps' as const, label: 'Roadmaps' },
              { id: 'college' as const, label: 'College' },
              { id: 'vscode' as const, label: 'VS Code' },
            ].map((item) => {
              const isActive =
                item.id === 'board' ? view === 'home' || view === 'board' : view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`nav-${item.id}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => {
                    if (item.id === 'board') {
                      navigate(activeLesson ? 'board' : 'home');
                    } else {
                      navigate(item.id);
                    }
                  }}
                  className={`px-3.5 min-h-[44px] rounded-xl whitespace-nowrap shrink-0 transition-colors ${
                    isActive
                      ? 'text-[var(--accent-amber)] bg-[var(--hover-row)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-ink)] hover:bg-[var(--hover-row)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              data-testid="theme-toggle-button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="touch-target inline-flex items-center justify-center rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors space-pill-btn"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-[var(--accent-amber)]" />
              ) : (
                <Moon className="w-4 h-4 text-[var(--text-ink)]" />
              )}
            </button>
            <button
              type="button"
              data-testid="auth-open-button"
              onClick={() => setAuthOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-4 min-h-[44px] rounded-full bg-[var(--accent-gold)] text-[#181c2c] text-xs font-bold hover:brightness-105 whitespace-nowrap shrink-0 shadow-xs"
            >
              {user && <ShieldCheck className="w-3.5 h-3.5" />}
              {user ? user.displayName?.split(' ')[0] || 'Account' : 'Sign in'}
            </button>
          </div>
        </div>

        <nav
          className="md:hidden flex items-center gap-1 px-2 pb-1.5 overflow-x-auto border-t border-[var(--hairline)]"
          aria-label="Mobile navigation"
        >
          {[
            { id: 'board' as const, label: 'Whiteboard' },
            { id: 'roadmaps' as const, label: 'Roadmaps' },
            { id: 'college' as const, label: 'College' },
            { id: 'vscode' as const, label: 'VS Code' },
          ].map((item) => {
            const isActive =
              item.id === 'board' ? view === 'home' || view === 'board' : view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => navigate(item.id === 'board' ? (activeLesson ? 'board' : 'home') : item.id)}
                className={`flex-1 min-h-[44px] px-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  isActive
                    ? 'text-[var(--accent-amber)] bg-[var(--hover-row)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>
      )}

      <main className="flex-1">
        {showWhiteboardReadyCard && (
          <PreppingScreen
            variant="whiteboard"
            topic={pendingReadyLesson?.title || pendingLessonTopic}
            subtitle={
              mode === 'exam'
                ? 'Exam Prep Cram · High-Yield Checkpoints'
                : mode === 'homework'
                  ? 'Homework Coach · Guided Socratic Steps'
                  : 'Visual Lecture · Starting fresh'
            }
            studentName={user?.displayName || undefined}
            language={pendingReadyLesson?.language || pendingLessonLanguage}
            estimatedMinutes={pendingReadyLesson?.estimatedMinutes}
            conceptScope={pendingReadyLesson?.conceptScope}
            plannedChapters={pendingReadyLesson?.plannedChapters}
            syllabusOutline={pendingReadyLesson?.syllabusOutline}
            isReady={Boolean(pendingReadyLesson) && !isGeneratingLesson}
            autoLaunch={pendingAutoLaunch}
            onContinue={handleConfirmReadyCard}
            onCancel={() => {
              lessonGenTokenRef.current += 1;
              setIsGeneratingLesson(false);
              setPendingAutoLaunch(false);
              setPendingReadyLesson(null);
            }}
          />
        )}

        <Suspense fallback={<p role="status" className="p-6 text-sm text-[var(--text-muted)]">Loading workspace…</p>}>
        {view === 'home' && (
          <HeroComposer
            mode={mode}
            byok={byok}
            onModeChange={(nextMode) => {
              setMode(nextMode);
              emitMascotReaction(
                nextMode === 'exam' ? 'Cram Mode' : nextMode === 'homework' ? 'Socratic Coach' : 'Topic Mode',
                nextMode === 'homework'
                  ? 'Homework Coach ready — I guide step-by-step without spoiling the answer!'
                  : nextMode === 'exam'
                    ? 'Exam Prep ready — I flag classic traps and pause for live quizzes!'
                    : 'Topic Mode ready — choose 10–15m, 20–25m, or 30–60m Deep Dive.',
                nextMode === 'exam' ? 'warning' : 'orbit'
              );
            }}
            onStartLesson={handleStartLesson}
            onOpenSampleLesson={handleOpenSampleLesson}
            onNavigateTab={(tab) => navigate(tab)}
            recentBoards={boards}
            onOpenRecentBoard={(b) => {
              setActiveLesson(b);
              navigate('board');
            }}
            isGenerating={isGeneratingLesson}
            errorMsg={composerError}
          />
        )}

        {view === 'board' && activeLesson && activeScratchpad && (
          <WhiteboardStage
            key={activeLesson.id}
            lesson={activeLesson}
            initialAudioEnabled={!openSharedDemo}
            scratchpadAnnotations={activeScratchpad.annotations}
            byok={byok}
            onUpdateLesson={handleUpdateLesson}
            onUpdateScratchpad={(annotations) =>
              handleUpdateScratchpad(activeLesson.id, activeLesson.title, annotations)
            }
            onByokNeeded={(err, retry) => handleByokNeeded(err, retry, 'nvidia')}
            onBackHome={() => navigate('home')}
            onMascotReact={emitMascotReaction}
          />
        )}

        {view === 'college' && (
          <CollegeMcpHub
            courses={courses}
            byok={byok}
            mcpToken={mcpToken}
            onAddCourse={handleAddCourse}
            onLaunchCramBoard={handleLaunchCramBoard}
            onByokNeeded={(err, retry) => handleByokNeeded(err, retry, 'nvidia')}
            onMascotReact={emitMascotReaction}
          />
        )}

        {(view === 'roadmaps' || view === 'vscode') && (
          <RoadmapStudio
            key={view}
            roadmap={roadmap}
            studentName={user?.displayName || 'Student Builder'}
            mcpToken={mcpToken}
            byok={byok}
            initialSubTab={view === 'vscode' ? 'vscode' : 'roadmap'}
            isSignedIn={Boolean(user)}
            isGeneratingPlan={isGeneratingRoadmap}
            onSetGeneratingPlan={setIsGeneratingRoadmap}
            onSetRoadmap={handleSetRoadmap}
            onTeachOnBoard={handleTeachMilestoneOnBoard}
            onByokNeeded={handleByokNeeded}
            onMascotReact={emitMascotReaction}
          />
        )}
        </Suspense>
      </main>

      {!isFullScreenBoard && (
      <footer
        className={`border-t border-[var(--hairline)] py-6 px-4 md:px-8 text-xs text-[var(--text-muted)] backdrop-blur-xl ${
          isEditorialView ? 'pb-24 lg:pb-6' : ''
        }`}
        style={{ backgroundColor: 'var(--bg-header)' }}
      >
        <div className="max-w-7xl mx-auto lg:pr-32 flex flex-wrap items-center justify-between gap-3">
          <span>Owlet Studio · Owlet Whiteboard, Owlet Roadmaps &amp; Owlet College</span>
          <button
            type="button"
            onClick={() => {
              setByokReason(null);
              setByokHighlight(null);
              setByokOpen(true);
            }}
            className="min-h-[44px] inline-flex items-center hover:text-[var(--text-ink)] underline underline-offset-4"
          >
            Optional API Keys
          </button>
        </div>
      </footer>
      )}

      {!isFullScreenBoard && (
      <AstroMascot
        view={view}
        activeLesson={activeLesson}
        courses={courses}
        roadmap={roadmap}
        isGenerating={isGeneratingLesson || isGeneratingRoadmap}
        isSignedIn={Boolean(user)}
        latestReaction={latestReaction}
        reactionHistory={reactionHistory}
        onNavigate={navigate}
        onOpenSample={() => handleOpenSampleLesson(0)}
        onQuickPrompt={(quickPrompt) =>
          void handleStartLesson({
            mode: 'topic',
            lectureDepth: 'auto',
            prompt: quickPrompt,
            language: 'English',
          })
        }
        onOpenByok={() => {
          setByokReason(null);
          setByokHighlight(null);
          setByokOpen(true);
        }}
        onOpenAuth={() => {
          setAuthReason(null);
          setAuthOpen(true);
        }}
      />
      )}

      <AuthModal
        open={authOpen}
        user={user}
        authBusy={authBusy}
        authError={authError}
        reason={authReason}
        serverSession={serverSession}
        mcpToken={mcpToken}
        syncedCounts={{
          boards: boards.length,
          scratchpads: Object.keys(scratchpads).length,
          courses: courses.length,
          roadmaps: roadmap ? 1 : 0,
        }}
        onSignInGoogle={handleSignInGoogle}
        onSignOut={handleSignOut}
        onRotateMcpToken={() => setMcpToken(generateCryptoMcpToken())}
        onRefreshServerSession={verifyServerAuthSession}
        onOpenByok={() => {
          setAuthOpen(false);
          setByokOpen(true);
        }}
        onClose={() => {
          setAuthOpen(false);
          setAuthReason(null);
        }}
      />

      <ByokModal
        open={byokOpen}
        reason={byokReason}
        providerHighlight={byokHighlight}
        keys={byok}
        onSave={handleSaveByok}
        onClose={() => {
          setByokOpen(false);
          setPendingRetry(null);
        }}
      />
    </div>
  );
}
