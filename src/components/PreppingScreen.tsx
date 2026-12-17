import React, { useEffect, useState } from 'react';
import { Check, Clock, Globe, Layers, Loader2, Mic, PenTool, Sparkles } from 'lucide-react';
import type { ConceptScope } from '../shared/types';

interface PreppingScreenProps {
  variant: 'whiteboard' | 'roadmap';
  topic: string;
  subtitle?: string;
  studentName?: string;
  language?: string;
  estimatedMinutes?: number;
  conceptScope?: ConceptScope;
  plannedChapters?: number;
  syllabusOutline?: string[];
  isReady?: boolean;
  autoLaunch?: boolean;
  onContinue?: () => void;
  onCancel?: () => void;
}

const ROADMAP_STAGES = [
  'Researching live tutorials, docs & video lectures',
  'Structuring multi-project milestones & daily pacing',
  'Assembling starter scaffold & VS Code MCP bridge',
];

// Pixar Owl Tutor avatars (whiteboard educator + pointing quiz prompt)
export const WHITEBOARD_TUTOR_AVATAR = '/src/assets/images/owl_tutor_whiteboard_1797482880152.jpg';
export const QUIZ_POINTER_AVATAR = '/src/assets/images/owl_tutor_pointing_1797482880615.jpg';
export const ROADMAP_PREP_AVATAR = '/src/assets/images/pixar_roadmap_prep_avatar_1797435857081.jpg';
export const OWL_TUTOR_IMAGE = WHITEBOARD_TUTOR_AVATAR;

function cleanSectionLabel(item: string): string {
  return item.replace(/^(?:chapter|ch\.?)\s*\d+\s*[:.\-–]?\s*/i, '').trim();
}

function getLectureSizeMeta(scope?: ConceptScope, mins?: number, sections?: number) {
  const safeMins = Math.min(40, Math.max(10, mins ?? (scope === 'big' ? 34 : scope === 'small' ? 12 : 20)));
  const safeSections = sections ?? (scope === 'big' ? 7 : scope === 'small' ? 4 : 5);
  if (scope === 'big' || safeMins >= 28) {
    return {
      label: 'Deep-Dive Concept',
      badge: `~${safeMins} min · ${safeSections} sections`,
      pillClass: 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]',
      note: 'Big concept — launches live in <15s & streams full deep notes up to 30–40 min max',
    };
  }
  if (scope === 'small' || safeMins <= 15) {
    return {
      label: 'Focused Concept',
      badge: `~${safeMins} min · ${safeSections} sections`,
      pillClass: 'bg-[#DCFCE7] text-[#166534] border-[#BBF7D0]',
      note: 'Compact concept — crisp intuition, live handwritten notes & worked example',
    };
  }
  return {
    label: 'Core Lecture',
    badge: `~${safeMins} min · ${safeSections} sections`,
    pillClass: 'bg-[#DBEAFE] text-[#1E40AF] border-[#BFDBFE]',
    note: 'Multi-part concept — writes step-by-step notes & diagrams across 15–25 min',
  };
}

