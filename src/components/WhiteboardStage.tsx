import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Download,
  Hand,
  HelpCircle,
  LayoutGrid,
  Loader2,
  Mic,
  MicOff,
  Minus,
  Pause,
  PenTool,
  Play,
  Plus,
  RotateCcw,
  Send,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import type { BoardAnnotation, BoardPrimitive, ByokKeys, MascotTone, QuizQuestion, WhiteboardLesson } from '../shared/types';
import { apiPostJson, ClientApiError } from '../lib/apiClient';
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  computeStepAudioWatchdogMs,
  computeStepBoardHeight,
  ensureFullBoardSpread,
  formatStopwatch,
  isLongLecture,
  resolveStepCompletionAction,
} from '../utils/whiteboardMath';
import { BoardPrimitiveRenderer, getLivePenPosition, getPrimitiveBounds } from './BoardPrimitiveRenderer';
import { QUIZ_POINTER_AVATAR, WHITEBOARD_TUTOR_AVATAR } from './PreppingScreen';
import { UserScratchpad } from './UserScratchpad';

interface WhiteboardStageProps {
  lesson: WhiteboardLesson;
  initialAudioEnabled?: boolean;
  scratchpadAnnotations: BoardAnnotation[];
  onUpdateScratchpad: (next: BoardAnnotation[]) => void;
  byok: ByokKeys;
  onUpdateLesson: (next: WhiteboardLesson) => void;
  onByokNeeded: (err: ClientApiError, retry: () => void) => void;
  onBackHome: () => void;
  onMascotReact: (mood: string, message: string, tone?: MascotTone) => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'];
const SPEED_OPTIONS = [1, 1.25, 1.5] as const;

function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function getInitialRevealedCount(primitiveCount: number): number {
  if (primitiveCount <= 0) return 0;
  if (prefersReducedMotionNow()) return primitiveCount;
  return Math.min(3, primitiveCount);
}

function getPencilAnchor(p?: BoardPrimitive): { x: number; y: number } | null {
  if (!p) return null;
  if (p.type === 'arrow' || p.type === 'line' || p.type === 'curve') {
    return { x: p.x2 ?? p.x + 120, y: p.y2 ?? p.y };
  }
  if (p.type === 'circle') {
    return { x: p.x + (p.r ?? 36), y: p.y };
  }
  return {
    x: Math.min(BOARD_WIDTH - 48, p.x + Math.min(320, (p.w ?? 260) * 0.72)),
    y: p.y + 34,
  };
}

export function WhiteboardStage({
  lesson,
  initialAudioEnabled = true,
  scratchpadAnnotations,
  onUpdateScratchpad,
  byok,
  onUpdateLesson,
  onByokNeeded,
  onBackHome,
  onMascotReact,
}: WhiteboardStageProps) {
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [displayMode, setDisplayMode] = useState<'focus' | 'canvas'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'focus' : 'canvas'
  );
  const [showFocusDiagram, setShowFocusDiagram] = useState(false);
  const [revealedCount, setRevealedCount] = useState(() =>
    getInitialRevealedCount(lesson.steps[0]?.primitives.length ?? 0)
  );
  const [activeWriteProgress, setActiveWriteProgress] = useState(() =>
    prefersReducedMotionNow() ? 1 : 0.2
  );
  const [isLivePlaying, setIsLivePlaying] = useState(true);
  const [audioEnabled, setAudioEnabled] = useState(initialAudioEnabled);
  const [playbackRate, setPlaybackRate] = useState<(typeof SPEED_OPTIONS)[number]>(1);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [audioDoneForStep, setAudioDoneForStep] = useState(false);
  const [boardSurfaceMode, setBoardSurfaceMode] = useState<'ai' | 'scratchpad'>('ai');

  // Stopwatch & duration warning
  const [elapsedSeconds, setElapsedSeconds] = useState(lesson.elapsedSeconds ?? 0);
  const [warningDismissed, setWarningDismissed] = useState(false);

  // On-board Quiz / Socratic WAIT state (ONLY pauses auto-advance when waiting for user input!)
  const [activeQuizPopup, setActiveQuizPopup] = useState<QuizQuestion | null>(null);
  const [triggeredQuizIds, setTriggeredQuizIds] = useState<Record<string, boolean>>({});
  const [revealedDontKnowIds, setRevealedDontKnowIds] = useState<Record<string, boolean>>({});
  const [waitingForSocratic, setWaitingForSocratic] = useState(false);
  const [socraticClearedSteps, setSocraticClearedSteps] = useState<Record<string, boolean>>({});
  const [waitingForNextSection, setWaitingForNextSection] = useState(false);
  const [lectureCompleted, setLectureCompleted] = useState(false);
  const [replayNonce, setReplayNonce] = useState(0);

  // Inline on-board Q&A interrupt + Wrong-Quiz 1-step-below remediation + Return-to-main-topic
  const [interruptInput, setInterruptInput] = useState('');
  const [isInterrupting, setIsInterrupting] = useState(false);
  const [isRemediatingQuiz, setIsRemediatingQuiz] = useState(false);
  const [resumeContext, setResumeContext] = useState<{
    stepIndex: number;
    title: string;
    isRemediation?: boolean;
  } | null>(null);
  const [qaBubble, setQaBubble] = useState<{ question: string; reply: string } | null>(null);

  // Background section expansion (resilient multi-wave streaming for 15–40m lectures!)
  const [isExpandingChapters, setIsExpandingChapters] = useState(false);
  const expandedWavesRef = useRef<Record<number, number>>({});
  const [expandRetryTick, setExpandRetryTick] = useState(0);

  const [isListening, setIsListening] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [selectedNote, setSelectedNote] = useState<{
    stepIdx: number;
    prim: BoardPrimitive;
    label: string;
    anchorXPercent: number;
    anchorYPercent: number;
  } | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const currentStepArticleRef = useRef<HTMLElement | null>(null);
  const scrollAnchorRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ttsBlobCacheRef = useRef<Map<string, Promise<Blob | null>>>(new Map());
  const wrongQuizTimerRef = useRef<number | null>(null);
  const speechSeqRef = useRef(0);
  const spokenStepKeyRef = useRef<string | null>(null);
  const audioDoneMapRef = useRef<Record<string, boolean>>({});
  const writeLoopRef = useRef<{ stepKey: string; revealed: number; progress: number; lastTs: number }>({
    stepKey: '',
    revealed: 1,
    progress: 0.04,
    lastTs: 0,
  });
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const lessonRef = useRef(lesson);
  lessonRef.current = lesson;

  const currentStep = lesson.steps[activeStepIndex] ?? lesson.steps[0];
  const stepKey = currentStep ? `${lesson.id}:${currentStep.id}:${replayNonce}` : '';
  const longWarning = lesson.longLectureWarning || isLongLecture(lesson.estimatedMinutes);
  const isWaitingForUser = Boolean(activeQuizPopup || waitingForSocratic || isInterrupting || isRemediatingQuiz);

