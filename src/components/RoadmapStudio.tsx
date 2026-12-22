import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Award,
  BookOpen,
  CheckCircle2,
  CircleDot,
  Clock,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FolderArchive,
  Github,
  Heart,
  Layers,
  Loader2,
  Lock,
  MessageSquare,
  PanelLeft,
  PanelLeftClose,
  PanelRight,
  PanelRightClose,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Terminal,
  Unlock,
  Video,
  X,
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
  getMilestoneUiState,
  getNextIncompleteMilestone,
  getTodayDateKey,
} from '../utils/pacing';
import {
  buildLocalMcpBridgeScript,
  buildVsCodeMcpConfig,
  sanitizeRelativeFilePath,
  toSafeHttpUrl,
} from '../utils/whiteboardMath';
import { AppleScrollyCanvas, type ScrollyBeatChapter } from './AppleScrollyCanvas';
import { PreppingScreen } from './PreppingScreen';
import { RoadmapCreatorModal } from './RoadmapCreatorModal';
import { RoadmapSplitBuilder } from './RoadmapSplitBuilder';

const ROADMAP_CATALOG_CHAPTERS: ScrollyBeatChapter[] = [
  { id: 'catalog-hero', label: '01 · Overview', targetPercent: 0 },
  { id: 'catalog-tracks', label: '02 · Tracks', targetPercent: 0.65 },
];

const ROADMAP_WORKSPACE_CHAPTERS: ScrollyBeatChapter[] = [
  { id: 'ws-spotlight', label: '01 · Next Step', targetPercent: 0 },
  { id: 'ws-milestones', label: '02 · Milestones', targetPercent: 0.5 },
  { id: 'ws-details', label: '03 · Build', targetPercent: 0.92 },
];

const VSCODE_CHAPTERS: ScrollyBeatChapter[] = [
  { id: 'vs-bridge', label: '01 · Bridge', targetPercent: 0 },
  { id: 'vs-config', label: '02 · Config', targetPercent: 0.72 },
];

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
  isSignedIn?: boolean;
  isGeneratingPlan: boolean;
  onSetGeneratingPlan: (busy: boolean) => void;
  onSetRoadmap: (next: RoadmapPlan) => void;
  onTeachOnBoard: (prompt: string) => Promise<void>;
  onByokNeeded: (err: ClientApiError, retry: () => void, highlight?: 'nvidia' | 'tavily' | 'github') => void;
  onMascotReact: (mood: string, message: string, tone?: MascotTone) => void;
}

function isDefaultSampleRoadmap(plan: RoadmapPlan | null): boolean {
  if (!plan) return true;
  return plan.id === SAMPLE_ROADMAP.id || NEXTWORK_CATALOG_ITEMS.some((item) => item.roadmap.id === plan.id);
}