export function PreppingScreen({
  variant,
  topic,
  subtitle,
  studentName,
  language = 'English',
  estimatedMinutes,
  conceptScope,
  plannedChapters,
  syllabusOutline,
  isReady = false,
  autoLaunch = false,
  onContinue,
  onCancel,
}: PreppingScreenProps) {
  const [activeStage, setActiveStage] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    setActiveStage(0);
    setElapsedSec(0);
    const t1 = window.setTimeout(() => setActiveStage(1), 1400);
    const t2 = window.setTimeout(() => setActiveStage(2), 3200);
    const tick = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearInterval(tick);
    };
  }, [variant, topic]);

  // Auto-launch live lecture right after briefly flashing the lecture size card if user opted for immediate live start
  useEffect(() => {
    if (variant !== 'whiteboard' || !isReady || !autoLaunch || !onContinue) return;
    const t = window.setTimeout(() => {
      onContinue();
    }, 1100);
    return () => window.clearTimeout(t);
  }, [variant, isReady, autoLaunch, onContinue]);

  // Dedicated Warm-Ivory Pre-Lecture Ready Card for Whiteboard (with Owl Tutor Avatar + Lecture Size!)
  if (variant === 'whiteboard') {
    const firstName = studentName?.trim().split(' ')[0];
    const headingText = isReady
      ? firstName
        ? `${firstName}, Owl Tutor is ready`
        : "Owl Tutor is ready to teach live"
      : 'Prepping your live whiteboard…';
    const litSegments = isReady ? 5 : Math.min(4, activeStage + 2);
    const cleanTopic = topic?.trim() || 'Interactive visual lecture';
    const modeNote = subtitle?.trim() || 'Visual Lecture · Starting fresh';
    const sizeMeta = getLectureSizeMeta(conceptScope, estimatedMinutes, plannedChapters);

    return (
      <section
        data-testid="prepping-screen-whiteboard"
        aria-live="polite"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-[#1B1D36]/35 backdrop-blur-md overflow-y-auto"
      >
        <div
          data-testid="lesson-ready-card"
          className="w-full max-w-[492px] mx-auto rounded-[28px] bg-[#FFFDF5] text-[#1A1F36] border border-[#E9E2CE] shadow-[0_28px_70px_-16px_rgba(18,22,42,0.34)] p-6 sm:p-8 flex flex-col items-center space-y-5"
        >
          {/* Top 5-segment progress track */}
          <div className="flex items-center justify-center gap-2 w-full max-w-[230px]" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((idx) => {
              const isGoldCap = idx === 4 && isReady;
              const isFilled = idx < litSegments;
              return (
                <span
                  key={idx}
                  className={`h-1.5 flex-1 rounded-full transition-all duration-500 ${
                    isGoldCap
                      ? 'bg-[#FACC15]'
                      : isFilled
                        ? 'bg-[#1F2442]'
                        : 'bg-[#E5DFCD]'
                  }`}
                />
              );
            })}
          </div>

          {/* Pixar Owl Tutor Avatar */}
          <div className="relative pt-1">
            <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full overflow-hidden ring-4 ring-[#FEF08A] bg-[#FAF6E8] shadow-md pixar-float">
              <img
                src={WHITEBOARD_TUTOR_AVATAR}
                alt="Owl Tutor ready for your live whiteboard lecture"
                className="w-full h-full object-cover object-top"
              />
            </div>
            {!isReady && (
              <span className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-[#1B1D36] text-[#FACC15] flex items-center justify-center shadow-md">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              </span>
            )}
          </div>

          {/* Crisp Navy Headline */}
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-center text-[#1A1F36] text-balance leading-tight">
            {headingText}
          </h1>

          {/* Mini Handwritten Whiteboard Preview Card + LECTURE SIZE BEFORE STARTING */}
          <div className="w-full rounded-2xl bg-[#FFFFFF] border border-[#E8E2D0] shadow-xs overflow-hidden">
            <div className="px-3.5 py-2 bg-[#FBF7E7] border-b border-[#EFEAD7] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className={`w-2.5 h-2.5 rounded-full ${isReady ? 'bg-[#22C55E]' : 'bg-[#F59E0B] animate-pulse'}`} />
                <span className="text-[11px] font-bold text-[#475569]">
                  {isReady ? 'Live Board Ready' : `Prepping in <15s · ${elapsedSec}s`}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-5 h-2 rounded-full bg-[#1E2442]" />
                <span className="w-4 h-2 rounded-full bg-[#3B82F6]" />
                <span className="w-4 h-2 rounded-full bg-[#FACC15]" />
              </div>
            </div>

            <div className="relative px-4 py-4 space-y-2.5 min-h-[126px]">
              <div className="flex items-baseline gap-3">
                <span className="text-[11px] font-medium text-[#94A3B8] w-14 shrink-0">Style</span>
                <span className="font-pen text-[19px] text-[#1E293B] leading-snug">{modeNote}</span>
              </div>
              <div className="flex items-baseline gap-3 pr-16">
                <span className="text-[11px] font-medium text-[#94A3B8] w-14 shrink-0">Learning</span>
                <span className="font-pen text-[20px] font-bold text-[#0F172A] leading-snug">
                  <span className="board-highlight-swipe">{cleanTopic}</span>
                </span>
              </div>

              {/* Explicit Lecture Size Row Shown Right on the Card BEFORE Starting! */}
              <div
                data-testid="ready-card-lecture-size"
                className="pt-2 mt-1 border-t border-dashed border-[#EFEAD7] flex flex-wrap items-center gap-2 pr-14"
              >
                <span className="text-[11px] font-medium text-[#94A3B8] w-14 shrink-0">Size</span>
                {isReady ? (
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-xs font-bold ${sizeMeta.pillClass}`}
                      >
                        <Clock className="w-3 h-3" />
                        {sizeMeta.label} · {sizeMeta.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#64748B] leading-snug">{sizeMeta.note}</p>
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#64748B]">
                    <Layers className="w-3.5 h-3.5 text-[#D97706]" />
                    Sizing concept depth (10–40 min max)…
                  </span>
                )}
              </div>

              {isReady && syllabusOutline && syllabusOutline.length > 0 && (
                <div className="pt-1.5 pl-[68px] pr-14 space-y-0.5">
                  {syllabusOutline.slice(0, 3).map((item, idx) => (
                    <p key={idx} className="text-[11px] text-[#475569] truncate">
                      {idx + 1}. {cleanSectionLabel(item)}
                    </p>
                  ))}
                  {syllabusOutline.length > 3 && (
                    <p className="text-[11px] font-semibold text-[#64748B]">
                      + {syllabusOutline.length - 3} more live section{syllabusOutline.length - 3 === 1 ? '' : 's'} stream smoothly
                    </p>
                  )}
                </div>
              )}

              {/* Hand-drawn cobalt rising curve doodle */}
              <svg
                viewBox="0 0 84 40"
                className="w-16 h-9 absolute bottom-2.5 right-3.5 pointer-events-none"
                aria-hidden="true"
              >
                <path
                  d="M 6 33 Q 20 18, 34 25 T 74 8"
                  fill="none"
                  stroke="#3B5BDB"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                <path
                  d="M 65 7 L 75 7 L 72 17"
                  fill="none"
                  stroke="#3B5BDB"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <line x1="20" y1="26" x2="20" y2="35" stroke="#CBD5E1" strokeWidth="1.5" />
                <line x1="36" y1="25" x2="36" y2="35" stroke="#CBD5E1" strokeWidth="1.5" />
                <line x1="52" y1="19" x2="52" y2="35" stroke="#CBD5E1" strokeWidth="1.5" />
              </svg>
            </div>
          </div>

          {/* IN EVERY LESSON checklist */}
          <div className="w-full space-y-2.5 pt-0.5">
            <p className="text-[11px] font-bold tracking-[0.12em] uppercase text-[#64748B]">In Every Lesson</p>
            <ul className="space-y-2.5 text-sm font-medium text-[#1E293B]">
              <li className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-[#FEF08A] text-[#1E2442] flex items-center justify-center shrink-0">
                  <PenTool className="w-4 h-4" />
                </span>
                <span>Owl Tutor writes detailed notes, equations &amp; diagrams live</span>
              </li>
              <li className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-[#FEF08A] text-[#1E2442] flex items-center justify-center shrink-0">
                  <Mic className="w-4 h-4" />
                </span>
                <span>Click any note or ask a question out loud anytime</span>
              </li>
              <li className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-[#FEF08A] text-[#1E2442] flex items-center justify-center shrink-0">
                  <Globe className="w-4 h-4" />
                </span>
                <span>We talk in {language}</span>
              </li>
            </ul>
          </div>

          {/* Deep-Navy Continue / Prepping CTA */}
          <div className="w-full space-y-2.5 pt-1">
            <button
              type="button"
              data-testid="ready-card-continue"
              disabled={!isReady}
              onClick={onContinue}
              className="w-full py-3.5 px-6 rounded-full bg-[#1B1D36] hover:bg-[#25284A] disabled:bg-[#1B1D36]/85 text-white text-sm font-bold transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:cursor-wait"
            >
              {isReady ? (
                <span>{autoLaunch ? 'Launching Live Lecture…' : 'Start Live Lecture'}</span>
              ) : (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#FACC15]" />
                  <span>Preparing your live board · {elapsedSec}s</span>
                </>
              )}
            </button>

            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="w-full py-1.5 text-xs font-semibold text-[#64748B] hover:text-[#1A1F36] transition-colors"
              >
                Change topic
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

  // Dedicated Pixar Roadmap Builder Prepping Screen for Roadmaps
  return (
    <section
      data-testid="prepping-screen-roadmap"
      aria-live="polite"
      className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-6 py-10 relative z-10"
    >
      <div className="w-full max-w-xl mx-auto pixar-card rounded-3xl p-7 sm:p-9 flex flex-col items-center text-center space-y-6">
        <div className="relative">
          <div className="w-44 h-44 sm:w-52 sm:h-52 rounded-3xl overflow-hidden border-2 border-[var(--accent-gold)]/80 bg-[#FFFDF7] shadow-2xl pixar-float">
            <img
              src={ROADMAP_PREP_AVATAR}
              alt="Pixar roadmap architect preparing your milestones and projects"
              className="w-full h-full object-cover object-top"
            />
          </div>
          <div className="absolute -bottom-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-strong)] shadow-md text-xs font-semibold text-[var(--text-ink)] whitespace-nowrap">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-gold)]" />
            <span>Architecting Roadmap · {elapsedSec}s</span>
          </div>
        </div>

        <div className="space-y-1.5 max-w-md pt-2">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-[var(--accent-gold)]">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Fast Launch · Target under 15s</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-ink)] text-balance leading-tight">
            Building your Roadmap &amp; Projects
          </h1>
          <p className="text-sm sm:text-base text-[var(--accent-cobalt)] font-medium line-clamp-2">
            {topic || 'Custom learning track'}
          </p>
          {subtitle && <p className="text-xs text-[var(--text-muted)]">{subtitle}</p>}
        </div>

        <ol className="w-full max-w-md space-y-2.5 text-left">
          {ROADMAP_STAGES.map((label, idx) => {
            const done = idx < activeStage;
            const current = idx === activeStage;
            return (
              <li
                key={label}
                className={`flex items-center gap-3 px-4 py-3 rounded-2xl border transition-all ${
                  current
                    ? 'bg-[var(--bg-elevated)] border-[var(--accent-gold)]/70 text-[var(--text-ink)] font-semibold'
                    : done
                      ? 'bg-[var(--bg-input)] border-[var(--accent-emerald)]/50 text-[var(--text-ink)]'
                      : 'bg-[var(--bg-input)]/60 border-[var(--border-subtle)] text-[var(--text-muted)] opacity-75'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-xs font-bold ${
                    done
                      ? 'bg-[var(--accent-emerald)] text-[#1a1630]'
                      : current
                        ? 'bg-[var(--accent-gold)] text-[#2c2119]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                  }`}
                >
                  {done ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : current ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    idx + 1
                  )}
                </span>
                <span className="text-xs sm:text-sm leading-snug">{label}</span>
              </li>
            );
          })}
        </ol>

        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-ink)] underline underline-offset-4 transition-colors"
          >
            Cancel
          </button>
        )}
      </div>
    </section>
  );
}