  const stopAllAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      if (wrongQuizTimerRef.current !== null) {
        window.clearTimeout(wrongQuizTimerRef.current);
      }
      speechSeqRef.current += 1;
      stopAllAudio();
    };
  }, [stopAllAudio]);

  // Smoothly align newly started section right beneath the floating top HUD, or reveal inline quiz at bottom
  useEffect(() => {
    if (boardSurfaceMode !== 'ai') return;
    if (activeStepIndex === 0 && !activeQuizPopup && !waitingForSocratic) return;
    const t = window.setTimeout(() => {
      if (activeQuizPopup || waitingForSocratic) {
        scrollAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      } else {
        currentStepArticleRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 180);
    return () => window.clearTimeout(t);
  }, [activeStepIndex, activeQuizPopup?.id, waitingForSocratic, boardSurfaceMode]);

  // Live Stopwatch — ticks continuously while LIVE and pauses cleanly on Pause / Quiz / Q&A
  useEffect(() => {
    if (!isLivePlaying || isWaitingForUser || lectureCompleted) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isLivePlaying, isWaitingForUser, lectureCompleted]);

  // Reset live handwriting cursor whenever we enter a new step or replay
  useEffect(() => {
    if (!currentStep) return;
    const initialCount = getInitialRevealedCount(currentStep.primitives.length);
    const reduced = prefersReducedMotionNow();
    writeLoopRef.current = {
      stepKey,
      revealed: initialCount,
      progress: reduced ? 1 : 0.25,
      lastTs: 0,
    };
    setRevealedCount(initialCount);
    setActiveWriteProgress(reduced ? 1 : 0.25);
    setShowFocusDiagram(false);
    setWaitingForSocratic(false);
    setWaitingForNextSection(false);
    setLectureCompleted(false);
  }, [activeStepIndex, currentStep?.id, replayNonce, stepKey]);

  // Keyboard shortcuts: Escape (always closes popovers/quiz), Space (play/pause), Left/Right arrows (prev/next step)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeQuizPopup) {
          e.preventDefault();
          setActiveQuizPopup(null);
          return;
        }
        if (selectedNote) {
          e.preventDefault();
          setSelectedNote(null);
          return;
        }
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      if (e.key === ' ' && !activeQuizPopup) {
        e.preventDefault();
        setIsLivePlaying((prev) => {
          const next = !prev;
          if (!next) stopAllAudio();
          return next;
        });
      } else if (e.key === 'ArrowLeft' && activeStepIndex > 0) {
        setWaitingForSocratic(false);
        setActiveQuizPopup(null);
        setLectureCompleted(false);
        setActiveStepIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowRight' && activeStepIndex < lesson.steps.length - 1) {
        setWaitingForSocratic(false);
        setActiveQuizPopup(null);
        setLectureCompleted(false);
        setActiveStepIndex((i) => Math.min(lesson.steps.length - 1, i + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeQuizPopup, activeStepIndex, lesson.steps.length, selectedNote, stopAllAudio]);

  // Smooth requestAnimationFrame live handwriting & diagram drawing engine (zero interval thrashing!)
  useEffect(() => {
    if (
      !currentStep ||
      !isLivePlaying ||
      isWaitingForUser ||
      selectedNote ||
      lectureCompleted ||
      boardSurfaceMode !== 'ai'
    ) {
      return;
    }
    const prims = currentStep.primitives;
    const total = prims.length;
    if (total === 0) {
      setActiveWriteProgress(1);
      return;
    }
    if (prefersReducedMotionNow()) {
      setRevealedCount(total);
      setActiveWriteProgress(1);
      return;
    }

    let rafId = 0;
    let lastCommitTs = 0;

    const tick = (now: number) => {
      const state = writeLoopRef.current;
      if (state.stepKey !== stepKey) {
        state.stepKey = stepKey;
        state.revealed = getInitialRevealedCount(total);
        state.progress = 0.25;
        state.lastTs = now;
      }
      if (state.revealed >= total && state.progress >= 1) {
        setRevealedCount(total);
        setActiveWriteProgress(1);
        return;
      }

      const dt = state.lastTs > 0 ? Math.min(80, Math.max(8, now - state.lastTs)) : 16;
      state.lastTs = now;

      const activeIdx = Math.min(total - 1, Math.max(0, state.revealed - 1));
      const activePrim = prims[activeIdx];
      const textLen = (activePrim?.label?.length ?? 0) + (activePrim?.sublabel?.length ?? 0);
      const baseMs =
        activePrim?.type === 'image' || activePrim?.type === 'barChart'
          ? 900
          : activePrim?.type === 'arrow' || activePrim?.type === 'line'
            ? 550
            : Math.max(820, Math.min(2600, 600 + textLen * 13));

      state.progress += (dt * playbackRate) / baseMs;
      let advancedPrimitive = false;
      if (state.progress >= 1) {
        if (state.revealed < total) {
          state.revealed += 1;
          state.progress = 0.04;
          advancedPrimitive = true;
        } else {
          state.progress = 1;
          advancedPrimitive = true;
        }
      }

      if (advancedPrimitive || now - lastCommitTs >= 32) {
        lastCommitTs = now;
        setRevealedCount(state.revealed);
        setActiveWriteProgress(state.progress);
      }

      if (state.revealed < total || state.progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    writeLoopRef.current.lastTs = 0;
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    currentStep,
    stepKey,
    isLivePlaying,
    isWaitingForUser,
    selectedNote,
    lectureCompleted,
    boardSurfaceMode,
    playbackRate,
  ]);

  // Prefetch & cache /api/tutor/tts blobs so upcoming sections start speaking with zero silent gap
  const fetchTtsBlob = useCallback((text: string, lang: string): Promise<Blob | null> => {
    const cleanText = text.trim();
    if (!cleanText) return Promise.resolve(null);
    const cacheKey = `${lang}:${cleanText}`;
    const existing = ttsBlobCacheRef.current.get(cacheKey);
    if (existing) return existing;

    if (ttsBlobCacheRef.current.size >= 14) {
      const oldestKey = ttsBlobCacheRef.current.keys().next().value;
      if (oldestKey) ttsBlobCacheRef.current.delete(oldestKey);
    }

    const promise = (async () => {
      const controller = new AbortController();
      const fetchTimeout = window.setTimeout(() => controller.abort(), 7500);
      try {
        const res = await fetch('/api/tutor/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: cleanText, language: lang }),
          signal: controller.signal,
        });
        window.clearTimeout(fetchTimeout);
        if (!res.ok) {
          ttsBlobCacheRef.current.delete(cacheKey);
          return null;
        }
        const blob = await res.blob();
        if (blob.size < 100) {
          ttsBlobCacheRef.current.delete(cacheKey);
          return null;
        }
        return blob;
      } catch {
        window.clearTimeout(fetchTimeout);
        ttsBlobCacheRef.current.delete(cacheKey);
        return null;
      }
    })();

    ttsBlobCacheRef.current.set(cacheKey, promise);
    return promise;
  }, []);

  // Pre-warm audio for upcoming steps (+1, +2) while current step is playing
  useEffect(() => {
    if (!audioEnabled || !isLivePlaying) return;
    const lang = lesson.language || 'English';
    const next1 = lesson.steps[activeStepIndex + 1]?.spokenNarration;
    const next2 = lesson.steps[activeStepIndex + 2]?.spokenNarration;
    if (next1) void fetchTtsBlob(next1, lang);
    if (next2) void fetchTtsBlob(next2, lang);
  }, [activeStepIndex, lesson.steps, lesson.language, audioEnabled, isLivePlaying, fetchTtsBlob]);

  // Speak text using prefetched blob cache + bounded timeout + graceful Web Speech fallback
  const speakTextOnce = useCallback(
    async (textToSpeak: string, seq: number, rate: number, onComplete: () => void) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        if (seq === speechSeqRef.current) {
          setIsSpeaking(false);
          onComplete();
        }
      };

      try {
        setIsSpeaking(true);
        const blob = await fetchTtsBlob(textToSpeak, lessonRef.current.language || 'English');
        if (seq !== speechSeqRef.current) return;
        if (!blob) throw new Error('Neural TTS unavailable');

        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.playbackRate = rate;
        audioRef.current = audio;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          done();
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          done();
        };
        await audio.play();
      } catch {
        if (seq !== speechSeqRef.current) return;
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          try {
            window.speechSynthesis.cancel();
            const utter = new SpeechSynthesisUtterance(textToSpeak);
            utter.rate = rate;
            utter.onend = () => done();
            utter.onerror = () => done();
            window.speechSynthesis.speak(utter);
            return;
          } catch {
            // Fall through to silent pacing
          }
        }
        setIsSpeaking(false);
      }
    },
    [fetchTtsBlob]
  );

  // Speak each step ONCE — never restart narration from the beginning when closing a quiz or pausing!
  useEffect(() => {
    if (!currentStep || !stepKey) return;

    if (audioDoneMapRef.current[stepKey]) {
      setIsSpeaking(false);
      setAudioDoneForStep(true);
      return;
    }

    if (!isLivePlaying || isWaitingForUser) {
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
      setIsSpeaking(false);
      return;
    }

    // Resume mid-clip if we already started speaking this exact step
    if (spokenStepKeyRef.current === stepKey && audioRef.current) {
      if (audioEnabled) {
        audioRef.current.playbackRate = playbackRate;
        void audioRef.current.play().catch(() => {});
        setIsSpeaking(true);
      }
      return;
    }

    const seq = ++speechSeqRef.current;
    stopAllAudio();
    spokenStepKeyRef.current = stepKey;
    setAudioDoneForStep(false);

    const markDone = () => {
      audioDoneMapRef.current[stepKey] = true;
      setIsSpeaking(false);
      setAudioDoneForStep(true);
    };

    const baseWatchdogMs = computeStepAudioWatchdogMs(currentStep, audioEnabled);
    const watchdogMs = Math.max(4800, Math.round(baseWatchdogMs / playbackRate));
    const watchdogTimer = window.setTimeout(() => {
      if (seq === speechSeqRef.current) {
        markDone();
      }
    }, watchdogMs);

    if (audioEnabled && currentStep.spokenNarration?.trim()) {
      void speakTextOnce(currentStep.spokenNarration.trim(), seq, playbackRate, () => {
        window.clearTimeout(watchdogTimer);
        markDone();
      });
    }

    return () => {
      window.clearTimeout(watchdogTimer);
    };
  }, [
    stepKey,
    currentStep,
    isLivePlaying,
    audioEnabled,
    playbackRate,
    isWaitingForUser,
    speakTextOnce,
    stopAllAudio,
  ]);

  // Cancel active audio cleanly only when switching to a genuinely new stepKey
  useEffect(() => {
    return () => {
      speechSeqRef.current += 1;
      stopAllAudio();
    };
  }, [stepKey, stopAllAudio]);

  // Speak quiz prompt aloud ONCE per quiz id
  const spokenQuizIdsRef = useRef<Record<string, boolean>>({});
  useEffect(() => {
    if (!activeQuizPopup || !audioEnabled) return;
    const quizSpeakKey = `${activeQuizPopup.id}:${replayNonce}`;
    if (spokenQuizIdsRef.current[quizSpeakKey]) return;
    spokenQuizIdsRef.current[quizSpeakKey] = true;
    const seq = ++speechSeqRef.current;
    stopAllAudio();
    void speakTextOnce(`Quick check on the board. ${activeQuizPopup.question}`, seq, playbackRate, () => {});
  }, [activeQuizPopup?.id, audioEnabled, playbackRate, replayNonce, speakTextOnce, stopAllAudio]);

  // DETERMINISTIC AUTO-CONTINUATION ENGINE (waits for LIVE handwriting + audio, then advances seamlessly!)
  useEffect(() => {
    if (!currentStep || !isLivePlaying || isWaitingForUser || selectedNote) return;
    const totalPrimitives = currentStep.primitives.length;
    if (revealedCount < totalPrimitives || activeWriteProgress < 0.99) return;
    if (!audioDoneForStep) return;

    const decision = resolveStepCompletionAction(
      currentStep,
      activeStepIndex,
      lesson.steps.length,
      lesson.quiz ?? [],
      triggeredQuizIds,
      Boolean(socraticClearedSteps[currentStep.id])
    );

    if (decision.action === 'show_quiz') {
      const t = window.setTimeout(() => {
        setTriggeredQuizIds((prev) => ({ ...prev, [decision.quiz.id]: true }));
        setActiveQuizPopup(decision.quiz);
        onMascotReact('Your Turn!', 'Quick check written on the board — pick your answer below.', 'warning');
      }, 650);
      return () => window.clearTimeout(t);
    }

    if (decision.action === 'show_socratic') {
      const t = window.setTimeout(() => {
        setWaitingForSocratic(true);
      }, 650);
      return () => window.clearTimeout(t);
    }

    if (decision.action === 'advance') {
      const t = window.setTimeout(() => {
        setQaBubble(null);
        setActiveStepIndex(decision.nextStepIndex);
      }, 200);
      return () => window.clearTimeout(t);
    }

    if (decision.action === 'complete') {
      if (isExpandingChapters || lesson.hasMoreChapters) {
        setWaitingForNextSection(true);
      } else {
        setLectureCompleted(true);
      }
    }
  }, [
    currentStep,
    isLivePlaying,
    isWaitingForUser,
    selectedNote,
    revealedCount,
    activeWriteProgress,
    audioDoneForStep,
    activeStepIndex,
    lesson.steps.length,
    lesson.quiz,
    lesson.hasMoreChapters,
    isExpandingChapters,
    triggeredQuizIds,
    socraticClearedSteps,
    onMascotReact,
  ]);

  // Auto-advance the instant newly streamed sections arrive if student was waiting at the frontier
  useEffect(() => {
    if (!waitingForNextSection) return;
    if (activeStepIndex < lesson.steps.length - 1) {
      setWaitingForNextSection(false);
      setQaBubble(null);
      setActiveStepIndex((i) => Math.min(lesson.steps.length - 1, i + 1));
    } else if (!lesson.hasMoreChapters && !isExpandingChapters) {
      setWaitingForNextSection(false);
      setLectureCompleted(true);
    }
  }, [waitingForNextSection, activeStepIndex, lesson.steps.length, lesson.hasMoreChapters, isExpandingChapters]);

  // Resilient Multi-Section Background Streaming (continues seamlessly up to 15–40 min lecture!)
  const targetTotalSteps = Math.max(
    4,
    Math.min(
      10,
      lesson.plannedChapters ??
        (lesson.lectureDepth === 'deep' ? 8 : lesson.lectureDepth === 'standard' ? 6 : 4)
    )
  );

  useEffect(() => {
    if (!lesson.hasMoreChapters || isExpandingChapters) return;
    if (lesson.id.startsWith('sample_')) return;
    if (lesson.steps.length >= targetTotalSteps) return;
    // Always keep at least 2–3 upcoming sections buffered ahead of the student!
    if (lesson.steps.length >= 4 && activeStepIndex < lesson.steps.length - 3) return;

    const waveKey = lesson.steps.length;
    const attempts = expandedWavesRef.current[waveKey] ?? 0;
    if (attempts >= 4) return;

    expandedWavesRef.current[waveKey] = attempts + 1;
    const sectionWave = Math.max(1, Math.ceil(lesson.steps.length / 2));
    setIsExpandingChapters(true);

    void (async () => {
      try {
        const current = lessonRef.current;
        const slimLesson = {
          id: current.id,
          title: current.title,
          mode: current.mode,
          language: current.language,
          syllabusOutline: current.syllabusOutline,
          plannedChapters: current.plannedChapters,
          steps: current.steps.map((s) => ({
            id: s.id,
            stepNumber: s.stepNumber,
            title: s.title,
          })),
          quiz: (current.quiz ?? []).map((q) => ({
            id: q.id,
            question: q.question,
          })),
        };
        const res = await apiPostJson<{
          steps: WhiteboardLesson['steps'];
          newQuiz?: QuizQuestion | null;
        }>('/api/tutor/lesson/expand', { lesson: slimLesson, chapterIndex: sectionWave }, byok);

        if (res.steps && res.steps.length > 0) {
          const latest = lessonRef.current;
          const existingIds = new Set(latest.steps.map((s) => s.id));
          const existingTitles = new Set(latest.steps.map((s) => s.title.trim().toLowerCase()));
          const freshSteps = res.steps.filter(
            (s) => !existingIds.has(s.id) && !existingTitles.has(s.title.trim().toLowerCase())
          );

          const nextSteps = [...latest.steps, ...freshSteps].map((s, idx) => ({
            ...s,
            stepNumber: idx + 1,
          }));
          const nextTranscript = [
            ...latest.transcript,
            ...freshSteps.map((s, idx) => ({
              id: `tr_exp_${Date.now()}_${idx}`,
              speaker: 'tutor' as const,
              text: s.spokenNarration,
              stepIndex: latest.steps.length + idx,
              timestamp: new Date().toISOString(),
            })),
          ];
          const existingQuestions = new Set((latest.quiz ?? []).map((q) => q.question.trim().toLowerCase()));
          const nextQuizzes =
            res.newQuiz &&
            !(latest.quiz ?? []).some((q) => q.id === res.newQuiz!.id) &&
            !existingQuestions.has(res.newQuiz.question.trim().toLowerCase())
              ? [...(latest.quiz ?? []), res.newQuiz]
              : latest.quiz ?? [];

          onUpdateLesson({
            ...latest,
            steps: nextSteps,
            transcript: nextTranscript,
            quiz: nextQuizzes,
            hasMoreChapters: nextSteps.length < targetTotalSteps,
          });
        }
      } catch {
        // Retry with clean backoff instead of prematurely ending the lecture
        if (attempts < 3) {
          window.setTimeout(() => setExpandRetryTick((n) => n + 1), 2200 * (attempts + 1));
        } else {
          onUpdateLesson({ ...lessonRef.current, hasMoreChapters: false });
        }
      } finally {
        setIsExpandingChapters(false);
      }
    })();
  }, [
    activeStepIndex,
    lesson.hasMoreChapters,
    lesson.steps.length,
    lesson.id,
    targetTotalSteps,
    isExpandingChapters,
    expandRetryTick,
    byok,
    onUpdateLesson,
  ]);

  // Continuous accumulated board steps (Steps 0..activeStepIndex stay visible top-to-bottom like a real whiteboard!)
  const visibleSteps = useMemo(() => {
    return lesson.steps.slice(0, activeStepIndex + 1).map((step, idx) => {
      const spread = ensureFullBoardSpread(step.primitives);
      const isCurrent = idx === activeStepIndex;
      const shownPrimitives = isCurrent ? spread.slice(0, Math.min(spread.length, revealedCount)) : spread;
      const contentHeight = computeStepBoardHeight(spread);
      const checkpointQuiz = step.checkpointQuizId
        ? (lesson.quiz ?? []).find((q) => q.id === step.checkpointQuizId) ?? null
        : null;
      const showHandwrittenQuizOnBoard = Boolean(
        checkpointQuiz &&
          (activeQuizPopup?.id === checkpointQuiz.id ||
            triggeredQuizIds[checkpointQuiz.id] ||
            checkpointQuiz.selectedIndex !== undefined ||
            idx < activeStepIndex)
      );
      return {
        step,
        idx,
        isCurrent,
        shownPrimitives,
        totalPrimitives: spread.length,
        contentHeight,
        checkpointQuiz,
        showHandwrittenQuizOnBoard,
      };
    });
  }, [lesson.steps, lesson.quiz, activeStepIndex, revealedCount, activeQuizPopup?.id, triggeredQuizIds]);

  const submitInterruptQuestion = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    if (!q || isInterrupting) return;

    const pausedAtStep = activeStepIndex;
    const pausedStepTitle = currentStep?.title || `Step ${pausedAtStep + 1}`;
    if (currentStep) {
      setSocraticClearedSteps((prev) => ({ ...prev, [currentStep.id]: true }));
    }
    setSelectedNote(null);
    setWaitingForSocratic(false);
    setActiveQuizPopup(null);
    setIsInterrupting(true);
    setErrorBanner(null);
    stopAllAudio();

    const runCall = async () => {
      try {
        const result = await apiPostJson<{
          reply: string;
          newStep: WhiteboardLesson['steps'][number];
        }>(
          '/api/tutor/interrupt',
          {
            lesson: lessonRef.current,
            studentQuestion: q,
            currentStepIndex: pausedAtStep,
          },
          byok
        );

        const latest = lessonRef.current;
        const insertAt = Math.min(latest.steps.length, pausedAtStep + 1);
        const nextSteps = [
          ...latest.steps.slice(0, insertAt),
          result.newStep,
          ...latest.steps.slice(insertAt),
        ].map((s, i) => ({ ...s, stepNumber: i + 1 }));

        const nextTranscript = [
          ...latest.transcript,
          {
            id: `tr_u_${Date.now()}`,
            speaker: 'student' as const,
            text: q,
            timestamp: new Date().toISOString(),
          },
          {
            id: `tr_t_${Date.now() + 1}`,
            speaker: 'tutor' as const,
            text: result.reply,
            stepIndex: insertAt,
            timestamp: new Date().toISOString(),
          },
        ];

        onUpdateLesson({
          ...latest,
          steps: nextSteps,
          transcript: nextTranscript,
        });
        setInterruptInput('');
        setQaBubble({ question: q, reply: result.reply });
        setActiveStepIndex(insertAt);
        setResumeContext({
          stepIndex: Math.min(
            nextSteps.length - 1,
            pausedAtStep + 2 < nextSteps.length ? pausedAtStep + 2 : insertAt
          ),
          title: pausedStepTitle,
        });
      } catch (err) {
        if (err instanceof ClientApiError && (err.isAuthRequired || err.isByokRecoverable)) {
          onByokNeeded(err, () => void runCall());
        } else {
          setErrorBanner(err instanceof Error ? err.message : 'Could not answer question right now.');
        }
      } finally {
        setIsInterrupting(false);
      }
    };

    await runCall();
  };

  const handleInterruptSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await submitInterruptQuestion(interruptInput);
  };

  const handleSelectBoardNote = (stepIdx: number, prim: BoardPrimitive, contentHeight: number) => {
    if (selectedNote?.stepIdx === stepIdx && selectedNote?.prim.id === prim.id) {
      setSelectedNote(null);
      return;
    }
    const bounds = getPrimitiveBounds(prim);
    const centerXPercent = ((bounds.x + bounds.w / 2) / BOARD_WIDTH) * 100;
    const bottomYPercent = ((bounds.y + bounds.h) / contentHeight) * 100;
    const snippet = [prim.label, prim.sublabel].filter(Boolean).join(' — ').trim() || 'this diagram';
    setSelectedNote({
      stepIdx,
      prim,
      label: snippet.slice(0, 120),
      anchorXPercent: Math.max(18, Math.min(82, centerXPercent)),
      anchorYPercent: Math.max(8, Math.min(96, bottomYPercent)),
    });
  };

  const handleResumeAfterQuery = () => {
    if (!resumeContext) return;
    const target = Math.max(0, Math.min(lesson.steps.length - 1, resumeContext.stepIndex));
    setResumeContext(null);
    setQaBubble(null);
    setActiveQuizPopup(null);
    setLectureCompleted(false);
    setActiveStepIndex(target);
  };

  const toggleVoiceMic = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      inputRef.current?.focus();
      setErrorBanner('Voice input requires Chrome/Edge — type your question below anytime.');
      return;
    }

    const rec = new SpeechRec() as {
      lang: string;
      interimResults: boolean;
      onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
      stop: () => void;
    };
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript;
      if (transcript) {
        setInterruptInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setIsListening(false);
    rec.onend = () => setIsListening(false);
    recognitionRef.current = rec;
    setIsListening(true);
    rec.start();
  };

  const handleExportPng = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const xml = new XMLSerializer().serializeToString(svg);
    const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = BOARD_WIDTH;
      canvas.height = svg.viewBox.baseVal?.height || BOARD_HEIGHT;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFDF7';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = pngUrl;
        link.download = `${lesson.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
        link.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const handleRemediateWrongQuiz = async (quiz: QuizQuestion, chosenIdx?: number) => {
    if (isRemediatingQuiz) return;
    if (wrongQuizTimerRef.current !== null) {
      window.clearTimeout(wrongQuizTimerRef.current);
      wrongQuizTimerRef.current = null;
    }

    const pausedAtStep = activeStepIndex;
    const pausedStepTitle = currentStep?.title || lessonRef.current.title || `Section ${pausedAtStep + 1}`;
    setIsRemediatingQuiz(true);
    setErrorBanner(null);
    setTriggeredQuizIds((prev) => ({ ...prev, [quiz.id]: true }));
    stopAllAudio();

    const run = async () => {
      try {
        const latest = lessonRef.current;
        const res = await apiPostJson<{ remediationStep: WhiteboardLesson['steps'][number] }>(
          '/api/tutor/remediate',
          {
            lessonTitle: latest.title,
            stepTitle: pausedStepTitle,
            language: latest.language,
            quiz,
            chosenOptionIndex: chosenIdx,
          },
          byok
        );

        const freshLatest = lessonRef.current;
        const insertAt = Math.min(freshLatest.steps.length, pausedAtStep + 1);
        const nextSteps = [
          ...freshLatest.steps.slice(0, insertAt),
          res.remediationStep,
          ...freshLatest.steps.slice(insertAt),
        ].map((s, idx) => ({ ...s, stepNumber: idx + 1 }));

        const nextTranscript = [
          ...freshLatest.transcript,
          {
            id: `tr_rem_${Date.now()}`,
            speaker: 'tutor' as const,
            text: res.remediationStep.spokenNarration,
            stepIndex: insertAt,
            timestamp: new Date().toISOString(),
          },
        ];

        onUpdateLesson({
          ...freshLatest,
          steps: nextSteps,
          transcript: nextTranscript,
        });
        setActiveQuizPopup(null);
        setLectureCompleted(false);
        setActiveStepIndex(insertAt);
        setResumeContext({
          stepIndex: Math.max(0, Math.min(nextSteps.length - 1, pausedAtStep)),
          title: pausedStepTitle,
          isRemediation: true,
        });
        onMascotReact(
          '1 Step Below',
          `Breaking down the prerequisite behind "${pausedStepTitle}" before returning to the main topic.`,
          'orbit'
        );
      } catch (err) {
        if (err instanceof ClientApiError && (err.isAuthRequired || err.isByokRecoverable)) {
          onByokNeeded(err, () => void run());
        } else {
          setErrorBanner(err instanceof Error ? err.message : 'Unable to generate step-below explanation.');
        }
      } finally {
        setIsRemediatingQuiz(false);
      }
    };
    await run();
  };

  const handleSelectQuizAnswer = (qId: string, optionIdx: number) => {
    const targetQ = (lesson.quiz ?? []).find((q) => q.id === qId);
    const updatedQuizList = (lesson.quiz ?? []).map((q) =>
      q.id === qId ? { ...q, selectedIndex: optionIdx } : q
    );
    onUpdateLesson({ ...lesson, quiz: updatedQuizList });

    if (activeQuizPopup && activeQuizPopup.id === qId) {
      setActiveQuizPopup({ ...activeQuizPopup, selectedIndex: optionIdx });
    }

    if (targetQ) {
      if (optionIdx === targetQ.correctIndex) {
        if (wrongQuizTimerRef.current !== null) {
          window.clearTimeout(wrongQuizTimerRef.current);
          wrongQuizTimerRef.current = null;
        }
        onMascotReact('Spot On!', 'Correct! Continuing your lesson.', 'celebrate');
      } else {
        onMascotReact(
          '1 Step Below',
          'Good pause — drawing a simpler 1-step-below foundation before returning to the main topic.',
          'warning'
        );
        if (wrongQuizTimerRef.current !== null) {
          window.clearTimeout(wrongQuizTimerRef.current);
        }
        wrongQuizTimerRef.current = window.setTimeout(() => {
          void handleRemediateWrongQuiz(targetQ, optionIdx);
        }, 850);
      }
    }
  };

  const handleResumeFromQuizPopup = () => {
    if (wrongQuizTimerRef.current !== null) {
      window.clearTimeout(wrongQuizTimerRef.current);
      wrongQuizTimerRef.current = null;
    }
    const qId = activeQuizPopup?.id;
    if (qId) {
      setTriggeredQuizIds((prev) => ({ ...prev, [qId]: true }));
    }
    setActiveQuizPopup(null);
    if (activeStepIndex < lesson.steps.length - 1) {
      setActiveStepIndex((i) => i + 1);
    } else if (lesson.hasMoreChapters || isExpandingChapters) {
      setWaitingForNextSection(true);
    } else {
      setLectureCompleted(true);
    }
  };

  const cycleSpeed = () => {
    const nextIdx = (SPEED_OPTIONS.indexOf(playbackRate) + 1) % SPEED_OPTIONS.length;
    setPlaybackRate(SPEED_OPTIONS[nextIdx]);
  };

  const targetTotalSec = Math.max(60, lesson.estimatedMinutes * 60);

  // Split narration into bold lead phrase + calm body for live captions.
  const captionParts = useMemo(() => {
    const text = qaBubble?.reply || currentStep?.spokenNarration || '';
    const words = text.trim().split(/\s+/);
    if (words.length <= 5) return { lead: text, rest: '' };
    return {
      lead: words.slice(0, 5).join(' '),
      rest: words.slice(5).join(' '),
    };
  }, [qaBubble?.reply, currentStep?.spokenNarration]);

  const totalStepsDisplay = Math.max(
    lesson.steps.length,
    lesson.hasMoreChapters ? targetTotalSteps : lesson.steps.length
  );

  const renderFocusPrimitive = (prim: BoardPrimitive, stepIdx: number) => {
    if (prim.type === 'arrow' || prim.type === 'line' || prim.type === 'curve') {
      if (!prim.label) return null;
      return (
        <div
          key={`${prim.id}_${stepIdx}_f`}
          className="px-3 py-1.5 text-sm font-medium text-[#475569] flex items-center gap-2"
        >
          <ArrowRight className="w-4 h-4 text-[#B45309] shrink-0" />
          <span>{prim.label}</span>
        </div>
      );
    }

    if (prim.type === 'image' && prim.url) {
      return (
        <figure
          key={`${prim.id}_${stepIdx}_f`}
          className="rounded-2xl overflow-hidden border border-[#E7E1CF] bg-white shadow-2xs"
        >
          <img
            src={prim.url}
            alt={prim.label || 'Lesson diagram visual'}
            referrerPolicy="no-referrer"
            className="w-full max-h-[260px] object-contain bg-[#FAF7EE]"
          />
          {prim.label && (
            <figcaption className="px-4 py-2 text-xs font-medium text-[#475569] border-t border-[#EFEAD7]">
              {prim.label}
            </figcaption>
          )}
        </figure>
      );
    }

    if (prim.type === 'equation') {
      return (
        <div
          key={`${prim.id}_${stepIdx}_f`}
          className="rounded-2xl bg-[#F7F3E3] border border-[#E5DEC8] px-4 py-3.5 space-y-1"
        >
          <p className="font-mono-tabular text-[15px] sm:text-base font-bold text-[#1A1F36] break-words">
            {prim.label}
          </p>
          {prim.sublabel && <p className="text-xs text-[#475569] leading-relaxed">{prim.sublabel}</p>}
        </div>
      );
    }

    if (prim.type === 'codebox') {
      return (
        <div
          key={`${prim.id}_${stepIdx}_f`}
          className="rounded-2xl bg-[#1A1F36] text-[#F8FAFC] px-4 py-3.5 space-y-1 overflow-x-auto"
        >
          <pre className="font-mono-tabular text-xs sm:text-sm whitespace-pre-wrap">{prim.label}</pre>
          {prim.sublabel && <p className="text-xs text-[#CBD5E1]">{prim.sublabel}</p>}
        </div>
      );
    }

    if (prim.type === 'grid' && prim.cells && prim.cells.length > 0) {
      const cols = Math.max(1, prim.cols ?? 3);
      return (
        <div
          key={`${prim.id}_${stepIdx}_f`}
          className="rounded-2xl bg-white border border-[#E7E1CF] p-3.5 space-y-2 overflow-x-auto"
        >
          {prim.label && <p className="text-sm font-bold text-[#1A1F36]">{prim.label}</p>}
          <div
            className="grid gap-1.5 min-w-[240px]"
            style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          >
            {prim.cells.map((cell, cIdx) => (
              <div
                key={cIdx}
                className="rounded-lg bg-[#FAF6E8] border border-[#E7E1CF] px-2.5 py-2 text-center text-xs sm:text-sm font-mono-tabular font-semibold text-[#1A1F36]"
              >
                {cell}
              </div>
            ))}
          </div>
          {prim.sublabel && <p className="text-xs text-[#64748B]">{prim.sublabel}</p>}
        </div>
      );
    }

    if (prim.type === 'barChart' && prim.bars && prim.bars.length > 0) {
      const maxVal = Math.max(1, ...prim.bars.map((b) => Math.abs(b.value)));
      return (
        <div
          key={`${prim.id}_${stepIdx}_f`}
          className="rounded-2xl bg-white border border-[#E7E1CF] p-4 space-y-2.5"
        >
          {prim.label && <p className="text-sm font-bold text-[#1A1F36]">{prim.label}</p>}
          <div className="space-y-2">
            {prim.bars.map((bar, bIdx) => (
              <div key={bIdx} className="space-y-1">
                <div className="flex items-center justify-between text-xs font-medium text-[#334155]">
                  <span>{bar.label}</span>
                  <span className="font-mono-tabular">{bar.value}</span>
                </div>
                <div className="h-2.5 rounded-full bg-[#EFEAD7] overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.min(100, Math.round((Math.abs(bar.value) / maxVal) * 100))}%`,
                      backgroundColor: bar.color || '#2563EB',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (!prim.label && !prim.sublabel) return null;

    const isCallout = prim.type === 'callout' || prim.type === 'highlight';
    const isHeading = prim.type === 'text' && (prim.fontSize ?? 18) >= 24;

    if (isHeading) {
      return (
        <h3
          key={`${prim.id}_${stepIdx}_f`}
          className="font-display text-xl sm:text-2xl font-bold text-[#1A1F36] leading-snug pt-1"
        >
          {prim.label}
          {prim.sublabel && (
            <span className="block text-sm font-sans font-normal text-[#475569] mt-1">{prim.sublabel}</span>
          )}
        </h3>
      );
    }

    return (
      <div
        key={`${prim.id}_${stepIdx}_f`}
        className={`rounded-2xl px-4 py-3 border flex items-start justify-between gap-3 ${
          isCallout
            ? 'bg-[#FEF9C3]/80 border-[#FDE047] text-[#1A1F36]'
            : 'bg-white border-[#E7E1CF] text-[#1A1F36]'
        }`}
      >
        <div className="space-y-1 min-w-0">
          {prim.label && (
            <p className="text-[15px] font-semibold leading-snug break-words">{prim.label}</p>
          )}
          {prim.sublabel && (
            <p className="text-[13px] text-[#475569] leading-relaxed break-words">{prim.sublabel}</p>
          )}
        </div>
        {prim.label && (
          <button
            type="button"
            disabled={isInterrupting}
            onClick={() =>
              void submitInterruptQuestion(`Explain "${prim.label}" simply with an intuitive example.`)
            }
            aria-label={`Ask about ${prim.label}`}
            className="px-2.5 min-h-[36px] rounded-full border border-[#E2D9C2] bg-[#FAF6E8] hover:bg-[#FEF08A] text-[11px] font-bold text-[#1A1F36] shrink-0"
          >
            Ask
          </button>
        )}
      </div>
    );
  };

  return (
    <section
      data-testid="whiteboard-classroom-stage"
      data-step-index={activeStepIndex}
      data-total-steps={lesson.steps.length}
      className="fixed inset-0 z-40 w-full h-[100dvh] bg-[#FFFDF7] text-[#161B2E] flex flex-col overflow-hidden"
      aria-label="Owlet Whiteboard Classroom"
    >
      {/* SINGLE COMPACT NON-OVERLAPPING TOP BAR (2 crisp rows on mobile, 1 row on sm+) */}
      <header className="shrink-0 z-30 border-b border-[#E7E1CF] bg-[#FFFDF7]/98 backdrop-blur-md px-2.5 sm:px-4 py-1.5 sm:py-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 max-w-[1600px] mx-auto">
          {/* Left: Back | Part progress | Stopwatch */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 order-1">
            <button
              type="button"
              onClick={onBackHome}
              aria-label="Back to home"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white border border-[#E7E1CF] hover:bg-[#FAF6E8] flex items-center justify-center text-[#1A1F36] shrink-0"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <span className="inline-flex items-center gap-1.5 px-2.5 h-9 rounded-full bg-white border border-[#E7E1CF] text-xs font-bold text-[#1A1F36] whitespace-nowrap shrink-0">
              <span>
                Part {activeStepIndex + 1}/{totalStepsDisplay}
              </span>
            </span>

            <div
              data-testid="lecture-stopwatch"
              className="hidden md:inline-flex items-center gap-2 h-9 px-3 rounded-full bg-white border border-[#E7E1CF] text-xs font-medium text-[#475569] shrink-0"
            >
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full ${
                  isLivePlaying && !isWaitingForUser && !lectureCompleted
                    ? 'bg-[#16A34A] animate-pulse'
                    : 'bg-[#D97706]'
                }`}
              />
              <Clock className={`w-3.5 h-3.5 ${isLivePlaying && !isWaitingForUser && !lectureCompleted ? 'text-[#16A34A]' : 'text-[#D97706]'}`} />
              <span className="font-mono-tabular text-[#1A1F36] font-semibold">{formatStopwatch(elapsedSeconds)}</span>
              <span className="text-[#64748B]">/ {formatStopwatch(targetTotalSec)}</span>
              {isLivePlaying && !isWaitingForUser && (revealedCount < (currentStep?.primitives.length ?? 0) || activeWriteProgress < 0.99) ? (
                <span data-testid="live-writing-badge" className="text-[#15803D] font-bold">
                  Writing…
                </span>
              ) : isExpandingChapters || waitingForNextSection ? (
                <span className="inline-flex items-center gap-1 text-[#B45309] font-semibold">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Next notes…
                </span>
              ) : null}
            </div>
          </div>

          {/* Segmented Mode Toggles: Row 2 on mobile, inline on sm+ */}
          <div className="flex items-center justify-between sm:justify-end gap-1.5 w-full sm:w-auto sm:ml-auto order-3 sm:order-2">
            {boardSurfaceMode === 'ai' && (
              <div
                role="group"
                aria-label="Reading mode"
                className="inline-flex items-center p-0.5 rounded-full bg-[#F3EFE0] border border-[#E7E1CF] text-xs font-semibold"
              >
                <button
                  type="button"
                  aria-pressed={displayMode === 'focus'}
                  onClick={() => setDisplayMode('focus')}
                  className={`inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-full transition-colors whitespace-nowrap ${
                    displayMode === 'focus'
                      ? 'bg-white text-[#1A1F36] shadow-2xs'
                      : 'text-[#475569] hover:text-[#1A1F36]'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Focus</span>
                </button>
                <button
                  type="button"
                  aria-pressed={displayMode === 'canvas'}
                  onClick={() => setDisplayMode('canvas')}
                  className={`inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-full transition-colors whitespace-nowrap ${
                    displayMode === 'canvas'
                      ? 'bg-white text-[#1A1F36] shadow-2xs'
                      : 'text-[#475569] hover:text-[#1A1F36]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Canvas</span>
                </button>
              </div>
            )}

            <div className="inline-flex items-center p-0.5 rounded-full bg-[#F3EFE0] border border-[#E7E1CF] text-xs font-semibold">
              <button
                type="button"
                aria-pressed={boardSurfaceMode === 'ai'}
                onClick={() => setBoardSurfaceMode('ai')}
                className={`px-2.5 sm:px-3 min-h-[34px] rounded-full transition-colors whitespace-nowrap ${
                  boardSurfaceMode === 'ai'
                    ? 'bg-white text-[#1A1F36] shadow-2xs'
                    : 'text-[#475569] hover:text-[#1A1F36]'
                }`}
              >
                Board
              </button>
              <button
                type="button"
                data-testid="tab-scratchpad"
                aria-pressed={boardSurfaceMode === 'scratchpad'}
                onClick={() => setBoardSurfaceMode('scratchpad')}
                className={`inline-flex items-center gap-1 px-2.5 sm:px-3 min-h-[34px] rounded-full transition-colors whitespace-nowrap ${
                  boardSurfaceMode === 'scratchpad'
                    ? 'bg-white text-[#1A1F36] shadow-2xs'
                    : 'text-[#475569] hover:text-[#1A1F36]'
                }`}
              >
                <PenTool className="w-3 h-3" />
                <span>Notes</span>
              </button>
            </div>
          </div>

          {/* Right Quick Actions: Row 1 right on mobile, inline end on sm+ */}
          <div className="flex items-center gap-1.5 order-2 sm:order-3">
            {boardSurfaceMode === 'ai' && displayMode === 'canvas' && (
              <div className="hidden lg:inline-flex items-center gap-1 h-9 px-2 rounded-full bg-white border border-[#E7E1CF] text-xs font-semibold text-[#1A1F36]">
                <button
                  type="button"
                  onClick={() => setZoomPercent((z) => Math.max(80, z - 15))}
                  aria-label="Zoom out"
                  className="w-7 h-7 rounded-full hover:bg-[#F5F0DF] flex items-center justify-center"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono-tabular w-10 text-center">{zoomPercent}%</span>
                <button
                  type="button"
                  onClick={() => setZoomPercent((z) => Math.min(180, z + 15))}
                  aria-label="Zoom in"
                  className="w-7 h-7 rounded-full hover:bg-[#F5F0DF] flex items-center justify-center"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Sound Mute/Unmute ALWAYS visible on every viewport including 320px/390px */}
            <button
              type="button"
              onClick={() => {
                const nextAudio = !audioEnabled;
                setAudioEnabled(nextAudio);
                if (!nextAudio) stopAllAudio();
              }}
              aria-label={audioEnabled ? 'Mute tutor voice' : 'Unmute tutor voice'}
              title={audioEnabled ? 'Mute narration' : 'Unmute narration'}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white border border-[#E7E1CF] hover:bg-[#FAF6E8] flex items-center justify-center text-[#1A1F36] shrink-0"
            >
              {audioEnabled ? (
                <Volume2 className={`w-4 h-4 ${isSpeaking ? 'text-[#2563EB]' : 'text-[#1A1F36]'}`} />
              ) : (
                <VolumeX className="w-4 h-4 text-[#64748B]" />
              )}
            </button>

            {(lesson.quiz?.length ?? 0) > 0 && (
              <button
                type="button"
                data-testid="pop-quiz-button"
                onClick={() => {
                  const nextQ = (lesson.quiz ?? []).find((q) => q.selectedIndex === undefined) ?? lesson.quiz?.[0];
                  if (nextQ) {
                    stopAllAudio();
                    setTriggeredQuizIds((prev) => ({ ...prev, [nextQ.id]: true }));
                    setActiveQuizPopup(nextQ);
                  }
                }}
                aria-label="Open live quiz"
                title="Live Quiz Check"
                className="inline-flex items-center gap-1 px-2.5 sm:px-3 h-9 sm:h-10 rounded-full bg-[#FEF9C3] border border-[#FDE047] hover:bg-[#FEF08A] text-xs font-bold text-[#1A1F36] shrink-0"
              >
                <HelpCircle className="w-4 h-4 shrink-0" />
                <span>Quiz</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleExportPng}
              aria-label="Export whiteboard PNG"
              title="Export Board PNG"
              className="hidden sm:flex w-10 h-10 rounded-full bg-white border border-[#E7E1CF] hover:bg-[#FAF6E8] items-center justify-center text-[#1A1F36] shrink-0"
            >
              <Download className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onBackHome}
              className="hidden sm:inline-flex items-center h-10 px-3.5 rounded-full bg-white border border-[#E7E1CF] hover:bg-[#FAF6E8] text-xs font-bold text-[#1A1F36] whitespace-nowrap shrink-0"
            >
              End Lesson
            </button>
          </div>
        </div>
      </header>

      {/* Subtle Non-Overlapping Inline Banners (Long Lecture / Resume / Error) */}
      {(longWarning && !warningDismissed) || resumeContext || errorBanner ? (
        <div className="shrink-0 z-20 px-3 sm:px-6 pt-2 space-y-1.5 bg-[#FFFDF7]">
          <div className="max-w-3xl mx-auto space-y-1.5">
            {longWarning && !warningDismissed && (
              <div
                role="status"
                data-testid="long-lecture-warning"
                className="rounded-xl px-3.5 py-2 bg-[#FEF9C3] border border-[#FDE047] text-[#713F12] flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-[#CA8A04]" />
                  <span>
                    <strong>Deep Lecture (~{lesson.estimatedMinutes} min):</strong> New notes stream as you progress.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setWarningDismissed(true)}
                  className="px-2.5 min-h-[32px] rounded-lg font-bold hover:bg-black/5 shrink-0"
                >
                  Got it
                </button>
              </div>
            )}

            {resumeContext && !(resumeContext.isRemediation && currentStep?.isRemediation) && (
              <div
                data-testid="resume-lecture-banner"
                className="rounded-xl px-3.5 py-2 bg-[#ECFDF5] border border-[#6EE7B7] text-[#065F46] flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span>
                  <strong>
                    {resumeContext.isRemediation ? 'Foundation note added.' : 'Clarification added.'}
                  </strong>{' '}
                  Return to <em>{resumeContext.title}</em>
                </span>
                <button
                  type="button"
                  data-testid={resumeContext.isRemediation ? 'return-main-topic-btn' : undefined}
                  onClick={handleResumeAfterQuery}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[34px] rounded-full bg-[#1B1D36] text-white text-xs font-bold shrink-0"
                >
                  <Play className="w-3 h-3" />
                  {resumeContext.isRemediation ? 'Return to Main Topic' : 'Resume'}
                </button>
              </div>
            )}

            {errorBanner && (
              <div
                role="alert"
                className="rounded-xl px-3.5 py-2 bg-[#FFF1F2] border border-[#FDA4AF] text-[#9F1239] flex items-center justify-between gap-3 text-xs"
              >
                <span>{errorBanner}</span>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  aria-label="Dismiss error"
                  className="p-1 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* MAIN SCROLLABLE WHITEBOARD / FOCUS / SCRATCHPAD SURFACE */}
      {boardSurfaceMode === 'ai' ? (
        <main
          onClick={() => setSelectedNote(null)}
          className="flex-1 min-h-0 w-full overflow-y-auto overflow-x-auto notebook-paper"
        >
          {displayMode === 'focus' ? (
            /* MOBILE READING / FOCUS VIEW: crisp legible cards + optional pannable diagram */
            <div className="max-w-2xl mx-auto px-4 pt-5 pb-12 space-y-6">
              {visibleSteps.map(
                ({
                  step,
                  idx,
                  isCurrent,
                  shownPrimitives,
                  contentHeight,
                  checkpointQuiz,
                  showHandwrittenQuizOnBoard,
                }) => (
                  <article
                    key={`${step.id}_${idx}`}
                    ref={isCurrent ? currentStepArticleRef : undefined}
                    className="space-y-4 scroll-mt-4"
                  >
                    {idx > 0 && <hr className="border-t border-dashed border-[#D8CEB3]" />}

                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#B45309]">
                          Part {idx + 1} of {totalStepsDisplay}
                        </p>
                        <h2 className="font-display text-2xl font-bold text-[#1A1F36] leading-tight pt-0.5">
                          {step.title}
                        </h2>
                      </div>
                      {isCurrent && (
                        <button
                          type="button"
                          onClick={() => setShowFocusDiagram((v) => !v)}
                          className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-full border border-[#D8CEB3] bg-white text-xs font-bold text-[#1A1F36]"
                        >
                          <LayoutGrid className="w-3.5 h-3.5" />
                          {showFocusDiagram ? 'Hide diagram' : 'View diagram'}
                        </button>
                      )}
                    </div>

                    {step.isRemediation && (
                      <div
                        data-testid="remediation-step-header"
                        className="rounded-xl px-3.5 py-2.5 bg-[#FEF9C3] border border-[#FDE047] text-[#713F12] text-xs space-y-2"
                      >
                        <p>
                          <strong>1 Step Below Foundation:</strong> Clarifying prerequisite before returning to{' '}
                          <em>{step.returnToStepTitle || 'Main Topic'}</em>.
                        </p>
                        {isCurrent && resumeContext?.isRemediation && (
                          <button
                            type="button"
                            data-testid="return-main-topic-btn"
                            onClick={handleResumeAfterQuery}
                            className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] rounded-full bg-[#1B1D36] text-white text-xs font-bold"
                          >
                            <ArrowRight className="w-3.5 h-3.5" />
                            Return to Main Topic
                          </button>
                        )}
                      </div>
                    )}

                    {/* Expandable pannable full-size diagram inside Focus mode */}
                    {isCurrent && showFocusDiagram && (
                      <div className="rounded-2xl border border-[#D8CEB3] bg-white p-2 overflow-x-auto">
                        <p className="text-[11px] font-medium text-[#64748B] px-2 pb-1">
                          Swipe sideways to explore the full diagram
                        </p>
                        <svg
                          ref={svgRef}
                          data-testid="whiteboard-svg"
                          viewBox={`0 0 ${BOARD_WIDTH} ${contentHeight}`}
                          className="min-w-[740px] w-full h-auto block select-none"
                          preserveAspectRatio="xMidYMin meet"
                        >
                          <defs>
                            <marker id="ah-arrow" markerWidth="11" markerHeight="11" refX="8" refY="4" orient="auto">
                              <polygon points="0 0, 9 4, 0 8" fill="currentColor" />
                            </marker>
                          </defs>
                          {shownPrimitives.map((prim) => (
                            <BoardPrimitiveRenderer
                              key={`${prim.id}_${idx}_fd`}
                              prim={{ ...prim, isCurrentStep: true }}
                              writeProgress={1}
                              isSelected={selectedNote?.stepIdx === idx && selectedNote?.prim.id === prim.id}
                              onSelect={(clickedPrim) => handleSelectBoardNote(idx, clickedPrim, contentHeight)}
                            />
                          ))}
                        </svg>
                      </div>
                    )}

                    {/* Readable stacked cards */}
                    <div className="space-y-3">
                      {shownPrimitives.map((prim) => renderFocusPrimitive(prim, idx))}
                    </div>

                    {/* Inline narration script */}
                    {step.spokenNarration && (
                      <div className="rounded-2xl bg-[#FAF6E8] border border-[#E7E1CF] px-4 py-3 text-sm text-[#334155] leading-relaxed">
                        {step.spokenNarration}
                      </div>
                    )}

                    {/* Handwritten quiz inline */}
                    {showHandwrittenQuizOnBoard && checkpointQuiz && (
                      <div
                        data-testid="handwritten-board-quiz"
                        className="rounded-2xl bg-white border border-[#E7E1CF] p-4 space-y-3"
                      >
                        <p className="text-xs font-bold uppercase tracking-wider text-[#B45309]">Quick check</p>
                        <p className="text-base font-bold text-[#1A1F36] leading-snug">{checkpointQuiz.question}</p>
                        <div className="space-y-2">
                          {checkpointQuiz.options.map((opt, oIdx) => {
                            const isSelected = checkpointQuiz.selectedIndex === oIdx;
                            const isCorrect = checkpointQuiz.correctIndex === oIdx;
                            const answered = checkpointQuiz.selectedIndex !== undefined;
                            return (
                              <button
                                key={oIdx}
                                type="button"
                                onClick={() => handleSelectQuizAnswer(checkpointQuiz.id, oIdx)}
                                className={`flex items-start gap-2.5 text-left w-full rounded-xl px-3.5 py-2.5 min-h-[44px] border text-sm transition-colors ${
                                  answered && isCorrect
                                    ? 'bg-[#DCFCE7] border-[#4ADE80] text-[#14532D] font-semibold'
                                    : isSelected
                                      ? 'bg-[#DBEAFE] border-[#60A5FA] text-[#1E3A8A] font-semibold'
                                      : 'bg-[#FAF6E8] border-[#E7E1CF] text-[#1A1F36]'
                                }`}
                              >
                                <span className="font-bold shrink-0">{OPTION_LETTERS[oIdx]})</span>
                                <span className="flex-1">{opt}</span>
                                {answered && isCorrect && (
                                  <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </article>
                )
              )}

              {waitingForNextSection && !activeQuizPopup && !waitingForSocratic && (
                <div className="py-3 flex items-center gap-2.5 text-sm font-semibold text-[#B45309]">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Preparing the next whiteboard section…</span>
                </div>
              )}

              {lectureCompleted && !activeQuizPopup && !waitingForSocratic && (
                <div className="rounded-2xl bg-[#ECFDF5] border border-[#6EE7B7] p-4 space-y-3">
                  <p className="text-sm font-bold text-[#065F46]">
                    All sections covered. Ask any follow-up below or replay from the start.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      spokenStepKeyRef.current = null;
                      audioDoneMapRef.current = {};
                      spokenQuizIdsRef.current = {};
                      setActiveStepIndex(0);
                      setElapsedSeconds(0);
                      setTriggeredQuizIds({});
                      setRevealedDontKnowIds({});
                      setSocraticClearedSteps({});
                      setActiveQuizPopup(null);
                      setWaitingForNextSection(false);
                      setLectureCompleted(false);
                      setReplayNonce((n) => n + 1);
                    }}
                    className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-full bg-[#1B1D36] text-white text-xs font-bold"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Replay Lesson
                  </button>
                </div>
              )}

              <div ref={scrollAnchorRef} className="h-4" />
            </div>
          ) : (
            /* CANVAS MODE: Broad 1400px SVG whiteboard (with deliberate pan/zoom on narrow screens) */
            <div className="px-3 sm:px-8 pt-5 pb-16 space-y-10">
              <div className="lg:hidden flex items-center justify-between gap-2 text-xs text-[#475569] bg-white/90 border border-[#E7E1CF] rounded-full px-3 py-1.5 w-fit">
                <span>Pan diagram →</span>
                <div className="inline-flex items-center gap-1 pl-2 border-l border-[#E7E1CF]">
                  <button
                    type="button"
                    onClick={() => setZoomPercent((z) => Math.max(80, z - 15))}
                    aria-label="Zoom out"
                    className="w-7 h-7 rounded-full hover:bg-[#F5F0DF] flex items-center justify-center"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono-tabular w-9 text-center font-semibold">{zoomPercent}%</span>
                  <button
                    type="button"
                    onClick={() => setZoomPercent((z) => Math.min(180, z + 15))}
                    aria-label="Zoom in"
                    className="w-7 h-7 rounded-full hover:bg-[#F5F0DF] flex items-center justify-center"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div
                className="mx-auto min-w-[760px] md:min-w-0 space-y-10 transition-[width] duration-200"
                style={{ width: `${Math.max(100, zoomPercent)}%`, maxWidth: zoomPercent <= 100 ? '100%' : undefined }}
              >
                {visibleSteps.map(
                  ({
                    step,
                    idx,
                    isCurrent,
                    shownPrimitives,
                    totalPrimitives,
                    contentHeight,
                    checkpointQuiz,
                    showHandwrittenQuizOnBoard,
                  }) => {
                    const newestPrim = shownPrimitives[shownPrimitives.length - 1];
                    const isActivelyWriting =
                      !prefersReducedMotionNow() &&
                      isCurrent &&
                      isLivePlaying &&
                      !isWaitingForUser &&
                      !lectureCompleted &&
                      (revealedCount < totalPrimitives || activeWriteProgress < 0.99);
                    const penPos =
                      newestPrim && (isActivelyWriting || (!prefersReducedMotionNow() && isCurrent && isLivePlaying && isSpeaking && !isWaitingForUser))
                        ? getLivePenPosition(newestPrim, isActivelyWriting ? activeWriteProgress : 1)
                        : null;

                    return (
                      <article
                        key={`${step.id}_${idx}`}
                        ref={isCurrent ? currentStepArticleRef : undefined}
                        className="w-full space-y-6 scroll-mt-6"
                      >
                        {idx > 0 && <hr className="border-t border-dashed border-[#E6DFC9] my-2" />}

                        {step.isRemediation && (
                          <div
                            data-testid="remediation-step-header"
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-[#FEF9C3]/85 border border-[#FDE047] text-[#713F12] text-xs"
                          >
                            <span>
                              <strong>1 Step Below Foundation:</strong> Clarifying prerequisite before returning to{' '}
                              <em>{step.returnToStepTitle || 'Main Topic'}</em>
                            </span>
                            {isCurrent && resumeContext?.isRemediation && (
                              <button
                                type="button"
                                data-testid="return-main-topic-btn"
                                onClick={handleResumeAfterQuery}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#1B1D36] text-white text-xs font-bold"
                              >
                                <ArrowRight className="w-3.5 h-3.5" />
                                Return to Main Topic ({step.returnToStepTitle || 'Next'})
                              </button>
                            )}
                          </div>
                        )}

                        <div className="relative w-full">
                          <svg
                            ref={isCurrent ? svgRef : undefined}
                            data-testid={isCurrent ? 'whiteboard-svg' : `whiteboard-svg-step-${idx}`}
                            viewBox={`0 0 ${BOARD_WIDTH} ${contentHeight}`}
                            className="w-full h-auto block select-none"
                            preserveAspectRatio="xMidYMin meet"
                          >
                            <defs>
                              <marker id="ah-arrow" markerWidth="11" markerHeight="11" refX="8" refY="4" orient="auto">
                                <polygon points="0 0, 9 4, 0 8" fill="currentColor" />
                              </marker>
                            </defs>

                            {shownPrimitives.map((prim, pIdx) => {
                              const isNewest = isCurrent && pIdx === shownPrimitives.length - 1;
                              return (
                                <BoardPrimitiveRenderer
                                  key={`${prim.id}_${idx}`}
                                  prim={{ ...prim, isCurrentStep: isCurrent }}
                                  writeProgress={isNewest ? activeWriteProgress : 1}
                                  isSelected={selectedNote?.stepIdx === idx && selectedNote?.prim.id === prim.id}
                                  onSelect={(clickedPrim) => handleSelectBoardNote(idx, clickedPrim, contentHeight)}
                                />
                              );
                            })}

                            {penPos && (
                              <g transform={`translate(${penPos.x}, ${penPos.y})`} className="pen-scribble">
                                <path
                                  d="M 0 0 L 8 -22 L 24 -38 L 32 -30 L 16 -14 Z"
                                  fill="#FFFDF7"
                                  stroke="#161B2E"
                                  strokeWidth="2.4"
                                  strokeLinejoin="round"
                                />
                                <path d="M 0 0 L 4 -10 L 10 -4 Z" fill="#161B2E" />
                                <line x1="18" y1="-32" x2="26" y2="-24" stroke="#FACC15" strokeWidth="4" />
                              </g>
                            )}
                          </svg>

                          {selectedNote && selectedNote.stepIdx === idx && (
                            <div
                              data-testid="board-quick-ask-pill"
                              role="toolbar"
                              aria-label="Ask about selected whiteboard note"
                              onClick={(e) => e.stopPropagation()}
                              style={{
                                left: `${selectedNote.anchorXPercent}%`,
                                top: `${selectedNote.anchorYPercent}%`,
                              }}
                              className="absolute -translate-x-1/2 mt-1.5 z-20 inline-flex items-center gap-4 sm:gap-6 px-5 py-2.5 rounded-full bg-white border-[1.5px] border-[#1A1F36] shadow-[0_6px_16px_-4px_rgba(22,27,46,0.22)] whitespace-nowrap"
                            >
                              <span className="text-[11px] font-bold tracking-wider uppercase text-[#64748B] select-none">
                                ASK
                              </span>
                              <button
                                type="button"
                                disabled={isInterrupting}
                                onClick={() =>
                                  void submitInterruptQuestion(
                                    `Explain "${selectedNote.label}" in more detail visually on the board.`
                                  )
                                }
                                className="text-sm font-bold text-[#1A1F36] hover:text-[#2563EB] disabled:opacity-50"
                              >
                                Explain this
                              </button>
                              <button
                                type="button"
                                disabled={isInterrupting}
                                onClick={() =>
                                  void submitInterruptQuestion(
                                    `Explain "${selectedNote.label}" much simpler using an intuitive everyday analogy.`
                                  )
                                }
                                className="text-sm font-bold text-[#1A1F36] hover:text-[#2563EB] disabled:opacity-50"
                              >
                                Simpler
                              </button>
                              <button
                                type="button"
                                disabled={isInterrupting}
                                onClick={() =>
                                  void submitInterruptQuestion(
                                    `Show a concrete step-by-step worked example of "${selectedNote.label}" on the board.`
                                  )
                                }
                                className="text-sm font-bold text-[#1A1F36] hover:text-[#2563EB] disabled:opacity-50"
                              >
                                Example
                              </button>
                            </div>
                          )}
                        </div>

                        {showHandwrittenQuizOnBoard && checkpointQuiz && (
                          <div
                            data-testid="handwritten-board-quiz"
                            className="pl-2 sm:pl-6 max-w-xl space-y-2.5 font-pen text-[#111827]"
                          >
                            <p className="text-2xl sm:text-[32px] font-bold leading-snug">Quick check:</p>
                            <p className="text-2xl sm:text-[30px] leading-snug text-[#161B2E]">
                              {checkpointQuiz.question}
                            </p>
                            <div className="space-y-1.5 pt-1">
                              {checkpointQuiz.options.map((opt, oIdx) => {
                                const isSelected = checkpointQuiz.selectedIndex === oIdx;
                                const isCorrect = checkpointQuiz.correctIndex === oIdx;
                                const answered = checkpointQuiz.selectedIndex !== undefined;
                                return (
                                  <button
                                    key={oIdx}
                                    type="button"
                                    onClick={() => handleSelectQuizAnswer(checkpointQuiz.id, oIdx)}
                                    className={`group relative flex items-start gap-2.5 text-left w-full rounded-xl px-3 py-1 transition-colors text-xl sm:text-[27px] leading-snug ${
                                      answered && isCorrect
                                        ? 'bg-[#FEF08A]/65 text-[#0F172A] font-bold'
                                        : isSelected
                                          ? 'bg-[#DBEAFE]/70 text-[#1E3A8A] font-bold'
                                          : 'hover:bg-[#FEF9C3]/45 text-[#1E293B]'
                                    }`}
                                  >
                                    {isSelected && (
                                      <span
                                        aria-hidden="true"
                                        className="absolute -left-2 top-1 bottom-1 w-1.5 rounded-full bg-[#2563EB]"
                                      />
                                    )}
                                    <span className="font-bold shrink-0">{OPTION_LETTERS[oIdx]})</span>
                                    <span>{opt}</span>
                                    {answered && isCorrect && (
                                      <CheckCircle2 className="w-6 h-6 text-[#15803D] shrink-0 mt-1 ml-1" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  }
                )}

                {waitingForNextSection && !activeQuizPopup && !waitingForSocratic && (
                  <div className="pl-2 sm:pl-6 py-3 flex items-center gap-3 font-pen text-[#B45309]">
                    <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                    <p className="text-2xl font-bold">Owl Tutor is preparing the next whiteboard section…</p>
                  </div>
                )}

                {lectureCompleted && !activeQuizPopup && !waitingForSocratic && (
                  <div className="pl-2 sm:pl-6 py-4 flex flex-wrap items-center gap-4 font-pen">
                    <p className="text-2xl sm:text-3xl font-bold text-[#15803D]">
                      All sections covered! Ask any follow-up below or replay from the top.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        spokenStepKeyRef.current = null;
                        audioDoneMapRef.current = {};
                        spokenQuizIdsRef.current = {};
                        setActiveStepIndex(0);
                        setElapsedSeconds(0);
                        setTriggeredQuizIds({});
                        setRevealedDontKnowIds({});
                        setSocraticClearedSteps({});
                        setActiveQuizPopup(null);
                        setWaitingForNextSection(false);
                        setLectureCompleted(false);
                        setReplayNonce((n) => n + 1);
                      }}
                      className="font-sans inline-flex items-center gap-2 px-4 min-h-[44px] rounded-full bg-[#1B1D36] text-white text-xs font-bold hover:bg-[#25284A]"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Replay Lesson
                    </button>
                  </div>
                )}

                <div ref={scrollAnchorRef} className="h-4" />
              </div>
            </div>
          )}
        </main>
      ) : (
        <main className="flex-1 min-h-0 w-full py-5 px-3 sm:px-8 overflow-y-auto notebook-paper pb-safe">
          <div className="max-w-[1440px] mx-auto">
            <UserScratchpad
              title={`${lesson.title} — Student Notes`}
              annotations={scratchpadAnnotations}
              onChangeAnnotations={onUpdateScratchpad}
            />
          </div>
        </main>
      )}

      {/* CENTERED SCROLLABLE QUIZ POPUP (never clipped behind top bar or bottom dock) */}
      {boardSurfaceMode === 'ai' && activeQuizPopup && (
        <div className="fixed inset-0 z-50 bg-[#1B1D36]/30 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6">
          <div
            role="dialog"
            aria-modal="true"
            data-testid="live-quiz-popup"
            className="w-full max-w-[600px] max-h-[82dvh] overflow-y-auto rounded-[24px] bg-white border border-[#E8E2D2] shadow-[0_24px_60px_-14px_rgba(22,27,46,0.32)] p-4 sm:p-6 space-y-3.5 text-[#1A1F36]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="relative w-10 h-10 rounded-full overflow-hidden ring-2 ring-[#FACC15] shrink-0">
                  <img
                    src={QUIZ_POINTER_AVATAR}
                    alt="Owl Tutor quiz prompt"
                    className="w-full h-full object-cover object-top"
                  />
                </div>
                <div>
                  <span
                    data-testid="quiz-user-pointer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FACC15] text-[#1A1F36] text-[10px] font-extrabold"
                  >
                    Your turn
                  </span>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close quiz"
                onClick={() => setActiveQuizPopup(null)}
                className="w-9 h-9 rounded-full hover:bg-[#F5F0DF] flex items-center justify-center text-[#475569] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <h2 className="text-base sm:text-lg font-bold leading-snug text-[#1A1F36]">
              {activeQuizPopup.question}
            </h2>

            <fieldset className="space-y-2">
              <legend className="sr-only">Choose the best answer</legend>
              {activeQuizPopup.options.map((opt, idx) => {
                const answered =
                  activeQuizPopup.selectedIndex !== undefined || Boolean(revealedDontKnowIds[activeQuizPopup.id]);
                const isSelected = activeQuizPopup.selectedIndex === idx;
                const isCorrect = activeQuizPopup.correctIndex === idx;
                return (
                  <label
                    key={idx}
                    className={`flex items-center gap-3 w-full px-3.5 py-2.5 min-h-[48px] rounded-2xl cursor-pointer transition-all text-sm border ${
                      answered && isCorrect
                        ? 'bg-[#DCFCE7] border-[#4ADE80] font-semibold text-[#14532D]'
                        : answered && isSelected && !isCorrect
                          ? 'bg-[#FFE4E6] border-[#FB7185] text-[#881337]'
                          : isSelected
                            ? 'bg-[#EAE2C6] border-[#1B1D36]/40 font-semibold text-[#1A1F36]'
                            : 'bg-[#F4EFE0] hover:bg-[#ECE5CE] border-transparent text-[#1A1F36] font-medium'
                    }`}
                  >
                    <input
                      type="radio"
                      name={`live_mcq_${activeQuizPopup.id}`}
                      value={idx}
                      checked={isSelected}
                      onChange={() => handleSelectQuizAnswer(activeQuizPopup.id, idx)}
                      className="sr-only"
                    />
                    <span
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                        answered && isCorrect
                          ? 'bg-[#16A34A] text-white'
                          : answered && isSelected && !isCorrect
                            ? 'bg-[#E11D48] text-white'
                            : 'bg-white text-[#1A1F36]'
                      }`}
                    >
                      {OPTION_LETTERS[idx] || idx + 1}
                    </span>
                    <span className="flex-1 leading-snug">{opt}</span>
                    {answered && isCorrect && <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />}
                    {answered && isSelected && !isCorrect && <XCircle className="w-4 h-4 text-[#E11D48] shrink-0" />}
                  </label>
                );
              })}
            </fieldset>

            {activeQuizPopup.selectedIndex !== undefined || revealedDontKnowIds[activeQuizPopup.id] ? (
              <div className="space-y-3 pt-1">
                <div className="rounded-2xl px-4 py-2.5 bg-[#FAF7EB] border border-[#EAE4D2] text-xs text-[#334155] leading-relaxed space-y-1">
                  {activeQuizPopup.selectedIndex !== undefined &&
                    activeQuizPopup.selectedIndex !== activeQuizPopup.correctIndex && (
                      <p className="text-[#B45309] font-semibold">
                        Drawing a simpler 1-step-below visual breakdown on your whiteboard…
                      </p>
                    )}
                  <p>
                    <strong className="text-[#15803D]">Explanation:</strong> {activeQuizPopup.explanation}
                  </p>
                  <p className="text-[#64748B]">
                    <strong>Watch out:</strong> {activeQuizPopup.trapNote}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {activeQuizPopup.selectedIndex !== activeQuizPopup.correctIndex && (
                    <button
                      type="button"
                      data-testid="remediate-step-below-btn"
                      disabled={isRemediatingQuiz}
                      onClick={() => void handleRemediateWrongQuiz(activeQuizPopup, activeQuizPopup.selectedIndex)}
                      className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-full bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-bold disabled:opacity-60"
                    >
                      {isRemediatingQuiz ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRight className="w-3.5 h-3.5" />}
                      {isRemediatingQuiz ? 'Drawing Step Below…' : 'Explain 1 Step Below'}
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="quiz-resume-button"
                    onClick={handleResumeFromQuizPopup}
                    className="inline-flex items-center gap-2 px-5 min-h-[44px] rounded-full bg-[#1B1D36] hover:bg-[#25284A] text-white text-xs font-bold"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Continue Lesson
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-3 pt-0.5">
                <button
                  type="button"
                  disabled={isRemediatingQuiz}
                  onClick={() => {
                    setRevealedDontKnowIds((prev) => ({ ...prev, [activeQuizPopup.id]: true }));
                    void handleRemediateWrongQuiz(activeQuizPopup, undefined);
                  }}
                  className="text-xs font-semibold text-[#475569] hover:text-[#1A1F36] min-h-[40px] px-2 disabled:opacity-50"
                >
                  {isRemediatingQuiz ? 'Explaining 1 step below…' : "I don't know"}
                </button>
                <button
                  type="button"
                  data-testid="quiz-resume-button"
                  onClick={handleResumeFromQuizPopup}
                  className="text-xs font-semibold text-[#64748B] hover:text-[#1A1F36] min-h-[40px] px-2"
                >
                  Skip
                </button>
              </div>
            )}

            <form
              onSubmit={handleInterruptSubmit}
              className="flex items-center gap-2 rounded-full border border-[#E8E2D2] bg-[#FFFDF9] p-1.5 pr-2"
            >
              <button
                type="button"
                onClick={toggleVoiceMic}
                aria-label={isListening ? 'Stop voice input' : 'Speak question'}
                className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                  isListening ? 'bg-[#E11D48] text-white animate-pulse' : 'bg-[#D90429] hover:bg-[#EF233C] text-white'
                }`}
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
              <input
                type="text"
                value={interruptInput}
                onChange={(e) => setInterruptInput(e.target.value)}
                placeholder="Ask about this question"
                className="flex-1 min-w-0 bg-transparent px-2 text-sm text-[#1A1F36] placeholder:text-[#94A3B8] focus:outline-none"
              />
              {interruptInput.trim() && (
                <button
                  type="submit"
                  disabled={isInterrupting}
                  aria-label="Send message"
                  className="w-9 h-9 rounded-full bg-[#1B1D36] text-white flex items-center justify-center shrink-0"
                >
                  {isInterrupting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                </button>
              )}
            </form>
          </div>
        </div>
      )}

      {/* UNIFIED NON-OVERLAPPING BOTTOM DOCK (reserves space for controls & mobile keyboard) */}
      {boardSurfaceMode === 'ai' && (
        <footer className="shrink-0 z-30 border-t border-[#E7E1CF] bg-[#FFFDF7]/98 backdrop-blur-md px-3 sm:px-5 py-2.5 pb-safe">
          <div className="max-w-[1440px] mx-auto flex flex-col md:flex-row md:items-center gap-2.5 md:gap-4">
            {/* Row 1 (mobile) / Left+Right split (desktop) */}
            <div className="flex items-center gap-2.5 md:contents">
              {/* Owl Tutor Avatar */}
              <button
                type="button"
                data-testid="whiteboard-tutor-avatar"
                onClick={() => inputRef.current?.focus()}
                aria-label="Ask Owl Tutor a question"
                className={`relative w-11 h-11 md:w-14 md:h-14 rounded-full overflow-hidden bg-[#FFFDF7] shadow-sm shrink-0 transition-all md:order-1 ${
                  waitingForSocratic
                    ? 'ring-4 ring-[#FACC15]'
                    : isSpeaking || (isLivePlaying && activeWriteProgress < 0.99)
                      ? 'ring-3 ring-[#22C55E]'
                      : 'ring-2 ring-[#E7E1CF]'
                }`}
              >
                <img
                  src={waitingForSocratic ? QUIZ_POINTER_AVATAR : WHITEBOARD_TUTOR_AVATAR}
                  alt="Owl Tutor"
                  className="w-full h-full object-cover object-top"
                />
              </button>

              {/* Mobile Caption (desktop caption renders inside center column below) */}
              <div className="flex-1 min-w-0 md:hidden">
                {waitingForSocratic && currentStep?.socraticPrompt ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSocraticClearedSteps((prev) => ({ ...prev, [currentStep.id]: true }));
                      setWaitingForSocratic(false);
                    }}
                    className="text-left text-xs font-bold text-[#1A1F36] line-clamp-2 underline underline-offset-2"
                  >
                    {currentStep.socraticPrompt} · Tap to continue
                  </button>
                ) : (
                  <p className="text-xs leading-snug text-[#475569] line-clamp-2">
                    <strong className="font-bold text-[#1A1F36]">{captionParts.lead}</strong>
                    {captionParts.rest ? ` ${captionParts.rest}` : ''}
                  </p>
                )}
              </div>

              {/* Playback Controls: Prev / Play-Pause / Next / Speed / Raise Hand */}
              <div className="flex items-center gap-1.5 shrink-0 md:order-3">
                <div className="inline-flex items-center gap-0.5 p-1 rounded-full bg-white border border-[#E7E1CF] shadow-2xs text-[#1A1F36]">
                  <button
                    type="button"
                    onClick={() => {
                      setWaitingForSocratic(false);
                      setActiveQuizPopup(null);
                      setLectureCompleted(false);
                      setActiveStepIndex((i) => Math.max(0, i - 1));
                    }}
                    disabled={activeStepIndex === 0}
                    aria-label="Previous step"
                    className="w-9 h-9 md:w-10 md:h-10 rounded-full hover:bg-[#F5F0DF] disabled:opacity-30 flex items-center justify-center"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    data-testid="toggle-live-play"
                    onClick={() => {
                      setIsLivePlaying((prev) => {
                        const next = !prev;
                        if (!next) stopAllAudio();
                        return next;
                      });
                    }}
                    aria-label={isLivePlaying ? 'Pause live lecture' : 'Resume live lecture'}
                    title={isLivePlaying ? 'Pause live lecture' : 'Resume live lecture'}
                    className="w-10 h-10 rounded-full bg-[#1B1D36] text-white hover:bg-[#2A2E52] flex items-center justify-center"
                  >
                    {isLivePlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWaitingForSocratic(false);
                      setActiveQuizPopup(null);
                      setLectureCompleted(false);
                      setActiveStepIndex((i) => Math.min(lesson.steps.length - 1, i + 1));
                    }}
                    disabled={activeStepIndex >= lesson.steps.length - 1}
                    aria-label="Next step"
                    className="w-9 h-9 md:w-10 md:h-10 rounded-full hover:bg-[#F5F0DF] disabled:opacity-30 flex items-center justify-center"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={cycleSpeed}
                  aria-label="Change narration speed"
                  className="hidden md:inline-flex items-center justify-center h-10 px-3 rounded-full bg-white border border-[#E7E1CF] hover:bg-[#F5F0DF] text-xs font-mono-tabular font-bold text-[#1A1F36]"
                >
                  {playbackRate}x
                </button>

                <button
                  type="button"
                  onClick={() => {
                    stopAllAudio();
                    inputRef.current?.focus();
                  }}
                  aria-label="Raise hand to ask a question"
                  title="Raise hand & ask"
                  className="hidden sm:flex w-10 h-10 rounded-full bg-white border border-[#E7E1CF] hover:bg-[#FEF9C3] items-center justify-center text-[#1A1F36]"
                >
                  <Hand className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Row 2 (mobile: full-width unobstructed) / Center column (desktop) */}
            <div className="flex-1 min-w-0 space-y-1.5 md:order-2">
              <div className="hidden md:block">
                {waitingForSocratic && currentStep?.socraticPrompt ? (
                  <div data-testid="socratic-wait-card" className="flex items-center gap-3">
                    <p className="text-xs font-bold text-[#1A1F36] flex-1 min-w-0">{currentStep.socraticPrompt}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setSocraticClearedSteps((prev) => ({ ...prev, [currentStep.id]: true }));
                        setWaitingForSocratic(false);
                      }}
                      className="px-3.5 py-1 rounded-full bg-[#1B1D36] text-white text-xs font-bold shrink-0"
                    >
                      Continue →
                    </button>
                  </div>
                ) : (
                  <p className="text-xs leading-snug text-[#475569] line-clamp-1">
                    <strong className="font-bold text-[#1A1F36]">{captionParts.lead}</strong>
                    {captionParts.rest ? ` ${captionParts.rest}` : ''}
                  </p>
                )}
              </div>

              <form
                onSubmit={handleInterruptSubmit}
                className="flex items-center gap-2 rounded-full border border-[#DDD5BC] bg-white p-1 pr-1.5 shadow-2xs"
              >
                <button
                  type="button"
                  onClick={toggleVoiceMic}
                  aria-label={isListening ? 'Stop voice input' : 'Speak question'}
                  className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                    isListening ? 'bg-[#E11D48] text-white animate-pulse' : 'bg-[#D90429] hover:bg-[#EF233C] text-white'
                  }`}
                >
                  {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                <input
                  ref={inputRef}
                  type="text"
                  value={interruptInput}
                  onChange={(e) => setInterruptInput(e.target.value)}
                  aria-label="Ask Owl Tutor a question"
                  placeholder={isInterrupting ? 'Owl Tutor is writing your answer…' : 'Ask Owl Tutor anything…'}
                  className="flex-1 min-w-0 bg-transparent px-2 text-sm text-[#1A1F36] placeholder:text-[#64748B] focus:outline-none min-h-[36px]"
                />
                <button
                  type="submit"
                  disabled={!interruptInput.trim() || isInterrupting}
                  aria-label="Ask Owl Tutor"
                  className="w-9 h-9 rounded-full bg-[#1B1D36] text-white flex items-center justify-center shrink-0 disabled:opacity-30"
                >
                  {isInterrupting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                </button>
              </form>
            </div>
          </div>
        </footer>
      )}
    </section>
  );
}

