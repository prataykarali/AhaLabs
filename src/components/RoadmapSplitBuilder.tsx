import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  DollarSign,
  Layers,
  Loader2,
  PanelLeft,
  PanelLeftClose,
  Paperclip,
  Sparkles,
  Terminal,
} from 'lucide-react';
import type { ByokKeys, NextWorkCatalogItem, RoadmapPlanMode } from '../shared/types';
import { ClientApiError, apiPostJson, uploadAndExtractFile } from '../lib/apiClient';
import { NEXTWORK_CATALOG_ITEMS } from '../data/demoPresets';

interface ArchitectQuestion {
  id: string;
  prompt: string;
  options: string[];
}

interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
  thoughtProcess?: string;
}

interface RoadmapSplitBuilderProps {
  initialTopic: string;
  planMode: RoadmapPlanMode;
  initialAttachmentText?: string;
  byok: ByokKeys;
  isGeneratingPlan: boolean;
  errorNotice?: string | null;
  onCancel: () => void;
  onOpenCatalogItem: (item: NextWorkCatalogItem) => void;
  onGenerateFinalPlan: (params: {
    goal: string;
    planMode: RoadmapPlanMode;
    skillLevel: string;
    attachmentText?: string;
  }) => Promise<void>;
  onByokNeeded: (err: ClientApiError, retry: () => void) => void;
}

const LIVE_BUILD_STEPS = [
  'Analyzing your topic, experience level & shipping goal',
  'Fetching live YouTube walkthroughs, official docs & study guides',
  'Architecting projects, weekly milestones & daily pacing limits',
  'Composing 30-Second Summary, coding tasks & VS Code MCP starter kit',
];

