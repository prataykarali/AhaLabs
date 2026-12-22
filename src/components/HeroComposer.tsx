import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Compass,
  Cpu,
  FileText,
  Layers,
  Paperclip,
  Pencil,
  PenTool,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import type { ByokKeys, LectureDepth, LessonMode, WhiteboardLesson } from '../shared/types';
import { uploadAndExtractFile } from '../lib/apiClient';
import { classifyLectureSize } from '../utils/whiteboardMath';
import { AppleScrollyCanvas, type ScrollyBeatChapter } from './AppleScrollyCanvas';
import { ScrollReveal } from './ScrollReveal';

interface HeroComposerProps {
  mode: LessonMode;
  onModeChange: (mode: LessonMode) => void;
  byok: ByokKeys;
  onStartLesson: (payload: {
    mode: LessonMode;
    lectureDepth: LectureDepth;
    autoLaunch?: boolean;
    prompt: string;
    language: string;
    sourceUrl?: string;
    attachmentName?: string;
    attachmentText?: string;
    attachmentImageDataUrl?: string;
  }) => void;
  onOpenSampleLesson: (index?: number) => void;
  onNavigateTab: (tab: 'college' | 'roadmaps' | 'vscode') => void;
  recentBoards?: WhiteboardLesson[];
  onOpenRecentBoard?: (lesson: WhiteboardLesson) => void;
  isGenerating: boolean;
  errorMsg: string | null;
}

const LANGUAGES = ['English', 'Español', 'Français', 'Deutsch', 'हिन्दी', '日本語', '简体中文'];

const HOME_CHAPTERS: ScrollyBeatChapter[] = [
  { id: 'hero', label: '01 · Studio', targetPercent: 0 },
  { id: 'pedagogy', label: '02 · Classroom', targetPercent: 0.34 },
  { id: 'modes', label: '03 · Modes & Guard', targetPercent: 0.67 },
  { id: 'studios', label: '04 · Workspaces', targetPercent: 0.96 },
];

const SAMPLE_IDEAS = [
  { subject: 'Vision AI', prompt: 'Explain how Convolutional Neural Networks turn raw RGB pixels into bounding boxes' },
  { subject: 'Systems', prompt: 'Walk through CAP Theorem and Raft Leader Election with failure partitions' },
  { subject: 'Calculus', prompt: 'Show why the derivative of sin(x) is cos(x) using unit circle geometry' },
  { subject: 'Biology', prompt: 'Trace how ATP synthase powers cellular respiration across the inner membrane' },
  { subject: 'Algorithms', prompt: 'Compare Dijkstra shortest path vs Bellman-Ford on negative-weight graphs' },
];

const ESSENCE_ORBS = [
  {
    id: 'topic',
    title: 'First-Principles',
    subtitle: 'Visual Canvas',
    detail: '1400×840 diagrams, physics objects, and plots drawn live left to right.',
    image: '/src/assets/images/hero_pixar_tutor_1797347788854.jpg',
    tint: 'from-amber-500/35 via-amber-900/20 to-[#221d3b]/80',
    ringColor: 'border-[var(--accent-gold)]/80',
    modeTarget: 'topic' as LessonMode,
    navTarget: null,
  },
  {
    id: 'exam',
    title: 'Exam Prep',
    subtitle: 'Live MCQ Guard',
    detail: 'High-yield rapid cramming with trap alerts and timed A/B/C/D radio pauses.',
    image: '/src/assets/images/cram_pixar_backpack_1797347789109.jpg',
    tint: 'from-sky-500/35 via-sky-900/20 to-[#221d3b]/80',
    ringColor: 'border-[var(--accent-cobalt)]/80',
    modeTarget: 'exam' as LessonMode,
    navTarget: null,
  },
  {
    id: 'homework',
    title: 'Homework Coach',
    subtitle: 'Socratic Steps',
    detail: 'Guides your reasoning step by step without spoiling the final derivation.',
    image: '/src/assets/images/pixar_whiteboard_classroom_1797423983689.jpg',
    tint: 'from-emerald-500/35 via-emerald-900/20 to-[#221d3b]/80',
    ringColor: 'border-[var(--accent-emerald)]/80',
    modeTarget: 'homework' as LessonMode,
    navTarget: null,
  },
  {
    id: 'roadmaps',
    title: 'Course × Project',
    subtitle: 'Owlet Roadmaps',
    detail: 'Side projects or multi-course roadmaps with study guides and VS Code MCP.',
    image: '/src/assets/images/pixar_roadmaps_treehouse_1797423984322.jpg',
    tint: 'from-rose-400/35 via-purple-900/20 to-[#221d3b]/80',
    ringColor: 'border-[var(--accent-coral)]/80',
    modeTarget: null,
    navTarget: 'roadmaps' as const,
  },
];

