import React, { useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Code2,
  Compass,
  Copy,
  DollarSign,
  Download,
  ExternalLink,
  FileCode2,
  FolderArchive,
  Github,
  Heart,
  Layers,
  Loader2,
  Lock,
  Medal,
  MessageSquare,
  PanelLeft,
  PanelLeftClose,
  PanelRight,
  PanelRightClose,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Unlock,
  Video,
} from 'lucide-react';
import type {
  ByokKeys,
  MascotTone,
  NextWorkCatalogItem,
  RoadmapMilestone,
  RoadmapPlan,
  RoadmapPlanMode,
  RoadmapProject,
} from '../shared/types';
import { ClientApiError, apiPostJson } from '../lib/apiClient';
import { NEXTWORK_CATALOG_ITEMS, SAMPLE_ROADMAP } from '../data/demoPresets';
import {
  applyMilestoneCompletion,
  buildPortfolioSummary,
  calculateDailyUsage,
  calculateWeeklyUsage,
  canCompleteMilestone,
  computeRoadmapProgress,
  getTodayDateKey,
} from '../utils/pacing';
import {
  buildLocalMcpBridgeScript,
  buildVsCodeMcpConfig,
  sanitizeRelativeFilePath,
  toSafeHttpUrl,
} from '../utils/whiteboardMath';
import { PreppingScreen } from './PreppingScreen';
import { RoadmapCreatorModal } from './RoadmapCreatorModal';
import { RoadmapSplitBuilder } from './RoadmapSplitBuilder';

interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

interface RoadmapStudioProps {
  roadmap: RoadmapPlan | null;
  studentName: string;
  mcpToken: string;
  byok: ByokKeys;
  initialSubTab?: 'roadmap' | 'vscode';
  isGeneratingPlan: boolean;
  onSetGeneratingPlan: (busy: boolean) => void;
  onSetRoadmap: (next: RoadmapPlan) => void;
  onTeachOnBoard: (prompt: string) => Promise<void>;
  onByokNeeded: (err: ClientApiError, retry: () => void, highlight?: 'nvidia' | 'tavily' | 'github') => void;
  onMascotReact: (mood: string, message: string, tone?: MascotTone) => void;
}

