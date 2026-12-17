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

  const tone = latestReaction?.tone || (isGenerating ? 'thinking' : 'orbit');
  const message =
    latestReaction?.message ||
    (view === 'roadmaps'
      ? 'Explore NextWork-style side projects or Course × Project roadmaps while your whiteboard stays ready.'
      : view === 'board' && activeLesson
        ? `Teaching "${activeLesson.title}" (${activeLesson.estimatedMinutes} min) on the full 1400×840 board.`
        : 'Ask anything, upload PDF/images safely through Elephant-Goldfish guard, and start in under 15s.');

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2.5">
      {expanded && (
        <div className="pixar-card w-80 rounded-3xl p-4 space-y-3 shadow-2xl border border-[var(--border-strong)]">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <img
                src="/src/assets/images/astro_mascot_nova_1797349425752.jpg"
                alt="Nova mascot"
                className="w-10 h-10 rounded-full object-cover border border-[var(--accent-gold)]"
              />
              <div>
                <p className="font-display text-sm font-bold">{latestReaction?.mood || 'Nova Study Copilot'}</p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {courses.length} courses · {roadmap ? roadmap.projects.length : 0} active units
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              aria-label="Close Nova panel"
              className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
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
              className="px-2.5 py-1.5 rounded-xl bg-[var(--accent-gold)] text-[#070B14] text-[11px] font-bold"
            >
              Open Sample Board
            </button>
            <button
              type="button"
              onClick={() => {
                onNavigate('roadmaps');
                setExpanded(false);
              }}
              className="px-2.5 py-1.5 rounded-xl space-pill-btn text-[11px] font-semibold"
            >
              Roadmaps Studio
            </button>
            <button
              type="button"
              onClick={() => {
                onQuickPrompt('Explain Transformers Self-Attention visually with matrix shapes');
                setExpanded(false);
              }}
              className="px-2.5 py-1.5 rounded-xl space-pill-btn text-[11px] font-semibold"
            >
              Transformers Demo
            </button>
          </div>

          <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => {
                onOpenByok();
                setExpanded(false);
              }}
              className="inline-flex items-center gap-1 text-[var(--accent-cobalt)] hover:underline"
            >
              <KeyRound className="w-3 h-3" />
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
              <ShieldCheck className="w-3 h-3" />
              {isSignedIn ? 'Cloud Synced' : 'Sign in'}
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-label="Toggle Nova Study Copilot"
        className={`group flex items-center gap-2.5 pl-2.5 pr-4 py-2 rounded-full pixar-card border border-[var(--border-strong)] shadow-xl hover:brightness-105 transition-all ${
          tone === 'celebrate' ? 'astro-celebrate' : 'astro-bob-tilt'
        }`}
      >
        <img
          src="/src/assets/images/astro_mascot_nova_1797349425752.jpg"
          alt="Nova"
          className="w-9 h-9 rounded-full object-cover border border-[var(--accent-gold)]"
        />
        <span className="text-xs font-bold hidden sm:inline flex items-center gap-1.5">
          {isGenerating ? (
            <>
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent-gold)]" />
              Working…
            </>
          ) : (
            <>
              <MessageCircle className="w-3.5 h-3.5 text-[var(--accent-cobalt)]" />
              Nova
            </>
          )}
        </span>
      </button>
    </div>
  );
}