export function RoadmapStudio({
  roadmap,
  studentName,
  mcpToken,
  byok,
  initialSubTab = 'roadmap',
  isSignedIn = false,
  isGeneratingPlan,
  onSetGeneratingPlan,
  onSetRoadmap,
  onTeachOnBoard,
  onByokNeeded,
  onMascotReact,
}: RoadmapStudioProps) {
  const activeRoadmap = roadmap ?? SAMPLE_ROADMAP;
  const usingSampleTrack = isDefaultSampleRoadmap(roadmap);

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
  const [lastRetryAction, setLastRetryAction] = useState<(() => void) | null>(null);
  const genTokenRef = useRef(0);

  // Discover filters
  const [searchQuery, setSearchQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'single_project' | 'course_x_project' | 'bookmarked'>('all');
  const [bookmarkedCatalog, setBookmarkedCatalog] = useState<Record<string, boolean>>({});
  const [bookmarkedWorkspace, setBookmarkedWorkspace] = useState(Boolean(activeRoadmap.bookmarked));

  // Assistant layout: mobile uses Ask tab/sheet (defaults to Build & Study); desktop uses collapsible/resizable sidebar
  const [desktopSidebarMode, setDesktopSidebarMode] = useState<'collapsed' | 'compact' | 'wide'>('compact');
  const [mobileAskOpen, setMobileAskOpen] = useState(false);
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
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [studioTab, setStudioTab] = useState<'learn' | 'vscode' | 'portfolio'>(
    initialSubTab === 'vscode' ? 'vscode' : 'learn'
  );
  const [scaffoldBusy, setScaffoldBusy] = useState(false);
  const [githubPushBusy, setGithubPushBusy] = useState(false);
  const [githubRepoUrl, setGithubRepoUrl] = useState<string | null>(null);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [mcpSyncBusy, setMcpSyncBusy] = useState(false);
  const [mcpSyncStatus, setMcpSyncStatus] = useState<{ ok: boolean; text: string } | null>(null);

  // Assistant state
  const [copilotMode, setCopilotMode] = useState<'ask' | 'quiz' | 'coach'>('ask');
  const [copilotMessages, setCopilotMessages] = useState<CopilotMessage[]>([]);
  const [copilotInput, setCopilotInput] = useState('');
  const [copilotBusy, setCopilotBusy] = useState(false);
  const copilotInputRef = useRef<HTMLInputElement | null>(null);
  const milestoneCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setBookmarkedWorkspace(Boolean(activeRoadmap.bookmarked));
  }, [activeRoadmap.id, activeRoadmap.bookmarked]);

  useEffect(() => {
    if (!mobileAskOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileAskOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileAskOpen]);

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
  const nextIncomplete = useMemo(() => getNextIncompleteMilestone(activeRoadmap), [activeRoadmap]);
  const selectedMilestoneState = useMemo(
    () =>
      selectedMilestone
        ? getMilestoneUiState(activeRoadmap, selectedMilestone.id, todayKey, stretchOverride)
        : { state: 'current' as const, lockReason: null },
    [activeRoadmap, selectedMilestone, todayKey, stretchOverride]
  );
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
      if (modeFilter === 'bookmarked' && !bookmarkedCatalog[item.id]) return false;
      if (modeFilter === 'single_project' && item.planMode !== 'single_project') return false;
      if (modeFilter === 'course_x_project' && item.planMode !== 'course_x_project') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          item.difficulty.toLowerCase().includes(q) ||
          item.roadmap.goal.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [modeFilter, searchQuery, bookmarkedCatalog]);

  const firstName = studentName.split(' ')[0] || 'Builder';

  const handleOpenCatalogItem = (item: NextWorkCatalogItem) => {
    const cloned: RoadmapPlan = structuredClone(item.roadmap);
    onSetRoadmap(cloned);
    const next = getNextIncompleteMilestone(cloned);
    if (next) {
      setSelectedProjectId(next.project.id);
      setSelectedMilestoneId(next.milestone.id);
    }
    setCopilotMessages([]);
    setMobileAskOpen(false);
    setErrorMsg(null);
    setLastRetryAction(null);
    setLimitNotice(null);
    setSavedNotice(isSignedIn ? 'Sample track loaded and synced to your account.' : 'Sample track loaded in this browser.');
    setStudioMode('workspace');
    setStudioTab('learn');
    onMascotReact(
      item.planMode === 'single_project' ? 'Sample Project Open' : 'Sample Roadmap Open',
      `Opened "${item.title}" in Owlet Roadmaps.`,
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
    setLastRetryAction(null);
    setSavedNotice(null);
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
            content: `Generated "${res.roadmap.title}". Pick a milestone to study, ask a question, or teach it on Owlet Whiteboard.`,
          },
        ]);
        setSavedNotice(isSignedIn ? 'Roadmap generated and queued for cloud sync.' : 'Roadmap generated and saved in this browser.');
        setStudioMode('workspace');
        setStudioTab('learn');
        setMobileAskOpen(false);
        onMascotReact('Track Ready', `Built "${res.roadmap.title}" in Owlet Roadmaps.`, 'celebrate');
      } catch (err) {
        if (token !== genTokenRef.current) return;
        if (err instanceof ClientApiError && (err.isAuthRequired || err.isByokRecoverable)) {
          onByokNeeded(err, () => void run(), err.provider === 'host' ? 'nvidia' : err.provider || 'nvidia');
        } else {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to generate roadmap.');
          setLastRetryAction(() => () => void run());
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
          content: err instanceof Error ? err.message : 'Could not reach assistant right now. Try again in a moment.',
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
    setSavedNotice(
      isSignedIn
        ? `Logged "${selectedMilestone.title}" (syncing to your account).`
        : `Logged "${selectedMilestone.title}" locally in this browser.`
    );
    onMascotReact('Milestone Complete', `Logged "${selectedMilestone.title}".`, 'celebrate');
  };

  const handleToggleWorkspaceBookmark = () => {
    const nextVal = !bookmarkedWorkspace;
    setBookmarkedWorkspace(nextVal);
    onSetRoadmap({ ...activeRoadmap, bookmarked: nextVal });
    setSavedNotice(nextVal ? 'Bookmarked in this workspace.' : 'Removed bookmark.');
  };

  const handleJumpToNextMilestone = () => {
    if (!nextIncomplete) return;
    setSelectedProjectId(nextIncomplete.project.id);
    setSelectedMilestoneId(nextIncomplete.milestone.id);
    setStudioTab('learn');
    setMobileAskOpen(false);
    setShowAnswerHint(false);
    setLimitNotice(null);
    window.setTimeout(() => {
      milestoneCardRef.current?.scrollIntoView({ behavior: 'auto', block: 'start' });
    }, 40);
  };

  const handleDownloadStarterZip = async () => {
    if (!selectedProject) return;
    setScaffoldBusy(true);
    setErrorMsg(null);
    setLastRetryAction(null);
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
      setSavedNotice('Starter ZIP downloaded with VS Code MCP config.');
    } catch (err) {
      if (err instanceof ClientApiError && (err.isAuthRequired || err.isByokRecoverable)) {
        onByokNeeded(err, () => void handleDownloadStarterZip());
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to package starter kit.');
        setLastRetryAction(() => () => void handleDownloadStarterZip());
      }
    } finally {
      setScaffoldBusy(false);
    }
  };

  const handlePushToGithub = async () => {
    if (!selectedProject || githubPushBusy) return;
    setGithubPushBusy(true);
    setErrorMsg(null);
    setLastRetryAction(null);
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
      setSavedNotice('Exported starter repository to GitHub.');
      onMascotReact('Pushed to GitHub', `Created repository ${createdUrl}`, 'celebrate');
    } catch (err) {
      if (err instanceof ClientApiError && (err.isAuthRequired || err.isByokRecoverable)) {
        onByokNeeded(err, () => void handlePushToGithub(), 'github');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'GitHub export failed.');
        setLastRetryAction(() => () => void handlePushToGithub());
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

  const handleSyncMcpNow = async () => {
    if (mcpSyncBusy) return;
    setMcpSyncBusy(true);
    setMcpSyncStatus(null);
    try {
      const res = await apiPostJson<{ ok?: boolean }>(
        '/api/mcp/sync',
        { roadmap: activeRoadmap },
        byok,
        { Authorization: `Bearer ${mcpToken}` }
      );
      setMcpSyncStatus({
        ok: true,
        text: res.ok
          ? `Synced “${activeRoadmap.title}” to MCP server for VS Code.`
          : 'Workspace payload accepted by MCP server.',
      });
      onMascotReact('MCP Synced', 'Active roadmap synced to VS Code MCP endpoint.', 'celebrate');
    } catch (err) {
      setMcpSyncStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to sync with MCP endpoint right now.',
      });
    } finally {
      setMcpSyncBusy(false);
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

  const renderAssistantBody = (isMobileSheet: boolean) => (
    <div className="flex flex-col h-full justify-between">
      <div className="flex-1 overflow-y-auto space-y-4 pr-1">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--nw-hairline)]">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--nw-editorial-ink)]">Roadmap Assistant</p>
            <p className="text-[11px] text-[var(--nw-editorial-muted)] truncate">
              {selectedMilestone ? `Context: ${selectedMilestone.title}` : activeRoadmap.title}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {copilotMessages.length > 0 && (
              <button
                type="button"
                onClick={() => setCopilotMessages([])}
                className="px-2 min-h-[36px] text-[11px] font-medium text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
              >
                Clear
              </button>
            )}
            {isMobileSheet ? (
              <button
                type="button"
                onClick={() => setMobileAskOpen(false)}
                aria-label="Close Ask assistant"
                className="touch-target flex items-center justify-center rounded-lg text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] hover:bg-[var(--nw-card-matte)]"
              >
                <X className="w-4 h-4" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setDesktopSidebarMode((m) => (m === 'compact' ? 'wide' : 'compact'))
                  }
                  aria-label={desktopSidebarMode === 'wide' ? 'Make assistant narrower' : 'Make assistant wider'}
                  title={desktopSidebarMode === 'wide' ? 'Compact width' : 'Wide width'}
                  className="px-2 min-h-[36px] rounded-md text-[11px] font-medium nw-outline-btn"
                >
                  {desktopSidebarMode === 'wide' ? 'Compact' : 'Wide'}
                </button>
                <button
                  type="button"
                  onClick={() => setDesktopSidebarMode('collapsed')}
                  aria-label="Hide Assistant"
                  title="Hide Assistant"
                  className="touch-target flex items-center justify-center rounded-lg text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] hover:bg-[var(--nw-card-matte)]"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>

        {copilotMessages.length === 0 ? (
          <div className="space-y-4 py-2">
            <p className="text-sm text-[var(--nw-editorial-muted)] leading-relaxed">
              Hi {firstName}. Ask about the active milestone, get quizzed, or plan your next coding step. Live AI answers require sign-in or your own API key.
            </p>
            <div className="space-y-2">
              {[
                {
                  label: 'Summarize this milestone',
                  prompt: `Give me a concise practical breakdown of "${selectedMilestone?.title || activeRoadmap.title}" and what to build first.`,
                  mode: 'ask' as const,
                },
                {
                  label: 'Quiz me on this step',
                  prompt: `Quiz me with one sharp conceptual question about "${selectedMilestone?.title || activeRoadmap.title}".`,
                  mode: 'quiz' as const,
                },
                {
                  label: 'Plan my study pace',
                  prompt: 'Help me tailor my daily study pace and key focus areas for this roadmap.',
                  mode: 'coach' as const,
                },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => void sendCopilotMessage(item.prompt, item.mode)}
                  className="w-full px-3.5 min-h-[44px] rounded-lg nw-outline-btn text-left text-xs sm:text-[13px] font-medium flex items-center justify-between gap-2"
                >
                  <span>{item.label}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)] shrink-0" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3 py-1">
            {copilotMessages.map((msg) => (
              <div
                key={msg.id}
                className={msg.role === 'user' ? 'flex justify-end' : 'flex items-start'}
              >
                <div
                  className={`rounded-xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'max-w-[85%] nw-matte-box text-[var(--nw-editorial-ink)]'
                      : 'w-full text-[var(--nw-editorial-ink)] border-l-2 border-[var(--nw-accent)] pl-3'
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

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendCopilotMessage(copilotInput);
        }}
        className="mt-3 rounded-xl nw-matte-box p-3 space-y-2.5 shrink-0"
      >
        <input
          ref={copilotInputRef}
          type="text"
          value={copilotInput}
          onChange={(e) => setCopilotInput(e.target.value)}
          placeholder="Ask about your roadmap…"
          aria-label="Ask Roadmap Assistant"
          className="w-full min-h-[36px] bg-transparent text-sm text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
        />
        <div className="flex items-center justify-between gap-2">
          <select
            value={copilotMode}
            onChange={(e) => setCopilotMode(e.target.value as 'ask' | 'quiz' | 'coach')}
            aria-label="Assistant mode"
            className="bg-transparent min-h-[36px] text-xs font-medium text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] focus:outline-none cursor-pointer"
          >
            <option value="ask">Ask mode</option>
            <option value="quiz">Quiz mode</option>
            <option value="coach">Coach mode</option>
          </select>
          <button
            type="submit"
            disabled={!copilotInput.trim() || copilotBusy}
            aria-label="Send assistant message"
            className="touch-target flex items-center justify-center rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] disabled:opacity-35"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );

  // VIEW 2: Owlet Roadmaps Workspace (Mobile defaults to Build & Study; Desktop keeps collapsible/resizable Assistant)
  if (studioMode === 'workspace') {
    const modeTag =
      activeRoadmap.planMode === 'single_project'
        ? 'Side Project'
        : activeRoadmap.planMode === 'course_x_project'
          ? 'Course × Project'
          : 'Multi-Project Roadmap';

    const saveStatusLabel = usingSampleTrack
      ? 'Sample Track'
      : isSignedIn
        ? 'Saved locally · Cloud sync enabled'
        : 'Saved locally';

    return (
      <AppleScrollyCanvas
        frameSet="roadmaps"
        scrimVariant="workspace"
        chapters={initialSubTab === 'vscode' || studioTab === 'vscode' ? VSCODE_CHAPTERS : ROADMAP_WORKSPACE_CHAPTERS}
      >
      <div
        data-testid="nextwork-split-workspace"
        className="nw-shell min-h-[calc(100dvh-4rem)] flex flex-col lg:flex-row"
      >
        {/* Desktop Collapsible & Resizable Assistant Sidebar */}
        {desktopSidebarMode !== 'collapsed' && (
          <aside
            aria-label="Roadmap Assistant"
            className={`hidden lg:flex flex-col nw-sidebar sticky top-16 h-[calc(100dvh-4rem)] border-r p-5 shrink-0 transition-[width] duration-200 ${
              desktopSidebarMode === 'wide' ? 'w-[420px]' : 'w-[320px]'
            }`}
          >
            {renderAssistantBody(false)}
          </aside>
        )}

        {/* Primary Workspace Content */}
        <div className="flex-1 min-w-0 flex flex-col xl:flex-row">
          <div className="flex-1 min-w-0 px-4 sm:px-8 lg:px-10 pt-5 pb-28 lg:pb-12">
            <div className="max-w-[820px] mx-auto space-y-6 rounded-3xl p-4 sm:p-6 bg-[var(--card-bg)] backdrop-blur-md border border-[var(--border-subtle)] shadow-lg">
              {/* Top Workspace Control Bar (single clean surface) */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--nw-hairline)]">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileAskOpen(false);
                      setStudioMode('discover');
                    }}
                    aria-label="Back to Roadmap Catalog"
                    className="touch-target inline-flex items-center justify-center rounded-lg nw-outline-btn shrink-0"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  {desktopSidebarMode === 'collapsed' && (
                    <button
                      type="button"
                      onClick={() => setDesktopSidebarMode('compact')}
                      aria-label="Show Assistant"
                      className="hidden lg:inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-lg nw-outline-btn text-xs font-medium shrink-0"
                    >
                      <PanelLeft className="w-4 h-4" />
                      Show Assistant
                    </button>
                  )}
                  <div className="min-w-0 pl-1">
                    <p className="text-[11px] font-mono-tabular text-[var(--nw-editorial-muted)] truncate">
                      {overallProgress.completedMilestones}/{overallProgress.totalMilestones} milestones · {overallProgress.percent}%
                    </p>
                    <div className="w-28 sm:w-44 h-1.5 mt-1 rounded-full bg-[var(--nw-hairline)] overflow-hidden">
                      <div
                        className="h-full bg-[var(--nw-accent)] transition-all duration-300"
                        style={{ width: `${Math.max(overallProgress.percent > 0 ? 4 : 0, overallProgress.percent)}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStretchOverride((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-lg text-xs font-medium border transition-colors ${
                      stretchOverride
                        ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] border-[var(--nw-pill-active-bg)]'
                        : 'nw-outline-btn'
                    }`}
                  >
                    {stretchOverride ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                    <span>{stretchOverride ? 'Stretch On' : 'Pacing Guard'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkDrawerOpen((w) => !w)}
                    className="hidden sm:inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-lg nw-outline-btn text-xs font-medium"
                  >
                    {workDrawerOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRight className="w-3.5 h-3.5" />}
                    Your Work
                  </button>
                  <button
                    type="button"
                    data-testid="nw-open-creator-modal"
                    onClick={() => setCreatorOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold hover:opacity-90"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Create New
                  </button>
                </div>
              </div>

              {/* Desktop Workspace View Tabs (Single Navigation Surface) */}
              <div
                role="tablist"
                aria-label="Roadmap workspace sections"
                className="hidden lg:flex items-center gap-2 border-b border-[var(--nw-hairline)] pb-3"
              >
                {[
                  { id: 'learn' as const, label: 'Build & Study', Icon: BookOpen },
                  { id: 'vscode' as const, label: 'VS Code MCP', Icon: FileCode2 },
                  { id: 'portfolio' as const, label: 'Portfolio', Icon: Award },
                ].map(({ id, label, Icon }) => {
                  const active = studioTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setStudioTab(id)}
                      className={`inline-flex items-center gap-2 px-4 min-h-[44px] rounded-lg text-xs font-semibold transition-colors border ${
                        active
                          ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] border-[var(--nw-pill-active-bg)]'
                          : 'nw-outline-btn text-[var(--nw-editorial-muted)]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                    </button>
                  );
                })}
              </div>

              {/* Mobile Ask View / Sheet (never crowds Build & Study) */}
              {mobileAskOpen ? (
                <section
                  aria-label="Roadmap Assistant panel"
                  className="lg:hidden rounded-2xl border border-[var(--nw-hairline)] bg-[var(--nw-sidebar-bg)] p-4 min-h-[62dvh] flex flex-col"
                >
                  {renderAssistantBody(true)}
                </section>
              ) : (
                <>
                  {errorMsg && (
                    <div
                      role="alert"
                      className="rounded-xl px-4 py-3 text-xs border flex flex-wrap items-center justify-between gap-3"
                      style={{
                        backgroundColor: 'var(--alert-rose-bg)',
                        borderColor: 'var(--alert-rose-border)',
                        color: 'var(--alert-rose-text)',
                      }}
                    >
                      <span>{errorMsg}</span>
                      {lastRetryAction && (
                        <button
                          type="button"
                          onClick={lastRetryAction}
                          className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-current font-semibold"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Retry
                        </button>
                      )}
                    </div>
                  )}

                  {savedNotice && (
                    <div
                      role="status"
                      className="rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-2"
                      style={{
                        backgroundColor: 'var(--alert-emerald-bg)',
                        border: '1px solid var(--alert-emerald-border)',
                        color: 'var(--alert-emerald-text)',
                      }}
                    >
                      <span>{savedNotice}</span>
                      <button
                        type="button"
                        onClick={() => setSavedNotice(null)}
                        aria-label="Dismiss status notice"
                        className="p-1 opacity-80 hover:opacity-100"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Roadmap Title, Honest Save Badge, Progress & Next Milestone Spotlight */}
                  <header className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center px-2.5 py-1 rounded-md border border-[var(--nw-hairline-strong)] text-[11px] font-semibold text-[var(--nw-editorial-ink)]">
                        {modeTag}
                      </span>
                      <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-[var(--nw-card-matte)] border border-[var(--nw-hairline)] text-[11px] font-medium text-[var(--nw-editorial-muted)]">
                        {saveStatusLabel}
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                      <div className="space-y-2 min-w-0">
                        <h1 className="font-display text-2xl sm:text-4xl font-semibold tracking-tight leading-[1.12] text-[var(--nw-editorial-ink)]">
                          {activeRoadmap.title}
                        </h1>
                        <p className="text-sm text-[var(--nw-editorial-muted)] leading-relaxed max-w-2xl">
                          {activeRoadmap.goal}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          aria-label={bookmarkedWorkspace ? 'Remove roadmap bookmark' : 'Bookmark roadmap'}
                          onClick={handleToggleWorkspaceBookmark}
                          className="touch-target rounded-full border border-[var(--nw-hairline-strong)] flex items-center justify-center hover:border-[var(--nw-editorial-muted)] transition-colors"
                        >
                          <Heart className={`w-4 h-4 ${bookmarkedWorkspace ? 'fill-rose-500 text-rose-500' : 'text-[var(--nw-editorial-muted)]'}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDownloadStarterZip()}
                          disabled={scaffoldBusy}
                          className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-full nw-outline-btn text-xs font-medium"
                        >
                          <FolderArchive className="w-3.5 h-3.5 text-[var(--nw-accent)]" />
                          {scaffoldBusy ? 'Zipping…' : 'Starter ZIP'}
                        </button>
                      </div>
                    </div>

                    {/* Metadata & Pacing Strip */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-b border-[var(--nw-hairline)] py-3.5 text-xs">
                      <div className="space-y-0.5">
                        <p className="text-[11px] uppercase tracking-wider text-[var(--nw-editorial-muted)]">Difficulty</p>
                        <p className="font-semibold text-[var(--nw-editorial-ink)]">{activeRoadmap.difficulty}</p>
                      </div>
                      <div className="space-y-0.5">
                        <p className="text-[11px] uppercase tracking-wider text-[var(--nw-editorial-muted)]">Total Time</p>
                        <p className="font-semibold font-mono-tabular text-[var(--nw-editorial-ink)]">{totalEstimatedMins} min</p>
                      </div>
                      <div className="space-y-0.5">
                        <p className="text-[11px] uppercase tracking-wider text-[var(--nw-editorial-muted)]">Today</p>
                        <p className="font-semibold font-mono-tabular text-[var(--nw-editorial-ink)]">
                          {dailyUsage.tasksCompletedToday}/{activeRoadmap.dailyTaskCap} tasks
                        </p>
                      </div>
                      <div className="space-y-0.5">
                        <p className="text-[11px] uppercase tracking-wider text-[var(--nw-editorial-muted)]">Week {selectedMilestone?.weekNumber ?? 1}</p>
                        <p className="font-semibold font-mono-tabular text-[var(--nw-editorial-ink)]">
                          {weeklyUsage.hoursCompletedThisWeek}/{activeRoadmap.weeklyHourCap}h
                        </p>
                      </div>
                    </div>

                    {/* Immediate Next Milestone Spotlight */}
                    {nextIncomplete && studioTab === 'learn' && (
                      <div
                        data-testid="next-milestone-spotlight"
                        className="rounded-2xl border border-[var(--nw-accent)]/50 bg-[var(--nw-sidebar-bg)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                      >
                        <div className="space-y-1 min-w-0">
                          <p className="text-[11px] font-mono-tabular uppercase tracking-wider text-[var(--nw-accent)] font-semibold">
                            Next Incomplete Milestone · Module 0{nextIncomplete.projectIndex + 1} · {nextIncomplete.milestone.estimatedMinutes} min
                          </p>
                          <p className="font-display text-lg font-semibold leading-snug">
                            {nextIncomplete.milestone.title}
                          </p>
                          <p className="text-xs text-[var(--nw-editorial-muted)] line-clamp-2">
                            {nextIncomplete.project.title}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={handleJumpToNextMilestone}
                            className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-bold hover:opacity-90"
                          >
                            Go to step
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onTeachOnBoard(nextIncomplete.milestone.boardPrompt)}
                            className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl nw-outline-btn text-xs font-semibold"
                          >
                            <Play className="w-3.5 h-3.5 text-[var(--nw-accent)]" />
                            Teach on board
                          </button>
                        </div>
                      </div>
                    )}
                  </header>

                  {/* MAIN TAB: Build & Study */}
                  {studioTab === 'learn' && (
                    <div className="space-y-6 pt-2">
                      {activeRoadmap.projects.length > 1 && (
                        <section className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--nw-editorial-muted)]">
                              Modules ({activeRoadmap.projects.length})
                            </h2>
                            <span className="text-[11px] text-[var(--nw-editorial-muted)]">
                              Stack: {combinedStack.join(' · ') || 'Full-Stack'}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            {activeRoadmap.projects.map((proj, pIdx) => {
                              const active = proj.id === selectedProject?.id;
                              const doneCount = proj.milestones.filter((m) => m.status === 'completed').length;
                              const total = proj.milestones.length;
                              return (
                                <button
                                  key={proj.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedProjectId(proj.id);
                                    const firstPending = proj.milestones.find((m) => m.status !== 'completed') ?? proj.milestones[0];
                                    if (firstPending) setSelectedMilestoneId(firstPending.id);
                                    setShowAnswerHint(false);
                                    setLimitNotice(null);
                                  }}
                                  className={`text-left p-4 rounded-xl border transition-colors space-y-1.5 min-h-[44px] ${
                                    active
                                      ? 'nw-matte-box border-[var(--nw-accent)]'
                                      : 'border-[var(--nw-hairline)] hover:border-[var(--nw-hairline-strong)]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[var(--nw-editorial-muted)]">
                                    <span>0{pIdx + 1} · {proj.weekRange}</span>
                                    <span>{doneCount}/{total}</span>
                                  </div>
                                  <p className="text-sm font-semibold leading-snug">{proj.title}</p>
                                  <p className="text-[11px] text-[var(--nw-editorial-muted)]">
                                    {pIdx > 0 ? `Recommended after Module 0${pIdx}` : 'Start here'}
                                  </p>
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      )}

                      {selectedProject && (
                        <section className="space-y-2.5">
                          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--nw-editorial-muted)]">
                            Milestones · {selectedProject.title}
                          </h2>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            {selectedProject.milestones.map((m, idx) => {
                              const isSelected = m.id === selectedMilestone?.id;
                              const uiState = getMilestoneUiState(activeRoadmap, m.id, todayKey, stretchOverride);
                              const badgeText =
                                uiState.state === 'completed'
                                  ? 'Completed'
                                  : uiState.state === 'current'
                                    ? 'Next up'
                                    : 'Locked';

                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedMilestoneId(m.id);
                                    setShowAnswerHint(false);
                                    setLimitNotice(null);
                                  }}
                                  className={`text-left p-3.5 rounded-xl border flex flex-col gap-2 transition-colors min-h-[44px] ${
                                    isSelected
                                      ? 'nw-matte-box border-[var(--nw-accent)]'
                                      : uiState.state === 'completed'
                                        ? 'border-emerald-500/35 bg-emerald-500/5 hover:border-emerald-500/55'
                                        : 'border-[var(--nw-hairline)] hover:border-[var(--nw-hairline-strong)]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2 w-full">
                                    <span className="text-[11px] font-mono-tabular text-[var(--nw-editorial-muted)]">
                                      Step {idx + 1} · {m.estimatedMinutes}m
                                    </span>
                                    <span
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                        uiState.state === 'completed'
                                          ? 'text-[var(--accent-emerald)] bg-emerald-500/10'
                                          : uiState.state === 'current'
                                            ? 'text-[var(--nw-accent)] bg-amber-500/15'
                                            : 'text-[var(--nw-editorial-muted)] bg-[var(--nw-card-matte)]'
                                      }`}
                                    >
                                      {uiState.state === 'completed' ? (
                                        <CheckCircle2 className="w-3 h-3" />
                                      ) : uiState.state === 'current' ? (
                                        <CircleDot className="w-3 h-3" />
                                      ) : (
                                        <Lock className="w-3 h-3" />
                                      )}
                                      {badgeText}
                                    </span>
                                  </div>
                                  <p className="text-xs font-semibold leading-snug">{m.title}</p>
                                  {uiState.state === 'locked' && uiState.lockReason && (
                                    <p className="text-[11px] text-[var(--nw-editorial-muted)] line-clamp-2">
                                      {uiState.lockReason}
                                    </p>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      )}

                      {selectedMilestone && (
                        <article
                          ref={milestoneCardRef}
                          className="rounded-2xl border border-[var(--nw-hairline)] bg-[var(--nw-sidebar-bg)] p-5 sm:p-6 space-y-5 scroll-mt-20"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                            <div className="space-y-1">
                              <p className="text-[11px] font-mono-tabular text-[var(--nw-editorial-muted)]">
                                Day {selectedMilestone.dayNumber} · Week {selectedMilestone.weekNumber} · {selectedMilestone.estimatedMinutes} min
                              </p>
                              <h3 className="font-display text-xl sm:text-2xl font-semibold">{selectedMilestone.title}</h3>
                            </div>
                            <button
                              type="button"
                              onClick={() => void onTeachOnBoard(selectedMilestone.boardPrompt)}
                              className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-xl bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-bold hover:opacity-90 shrink-0"
                            >
                              <Play className="w-3.5 h-3.5" />
                              Teach on Whiteboard
                            </button>
                          </div>

                          <p className="text-sm text-[var(--nw-editorial-ink)] leading-relaxed">
                            {selectedMilestone.teachingConcept}
                          </p>

                          <ul className="space-y-2 text-xs sm:text-sm text-[var(--nw-editorial-muted)]">
                            {selectedMilestone.teachingKeyPoints.map((pt, i) => (
                              <li key={i} className="flex items-start gap-2.5">
                                <span className="text-[var(--nw-accent)] font-mono-tabular">→</span>
                                <span>{pt}</span>
                              </li>
                            ))}
                          </ul>

                          <div className="pt-4 border-t border-[var(--nw-hairline)] space-y-2.5">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nw-editorial-muted)]">
                              Hands-On Tasks ({selectedMilestone.codingTasks.length})
                            </p>
                            <ul className="divide-y divide-[var(--nw-hairline)] border border-[var(--nw-hairline)] rounded-xl">
                              {selectedMilestone.codingTasks.map((task, idx) => (
                                <li key={idx} className="px-3.5 py-2.5 text-xs sm:text-sm flex items-start gap-2.5">
                                  <Code2 className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0 mt-0.5" />
                                  <span>{task}</span>
                                </li>
                              ))}
                            </ul>
                          </div>

                          <div className="pt-4 border-t border-[var(--nw-hairline)] grid grid-cols-1 md:grid-cols-2 gap-4">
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
                                  className="block p-3.5 rounded-xl nw-outline-btn space-y-1"
                                >
                                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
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
                                  className="block p-3.5 rounded-xl nw-outline-btn space-y-1"
                                >
                                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                                    <span className="truncate">{docItem.title}</span>
                                    <ExternalLink className="w-3.5 h-3.5 shrink-0 text-[var(--nw-editorial-muted)]" />
                                  </div>
                                  <p className="text-[11px] text-[var(--nw-editorial-muted)] line-clamp-2">{docItem.summary}</p>
                                </a>
                              ))}
                            </div>
                          </div>

                          <div className="pt-4 border-t border-[var(--nw-hairline)] space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-xs sm:text-sm font-semibold">
                                Check: {selectedMilestone.checkQuestion}
                              </p>
                              <button
                                type="button"
                                onClick={() => setShowAnswerHint((v) => !v)}
                                className="min-h-[36px] px-2 text-xs text-[var(--nw-accent)] hover:underline underline-offset-4 shrink-0"
                              >
                                {showAnswerHint ? 'Hide hint' : 'Reveal hint'}
                              </button>
                            </div>
                            {showAnswerHint && (
                              <p className="text-xs nw-matte-box rounded-xl p-3 text-[var(--nw-editorial-muted)]">
                                {selectedMilestone.checkAnswerHint}
                              </p>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <input
                                type="text"
                                value={reflectionInput}
                                onChange={(e) => setReflectionInput(e.target.value)}
                                placeholder="What did you build or learn?"
                                aria-label="Milestone reflection note"
                                className="min-h-[44px] px-3.5 py-2 rounded-xl nw-matte-box text-xs sm:text-sm text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
                              />
                              <input
                                type="text"
                                value={troubleshootingInput}
                                onChange={(e) => setTroubleshootingInput(e.target.value)}
                                placeholder="Any issue or fix to remember?"
                                aria-label="Milestone troubleshooting note"
                                className="min-h-[44px] px-3.5 py-2 rounded-xl nw-matte-box text-xs sm:text-sm text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
                              />
                            </div>

                            {selectedMilestoneState.state === 'locked' && selectedMilestoneState.lockReason && (
                              <p
                                className="text-xs rounded-xl px-3.5 py-2.5 border"
                                style={{
                                  backgroundColor: 'var(--alert-amber-bg)',
                                  borderColor: 'var(--alert-amber-border)',
                                  color: 'var(--alert-amber-text)',
                                }}
                              >
                                {selectedMilestoneState.lockReason}
                              </p>
                            )}

                            {limitNotice && (
                              <p
                                role="alert"
                                className="text-xs rounded-xl px-3.5 py-2.5 border"
                                style={{
                                  backgroundColor: 'var(--alert-amber-bg)',
                                  borderColor: 'var(--alert-amber-border)',
                                  color: 'var(--alert-amber-text)',
                                }}
                              >
                                {limitNotice}
                              </p>
                            )}

                            <button
                              type="button"
                              onClick={handleCompleteMilestone}
                              className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-xl bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-bold hover:opacity-90"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              {selectedMilestone.status === 'completed' ? 'Completed — Update Notes' : 'Log Milestone Complete'}
                            </button>
                          </div>
                        </article>
                      )}
                    </div>
                  )}

                  {/* VS CODE MCP TAB */}
                  {studioTab === 'vscode' && selectedProject && (
                    <div className="pt-2 space-y-6">
                      {/* Dedicated VS Code & MCP Bridge Banner */}
                      <div className="relative rounded-2xl overflow-hidden border border-[var(--border-strong)] shadow-md">
                        <img
                          src="/src/assets/images/vscode_pixar_bridge_1797347790055.jpg"
                          alt="Owlet Studio VS Code and MCP Bridge"
                          className="w-full h-44 sm:h-52 object-cover object-center"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#151318]/92 via-[#151318]/50 to-transparent flex flex-col justify-end p-5 text-[#faf5ec]">
                          <div className="flex flex-wrap items-center gap-2 mb-2">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-black/55 border border-white/20 text-[11px] font-semibold backdrop-blur-sm">
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                              Path &amp; Secret Checks Active
                            </span>
                            <span className="px-2.5 py-1 rounded-md bg-amber-400/20 border border-amber-300/40 text-[11px] font-semibold text-amber-200 backdrop-blur-sm">
                              Owlet VS Code MCP Bridge
                            </span>
                          </div>
                          <h2 className="font-display text-2xl sm:text-3xl font-semibold leading-tight">
                            Connect VS Code to your roadmap
                          </h2>
                          <p className="text-xs sm:text-sm text-[#e5ded2] mt-1 max-w-xl">
                            Download a runnable starter kit pre-wired with <code>.vscode/mcp.json</code>, sync active milestones live, or export to GitHub.
                          </p>
                        </div>
                      </div>

                      {/* 3-Step Visual Setup Guide */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        {[
                          { step: '01', title: 'Download Starter Kit', desc: 'Get project files plus pre-wired .vscode/mcp.json.' },
                          { step: '02', title: 'Connect MCP Bridge', desc: 'Open in VS Code and start ahaboard-mcp-bridge.mjs.' },
                          { step: '03', title: 'Sync Live Progress', desc: 'Query milestones, deadlines, and whiteboard prompts.' },
                        ].map((item) => (
                          <div
                            key={item.step}
                            className="rounded-xl border border-[var(--nw-hairline)] bg-[var(--nw-sidebar-bg)]/80 p-3.5 space-y-1"
                          >
                            <span className="font-mono-tabular text-[11px] font-bold text-[var(--nw-accent)]">{item.step}</span>
                            <p className="font-semibold text-[var(--nw-editorial-ink)]">{item.title}</p>
                            <p className="text-[11px] text-[var(--nw-editorial-muted)] leading-snug">{item.desc}</p>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => void handleDownloadStarterZip()}
                          disabled={scaffoldBusy}
                          className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-bold hover:opacity-90"
                        >
                          <FolderArchive className="w-3.5 h-3.5" />
                          {scaffoldBusy ? 'Packaging…' : 'Download Starter ZIP'}
                        </button>
                        <button
                          type="button"
                          data-testid="vscode-sync-mcp-btn"
                          onClick={() => void handleSyncMcpNow()}
                          disabled={mcpSyncBusy}
                          className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl nw-outline-btn text-xs font-semibold"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${mcpSyncBusy ? 'animate-spin' : ''}`} />
                          {mcpSyncBusy ? 'Syncing…' : 'Sync Workspace to MCP'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handlePushToGithub()}
                          disabled={githubPushBusy}
                          className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl nw-outline-btn text-xs font-medium"
                        >
                          <Github className="w-3.5 h-3.5" />
                          {githubPushBusy ? 'Exporting…' : 'Export to GitHub'}
                          <ArrowUpRight className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setStudioTab('learn')}
                          className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl text-xs font-semibold text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] underline underline-offset-4"
                        >
                          Open Roadmap Study
                        </button>
                      </div>

                      {mcpSyncStatus && (
                        <p
                          role={mcpSyncStatus.ok ? 'status' : 'alert'}
                          className={`rounded-xl px-3.5 py-2.5 text-xs border ${
                            mcpSyncStatus.ok
                              ? 'border-emerald-600/35 bg-emerald-500/10 text-[var(--text-ink)]'
                              : 'border-rose-600/45 bg-rose-500/10 text-[var(--text-ink)]'
                          }`}
                        >
                          {mcpSyncStatus.text}
                        </p>
                      )}

                      {githubRepoUrl && (
                        <p className="text-xs text-[var(--accent-emerald)]">
                          Repository created:{' '}
                          <a href={toSafeHttpUrl(githubRepoUrl)} target="_blank" rel="noopener noreferrer" className="underline">
                            {githubRepoUrl}
                          </a>
                        </p>
                      )}

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="space-y-2 min-w-0">
                          <div className="flex items-center justify-between text-xs font-medium">
                            <span className="flex items-center gap-1.5 text-[var(--nw-editorial-ink)]">
                              <FileCode2 className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)]" />
                              .vscode/mcp.json
                            </span>
                            <button
                              type="button"
                              onClick={() => void copyText('mcp', buildVsCodeMcpConfig(window.location.origin, mcpToken))}
                              className="inline-flex items-center gap-1 min-h-[36px] px-2 text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              {copiedLabel === 'mcp' ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                          <pre className="rounded-xl bg-[var(--nw-code-bg)] border border-[var(--nw-hairline)] p-4 text-xs font-mono-tabular text-[#E5E0D8] overflow-x-auto">
                            {buildVsCodeMcpConfig(window.location.origin, mcpToken)}
                          </pre>
                        </div>

                        <div className="space-y-2 min-w-0">
                          <div className="flex items-center justify-between text-xs font-medium">
                            <span className="text-[var(--nw-editorial-ink)]">ahaboard-mcp-bridge.mjs</span>
                            <button
                              type="button"
                              onClick={() =>
                                void copyText('bridge', buildLocalMcpBridgeScript(window.location.origin, mcpToken))
                              }
                              className="inline-flex items-center gap-1 min-h-[36px] px-2 text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
                            >
                              <Download className="w-3.5 h-3.5" />
                              {copiedLabel === 'bridge' ? 'Copied' : 'Copy Script'}
                            </button>
                          </div>
                          <pre className="rounded-xl bg-[var(--nw-code-bg)] border border-[var(--nw-hairline)] p-4 text-xs font-mono-tabular text-[#E5E0D8] overflow-x-auto max-h-[260px]">
                            {buildLocalMcpBridgeScript(window.location.origin, mcpToken)}
                          </pre>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* PORTFOLIO TAB */}
                  {studioTab === 'portfolio' && (
                    <div className="pt-2 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="font-display text-2xl font-semibold">Proof-of-Work Summary</h2>
                        <button
                          type="button"
                          onClick={() => void copyText('portfolio', portfolioMarkdown)}
                          className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl nw-outline-btn text-xs font-medium"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {copiedLabel === 'portfolio' ? 'Copied Markdown' : 'Copy Markdown'}
                        </button>
                      </div>
                      <pre className="rounded-xl bg-[var(--nw-code-bg)] border border-[var(--nw-hairline)] p-5 text-xs font-mono-tabular text-[#E5E0D8] whitespace-pre-wrap overflow-x-auto">
                        {portfolioMarkdown}
                      </pre>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Optional Right-Side "Your Work" Drawer */}
          {workDrawerOpen && (
            <aside className="hidden sm:block w-full xl:w-[320px] border-t xl:border-t-0 xl:border-l border-[var(--nw-hairline)] bg-[var(--nw-sidebar-bg)] p-5 space-y-4 shrink-0">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--nw-editorial-ink)]">Your Work</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copyText('portfolio', portfolioMarkdown)}
                    className="px-2.5 min-h-[36px] rounded-md nw-outline-btn text-[11px]"
                  >
                    {copiedLabel === 'portfolio' ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkDrawerOpen(false)}
                    aria-label="Close Your Work panel"
                    className="touch-target flex items-center justify-center rounded-md text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
                  >
                    <PanelRightClose className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="rounded-xl border border-[var(--nw-hairline)] bg-[var(--nw-canvas-bg)] p-4 space-y-2.5">
                <p className="font-display text-base font-semibold leading-snug">{activeRoadmap.title}</p>
                <p className="text-[11px] text-[var(--nw-editorial-muted)]">
                  {overallProgress.completedMilestones}/{overallProgress.totalMilestones} logged · {saveStatusLabel}
                </p>
                <p className="text-[11px] text-[var(--nw-editorial-muted)] line-clamp-8 whitespace-pre-wrap border-t border-[var(--nw-hairline)] pt-2">
                  {portfolioMarkdown}
                </p>
              </div>
            </aside>
          )}
        </div>

        {/* Single Mobile Bottom Navigation Bar (fits viewport, reserves safe-area) */}
        <nav
          aria-label="Roadmap workspace navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-[var(--nw-dock-bg)] border-t border-[var(--nw-dock-border)] px-2 pt-1.5 pb-safe grid grid-cols-4 gap-1"
        >
          {[
            { id: 'learn' as const, label: 'Study', Icon: BookOpen, active: !mobileAskOpen && studioTab === 'learn' },
            { id: 'ask' as const, label: 'Ask', Icon: MessageSquare, active: mobileAskOpen },
            { id: 'vscode' as const, label: 'VS Code', Icon: Terminal, active: !mobileAskOpen && studioTab === 'vscode' },
            { id: 'portfolio' as const, label: 'Work', Icon: Award, active: !mobileAskOpen && studioTab === 'portfolio' },
          ].map(({ id, label, Icon, active }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (id === 'ask') {
                  setMobileAskOpen(true);
                  window.setTimeout(() => copilotInputRef.current?.focus(), 60);
                } else {
                  setMobileAskOpen(false);
                  setStudioTab(id);
                }
              }}
              aria-current={active ? 'page' : undefined}
              className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                active
                  ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)]'
                  : 'text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          ))}
        </nav>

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
      </AppleScrollyCanvas>
    );
  }

  // VIEW 3: Owlet Roadmaps Discovery Catalog (Pixar scroll world + zero clipping at 320px/390px)
  return (
    <AppleScrollyCanvas frameSet="roadmaps" scrimVariant="workspace" chapters={ROADMAP_CATALOG_CHAPTERS}>
    <div className="nw-shell min-h-[calc(100dvh-4rem)] pb-16">
      <div className="max-w-6xl mx-auto px-4 sm:px-8 pt-8 sm:pt-12 space-y-8">
        <header className="space-y-4 pb-6 hero-open-text">
          <div className="inline-flex px-2.5 py-1 rounded-md border border-[var(--nw-hairline-strong)] bg-[var(--sheer-bg)] backdrop-blur-sm text-xs font-semibold text-[var(--nw-accent)]">
            Owlet Roadmaps · Animated Track Studio
          </div>
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
            <div className="space-y-2 max-w-2xl">
              <h1 className="font-display text-3xl sm:text-[44px] font-bold tracking-tight leading-[1.08] text-[var(--text-ink)]">
                Plan your next project, step by step
              </h1>
              <p className="text-sm sm:text-[15px] text-[var(--text-ink)] opacity-90 leading-relaxed font-medium">
                Explore a sample track without an account, or create a custom roadmap paired with Owlet Whiteboard and VS Code MCP.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full lg:w-auto shrink-0">
              <button
                type="button"
                onClick={() => setStudioMode('workspace')}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl nw-outline-btn text-xs sm:text-sm font-semibold"
              >
                Explore Sample Track
              </button>
              <button
                type="button"
                data-testid="nw-open-creator-modal"
                onClick={() => setCreatorOpen(true)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs sm:text-sm font-bold hover:opacity-90 shadow-md"
              >
                <Plus className="w-4 h-4" />
                Create Roadmap
              </button>
            </div>
          </div>
        </header>

        {/* Breathing band so the Pixar Roadmaps Treehouse scene shines through on desktop */}
        <div className="hidden md:block min-h-[18dvh] pointer-events-none" aria-hidden="true" />

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl px-4 py-3 text-xs border flex flex-wrap items-center justify-between gap-3"
            style={{
              backgroundColor: 'var(--alert-rose-bg)',
              borderColor: 'var(--alert-rose-border)',
              color: 'var(--alert-rose-text)',
            }}
          >
            <span>{errorMsg}</span>
            {lastRetryAction && (
              <button
                type="button"
                onClick={lastRetryAction}
                className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-current font-semibold"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Retry
              </button>
            )}
          </div>
        )}

        {roadmap && (
          <div className="rounded-2xl p-5 nw-matte-box flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <p className="text-[11px] font-mono-tabular uppercase tracking-wider text-[var(--nw-accent)]">
                {usingSampleTrack ? 'Open Sample Track' : isSignedIn ? 'Active Roadmap · Cloud Sync Enabled' : 'Active Roadmap · Saved Locally'}
              </p>
              <h2 className="font-display text-lg font-semibold leading-snug">{roadmap.title}</h2>
              <p className="text-xs text-[var(--nw-editorial-muted)]">
                {overallProgress.completedMilestones}/{overallProgress.totalMilestones} milestones completed ({overallProgress.percent}%)
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStudioMode('workspace')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-bold shrink-0"
            >
              Continue Workspace
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Search + Filter Row (always visible, wraps cleanly at 320px) */}
        <div className="sheer-dock rounded-2xl p-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'all' as const, label: 'All Samples' },
              { id: 'single_project' as const, label: 'Side Projects' },
              { id: 'course_x_project' as const, label: 'Course × Project' },
              { id: 'bookmarked' as const, label: 'Bookmarked' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setModeFilter(f.id)}
                className={`px-3.5 min-h-[44px] rounded-xl text-xs font-semibold transition-colors border ${
                  modeFilter === f.id
                    ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] border-[var(--nw-pill-active-bg)]'
                    : 'nw-outline-btn text-[var(--nw-editorial-muted)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-[var(--nw-editorial-muted)] absolute left-3 top-3.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search sample tracks…"
              aria-label="Search sample roadmaps and projects"
              className="w-full min-h-[44px] pl-9 pr-3.5 py-2 rounded-xl nw-matte-box text-xs sm:text-sm text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
            />
          </div>
        </div>

        {/* Sample Catalog Grid */}
        {filteredCatalog.length === 0 ? (
          <div className="rounded-2xl border border-[var(--nw-hairline)] bg-[var(--card-bg)] backdrop-blur-md p-8 text-center space-y-3">
            <p className="font-display text-lg font-semibold">No tracks match your filter</p>
            <p className="text-xs text-[var(--nw-editorial-muted)]">
              Try a different search term or reset your filters to view all sample tracks.
            </p>
            <button
              type="button"
              onClick={() => {
                setModeFilter('all');
                setSearchQuery('');
              }}
              className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl nw-outline-btn text-xs font-semibold"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredCatalog.map((item) => {
              const moduleCount = item.roadmap.projects.length;
              const milestoneCount = item.roadmap.projects.reduce((s, p) => s + p.milestones.length, 0);
              return (
                <article
                  key={item.id}
                  className="rounded-2xl border border-[var(--nw-hairline)] bg-[var(--card-bg)] backdrop-blur-md shadow-md overflow-hidden flex flex-col justify-between hover:border-[var(--nw-hairline-strong)] transition-colors"
                >
                  <div>
                    <div className="relative h-40 overflow-hidden border-b border-[var(--nw-hairline)]">
                      <img
                        src={item.coverImage}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute top-3 left-3 px-2.5 py-1 rounded-md bg-[var(--nw-canvas-bg)]/90 border border-[var(--nw-hairline)] text-[11px] font-semibold text-[var(--nw-editorial-ink)]">
                        Sample Track
                      </span>
                      <button
                        type="button"
                        aria-label={bookmarkedCatalog[item.id] ? `Remove bookmark for ${item.title}` : `Bookmark ${item.title}`}
                        onClick={() => setBookmarkedCatalog((p) => ({ ...p, [item.id]: !p[item.id] }))}
                        className="touch-target absolute top-2 right-2 rounded-full bg-[var(--nw-canvas-bg)]/90 border border-[var(--nw-hairline)] flex items-center justify-center"
                      >
                        <Heart className={`w-4 h-4 ${bookmarkedCatalog[item.id] ? 'fill-rose-500 text-rose-500' : 'text-[var(--nw-editorial-ink)]'}`} />
                      </button>
                    </div>

                    <div className="p-5 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-tabular uppercase tracking-wider text-[var(--nw-editorial-muted)]">
                        <span>{item.difficulty}</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {item.durationLabel}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Layers className="w-3 h-3" />
                          {moduleCount} {moduleCount === 1 ? 'module' : 'modules'} · {milestoneCount} {milestoneCount === 1 ? 'step' : 'steps'}
                        </span>
                      </div>
                      <h3 className="font-display text-lg font-semibold leading-snug">{item.title}</h3>
                      <p className="text-xs text-[var(--nw-editorial-muted)] leading-relaxed line-clamp-3">
                        {item.roadmap.goal}
                      </p>
                    </div>
                  </div>

                  <div className="px-5 pb-5">
                    <button
                      type="button"
                      onClick={() => handleOpenCatalogItem(item)}
                      className="w-full px-4 min-h-[44px] rounded-xl nw-outline-btn text-xs font-semibold flex items-center justify-between gap-2"
                    >
                      <span>Start {item.planMode === 'single_project' ? 'Sample Project' : 'Sample Roadmap'}</span>
                      <ArrowUpRight className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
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
    </AppleScrollyCanvas>
  );
}