export function RoadmapStudio({
  roadmap,
  studentName,
  mcpToken,
  byok,
  initialSubTab = 'roadmap',
  isGeneratingPlan,
  onSetGeneratingPlan,
  onSetRoadmap,
  onTeachOnBoard,
  onByokNeeded,
  onMascotReact,
}: RoadmapStudioProps) {
  const activeRoadmap = roadmap ?? SAMPLE_ROADMAP;
  const [studioMode, setStudioMode] = useState<'discover' | 'create_split' | 'workspace'>(
    initialSubTab === 'vscode' ? 'workspace' : roadmap ? 'workspace' : 'discover'
  );
  const [creatorOpen, setCreatorOpen] = useState(false);
  const [splitInitPayload, setSplitInitPayload] = useState<{
    topic: string;
    planMode: RoadmapPlanMode;
    attachmentText?: string;
  } | null>(null);
  const [pendingPlanMeta, setPendingPlanMeta] = useState<{
    topic: string;
    planMode: RoadmapPlanMode;
  } | null>(null);
  const genTokenRef = useRef(0);

  // Discover filters
  const [searchQuery, setSearchQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'single_project' | 'course_x_project'>('all');
  const [bookmarkedCatalog, setBookmarkedCatalog] = useState<Record<string, boolean>>({});
  const [bookmarkedWorkspace, setBookmarkedWorkspace] = useState(false);

  // Split-Screen Panels (matching NextWork.ai screenshots)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [workDrawerOpen, setWorkDrawerOpen] = useState(false);

  // Workspace state
  const [selectedProjectId, setSelectedProjectId] = useState<string>(activeRoadmap.projects[0]?.id ?? '');
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string>(
    activeRoadmap.projects[0]?.milestones[0]?.id ?? ''
  );
  const [stretchOverride, setStretchOverride] = useState(false);
  const [showAnswerHint, setShowAnswerHint] = useState(false);
  const [reflectionInput, setReflectionInput] = useState('');
  const [troubleshootingInput, setTroubleshootingInput] = useState('');
  const [limitNotice, setLimitNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [studioTab, setStudioTab] = useState<'learn' | 'vscode' | 'portfolio'>(
    initialSubTab === 'vscode' ? 'vscode' : 'learn'
  );
  const [scaffoldBusy, setScaffoldBusy] = useState(false);
  const [githubPushBusy, setGithubPushBusy] = useState(false);
  const [githubRepoUrl, setGithubRepoUrl] = useState<string | null>(null);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);

  // NextWork.ai Left Sticky AI Copilot state
  const [copilotMode, setCopilotMode] = useState<'ask' | 'quiz' | 'coach'>('ask');
  const [copilotMessages, setCopilotMessages] = useState<CopilotMessage[]>([]);
  const [copilotInput, setCopilotInput] = useState('');
  const [copilotBusy, setCopilotBusy] = useState(false);
  const copilotInputRef = useRef<HTMLInputElement | null>(null);

  const selectedProject: RoadmapProject | undefined =
    activeRoadmap.projects.find((p) => p.id === selectedProjectId) ?? activeRoadmap.projects[0];
  const selectedMilestone: RoadmapMilestone | undefined =
    selectedProject?.milestones.find((m) => m.id === selectedMilestoneId) ??
    selectedProject?.milestones[0] ??
    activeRoadmap.projects[0]?.milestones[0];

  const todayKey = getTodayDateKey();
  const dailyUsage = useMemo(() => calculateDailyUsage(activeRoadmap, todayKey), [activeRoadmap, todayKey]);
  const weeklyUsage = useMemo(
    () => calculateWeeklyUsage(activeRoadmap, selectedMilestone?.weekNumber ?? 1),
    [activeRoadmap, selectedMilestone?.weekNumber]
  );
  const overallProgress = useMemo(() => computeRoadmapProgress(activeRoadmap), [activeRoadmap]);
  const portfolioMarkdown = useMemo(
    () => activeRoadmap.portfolioSummary || buildPortfolioSummary(activeRoadmap, studentName),
    [activeRoadmap, studentName]
  );

  const totalEstimatedMins = useMemo(
    () =>
      activeRoadmap.projects.reduce(
        (sum, p) => sum + p.milestones.reduce((mSum, m) => mSum + (m.estimatedMinutes || 30), 0),
        0
      ),
    [activeRoadmap]
  );

  const combinedStack = useMemo(() => {
    const set = new Set<string>();
    for (const p of activeRoadmap.projects) {
      for (const s of p.techStack ?? []) set.add(s);
    }
    return Array.from(set).slice(0, 4);
  }, [activeRoadmap]);

  const filteredCatalog = useMemo(() => {
    return NEXTWORK_CATALOG_ITEMS.filter((item) => {
      if (modeFilter !== 'all' && item.planMode !== modeFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          item.author.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [modeFilter, searchQuery]);

  const firstName = studentName.split(' ')[0] || 'Builder';

  const handleOpenCatalogItem = (item: NextWorkCatalogItem) => {
    onSetRoadmap(item.roadmap);
    const firstProj = item.roadmap.projects[0];
    if (firstProj) {
      setSelectedProjectId(firstProj.id);
      if (firstProj.milestones[0]) setSelectedMilestoneId(firstProj.milestones[0].id);
    }
    setCopilotMessages([]);
    setStudioMode('workspace');
    setStudioTab('learn');
    onMascotReact(
      item.planMode === 'single_project' ? 'Side Project Ready' : 'Course × Project Ready',
      `Opened "${item.title}" in the NextWork Split-Screen Studio.`,
      'celebrate'
    );
  };

  const handleGenerateParallelPlan = async (params: {
    goal: string;
    planMode: RoadmapPlanMode;
    skillLevel: string;
    attachmentText?: string;
  }) => {
    const token = ++genTokenRef.current;
    setPendingPlanMeta({
      topic: splitInitPayload?.topic || params.goal,
      planMode: params.planMode,
    });
    onSetGeneratingPlan(true);
    setErrorMsg(null);
    setLimitNotice(null);

    const run = async () => {
      try {
        const res = await apiPostJson<{ roadmap: RoadmapPlan; tavilyNotice?: string }>(
          '/api/roadmap/generate',
          {
            goal: params.goal,
            planMode: params.planMode,
            skillLevel: params.skillLevel,
            dailyLimitMinutes: 60,
            dailyTaskCap: 2,
            weeklyHourCap: 6,
            projectCount: params.planMode === 'single_project' ? 1 : 3,
            attachmentText: params.attachmentText,
          },
          byok
        );
        if (token !== genTokenRef.current) return;
        onSetRoadmap(res.roadmap);
        const firstProj = res.roadmap.projects[0];
        if (firstProj) {
          setSelectedProjectId(firstProj.id);
          if (firstProj.milestones[0]) setSelectedMilestoneId(firstProj.milestones[0].id);
        }
        setCopilotMessages([
          {
            id: `sys_${Date.now()}`,
            role: 'assistant',
            content: `Your "${res.roadmap.title}" ${
              res.roadmap.planMode === 'single_project' ? 'project' : 'roadmap'
            } is live on the right. Ask me anything, click "Quiz me on this project", or draw any milestone on the AI Whiteboard.`,
          },
        ]);
        setStudioMode('workspace');
        setStudioTab('learn');
        onMascotReact('Track Ready', `Built "${res.roadmap.title}" live in Split-Screen Studio!`, 'celebrate');
      } catch (err) {
        if (token !== genTokenRef.current) return;
        if (err instanceof ClientApiError && err.isByokRecoverable) {
          onByokNeeded(err, () => void run(), err.provider === 'host' ? 'nvidia' : err.provider || 'nvidia');
        } else {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to generate roadmap.');
        }
      } finally {
        if (token === genTokenRef.current) {
          onSetGeneratingPlan(false);
        }
      }
    };
    await run();
  };

  const sendCopilotMessage = async (text: string, overrideMode?: 'ask' | 'quiz' | 'coach') => {
    const clean = text.trim();
    if (!clean || copilotBusy) return;
    const modeToUse = overrideMode ?? copilotMode;
    if (overrideMode) setCopilotMode(overrideMode);

    const userMsg: CopilotMessage = { id: `u_${Date.now()}`, role: 'user', content: clean };
    const nextHistory = [...copilotMessages, userMsg];
    setCopilotMessages(nextHistory);
    setCopilotInput('');
    setCopilotBusy(true);

    try {
      const res = await apiPostJson<{ reply: string }>(
        '/api/roadmap/copilot-chat',
        {
          roadmapTitle: activeRoadmap.title,
          roadmapGoal: activeRoadmap.goal,
          projectTitle: selectedProject?.title,
          milestoneTitle: selectedMilestone?.title,
          milestoneConcept: selectedMilestone?.teachingConcept,
          mode: modeToUse,
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        },
        byok
      );
      setCopilotMessages((prev) => [
        ...prev,
        { id: `a_${Date.now()}`, role: 'assistant', content: res.reply },
      ]);
    } catch (err) {
      setCopilotMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          content: err instanceof Error ? err.message : 'Could not reach AI Copilot right now. Try again in a moment.',
        },
      ]);
    } finally {
      setCopilotBusy(false);
    }
  };

  const handleCompleteMilestone = () => {
    if (!selectedMilestone) return;
    const check = canCompleteMilestone(activeRoadmap, selectedMilestone.id, todayKey, stretchOverride);
    if (!check.allowed) {
      setLimitNotice(check.reason);
      onMascotReact('Pacing Guard', check.reason || 'Daily limit reached.', 'warning');
      return;
    }
    const updated = applyMilestoneCompletion(
      activeRoadmap,
      selectedMilestone.id,
      todayKey,
      reflectionInput.trim() || undefined,
      troubleshootingInput.trim() || undefined
    );
    onSetRoadmap(updated);
    setReflectionInput('');
    setTroubleshootingInput('');
    setLimitNotice(null);
    onMascotReact('Milestone Complete', `Logged "${selectedMilestone.title}" to your portfolio!`, 'celebrate');
  };

  const handleDownloadStarterZip = async () => {
    if (!selectedProject) return;
    setScaffoldBusy(true);
    try {
      let files = selectedProject.scaffoldFiles ?? [];
      if (files.length === 0) {
        const res = await apiPostJson<{ files: Array<{ path: string; language: string; content: string }> }>(
          '/api/roadmap/scaffold',
          {
            projectTitle: selectedProject.title,
            summary: selectedProject.summary,
            techStack: selectedProject.techStack,
            milestones: selectedProject.milestones,
          },
          byok
        );
        files = res.files;
      }

      const zip = new JSZip();
      for (const f of files) {
        zip.file(sanitizeRelativeFilePath(f.path), f.content);
      }
      const origin = window.location.origin;
      zip.file('.vscode/mcp.json', buildVsCodeMcpConfig(origin, mcpToken));
      zip.file('ahaboard-mcp-bridge.mjs', buildLocalMcpBridgeScript(origin, mcpToken));
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${selectedProject.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (err instanceof ClientApiError && err.isByokRecoverable) {
        onByokNeeded(err, () => void handleDownloadStarterZip());
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to package starter kit.');
      }
    } finally {
      setScaffoldBusy(false);
    }
  };

  const handlePushToGithub = async () => {
    if (!selectedProject || githubPushBusy) return;
    setGithubPushBusy(true);
    setErrorMsg(null);
    try {
      const files = selectedProject.scaffoldFiles?.length
        ? selectedProject.scaffoldFiles
        : [{ path: 'README.md', language: 'markdown', content: `# ${selectedProject.title}\n\n${selectedProject.summary}\n` }];
      const res = await apiPostJson<{ repoUrl?: string; htmlUrl?: string }>(
        '/api/roadmap/export-github',
        {
          repoName: selectedProject.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48),
          description: selectedProject.summary,
          files,
        },
        byok
      );
      const createdUrl = res.repoUrl || res.htmlUrl || '';
      setGithubRepoUrl(createdUrl);
      onMascotReact('Pushed to GitHub', `Created repository ${createdUrl}`, 'celebrate');
    } catch (err) {
      if (err instanceof ClientApiError && err.isByokRecoverable) {
        onByokNeeded(err, () => void handlePushToGithub(), 'github');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'GitHub push failed.');
      }
    } finally {
      setGithubPushBusy(false);
    }
  };

  const copyText = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedLabel(label);
      window.setTimeout(() => setCopiedLabel(null), 1600);
    } catch {
      // Ignore
    }
  };

  const videos = (selectedMilestone?.resources ?? []).filter((r) => r.type === 'video');
  const studyDocs = (selectedMilestone?.resources ?? []).filter((r) => r.type !== 'video');

  if (isGeneratingPlan) {
    const modeTitle =
      (pendingPlanMeta?.planMode ?? splitInitPayload?.planMode) === 'single_project'
        ? 'Single Side Project Blueprint'
        : (pendingPlanMeta?.planMode ?? splitInitPayload?.planMode) === 'course_x_project'
          ? 'Course × Project Curriculum'
          : 'Multi-Project Learning Roadmap';
    return (
      <PreppingScreen
        variant="roadmap"
        topic={pendingPlanMeta?.topic || splitInitPayload?.topic || 'Custom Learning Roadmap'}
        subtitle={modeTitle}
        onCancel={() => {
          genTokenRef.current += 1;
          onSetGeneratingPlan(false);
        }}
      />
    );
  }

  if (studioMode === 'create_split' && splitInitPayload) {
    return (
      <RoadmapSplitBuilder
        initialTopic={splitInitPayload.topic}
        planMode={splitInitPayload.planMode}
        initialAttachmentText={splitInitPayload.attachmentText}
        byok={byok}
        isGeneratingPlan={isGeneratingPlan}
        errorNotice={errorMsg}
        onCancel={() => setStudioMode('discover')}
        onOpenCatalogItem={handleOpenCatalogItem}
        onGenerateFinalPlan={handleGenerateParallelPlan}
        onByokNeeded={(err, retry) => onByokNeeded(err, retry, 'nvidia')}
      />
    );
  }

  // VIEW 2: Clean NextWork.ai Split-Screen Workspace & VS Code Studio
  if (studioMode === 'workspace') {
    const modeTag =
      activeRoadmap.planMode === 'single_project'
        ? 'Side Project'
        : activeRoadmap.planMode === 'course_x_project'
          ? 'Course × Project'
          : 'Multi-Project Roadmap';
    const refreshedLabel = new Date().toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: '2-digit',
    });

    return (
      <div
        data-testid="nextwork-split-workspace"
        className="nw-shell min-h-[calc(100vh-4rem)] flex flex-col lg:flex-row"
      >
        {/* LEFT PANE (~33%): Exact NextWork Obsidian Sidebar */}
        {!sidebarCollapsed && (
          <aside className="nw-sidebar w-full lg:w-[34%] xl:w-[31%] lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] border-b lg:border-b-0 lg:border-r flex flex-col justify-between p-5 sm:p-6">
            <div className="flex-1 overflow-y-auto pr-1 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                {copilotMessages.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setCopilotMessages([])}
                    className="text-[11px] font-medium text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
                  >
                    Clear chat
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(true)}
                  aria-label="Collapse Copilot sidebar"
                  className="p-1.5 rounded-md text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] hover:bg-[var(--nw-card-matte)]"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              </div>

              {copilotMessages.length === 0 ? (
                <div className="my-auto py-8 space-y-8">
                  <div className="space-y-1.5">
                    <h2 className="font-display text-2xl sm:text-[27px] font-normal leading-[1.25] text-[var(--nw-editorial-ink)]">
                      Welcome {firstName}!
                      <br />
                      How can I help you today?
                    </h2>
                  </div>

                  {/* NextWork-style Crisp Rectangular Border Action Prompts with ArrowUpRight */}
                  <div className="space-y-2.5 pt-6">
                    {[
                      {
                        label: `Tell me about this ${activeRoadmap.planMode === 'single_project' ? 'project' : 'roadmap'}`,
                        prompt: `Give me a concise practical breakdown of "${activeRoadmap.title}" and how each milestone connects.`,
                        mode: 'ask' as const,
                      },
                      {
                        label: 'Quiz me on this project',
                        prompt: `Quiz me with one sharp conceptual question about "${selectedMilestone?.title || activeRoadmap.title}".`,
                        mode: 'quiz' as const,
                      },
                      {
                        label: 'My goal is...',
                        prompt: 'Help me tailor my daily study pace and key focus areas for this roadmap so I ship faster.',
                        mode: 'coach' as const,
                      },
                    ].map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => void sendCopilotMessage(item.prompt, item.mode)}
                        className="w-full px-4 py-2.5 rounded-lg nw-outline-btn text-left text-xs sm:text-[13px] font-normal flex items-center justify-between gap-2"
                      >
                        <span>{item.label}</span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)] shrink-0" />
                      </button>
                    ))}

                    {selectedMilestone && (
                      <button
                        type="button"
                        onClick={() => void onTeachOnBoard(selectedMilestone.boardPrompt)}
                        className="w-full px-4 py-2.5 rounded-lg nw-matte-box hover:border-[var(--nw-hairline-strong)] text-left text-xs sm:text-[13px] font-medium text-[var(--nw-accent)] flex items-center justify-between gap-2 transition-colors"
                      >
                        <span className="truncate">Teach “{selectedMilestone.title}” on Board</span>
                        <Play className="w-3.5 h-3.5 shrink-0" />
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3 py-4 my-auto">
                  {copilotMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={msg.role === 'user' ? 'flex justify-end' : 'flex items-start gap-2.5'}
                    >
                      <div
                        className={`rounded-xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap ${
                          msg.role === 'user'
                            ? 'max-w-[85%] nw-matte-box text-[var(--nw-editorial-ink)]'
                            : 'w-full text-[var(--nw-editorial-ink)] border-l-2 border-[var(--nw-hairline-strong)] pl-3'
                        }`}
                      >
                        {msg.content}
                      </div>
                    </div>
                  ))}
                  {copilotBusy && (
                    <div className="flex items-center gap-2 text-xs text-[var(--nw-editorial-muted)] pl-1">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--nw-accent)]" />
                      <span>Thinking with your roadmap context…</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Bottom Matte Composer (matches screenshot 1) */}
            <div className="pt-3 space-y-2.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendCopilotMessage(copilotInput);
                }}
                className="rounded-xl nw-matte-box p-3 space-y-3"
              >
                <input
                  ref={copilotInputRef}
                  type="text"
                  value={copilotInput}
                  onChange={(e) => setCopilotInput(e.target.value)}
                  placeholder="Ask anything"
                  aria-label="Ask AI Copilot anything"
                  className="w-full bg-transparent text-xs sm:text-sm text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCreatorOpen(true)}
                      title="Create new track"
                      aria-label="Create new track"
                      className="p-1 rounded-md text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                    <select
                      value={copilotMode}
                      onChange={(e) => setCopilotMode(e.target.value as 'ask' | 'quiz' | 'coach')}
                      aria-label="Copilot mode"
                      className="bg-transparent text-[12px] font-medium text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] focus:outline-none cursor-pointer"
                    >
                      <option value="ask">Ask mode</option>
                      <option value="quiz">Quiz mode</option>
                      <option value="coach">Coach mode</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={!copilotInput.trim() || copilotBusy}
                    aria-label="Send copilot question"
                    className="p-1.5 rounded-lg nw-outline-btn disabled:opacity-35"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                </div>
              </form>
            </div>
          </aside>
        )}

        {/* RIGHT PANE (~68%): Clean NextWork Editorial Reading Canvas */}
        <div className="flex-1 bg-[var(--nw-canvas-bg)] flex flex-col xl:flex-row relative">
          <div className="flex-1 px-6 sm:px-10 lg:px-14 pt-6 pb-28 overflow-y-auto">
            <div className="max-w-[740px] mx-auto space-y-8">
              {/* Top Slim Bar: Back + Thin Progress Line + Track Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 flex-1 min-w-[220px]">
                  {sidebarCollapsed && (
                    <button
                      type="button"
                      onClick={() => setSidebarCollapsed(false)}
                      aria-label="Open Copilot sidebar"
                      className="p-1.5 rounded-md text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] hover:bg-[var(--nw-card-matte)]"
                    >
                      <PanelLeft className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setStudioMode('discover')}
                    aria-label="All Roadmaps and Projects"
                    className="inline-flex items-center gap-1.5 text-xs text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] shrink-0"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="flex-1 h-[3px] rounded-full bg-[var(--nw-hairline)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--nw-editorial-ink)] transition-all duration-500"
                      style={{ width: `${Math.max(4, overallProgress.percent)}%` }}
                    />
                  </div>
                  <span className="text-[11px] font-mono-tabular text-[var(--nw-editorial-muted)] shrink-0">
                    {overallProgress.completedMilestones}/{overallProgress.totalMilestones}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setStretchOverride((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      stretchOverride
                        ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] border-[var(--nw-pill-active-bg)]'
                        : 'nw-outline-btn'
                    }`}
                  >
                    {stretchOverride ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                    {stretchOverride ? 'Stretch On' : 'Pacing Guard'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkDrawerOpen((w) => !w)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg nw-outline-btn text-xs font-medium"
                  >
                    {workDrawerOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRight className="w-3.5 h-3.5" />}
                    Your Work
                  </button>
                  <button
                    type="button"
                    data-testid="nw-open-creator-modal"
                    onClick={() => setCreatorOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold hover:opacity-90"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Create New
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-lg px-4 py-3 text-xs border border-rose-500/40 bg-rose-950/35 text-rose-200"
                >
                  {errorMsg}
                </div>
              )}

              {/* Editorial Track Header (Pure rectangular tag + Fraunces H1 + Subtitle + Bookmark/Starter ZIP) */}
              <div className="space-y-4 pt-2">
                <div className="inline-flex items-center px-2.5 py-0.5 rounded-md border border-[var(--nw-hairline-strong)] text-xs font-medium text-[var(--nw-editorial-ink)]">
                  {modeTag}
                </div>

                <div className="space-y-2">
                  <h1 className="font-display text-3xl sm:text-[42px] font-semibold tracking-tight leading-[1.1] text-[var(--nw-editorial-ink)]">
                    {activeRoadmap.title}
                  </h1>
                  <p className="text-sm sm:text-[15px] text-[var(--nw-editorial-muted)] leading-relaxed">
                    {activeRoadmap.goal}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <div className="w-9 h-9 rounded-full border border-[var(--nw-hairline-strong)] flex items-center justify-center text-[var(--nw-editorial-muted)]">
                    <Medal className="w-4 h-4" />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Bookmark roadmap"
                      onClick={() => setBookmarkedWorkspace((b) => !b)}
                      className="w-9 h-9 rounded-full border border-[var(--nw-hairline-strong)] flex items-center justify-center hover:border-[var(--nw-editorial-muted)] transition-colors"
                    >
                      <Heart className={`w-4 h-4 ${bookmarkedWorkspace ? 'fill-rose-500 text-rose-500' : 'text-[var(--nw-editorial-muted)]'}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadStarterZip()}
                      disabled={scaffoldBusy}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full nw-outline-btn text-xs font-medium"
                    >
                      <FolderArchive className="w-3.5 h-3.5 text-[var(--nw-accent)]" />
                      {scaffoldBusy ? 'Zipping…' : 'Starter ZIP'}
                    </button>
                  </div>
                </div>

                {/* Crisp 2x3 Unboxed Metadata Strip (exact match to NextWork screenshot) */}
                <div className="border-t border-b border-[var(--nw-hairline)] py-5 grid grid-cols-1 sm:grid-cols-3 gap-y-4 gap-x-6 text-xs">
                  <div className="flex items-center gap-2.5">
                    <Terminal className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
                    <span className="font-semibold uppercase tracking-wider text-[11px]">Difficulty</span>
                    <span className="text-[var(--nw-editorial-muted)]">{activeRoadmap.difficulty}</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Clock className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
                    <span className="font-semibold uppercase tracking-wider text-[11px]">Time</span>
                    <span className="text-[var(--nw-editorial-muted)]">{totalEstimatedMins} Min</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Calendar className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
                    <span className="font-semibold uppercase tracking-wider text-[11px]">Refreshed</span>
                    <span className="text-[var(--nw-editorial-muted)]">{refreshedLabel}</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <DollarSign className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
                    <span className="font-semibold uppercase tracking-wider text-[11px]">Cost</span>
                    <span className="text-[var(--nw-editorial-muted)]">Free</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Layers className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
                    <span className="font-semibold uppercase tracking-wider text-[11px]">Stack</span>
                    <span className="text-[var(--nw-editorial-muted)] truncate">{combinedStack.join(', ') || 'Full-Stack'}</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Award className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
                    <span className="font-semibold uppercase tracking-wider text-[11px]">Pace</span>
                    <span className="text-[var(--nw-editorial-muted)]">
                      {dailyUsage.tasksCompletedToday}/{activeRoadmap.dailyTaskCap} · {weeklyUsage.hoursCompletedThisWeek}/{activeRoadmap.weeklyHourCap}h wk
                    </span>
                  </div>
                </div>
              </div>

              {/* 30 Second Summary */}
              <section className="space-y-2.5">
                <h2 className="font-display text-2xl sm:text-[28px] font-semibold text-[var(--nw-editorial-ink)]">
                  30 Second Summary
                </h2>
                <p className="text-sm sm:text-[15px] text-[var(--nw-editorial-muted)] leading-relaxed">
                  {selectedProject?.summary || activeRoadmap.goal}{' '}
                  This {activeRoadmap.projects.length > 1 ? `${activeRoadmap.projects.length}-project roadmap` : 'hands-on project'} pairs curated video walkthroughs and official docs with live AI whiteboard lessons and VS Code MCP synchronization.
                </p>
              </section>

              {/* MAIN TAB CONTENT: Build & Study | VS Code MCP | Portfolio */}
              {studioTab === 'learn' && (
                <div className="space-y-7 pt-2 border-t border-[var(--nw-hairline)]">
                  {activeRoadmap.projects.length > 1 && (
                    <div className="space-y-2.5 pt-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nw-editorial-muted)]">
                        Roadmap Modules ({activeRoadmap.projects.length})
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {activeRoadmap.projects.map((proj, pIdx) => {
                          const active = proj.id === selectedProject?.id;
                          const doneCount = proj.milestones.filter((m) => m.status === 'completed').length;
                          return (
                            <button
                              key={proj.id}
                              type="button"
                              onClick={() => {
                                setSelectedProjectId(proj.id);
                                if (proj.milestones[0]) setSelectedMilestoneId(proj.milestones[0].id);
                              }}
                              className={`text-left p-4 rounded-xl border transition-colors space-y-1.5 ${
                                active
                                  ? 'nw-matte-box border-[var(--nw-editorial-ink)]'
                                  : 'border-[var(--nw-hairline)] hover:border-[var(--nw-hairline-strong)]'
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[var(--nw-editorial-muted)]">
                                <span>0{pIdx + 1} · {proj.weekRange}</span>
                                <span>{doneCount}/{proj.milestones.length}</span>
                              </div>
                              <p className="text-sm font-medium leading-snug">{proj.title}</p>
                              <p className="text-[11px] text-[var(--nw-editorial-muted)] truncate">
                                {(proj.techStack ?? []).slice(0, 3).join(' · ')}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {selectedProject && (
                    <div className="space-y-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nw-editorial-muted)]">
                        Milestones · {selectedProject.title}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {selectedProject.milestones.map((m, idx) => {
                          const active = m.id === selectedMilestone?.id;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                setSelectedMilestoneId(m.id);
                                setShowAnswerHint(false);
                                setLimitNotice(null);
                              }}
                              className={`text-left p-3.5 rounded-xl border flex items-start gap-2.5 transition-colors ${
                                active
                                  ? 'nw-matte-box border-[var(--nw-editorial-ink)]'
                                  : 'border-[var(--nw-hairline)] hover:border-[var(--nw-hairline-strong)]'
                              }`}
                            >
                              <CheckCircle2
                                className={`w-4 h-4 shrink-0 mt-0.5 ${
                                  m.status === 'completed' ? 'text-emerald-400' : 'text-[var(--nw-editorial-muted)]'
                                }`}
                              />
                              <div className="min-w-0">
                                <p className="text-[11px] font-mono-tabular text-[var(--nw-editorial-muted)]">
                                  Step {idx + 1} · {m.estimatedMinutes}m
                                </p>
                                <p className="text-xs font-medium leading-snug">{m.title}</p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {selectedMilestone && (
                    <div className="rounded-xl border border-[var(--nw-hairline)] bg-[var(--nw-sidebar-bg)] p-6 space-y-6">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="space-y-1">
                          <p className="text-[11px] font-mono-tabular text-[var(--nw-editorial-muted)]">
                            Day {selectedMilestone.dayNumber} · Week {selectedMilestone.weekNumber} · {selectedMilestone.estimatedMinutes} min
                          </p>
                          <h3 className="font-display text-2xl font-semibold">{selectedMilestone.title}</h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => void onTeachOnBoard(selectedMilestone.boardPrompt)}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold hover:opacity-90 shrink-0"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Teach on Whiteboard
                        </button>
                      </div>

                      <p className="text-sm text-[var(--nw-editorial-ink)] leading-relaxed">{selectedMilestone.teachingConcept}</p>

                      <ul className="space-y-2 text-xs sm:text-[13px] text-[var(--nw-editorial-muted)]">
                        {selectedMilestone.teachingKeyPoints.map((pt, i) => (
                          <li key={i} className="flex items-start gap-2.5">
                            <span className="text-[var(--nw-accent)] font-mono-tabular">→</span>
                            <span>{pt}</span>
                          </li>
                        ))}
                      </ul>

                      <div className="pt-5 border-t border-[var(--nw-hairline)] grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nw-editorial-muted)] flex items-center gap-1.5">
                            <Video className="w-3.5 h-3.5" />
                            Video Walkthroughs
                          </p>
                          {(videos.length > 0 ? videos : selectedMilestone.resources.slice(0, 1)).map((vid) => (
                            <a
                              key={vid.id}
                              href={toSafeHttpUrl(vid.url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block p-3.5 rounded-lg nw-outline-btn space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs font-medium">
                                <span className="truncate">{vid.title}</span>
                                <ExternalLink className="w-3.5 h-3.5 shrink-0 text-[var(--nw-editorial-muted)]" />
                              </div>
                              <p className="text-[11px] text-[var(--nw-editorial-muted)] line-clamp-2">{vid.summary}</p>
                            </a>
                          ))}
                        </div>

                        <div className="space-y-2">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nw-editorial-muted)] flex items-center gap-1.5">
                            <BookOpen className="w-3.5 h-3.5" />
                            Reference Docs
                          </p>
                          {(studyDocs.length > 0 ? studyDocs : selectedMilestone.resources).map((docItem) => (
                            <a
                              key={docItem.id}
                              href={toSafeHttpUrl(docItem.url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block p-3.5 rounded-lg nw-outline-btn space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs font-medium">
                                <span className="truncate">{docItem.title}</span>
                                <ExternalLink className="w-3.5 h-3.5 shrink-0 text-[var(--nw-editorial-muted)]" />
                              </div>
                              <p className="text-[11px] text-[var(--nw-editorial-muted)] line-clamp-2">{docItem.summary}</p>
                            </a>
                          ))}
                        </div>
                      </div>

                      <div className="pt-5 border-t border-[var(--nw-hairline)] space-y-2.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nw-editorial-muted)]">
                          Hands-On Build Steps
                        </p>
                        <ul className="divide-y divide-[var(--nw-hairline)] border border-[var(--nw-hairline)] rounded-lg">
                          {selectedMilestone.codingTasks.map((task, idx) => (
                            <li key={idx} className="px-3.5 py-2.5 text-xs sm:text-[13px] flex items-center gap-2.5">
                              <Code2 className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)] shrink-0" />
                              <span>{task}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="pt-5 border-t border-[var(--nw-hairline)] space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs sm:text-sm font-medium">
                            Check: {selectedMilestone.checkQuestion}
                          </p>
                          <button
                            type="button"
                            onClick={() => setShowAnswerHint((v) => !v)}
                            className="text-xs text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] underline underline-offset-4 shrink-0"
                          >
                            {showAnswerHint ? 'Hide hint' : 'Reveal hint'}
                          </button>
                        </div>
                        {showAnswerHint && (
                          <p className="text-xs nw-matte-box rounded-lg p-3 text-[var(--nw-editorial-muted)]">
                            {selectedMilestone.checkAnswerHint}
                          </p>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input
                            type="text"
                            value={reflectionInput}
                            onChange={(e) => setReflectionInput(e.target.value)}
                            placeholder="What did you ship or discover?"
                            className="px-3.5 py-2 rounded-lg nw-matte-box text-xs text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={troubleshootingInput}
                            onChange={(e) => setTroubleshootingInput(e.target.value)}
                            placeholder="Any bug/fix to remember?"
                            className="px-3.5 py-2 rounded-lg nw-matte-box text-xs text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
                          />
                        </div>

                        {limitNotice && (
                          <p className="text-xs rounded-lg px-3.5 py-2.5 border border-amber-500/40 bg-amber-950/30 text-amber-200">
                            {limitNotice}
                          </p>
                        )}

                        <button
                          type="button"
                          onClick={handleCompleteMilestone}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold hover:opacity-90"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {selectedMilestone.status === 'completed' ? 'Completed' : 'Log Milestone & Update Work'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {studioTab === 'vscode' && selectedProject && (
                <div className="pt-4 border-t border-[var(--nw-hairline)] space-y-6">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border border-[var(--nw-hairline-strong)] text-[11px] font-medium text-[var(--nw-editorial-muted)]">
                        <ShieldCheck className="w-3 h-3 text-emerald-400" />
                        EGM Path &amp; Secret Audited
                      </span>
                      <h2 className="font-display text-2xl font-semibold pt-1">VS Code MCP &amp; Starter Repository</h2>
                      <p className="text-xs text-[var(--nw-editorial-muted)]">
                        Download the runnable starter kit pre-wired with `.vscode/mcp.json`, or export directly to GitHub.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDownloadStarterZip()}
                        disabled={scaffoldBusy}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold hover:opacity-90"
                      >
                        <FolderArchive className="w-3.5 h-3.5" />
                        {scaffoldBusy ? 'Packaging…' : 'Download Starter .ZIP'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePushToGithub()}
                        disabled={githubPushBusy}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg nw-outline-btn text-xs font-medium"
                      >
                        <Github className="w-3.5 h-3.5" />
                        {githubPushBusy ? 'Pushing…' : 'Push to GitHub'}
                        <ArrowUpRight className="w-3 h-3 text-[var(--nw-editorial-muted)]" />
                      </button>
                    </div>
                  </div>

                  {githubRepoUrl && (
                    <p className="text-xs text-emerald-400">
                      Repository created:{' '}
                      <a href={toSafeHttpUrl(githubRepoUrl)} target="_blank" rel="noopener noreferrer" className="underline">
                        {githubRepoUrl}
                      </a>
                    </p>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-medium">
                        <span className="flex items-center gap-1.5 text-[var(--nw-editorial-ink)]">
                          <FileCode2 className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)]" />
                          .vscode/mcp.json
                        </span>
                        <button
                          type="button"
                          onClick={() => void copyText('mcp', buildVsCodeMcpConfig(window.location.origin, mcpToken))}
                          className="inline-flex items-center gap-1 text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
                        >
                          <Copy className="w-3 h-3" />
                          {copiedLabel === 'mcp' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <pre className="rounded-xl bg-[var(--nw-code-bg)] border border-[var(--nw-hairline)] p-4 text-xs font-mono-tabular text-[#E5E0D8] overflow-x-auto">
                        {buildVsCodeMcpConfig(window.location.origin, mcpToken)}
                      </pre>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-medium">
                        <span className="text-[var(--nw-editorial-ink)]">ahaboard-mcp-bridge.mjs</span>
                        <button
                          type="button"
                          onClick={() =>
                            void copyText('bridge', buildLocalMcpBridgeScript(window.location.origin, mcpToken))
                          }
                          className="inline-flex items-center gap-1 text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
                        >
                          <Download className="w-3 h-3" />
                          {copiedLabel === 'bridge' ? 'Copied' : 'Copy Script'}
                        </button>
                      </div>
                      <pre className="rounded-xl bg-[var(--nw-code-bg)] border border-[var(--nw-hairline)] p-4 text-xs font-mono-tabular text-[#E5E0D8] overflow-x-auto max-h-[240px]">
                        {buildLocalMcpBridgeScript(window.location.origin, mcpToken)}
                      </pre>
                    </div>
                  </div>
                </div>
              )}

              {studioTab === 'portfolio' && (
                <div className="pt-4 border-t border-[var(--nw-hairline)] space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-2xl font-semibold">Proof-of-Work Summary</h2>
                    <button
                      type="button"
                      onClick={() => void copyText('portfolio', portfolioMarkdown)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg nw-outline-btn text-xs font-medium"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copiedLabel === 'portfolio' ? 'Copied Markdown' : 'Copy Markdown'}
                    </button>
                  </div>
                  <pre className="rounded-xl bg-[var(--nw-code-bg)] border border-[var(--nw-hairline)] p-5 text-xs font-mono-tabular text-[#E5E0D8] whitespace-pre-wrap">
                    {portfolioMarkdown}
                  </pre>
                </div>
              )}
            </div>

            {/* Subtle Right-Edge Tick Rail (matches NextWork screenshot 2) */}
            <div
              aria-hidden="true"
              className="hidden xl:flex flex-col gap-2.5 fixed right-4 top-1/2 -translate-y-1/2 z-10 pointer-events-none"
            >
              {['Summary', 'Modules', 'Steps', 'VS Code', 'Work'].map((_, i) => (
                <span
                  key={i}
                  className={`h-[2px] rounded-full transition-all ${
                    i === (studioTab === 'learn' ? 2 : studioTab === 'vscode' ? 3 : 4)
                      ? 'w-5 bg-[var(--nw-editorial-ink)]'
                      : 'w-3 bg-[var(--nw-hairline-strong)]'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Optional Right-Side "Your Work" Drawer (matches NextWork screenshot 2!) */}
          {workDrawerOpen && (
            <aside className="w-full xl:w-[330px] border-t xl:border-t-0 xl:border-l border-[var(--nw-hairline)] bg-[var(--nw-sidebar-bg)] p-5 space-y-5 shrink-0">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--nw-editorial-ink)]">Your Work</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copyText('portfolio', portfolioMarkdown)}
                    className="px-2.5 py-1 rounded-md nw-outline-btn text-[11px]"
                  >
                    {copiedLabel === 'portfolio' ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkDrawerOpen(false)}
                    aria-label="Close Your Work panel"
                    className="p-1 text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
                  >
                    <PanelRightClose className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--nw-hairline)] bg-[var(--nw-canvas-bg)] p-5 text-center space-y-3">
                <p className="font-display text-lg font-semibold uppercase tracking-tight leading-snug">
                  {activeRoadmap.title}
                </p>
                <p className="text-[11px] text-[var(--nw-editorial-muted)]">
                  By {studentName} · {overallProgress.completedMilestones}/{overallProgress.totalMilestones} logged
                </p>
                <div className="pt-2 border-t border-[var(--nw-hairline)] text-left space-y-1.5">
                  <p className="text-[11px] font-medium text-[var(--nw-editorial-ink)]">Logged Proof-of-Work</p>
                  <p className="text-[11px] text-[var(--nw-editorial-muted)] line-clamp-6 whitespace-pre-wrap">
                    {portfolioMarkdown}
                  </p>
                </div>
              </div>
            </aside>
          )}

          {/* Floating Centered NextWork Bottom Action Dock */}
          <div className="fixed bottom-5 left-1/2 lg:left-[66%] -translate-x-1/2 z-20 inline-flex items-center gap-1.5 px-2 py-1.5 rounded-full bg-[var(--nw-dock-bg)] border border-[var(--nw-dock-border)] shadow-2xl">
            <span className="w-8 h-8 rounded-full border border-[var(--nw-hairline-strong)] flex items-center justify-center text-[var(--nw-editorial-ink)] shrink-0">
              <Compass className="w-4 h-4" />
            </span>
            <button
              type="button"
              onClick={() => {
                setSidebarCollapsed(false);
                window.setTimeout(() => copilotInputRef.current?.focus(), 60);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Ask
            </button>
            <button
              type="button"
              onClick={() => setStudioTab('learn')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                studioTab === 'learn'
                  ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)]'
                  : 'text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--nw-accent)]" />
              Build &amp; Study
            </button>
            <button
              type="button"
              onClick={() => setStudioTab('vscode')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
                studioTab === 'vscode'
                  ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)]'
                  : 'text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              VS Code MCP
            </button>
            <button
              type="button"
              onClick={() => setStudioTab('portfolio')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
                studioTab === 'portfolio'
                  ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)]'
                  : 'text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]'
              }`}
            >
              <Award className="w-3.5 h-3.5" />
              Portfolio
            </button>
          </div>
        </div>

        <RoadmapCreatorModal
          open={creatorOpen}
          byok={byok}
          onClose={() => setCreatorOpen(false)}
          onContinue={(payload) => {
            setCreatorOpen(false);
            setSplitInitPayload({
              topic: payload.topic,
              planMode: payload.planMode,
              attachmentText: payload.attachmentText,
            });
            setStudioMode('create_split');
          }}
        />
      </div>
    );
  }

  // VIEW 3: Clean NextWork.ai Discovery Catalog (Zero noisy backdrops!)
  return (
    <div className="nw-shell min-h-[calc(100vh-4rem)] pb-20">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-10 space-y-10">
        <header className="space-y-4 border-b border-[var(--nw-hairline)] pb-8">
          <div className="inline-flex px-2.5 py-0.5 rounded-md border border-[var(--nw-hairline-strong)] text-xs font-medium text-[var(--nw-editorial-muted)]">
            Roadmaps &amp; Projects
          </div>
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <h1 className="font-display text-3xl sm:text-[44px] font-semibold tracking-tight leading-[1.08]">
                Hands-on Projects &amp; Learning Roadmaps
              </h1>
              <p className="text-sm sm:text-[15px] text-[var(--nw-editorial-muted)] leading-relaxed">
                Open any track in our split-screen AI workspace — Copilot on the left, live build guide and VS Code MCP starter kit on the right.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setStudioMode('workspace')}
                className="px-4 py-2 rounded-lg nw-outline-btn text-xs font-medium"
              >
                Open Split Workspace
              </button>
              <button
                type="button"
                data-testid="nw-open-creator-modal"
                onClick={() => setCreatorOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold hover:opacity-90"
              >
                <Plus className="w-3.5 h-3.5" />
                Create Roadmap or Project
              </button>
            </div>
          </div>
        </header>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-lg px-4 py-3 text-xs border border-rose-500/40 bg-rose-950/35 text-rose-200"
          >
            {errorMsg}
          </div>
        )}

        {/* Crisp Filter + Search Row */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'all' as const, label: 'All Tracks' },
              { id: 'single_project' as const, label: 'Side Projects' },
              { id: 'course_x_project' as const, label: 'Course × Project' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setModeFilter(f.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors border ${
                  modeFilter === f.id
                    ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] border-[var(--nw-pill-active-bg)]'
                    : 'nw-outline-btn text-[var(--nw-editorial-muted)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)] absolute left-3 top-3" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search roadmaps or projects…"
              className="w-full pl-9 pr-3.5 py-2 rounded-lg nw-matte-box text-xs text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
            />
          </div>
        </div>

        {roadmap && (
          <div className="rounded-xl p-5 nw-matte-box flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[11px] font-mono-tabular uppercase tracking-wider text-[var(--nw-accent)]">
                Active Custom Track · {roadmap.planMode === 'single_project' ? 'Side Project' : 'Course × Project'}
              </p>
              <h2 className="font-display text-lg font-semibold">{roadmap.title}</h2>
              <p className="text-xs text-[var(--nw-editorial-muted)]">
                {overallProgress.completedMilestones}/{overallProgress.totalMilestones} milestones completed ({overallProgress.percent}%)
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStudioMode('workspace')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold"
            >
              Continue in Split Studio
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Crisp 3-Column Editorial Project Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredCatalog.map((item) => (
            <article
              key={item.id}
              className="rounded-xl border border-[var(--nw-hairline)] bg-[var(--nw-sidebar-bg)] overflow-hidden flex flex-col justify-between hover:border-[var(--nw-hairline-strong)] transition-colors"
            >
              <div>
                <div className="relative h-44 overflow-hidden border-b border-[var(--nw-hairline)]">
                  <img
                    src={item.coverImage}
                    alt={item.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    aria-label={`Bookmark ${item.title}`}
                    onClick={() => setBookmarkedCatalog((p) => ({ ...p, [item.id]: !p[item.id] }))}
                    className="absolute top-3 right-3 w-8 h-8 rounded-full bg-[var(--nw-canvas-bg)]/85 border border-[var(--nw-hairline)] flex items-center justify-center"
                  >
                    <Heart className={`w-3.5 h-3.5 ${bookmarkedCatalog[item.id] ? 'fill-rose-500 text-rose-500' : 'text-[var(--nw-editorial-ink)]'}`} />
                  </button>
                </div>

                <div className="p-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tabular uppercase tracking-wider text-[var(--nw-editorial-muted)]">
                    <span>{item.difficulty}</span>
                    <span>{item.durationLabel}</span>
                  </div>
                  <h3 className="font-display text-lg font-semibold leading-snug">{item.title}</h3>
                  <p className="text-xs text-[var(--nw-editorial-muted)]">
                    {item.author} · {item.completions} completions · {item.publishedDate}
                  </p>
                </div>
              </div>

              <div className="px-5 pb-5">
                <button
                  type="button"
                  onClick={() => handleOpenCatalogItem(item)}
                  className="w-full px-3.5 py-2.5 rounded-lg nw-outline-btn text-xs font-medium flex items-center justify-between"
                >
                  <span>Start {item.planMode === 'single_project' ? 'Side Project' : 'Course × Project'}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)]" />
                </button>
              </div>
            </article>
          ))}
        </div>
      </div>

      <RoadmapCreatorModal
        open={creatorOpen}
        byok={byok}
        onClose={() => setCreatorOpen(false)}
        onContinue={(payload) => {
          setCreatorOpen(false);
          setSplitInitPayload({
            topic: payload.topic,
            planMode: payload.planMode,
            attachmentText: payload.attachmentText,
          });
          setStudioMode('create_split');
        }}
      />
    </div>
  );
}
