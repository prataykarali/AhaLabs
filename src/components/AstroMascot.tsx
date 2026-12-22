import React, { useState } from 'react';
import { KeyRound, MessageCircle, ShieldCheck, Sparkles, X } from 'lucide-react';
import type { CollegeCourse, NovaReaction, RoadmapPlan, WhiteboardLesson } from '../shared/types';

interface AstroMascotProps {
  view: 'home' | 'board' | 'college' | 'roadmaps' | 'vscode';
  activeLesson: WhiteboardLesson | null;
  courses: CollegeCourse[];
  roadmap: RoadmapPlan | null;
  isGenerating: boolean;
  isSignedIn: boolean;
  latestReaction: NovaReaction | null;
  reactionHistory: NovaReaction[];
  onNavigate: (tab: 'home' | 'board' | 'college' | 'roadmaps' | 'vscode') => void;
  onOpenSample: () => void;
  onQuickPrompt: (prompt: string) => void;
  onOpenByok: () => void;
  onOpenAuth: () => void;
}

export function AstroMascot({
  view,
  activeLesson,
  courses,
  roadmap,
  isGenerating,
  isSignedIn,
  latestReaction,
  onNavigate,
  onOpenSample,
  onQuickPrompt,
  onOpenByok,
  onOpenAuth,
}: AstroMascotProps) {
  const [expanded, setExpanded] = useState(false);

  // Only show the floating quick helper on desktop Home to avoid crowding Roadmaps, College, VS Code, or mobile viewports.
  if (view !== 'home') return null;

  const tone = latestReaction?.tone || (isGenerating ? 'thinking' : 'orbit');
  const message =
    latestReaction?.message ||
    (activeLesson
      ? `Last board: "${activeLesson.title}" (${activeLesson.estimatedMinutes} min). Jump back in or try a roadmap.`
      : 'Try the sample whiteboard, explore Owlet Roadmaps, or bring your syllabus into Owlet College.');

  return (
    <div className="hidden lg:flex fixed bottom-5 right-5 z-30 flex-col items-end gap-2.5">
      {expanded && (
        <div className="pixar-card w-80 rounded-2xl p-4 space-y-3 border border-[var(--border-strong)]">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <img
                src="/src/assets/images/owl_tutor_whiteboard_1797482880152.jpg"
                alt="Owlet Studio helper"
                className="w-10 h-10 rounded-full object-cover object-top border border-[var(--accent-amber)]"
              />
              <div>
                <p className="font-display text-sm font-bold">{latestReaction?.mood || 'Owlet Quick Help'}</p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {courses.length} courses · {roadmap ? roadmap.projects.length : 0} roadmap units
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              aria-label="Close quick help"
              className="touch-target flex items-center justify-center rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-xs text-[var(--text-ink)] leading-relaxed">{message}</p>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                onOpenSample();
                setExpanded(false);
              }}
              className="px-3 py-2 rounded-xl bg-[var(--accent-gold)] text-[#181c2c] text-xs font-bold"
            >
              Try Sample Board
            </button>
            <button
              type="button"
              onClick={() => {
                onNavigate('roadmaps');
                setExpanded(false);
              }}
              className="px-3 py-2 rounded-xl space-pill-btn text-xs font-semibold"
            >
              Owlet Roadmaps
            </button>
            <button
              type="button"
              onClick={() => {
                onQuickPrompt('Explain Transformers Self-Attention visually with matrix shapes');
                setExpanded(false);
              }}
              className="px-3 py-2 rounded-xl space-pill-btn text-xs font-semibold"
            >
              Transformers Prompt
            </button>
          </div>

          <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                onOpenByok();
                setExpanded(false);
              }}
              className="inline-flex items-center gap-1 text-[var(--accent-amber)] hover:underline"
            >
              <KeyRound className="w-3.5 h-3.5" />
              API Keys
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenAuth();
                setExpanded(false);
              }}
              className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text-ink)]"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {isSignedIn ? 'Signed In' : 'Sign in'}
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-label="Toggle Owlet quick help"
        className={`flex items-center gap-2.5 pl-2 pr-4 py-2 min-h-[44px] rounded-full pixar-card border border-[var(--border-strong)] hover:brightness-105 transition-all ${
          tone === 'celebrate' ? 'astro-celebrate' : 'astro-bob-tilt'
        }`}
      >
        <img
          src="/src/assets/images/owl_tutor_whiteboard_1797482880152.jpg"
          alt="Owlet"
          className="w-8 h-8 rounded-full object-cover object-top border border-[var(--accent-amber)]"
        />
        <span className="text-xs font-bold inline-flex items-center gap-1.5">
          {isGenerating ? (
            <>
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent-amber)]" />
              Working…
            </>
          ) : (
            <>
              <MessageCircle className="w-3.5 h-3.5 text-[var(--accent-amber)]" />
              Quick Help
            </>
          )}
        </span>
      </button>
    </div>
  );
}