export function RoadmapSplitBuilder({
  initialTopic,
  planMode: initialPlanMode,
  initialAttachmentText,
  byok,
  isGeneratingPlan,
  errorNotice,
  onCancel,
  onOpenCatalogItem,
  onGenerateFinalPlan,
  onByokNeeded,
}: RoadmapSplitBuilderProps) {
  const [planMode, setPlanMode] = useState<RoadmapPlanMode>(initialPlanMode);
  const [turns, setTurns] = useState<ChatTurn[]>([{ role: 'user', content: initialTopic }]);
  const [questions, setQuestions] = useState<ArchitectQuestion[]>([]);
  const [activeQIndex, setActiveQIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [customAnswer, setCustomAnswer] = useState('');
  const [messageInput, setMessageInput] = useState('');
  const [attachmentText, setAttachmentText] = useState<string | undefined>(initialAttachmentText);
  const [expandedThoughts, setExpandedThoughts] = useState<Record<number, boolean>>({});
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [buildStage, setBuildStage] = useState(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const initializedRef = useRef(false);

  useEffect(() => {
    if (!isGeneratingPlan) {
      setBuildStage(0);
      return;
    }
    setBuildStage(0);
    const t1 = window.setTimeout(() => setBuildStage(1), 1500);
    const t2 = window.setTimeout(() => setBuildStage(2), 3400);
    const t3 = window.setTimeout(() => setBuildStage(3), 5600);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [isGeneratingPlan]);

  const askArchitect = async (history: ChatTurn[]) => {
    setChatBusy(true);
    setChatError(null);
    const run = async () => {
      try {
        const res = await apiPostJson<{
          thoughtProcess?: string;
          assistantReply: string;
          readyToDraft?: boolean;
          questions?: ArchitectQuestion[];
        }>(
          '/api/roadmap/create-chat',
          {
            topic: initialTopic,
            planMode,
            messages: history.map((t) => ({ role: t.role, content: t.content })),
            attachmentText,
          },
          byok
        );
        setTurns((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: res.assistantReply,
            thoughtProcess: res.thoughtProcess,
          },
        ]);
        if (Array.isArray(res.questions) && res.questions.length > 0) {
          setQuestions(res.questions);
          setActiveQIndex(0);
        }
      } catch (err) {
        if (err instanceof ClientApiError && (err.isAuthRequired || err.isByokRecoverable)) {
          if (history.length <= 1) {
            setTurns((prev) => [
              ...prev,
              {
                role: 'assistant',
                thoughtProcess: 'Structuring clarifying questions and matching starter tracks.',
                content: `Let's tailor your ${
                  planMode === 'single_project'
                    ? 'Single Side Project'
                    : planMode === 'course_x_project'
                      ? 'Course × Project Roadmap'
                      : 'Multi-Project Roadmap'
                }. Answer the quick prompts below — clicking Build Roadmap will prompt sign-in or your own API key.`,
              },
            ]);
            setQuestions([
              {
                id: 'q1',
                prompt: 'What is your current experience level with this topic?',
                options: ['Brand new beginner', 'Know the basics', 'Built small apps', 'Experienced engineer'],
              },
              {
                id: 'q2',
                prompt: 'How do you prefer to learn & build?',
                options: ['Hands-on coding + video walkthroughs', 'Concept-first lectures + diagrams', 'Fast production sprint'],
              },
              {
                id: 'q3',
                prompt: 'What final outcome do you want to ship?',
                options: ['Deployed web app + GitHub repo', 'Study portfolio + VS Code kit', 'Exam mastery + reference build'],
              },
            ]);
            setActiveQIndex(0);
          } else {
            onByokNeeded(err, () => void run());
          }
        } else {
          setChatError(err instanceof Error ? err.message : 'Unable to reach Roadmap Architect.');
        }
      } finally {
        setChatBusy(false);
      }
    };
    await run();
  };

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    void askArchitect([{ role: 'user', content: initialTopic }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentQuestion = questions[activeQIndex];

  const handleSelectOption = (optionText: string) => {
    if (!currentQuestion) return;
    const nextAnswers = { ...answers, [currentQuestion.id]: optionText };
    setAnswers(nextAnswers);
    if (activeQIndex + 1 < questions.length) {
      setActiveQIndex(activeQIndex + 1);
      setCustomAnswer('');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageInput.trim() || chatBusy) return;
    const nextTurns: ChatTurn[] = [...turns, { role: 'user', content: messageInput.trim() }];
    setTurns(nextTurns);
    setMessageInput('');
    await askArchitect(nextTurns);
  };

  const handleAttachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const extracted = await uploadAndExtractFile(file, byok);
      setAttachmentText((prev) => `${prev ? `${prev}\n` : ''}${extracted.extractedText}`);
      setTurns((prev) => [
        ...prev,
        { role: 'user', content: `Attached reference: ${extracted.fileName}` },
      ]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Attachment could not be processed.');
    } finally {
      e.target.value = '';
    }
  };

  const handleBuildNow = async () => {
    const answerContext = Object.entries(answers)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' | ');
    const fullGoal = answerContext ? `${initialTopic} (${answerContext})` : initialTopic;
    await onGenerateFinalPlan({
      goal: fullGoal,
      planMode,
      skillLevel: answers.q1 || 'Intermediate Builder',
      attachmentText,
    });
  };

  const modeLabel =
    planMode === 'single_project'
      ? 'Side Project'
      : planMode === 'course_x_project'
        ? 'Course × Project'
        : 'Multi-Project Roadmap';

  const plannedProjectCount = planMode === 'single_project' ? 1 : 3;

  return (
    <div
      data-testid="nextwork-split-builder"
      className="nw-shell min-h-[calc(100vh-4rem)] flex flex-col lg:flex-row"
    >
      {/* LEFT PANE: Obsidian AI Architect Sidebar */}
      {!sidebarCollapsed && (
        <aside className="nw-sidebar w-full lg:w-[34%] xl:w-[32%] lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] border-b lg:border-b-0 lg:border-r flex flex-col justify-between p-5">
          <div className="space-y-4 overflow-y-auto pr-1 flex-1">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--nw-hairline)]">
              <div className="flex items-center gap-1 p-0.5 rounded-lg nw-matte-box">
                {(['single_project', 'course_x_project', 'multi_project'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={isGeneratingPlan}
                    onClick={() => setPlanMode(m)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                      planMode === m
                        ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)]'
                        : 'text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]'
                    }`}
                  >
                    {m === 'single_project' ? 'Project' : m === 'course_x_project' ? 'Course × Proj' : 'Roadmap'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setSidebarCollapsed(true)}
                aria-label="Collapse sidebar"
                className="p-1.5 rounded-md text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] hover:bg-[var(--nw-card-matte)]"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>

            {isGeneratingPlan ? (
              <div data-testid="live-ai-build-stream" className="space-y-3 pt-2">
                <div className="rounded-xl p-4 nw-matte-box space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--nw-accent)]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Constructing “{initialTopic}”</span>
                  </div>
                  <p className="text-xs text-[var(--nw-editorial-muted)] leading-relaxed">
                    Building your {modeLabel} live on the right — fetching video walkthroughs, official docs, and your VS Code MCP scaffold.
                  </p>
                </div>

                <ol className="space-y-2">
                  {LIVE_BUILD_STEPS.map((label, idx) => {
                    const done = idx < buildStage;
                    const active = idx === buildStage;
                    return (
                      <li
                        key={label}
                        className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg border text-xs transition-colors ${
                          active
                            ? 'bg-[var(--nw-card-matte)] border-[var(--nw-hairline-strong)] text-[var(--nw-editorial-ink)]'
                            : done
                              ? 'border-[var(--nw-hairline)] text-[var(--nw-editorial-ink)]'
                              : 'border-transparent text-[var(--nw-editorial-muted)] opacity-60'
                        }`}
                      >
                        <span className="w-5 h-5 rounded-full border border-[var(--nw-hairline-strong)] flex items-center justify-center shrink-0 mt-0.5 text-[10px]">
                          {done ? <Check className="w-3 h-3 text-emerald-400" /> : active ? <Loader2 className="w-3 h-3 animate-spin" /> : idx + 1}
                        </span>
                        <span className="leading-snug">{label}</span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ) : (
              <>
                <div className="space-y-3 pt-1">
                  {turns.map((turn, idx) => (
                    <div key={idx} className={turn.role === 'user' ? 'flex justify-end' : 'space-y-1.5'}>
                      {turn.role === 'user' ? (
                        <div className="max-w-[88%] rounded-xl px-3.5 py-2 nw-matte-box text-xs sm:text-sm text-[var(--nw-editorial-ink)]">
                          {turn.content}
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {turn.thoughtProcess && (
                            <button
                              type="button"
                              onClick={() => setExpandedThoughts((p) => ({ ...p, [idx]: !p[idx] }))}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
                            >
                              Reasoning notes
                              {expandedThoughts[idx] ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                            </button>
                          )}
                          {turn.thoughtProcess && expandedThoughts[idx] && (
                            <p className="text-xs text-[var(--nw-editorial-muted)] nw-matte-box rounded-lg p-3">
                              {turn.thoughtProcess}
                            </p>
                          )}
                          <p className="text-xs sm:text-sm text-[var(--nw-editorial-ink)] leading-relaxed">{turn.content}</p>
                        </div>
                      )}
                    </div>
                  ))}
                  {chatBusy && (
                    <p className="text-xs text-[var(--nw-editorial-muted)] flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--nw-accent)]" />
                      Architecting clarifying prompts…
                    </p>
                  )}
                  {chatError && <p className="text-xs text-rose-400">{chatError}</p>}
                </div>

                {currentQuestion && (
                  <div className="rounded-xl p-4 nw-matte-box space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs font-medium text-[var(--nw-editorial-ink)]">
                        {activeQIndex + 1}. {currentQuestion.prompt}
                      </p>
                      <div className="flex items-center gap-1 text-[11px] font-mono-tabular text-[var(--nw-editorial-muted)] shrink-0">
                        <button
                          type="button"
                          onClick={() => setActiveQIndex((i) => Math.max(0, i - 1))}
                          disabled={activeQIndex === 0}
                          className="p-1 rounded hover:bg-[var(--nw-elevated-matte)] disabled:opacity-40"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <span>
                          {activeQIndex + 1}/{questions.length}
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveQIndex((i) => Math.min(questions.length - 1, i + 1))}
                          disabled={activeQIndex >= questions.length - 1}
                          className="p-1 rounded hover:bg-[var(--nw-elevated-matte)] disabled:opacity-40"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      {currentQuestion.options.map((opt, oIdx) => {
                        const chosen = answers[currentQuestion.id] === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => handleSelectOption(opt)}
                            className={`w-full text-left px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 transition-colors ${
                              chosen
                                ? 'bg-[var(--nw-elevated-matte)] border-[var(--nw-editorial-ink)] text-[var(--nw-editorial-ink)] font-medium'
                                : 'nw-outline-btn opacity-90 hover:opacity-100'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <span className="font-mono-tabular text-[11px] text-[var(--nw-editorial-muted)]">
                                {oIdx + 1}.
                              </span>
                              {opt}
                            </span>
                            <ArrowUpRight className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)] shrink-0" />
                          </button>
                        );
                      })}

                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={customAnswer}
                          onChange={(e) => setCustomAnswer(e.target.value)}
                          placeholder="Custom preference..."
                          className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--nw-canvas-bg)] border border-[var(--nw-hairline)] text-xs text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
                        />
                        {customAnswer.trim() && (
                          <button
                            type="button"
                            onClick={() => handleSelectOption(customAnswer.trim())}
                            className="px-3 py-1.5 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold"
                          >
                            Use
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            activeQIndex + 1 < questions.length
                              ? setActiveQIndex(activeQIndex + 1)
                              : void handleBuildNow()
                          }
                          className="px-2.5 py-1.5 rounded-lg text-xs text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
                        >
                          Skip
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="pt-3 space-y-2.5 border-t border-[var(--nw-hairline)] mt-3">
            {errorNotice && (
              <div
                role="alert"
                className="rounded-lg px-3.5 py-2.5 text-xs border border-amber-500/40 bg-amber-950/30 text-amber-200"
              >
                {errorNotice}
              </div>
            )}

            <button
              type="button"
              data-testid="nw-generate-final-plan"
              onClick={() => void handleBuildNow()}
              disabled={isGeneratingPlan}
              className="w-full py-2.5 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold hover:opacity-90 transition-opacity flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isGeneratingPlan ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Building Page Live on Right…
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  Build {modeLabel} Now
                </>
              )}
            </button>

            <form onSubmit={handleSendMessage} className="rounded-xl nw-matte-box p-2 flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md"
                onChange={(e) => void handleAttachFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={isGeneratingPlan}
                onClick={() => fileRef.current?.click()}
                aria-label="Attach PDF or syllabus"
                className="p-1.5 rounded-md text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
              >
                <Paperclip className="w-3.5 h-3.5" />
              </button>
              <input
                type="text"
                disabled={isGeneratingPlan}
                value={messageInput}
                onChange={(e) => setMessageInput(e.target.value)}
                placeholder="Ask anything"
                className="flex-1 bg-transparent text-xs text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!messageInput.trim() || chatBusy || isGeneratingPlan}
                aria-label="Send message"
                className="p-1.5 rounded-lg nw-outline-btn disabled:opacity-35"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </aside>
      )}

      {/* RIGHT PANE: Live Reading Document */}
      <section
        data-testid="nextwork-live-page-canvas"
        className="flex-1 px-6 sm:px-10 lg:px-14 py-7 space-y-8 overflow-y-auto bg-[var(--nw-canvas-bg)]"
      >
        <div className="max-w-3xl mx-auto space-y-7">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {sidebarCollapsed && (
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(false)}
                  aria-label="Expand sidebar"
                  className="p-1.5 rounded-md text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] hover:bg-[var(--nw-card-matte)]"
                >
                  <PanelLeft className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onCancel}
                className="inline-flex items-center gap-1.5 text-xs text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Library
              </button>
            </div>
            <div className="flex-1 max-w-sm h-[3px] rounded-full bg-[var(--nw-hairline)] overflow-hidden">
              <div
                className="h-full bg-[var(--nw-editorial-ink)] transition-all duration-500"
                style={{ width: isGeneratingPlan ? `${25 + buildStage * 24}%` : '22%' }}
              />
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex px-2.5 py-0.5 rounded-md border border-[var(--nw-hairline-strong)] text-xs font-medium text-[var(--nw-editorial-ink)]">
                {modeLabel}
              </span>
              <span className="text-[11px] font-mono-tabular text-[var(--nw-editorial-muted)]">
                {isGeneratingPlan ? 'Constructing live…' : 'Live Blueprint Preview'}
              </span>
            </div>

            <h1 className="font-display text-3xl sm:text-[42px] font-semibold tracking-tight leading-[1.1]">
              {initialTopic}
            </h1>
            <p className="text-sm sm:text-[15px] text-[var(--nw-editorial-muted)] leading-relaxed">
              {answers.q3
                ? `Goal: ${answers.q3}. Built with YouTube walkthroughs, verified docs, and VS Code MCP sync.`
                : `A hands-on ${modeLabel.toLowerCase()} with step-by-step milestones, live video guides, and starter code.`}
            </p>
          </div>

          <div className="border-t border-b border-[var(--nw-hairline)] py-5 grid grid-cols-1 sm:grid-cols-3 gap-y-4 gap-x-6 text-xs">
            <div className="flex items-center gap-2.5">
              <Terminal className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
              <span className="font-semibold uppercase tracking-wider text-[11px]">Difficulty</span>
              <span className="text-[var(--nw-editorial-muted)]">{answers.q1 || 'Intermediate'}</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Clock className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
              <span className="font-semibold uppercase tracking-wider text-[11px]">Time</span>
              <span className="text-[var(--nw-editorial-muted)]">{planMode === 'single_project' ? '55–90 Min' : '3 Weeks · 6h/wk'}</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Calendar className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
              <span className="font-semibold uppercase tracking-wider text-[11px]">Refreshed</span>
              <span className="text-[var(--nw-editorial-muted)]">Today (Live)</span>
            </div>
            <div className="flex items-center gap-2.5">
              <DollarSign className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
              <span className="font-semibold uppercase tracking-wider text-[11px]">Cost</span>
              <span className="text-[var(--nw-editorial-muted)]">Free</span>
            </div>
            <div className="flex items-center gap-2.5 sm:col-span-2">
              <Layers className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
              <span className="font-semibold uppercase tracking-wider text-[11px]">Scope</span>
              <span className="text-[var(--nw-editorial-muted)]">
                {plannedProjectCount === 1
                  ? '1 Focused Side Project · 3 Milestones'
                  : `${plannedProjectCount} Progressive Projects · ${plannedProjectCount * 3} Milestones`}
              </span>
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="font-display text-2xl sm:text-[28px] font-semibold">30 Second Summary</h2>
            {isGeneratingPlan ? (
              <div className="space-y-3">
                <p className="text-sm text-[var(--nw-editorial-muted)] leading-relaxed">
                  {buildStage >= 1
                    ? `Synthesizing tutorials, official docs, and milestones for "${initialTopic}" tailored to ${answers.q1 || 'your level'}…`
                    : `Drafting the executive summary and architecture for "${initialTopic}"…`}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  {Array.from({ length: plannedProjectCount }).map((_, idx) => {
                    const ready = buildStage > idx;
                    return (
                      <div
                        key={idx}
                        className={`rounded-xl p-4 border transition-colors space-y-2 ${
                          ready
                            ? 'nw-matte-box border-[var(--nw-hairline-strong)]'
                            : 'border-[var(--nw-hairline)] animate-pulse'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[var(--nw-editorial-muted)]">
                          <span>PROJECT 0{idx + 1}</span>
                          {ready ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        </div>
                        <p className="text-xs font-semibold">
                          {ready
                            ? idx === 0
                              ? 'Core Foundation & Setup'
                              : idx === 1
                                ? 'Interactive Architecture'
                                : 'Polish & Portfolio Ship'
                            : 'Structuring milestones…'}
                        </p>
                        <p className="text-[11px] text-[var(--nw-editorial-muted)]">
                          3 milestones · Videos · Coding tasks
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-sm sm:text-[15px] text-[var(--nw-editorial-muted)] leading-relaxed">
                Answer the prompts on the left (or click <strong className="text-[var(--nw-editorial-ink)]">Build {modeLabel} Now</strong>) to populate this page live with curated video walkthroughs, hands-on coding tasks, and a VS Code starter repository.
              </p>
            )}
          </div>

          {!isGeneratingPlan && (
            <div className="pt-6 border-t border-[var(--nw-hairline)] space-y-4">
              <div>
                <h3 className="font-display text-lg font-semibold">Or open a ready-made track</h3>
                <p className="text-xs text-[var(--nw-editorial-muted)]">
                  Loads directly inside the split-screen reading workspace.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {NEXTWORK_CATALOG_ITEMS.map((item) => (
                  <article
                    key={item.id}
                    className="rounded-xl border border-[var(--nw-hairline)] bg-[var(--nw-card-matte)]/55 overflow-hidden flex flex-col justify-between"
                  >
                    <div className="relative h-32 overflow-hidden border-b border-[var(--nw-hairline)]">
                      <img
                        src={item.coverImage}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-4 space-y-3">
                      <div className="space-y-1">
                        <p className="text-[11px] font-mono-tabular uppercase tracking-wider text-[var(--nw-editorial-muted)]">
                          {item.difficulty} · {item.durationLabel}
                        </p>
                        <h4 className="font-display text-base font-semibold leading-snug">{item.title}</h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenCatalogItem(item)}
                        className="w-full px-3 py-2 rounded-lg nw-outline-btn text-xs font-medium flex items-center justify-between"
                      >
                        <span>Open in Split Studio</span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)]" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