export function HeroComposer({
  mode,
  onModeChange,
  byok,
  onStartLesson,
  onOpenSampleLesson,
  onNavigateTab,
  recentBoards = [],
  onOpenRecentBoard,
  isGenerating,
  errorMsg,
}: HeroComposerProps) {
  const [prompt, setPrompt] = useState('');
  const [language, setLanguage] = useState('English');
  const [lectureDepth, setLectureDepth] = useState<LectureDepth>('auto');
  const [autoLaunch, setAutoLaunch] = useState(false);
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const [attachment, setAttachment] = useState<{
    name: string;
    text?: string;
    imageDataUrl?: string;
    ocrEngine?: string;
  } | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);

  const liveSizePreview = classifyLectureSize({
    prompt,
    manualDepth: lectureDepth,
    hasAttachment: Boolean(attachment),
  });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadBusy(true);
    setUploadError(null);
    try {
      const extracted = await uploadAndExtractFile(file, byok);
      setAttachment({
        name: extracted.fileName,
        text: extracted.extractedText,
        imageDataUrl: extracted.imageDataUrl,
        ocrEngine: extracted.ocrEngine,
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'File upload blocked or unreadable.');
    } finally {
      setUploadBusy(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if ((!prompt.trim() && !attachment) || isGenerating) return;
    onStartLesson({
      mode,
      lectureDepth,
      autoLaunch,
      prompt: prompt.trim(),
      language,
      attachmentName: attachment?.name,
      attachmentText: attachment?.text,
      attachmentImageDataUrl: attachment?.imageDataUrl,
    });
  };

  const canStart = Boolean(prompt.trim() || attachment);

  return (
    <AppleScrollyCanvas frameSet="home" chapters={HOME_CHAPTERS}>
      {/* BEAT 1: Open-Air Pixar Tutor Scene — Unboxed Headline Top, Clear Tutor Center, Sleek Sheer Dock Bottom */}
      <section className="min-h-[calc(100dvh-4.25rem)] flex flex-col justify-between max-w-6xl mx-auto px-4 md:px-8 pt-4 sm:pt-6 pb-10 sm:pb-6">
        <div className="text-center space-y-3 max-w-3xl mx-auto hero-open-text">
          <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--accent-cobalt)]">
            Owlet Studio · See a diagram → answer a quiz → plan the next step
          </p>
          <h1 className="font-display font-bold tracking-tight text-balance text-3xl sm:text-5xl md:text-[3.4rem] leading-[1.06] text-[var(--text-ink)]">
            AI whiteboard tutor,{' '}
            <span className="italic font-normal highlighter-mark">drawn live</span>
          </h1>
          <p className="text-sm sm:text-base text-[var(--text-ink)] opacity-90 max-w-2xl mx-auto leading-relaxed font-medium">
            Watch ideas unfold step by step, check your understanding with quizzes, and turn any syllabus or project goal into a plan.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              data-testid="open-sample-board"
              onClick={() => onOpenSampleLesson(0)}
              className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-xl bg-[var(--accent-gold)] text-[#1a1612] text-sm font-bold hover:brightness-105 transition-all shadow-md"
            >
              <Play className="w-4 h-4 shrink-0" />
              Try Sample Whiteboard
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('roadmaps')}
              className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl space-pill-btn text-xs sm:text-sm font-semibold"
            >
              <Compass className="w-4 h-4 text-[var(--accent-amber)] shrink-0" />
              Roadmaps
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('college')}
              className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl space-pill-btn text-xs sm:text-sm font-semibold"
            >
              <BookOpen className="w-4 h-4 text-[var(--accent-cobalt)] shrink-0" />
              College
            </button>
          </div>
        </div>

        {/* Open Center Breathing Zone so the Owl Tutor backdrop stays clearly visible on larger screens */}
        <div className="min-h-[4dvh] sm:min-h-[12dvh] pointer-events-none" aria-hidden="true" />

        {/* Clean, Minimal Sheer Composer Dock */}
        <div className="sheer-dock rounded-3xl p-4 sm:p-5 max-w-3xl mx-auto w-full space-y-3">
          <form onSubmit={handleSubmit} className="space-y-3">
            {/* Three Clean Mode Options Directly Above Prompt */}
            <div
              role="radiogroup"
              aria-label="Teaching mode"
              data-testid="home-mode-options"
              className="grid grid-cols-3 gap-2 sm:gap-3"
            >
              {(
                [
                  { id: 'topic', label: 'Topic', Icon: BookOpen },
                  { id: 'exam', label: 'Exam Prep', Icon: Zap },
                  { id: 'homework', label: 'Homework', Icon: Pencil },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = mode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`mode-option-${id}`}
                    onClick={() => onModeChange(id)}
                    className={`flex items-center justify-center gap-1.5 sm:gap-2 min-h-[44px] px-1.5 sm:px-3 rounded-2xl text-[11px] sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#FEF9C3] text-[#1A1F36] border-2 border-[#1A1F36] shadow-[0_3px_0_#1A1F36] -translate-y-[1px]'
                        : 'bg-[#FFFDF7]/95 text-[#1E293B] border border-[#E5DEC9] hover:bg-[#FFFBEB] hover:border-[#CBD5E1]'
                    }`}
                  >
                    <Icon className="hidden sm:block w-4 h-4 shrink-0 text-[#1A1F36]" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <textarea
              ref={promptInputRef}
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canStart && !isGenerating) {
                  e.preventDefault();
                  handleSubmit(e);
                }
              }}
              placeholder={
                mode === 'exam'
                  ? 'Paste an exam topic, syllabus section, or practice question…'
                  : mode === 'homework'
                    ? 'Paste a homework problem to work through step by step…'
                    : 'What concept or topic should Owl Tutor draw on the whiteboard?'
              }
              aria-label="Lesson topic or question"
              data-testid="whiteboard-prompt-input"
              className="w-full px-4 py-3 rounded-2xl space-input text-sm md:text-base focus:outline-none focus:ring-2 focus:ring-[var(--accent-gold)] resize-none"
            />

            {/* Mobile toggle for lesson options so first screen stays calm */}
            <div className="sm:hidden">
              <button
                type="button"
                aria-expanded={showMobileOptions}
                onClick={() => setShowMobileOptions((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-ink)] min-h-[36px]"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                {showMobileOptions ? 'Hide lesson options' : `Lesson options (${liveSizePreview.depthBadge})`}
              </button>
            </div>

            {/* Lecture Length, Auto-Start, and Language Controls (always open on sm+, collapsible on mobile) */}
            <div
              data-testid="home-prep-size-options"
              className={`${showMobileOptions ? 'block' : 'hidden sm:block'} rounded-2xl bg-[var(--bg-input)] border border-[var(--border-subtle)] px-3.5 py-2.5 space-y-2 text-xs`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-ink)]">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--accent-gold)] shrink-0" />
                  <span>Scale depth by concept size (10–40 min)</span>
                </span>
                <span
                  data-testid="home-live-size-badge"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF9C3] text-[#1A1F36] border border-[#FDE047] text-[11px] font-bold"
                >
                  <Clock className="w-3 h-3" />
                  {liveSizePreview.depthBadge}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Lecture length preference">
                  {(
                    [
                      { id: 'auto', label: 'Auto' },
                      { id: 'quick', label: 'Small (10–15m)' },
                      { id: 'standard', label: 'Core (16–25m)' },
                      { id: 'deep', label: 'Big (30–40m)' },
                    ] as const
                  ).map((opt) => {
                    const active = lectureDepth === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`depth-option-${opt.id}`}
                        onClick={() => setLectureDepth(opt.id)}
                        className={`px-2.5 min-h-[34px] rounded-lg font-semibold transition-all cursor-pointer ${
                          active
                            ? 'bg-[#1A1F36] text-[#FACC15] shadow-2xs'
                            : 'space-pill-btn text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="toggle-autolaunch-btn"
                    onClick={() => setAutoLaunch((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-2.5 min-h-[34px] rounded-lg font-semibold transition-all cursor-pointer ${
                      autoLaunch
                        ? 'bg-[#DCFCE7] text-[#166534] border border-[#86EFAC]'
                        : 'space-pill-btn text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    <Play className="w-3 h-3" />
                    {autoLaunch ? 'Auto-Start Live' : 'Show Size Card First'}
                  </button>

                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    aria-label="Lecture language"
                    className="space-input rounded-lg px-2.5 min-h-[34px] text-xs focus:outline-none cursor-pointer"
                  >
                    {LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {attachment && (
              <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl space-input text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-[var(--accent-emerald)] shrink-0" />
                  <span className="font-semibold truncate">{attachment.name}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setAttachment(null)}
                  aria-label="Remove uploaded file"
                  className="p-1 text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {(uploadError || errorMsg) && (
              <div
                role="alert"
                className="rounded-xl px-3.5 py-2 text-xs flex items-center gap-2"
                style={{
                  backgroundColor: 'var(--alert-rose-bg)',
                  border: '1px solid var(--alert-rose-border)',
                  color: 'var(--alert-rose-text)',
                }}
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>{uploadError || errorMsg}</span>
              </div>
            )}

            {/* Clean Single Action Bar: Attach · Start Lecture */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp,.pdf,.txt,.md,.csv,.json,.ts,.tsx,.py,.ics"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadBusy}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl space-pill-btn text-xs font-semibold transition-all whitespace-nowrap shrink-0"
                >
                  <Paperclip className="w-3.5 h-3.5 text-[var(--accent-cobalt)]" />
                  {uploadBusy ? 'Reading…' : 'Attach file'}
                </button>
              </div>

              <button
                type="submit"
                disabled={!canStart || isGenerating}
                data-testid="start-whiteboard-btn"
                data-cursor-label="Go"
                className="px-5 min-h-[44px] rounded-xl bg-[var(--accent-gold)] text-[#1a1612] text-sm font-bold disabled:opacity-45 hover:brightness-105 transition-all whitespace-nowrap shrink-0 shadow-md"
              >
                {isGenerating ? 'Preparing…' : 'Start Lecture'}
              </button>
            </div>
            <p className="text-[11px] sm:text-xs text-[var(--text-muted)] leading-snug pt-0.5 text-center sm:text-left">
              No account needed for the sample whiteboard, sample roadmaps, or syllabus tools. Sign in with Google or add an API key for custom AI generation.
            </p>
          </form>
        </div>
      </section>

      {/* BEAT 2: Open-Air Top Headline + Open Pixar Classroom Middle + Sleek Bottom Trio Strip */}
      <section
        id="beat-classroom"
        className="min-h-[108dvh] flex flex-col justify-between max-w-7xl mx-auto px-4 md:px-10 pt-20 pb-12"
      >
        <ScrollReveal>
          <div className="text-center max-w-3xl mx-auto space-y-2.5 hero-open-text">
            <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--accent-amber)]">
              01 · Full-Canvas Pedagogy &amp; Separate Scratchpad
            </p>
            <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-balance leading-tight">
              See the explanation take shape{' '}
              <span className="italic font-normal text-[var(--accent-cobalt)]">step by step</span>
            </h2>
            <p className="text-sm sm:text-base text-[var(--text-ink)] opacity-90 max-w-2xl mx-auto font-medium">
              Sketches crisp equations, geometry diagrams, physics objects, and plots across the full board while streaming echo-free neural voice.
            </p>
          </div>
        </ScrollReveal>

        <div className="min-h-[22dvh] pointer-events-none" aria-hidden="true" />

        <ScrollReveal delayMs={60}>
          <div className="sheer-dock rounded-3xl p-5 sm:p-6 max-w-5xl mx-auto w-full space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs sm:text-sm">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[var(--accent-emerald)] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-[var(--text-ink)]">Stopwatch &amp; Long Warnings</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    30–40m deep lectures stream progressive sections so playback never cuts off at 5 minutes.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[var(--accent-cobalt)] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-[var(--text-ink)]">Read-Only Board + Scratchpad</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    Your notes live on a dedicated overlay; ask any question and resume cleanly.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[var(--accent-coral)] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-[var(--text-ink)]">Live Radio-Button MCQs</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    A/B/C/D checkpoints pop on-board, pause the stopwatch, and resume automatically.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onOpenSampleLesson(0)}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[var(--accent-gold)] text-[#2c2119] text-xs font-bold hover:brightness-105 shadow-sm"
              >
                <Play className="w-3.5 h-3.5" />
                Watch 14m Sample Board
              </button>
              <button
                type="button"
                onClick={() => onOpenSampleLesson(1)}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl space-pill-btn text-xs font-semibold"
              >
                <Clock className="w-3.5 h-3.5 text-[var(--accent-cobalt)]" />
                Inspect 42m Deep Lecture
              </button>
            </div>
          </div>
        </ScrollReveal>
      </section>

      {/* BEAT 3: Floating Circular Pixar Orbs Directly Over Animated Background + Slim Sheer Pillar Strip */}
      <section
        id="explore-essence"
        className="min-h-[108dvh] flex flex-col justify-between max-w-6xl mx-auto px-4 md:px-10 pt-20 pb-12"
      >
        <ScrollReveal>
          <div className="text-center max-w-2xl mx-auto space-y-2 hero-open-text">
            <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--accent-cobalt)]">
              02 · Explore by Mode &amp; Parallel Architecture
            </p>
            <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-tight">
              How Owlet Studio <span className="italic font-normal text-[var(--accent-amber)]">Works Live</span>
            </h2>
            <p className="text-sm text-[var(--text-ink)] opacity-90 font-medium">
              Select a circular teaching lens directly over the canvas or run roadmaps in parallel while your tutor teaches.
            </p>
          </div>
        </ScrollReveal>

        <ScrollReveal delayMs={50}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-5 py-6">
            {ESSENCE_ORBS.map((orb) => (
              <button
                key={orb.id}
                type="button"
                data-cursor="orb"
                data-cursor-label={orb.navTarget ? 'Open' : 'Select'}
                onClick={() => {
                  if (orb.navTarget) {
                    onNavigateTab(orb.navTarget);
                  } else if (orb.modeTarget) {
                    onModeChange(orb.modeTarget);
                    promptInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    promptInputRef.current?.focus();
                  }
                }}
                className="group flex flex-col items-center text-center space-y-2.5 p-2 rounded-2xl transition-transform duration-300 hover:-translate-y-1.5"
              >
                <div
                  className={`relative w-32 h-32 sm:w-36 sm:h-36 rounded-full overflow-hidden border-2 ${orb.ringColor} shadow-xl transition-transform duration-500 group-hover:scale-105`}
                >
                  <img
                    src={orb.image}
                    alt={`${orb.title} — ${orb.subtitle}`}
                    className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
                  />
                  <div className={`absolute inset-0 bg-gradient-to-b ${orb.tint}`} />
                  <div
                    className="absolute inset-0 flex flex-col items-center justify-center p-2.5 text-white"
                    style={{
                      background:
                        'radial-gradient(circle at center, rgba(24, 18, 46, 0.56) 0%, rgba(24, 18, 46, 0.28) 72%, rgba(24, 18, 46, 0.08) 100%)',
                    }}
                  >
                    <span className="font-display text-sm sm:text-base font-bold leading-tight drop-shadow-[0_2px_6px_rgba(0,0,0,0.65)]">
                      {orb.title}
                    </span>
                    <span className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-amber-200 mt-1 drop-shadow-[0_1px_4px_rgba(0,0,0,0.7)]">
                      {orb.subtitle}
                    </span>
                  </div>
                </div>
                <p className="text-xs font-medium text-[var(--text-ink)] hero-open-text leading-snug max-w-[14rem]">
                  {orb.detail}
                </p>
              </button>
            ))}
          </div>
        </ScrollReveal>

        <ScrollReveal delayMs={90}>
          <div className="sheer-dock rounded-3xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                icon: Sparkles,
                title: 'Try a sample lesson',
                body: 'Open the computer vision board without signing in.',
                color: 'text-[var(--accent-amber)]',
              },
              {
                icon: PenTool,
                title: 'Separate Scratchpad',
                body: 'Switch between Tutor, Scratchpad & split view.',
                color: 'text-[var(--accent-cobalt)]',
              },
              {
                icon: Cpu,
                title: 'Parallel NVIDIA Lanes',
                body: 'Build Course × Project tracks without pausing.',
                color: 'text-[var(--accent-emerald)]',
              },
              {
                icon: ShieldCheck,
                title: 'Goldfish Guard',
                body: 'Checks PDFs, photos & links against unsafe payloads.',
                color: 'text-[var(--accent-coral)]',
              },
            ].map((pillar) => {
              const Icon = pillar.icon;
              return (
                <div key={pillar.title} className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-xl space-pill-btn flex items-center justify-center shrink-0">
                    <Icon className={`w-4 h-4 ${pillar.color}`} />
                  </div>
                  <div className="space-y-0.5">
                    <h3 className="font-semibold text-xs text-[var(--text-ink)]">{pillar.title}</h3>
                    <p className="text-[11px] text-[var(--text-muted)] leading-snug">{pillar.body}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </ScrollReveal>
      </section>

      {/* BEAT 4: Open-Air Section Heading + Curated Studios + Recent Saved Whiteboards */}
      <section className="min-h-[92dvh] flex flex-col justify-center max-w-7xl mx-auto px-4 md:px-8 py-14 space-y-7">
        <ScrollReveal>
          <div className="flex flex-wrap items-end justify-between gap-4 hero-open-text">
            <div className="space-y-1">
              <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--accent-cobalt)]">
                03 · Curated Studios &amp; Final Launch
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">
                Two Parallel Workspaces. One Calm Flow.
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-[var(--text-ink)] opacity-90 max-w-md font-medium">
              Jump straight into a focused syllabus study board or open the Owlet Roadmaps Course × Project workspace.
            </p>
          </div>
        </ScrollReveal>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
          <ScrollReveal delayMs={0}>
            <article className="pixar-card rounded-3xl overflow-hidden flex flex-col h-full group">
              <div className="aspect-[16/10] overflow-hidden relative">
                <img
                  src="/src/assets/images/pixar_college_library_1797423982070.jpg"
                  alt="Cozy college study corner with books and hourglass timer"
                  className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                />
              </div>
              <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                <div className="space-y-2">
                  <span className="font-mono-tabular text-[11px] font-semibold text-[var(--accent-cobalt)] uppercase tracking-wider">
                    Owlet College · OCR · ICS
                  </span>
                  <h3 className="font-display text-2xl font-bold text-balance">
                    Study from your own syllabus
                  </h3>
                  <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                    Connect Moodle, public links, .ics calendars, or upload scanned notes to list deadlines and launch a focused study board.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('college')}
                  className="inline-flex items-center gap-2 self-start px-4 min-h-[44px] rounded-xl space-pill-btn text-xs font-semibold"
                >
                  Open Owlet College
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </article>
          </ScrollReveal>

          <ScrollReveal delayMs={80}>
            <article className="pixar-card rounded-3xl overflow-hidden flex flex-col h-full group">
              <div className="aspect-[16/10] overflow-hidden relative">
                <img
                  src="/src/assets/images/pixar_roadmaps_treehouse_1797423984322.jpg"
                  alt="Cozy sunlit treehouse workshop with building blocks and laptop"
                  className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                />
              </div>
              <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                <div className="space-y-2">
                  <span className="font-mono-tabular text-[11px] font-semibold text-[var(--accent-amber)] uppercase tracking-wider">
                    Owlet Roadmaps · VS Code
                  </span>
                  <h3 className="font-display text-2xl font-bold text-balance">
                    Course × Project Roadmaps
                  </h3>
                  <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                    Pick a focused side project or a multi-course track with study guides, starter files, and optional VS Code MCP setup.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('roadmaps')}
                  className="inline-flex items-center gap-2 self-start px-4 min-h-[44px] rounded-xl bg-[var(--accent-gold)] text-[#1a1612] text-xs font-bold shadow-xs"
                >
                  Explore Roadmaps
                  <Compass className="w-3.5 h-3.5" />
                </button>
              </div>
            </article>
          </ScrollReveal>

          <ScrollReveal delayMs={160}>
            <article className="pixar-card rounded-3xl overflow-hidden flex flex-col h-full group">
              <div className="aspect-[16/10] overflow-hidden relative">
                <img
                  src="/src/assets/images/pixar_whiteboard_classroom_1797423983689.jpg"
                  alt="Cute Pixar clay student learning beside an interactive holographic whiteboard"
                  className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                />
              </div>
              <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                <div className="space-y-2">
                  <span className="font-mono-tabular text-[11px] font-semibold text-[var(--accent-emerald)] uppercase tracking-wider">
                    42m Deep Dive · Live Quiz
                  </span>
                  <h3 className="font-display text-2xl font-bold text-balance">
                    Experience a full 42m lecture
                  </h3>
                  <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                    Inspect our full-width Distributed Consensus &amp; Raft walkthrough featuring stopwatch warnings, neural voice, and pauseable radio MCQs.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenSampleLesson(1)}
                  className="inline-flex items-center gap-2 self-start px-4 py-2 rounded-xl space-pill-btn text-xs font-semibold"
                >
                  <Layers className="w-3.5 h-3.5 text-[var(--accent-amber)]" />
                  Launch 42m Sample
                </button>
              </div>
            </article>
          </ScrollReveal>
        </div>

        {recentBoards.length > 0 && onOpenRecentBoard && (
          <ScrollReveal>
            <div className="soft-frosted-panel rounded-3xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <h2 className="font-display text-2xl font-bold">Your Recent Whiteboards</h2>
                <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
                  {recentBoards.length} saved session{recentBoards.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {recentBoards.slice(0, 6).map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => onOpenRecentBoard(b)}
                    className="w-full space-pill-btn rounded-2xl p-4 text-left transition-all space-y-1.5"
                  >
                    <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
                      {b.subject} · {b.estimatedMinutes} min · {b.steps.length} steps
                    </span>
                    <p className="font-display text-lg font-bold line-clamp-1">{b.title}</p>
                  </button>
                ))}
              </div>
            </div>
          </ScrollReveal>
        )}
      </section>
    </AppleScrollyCanvas>
  );
}
