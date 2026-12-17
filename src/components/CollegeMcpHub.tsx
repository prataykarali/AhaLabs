import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Calendar,
  Compass,
  ExternalLink,
  FileUp,
  Globe,
  Layers,
  Link2,
  Loader2,
  MessageSquare,
  PanelLeft,
  PanelLeftClose,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import type { ByokKeys, CollegeCourse, MascotTone, McpToolSpec } from '../shared/types';
import { ClientApiError, apiGetJson, apiPostJson, uploadAndExtractFile } from '../lib/apiClient';
import { SAMPLE_COURSES } from '../data/demoPresets';
import { parseIcsDeadlines } from '../utils/whiteboardMath';

interface CollegeMcpHubProps {
  courses: CollegeCourse[];
  byok: ByokKeys;
  mcpToken: string;
  onAddCourse: (course: CollegeCourse) => void;
  onLaunchCramBoard: (course: CollegeCourse, focusTopic?: string) => Promise<void>;
  onByokNeeded: (err: ClientApiError, retry: () => void) => void;
  onMascotReact: (mood: string, message: string, tone?: MascotTone) => void;
}

interface CopilotMsg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

export function CollegeMcpHub({
  courses,
  byok,
  mcpToken,
  onAddCourse,
  onLaunchCramBoard,
  onByokNeeded,
  onMascotReact,
}: CollegeMcpHubProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeSectionTab, setActiveSectionTab] = useState<'connectors' | 'courses' | 'mcp'>('connectors');

  const [activeConnector, setActiveConnector] = useState<'topic' | 'url' | 'ics' | 'file' | 'moodle'>('topic');
  const [topicQuery, setTopicQuery] = useState('');
  const [topicPreview, setTopicPreview] = useState<{
    summary: string;
    images: Array<{ url: string; title: string }>;
    resources: Array<{ id: string; title: string; url: string; source: string }>;
  } | null>(null);
  const [courseUrl, setCourseUrl] = useState('');
  const [icsUrl, setIcsUrl] = useState('');
  const [icsText, setIcsText] = useState('');
  const [moodleUrl, setMoodleUrl] = useState('');
  const [moodleToken, setMoodleToken] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [mcpTools, setMcpTools] = useState<McpToolSpec[]>([]);
  const [selectedTool, setSelectedTool] = useState('get_college_deadlines');
  const [toolArgsJson, setToolArgsJson] = useState('{}');
  const [toolOutput, setToolOutput] = useState<string>('');
  const [runningTool, setRunningTool] = useState(false);

  // Left Copilot chat state
  const [copilotMsgs, setCopilotMsgs] = useState<CopilotMsg[]>([]);
  const [copilotInput, setCopilotInput] = useState('');
  const [copilotBusy, setCopilotBusy] = useState(false);
  const copilotInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void apiPostJson<{ result?: { tools?: McpToolSpec[] } }>(
      '/api/mcp',
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      byok,
      { Authorization: `Bearer ${mcpToken}` }
    )
      .then((res) => {
        if (res.result?.tools) setMcpTools(res.result.tools);
      })
      .catch(() => {});
  }, [byok, mcpToken]);

  const totalDeadlines = useMemo(
    () => courses.reduce((sum, c) => sum + c.deadlines.length, 0),
    [courses]
  );

  const totalTopics = useMemo(
    () => courses.reduce((sum, c) => sum + c.topics.length, 0),
    [courses]
  );

  const sendCopilotPrompt = async (text: string) => {
    const clean = text.trim();
    if (!clean || copilotBusy) return;
    const nextHistory: CopilotMsg[] = [...copilotMsgs, { id: `u_${Date.now()}`, role: 'user', content: clean }];
    setCopilotMsgs(nextHistory);
    setCopilotInput('');
    setCopilotBusy(true);

    const courseContext =
      courses.length > 0
        ? courses
            .map(
              (c) =>
                `${c.code} (${c.title}): topics [${c.topics.slice(0, 5).join(', ')}]; deadlines [${c.deadlines
                  .slice(0, 3)
                  .map((d) => `${d.title} due ${d.dueDate}`)
                  .join(', ')}]`
            )
            .join(' | ')
        : 'No courses imported yet';

    try {
      const res = await apiPostJson<{ reply: string }>(
        '/api/roadmap/copilot-chat',
        {
          roadmapTitle: 'College MCP Syllabus & Cram Hub',
          roadmapGoal: courseContext,
          projectTitle: courses[0]?.title || 'Course Sync',
          milestoneTitle: courses[0]?.topics[0] || 'Exam Deadlines',
          mode: 'coach',
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        },
        byok
      );
      setCopilotMsgs((prev) => [
        ...prev,
        { id: `a_${Date.now()}`, role: 'assistant', content: res.reply },
      ]);
    } catch (err) {
      setCopilotMsgs((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          content: err instanceof Error ? err.message : 'Unable to reach study assistant right now.',
        },
      ]);
    } finally {
      setCopilotBusy(false);
    }
  };

  const handleLoadSamples = () => {
    for (const c of SAMPLE_COURSES) onAddCourse(c);
    setStatusMessage('Loaded sample college syllabi & upcoming exam deadlines.');
    setActiveSectionTab('courses');
    onMascotReact('Courses Loaded', 'Sample CS 301 & BIO 110 courses ready — launch any cram board!', 'celebrate');
  };

  const handleResearchTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topicQuery.trim() || isLoading) return;
    setIsLoading(true);
    setErrorMsg(null);
    setStatusMessage(null);

    const run = async () => {
      try {
        const res = await apiPostJson<{
          course: CollegeCourse;
          info: {
            summary: string;
            images: Array<{ url: string; title: string }>;
            resources: Array<{ id: string; title: string; url: string; source: string }>;
          };
        }>('/api/college/research-topic', { topic: topicQuery.trim() }, byok);
        onAddCourse(res.course);
        setTopicPreview(res.info);
        setTopicQuery('');
        setStatusMessage(
          `Built "${res.course.title}" with ${res.info.images.length} live web visual(s) and ${res.info.resources.length} study reference(s).`
        );
        onMascotReact('Topic Researched', `Fetched live web info & ${res.course.topics.length} exam targets!`, 'celebrate');
      } catch (err) {
        if (err instanceof ClientApiError && err.isByokRecoverable) {
          onByokNeeded(err, () => void run());
        } else {
          const msg = err instanceof Error ? err.message : 'Failed to research topic.';
          setErrorMsg(msg);
          onMascotReact('Notice', msg, 'warning');
        }
      } finally {
        setIsLoading(false);
      }
    };
    await run();
  };

  const handleScrapeUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!courseUrl.trim() || isLoading) return;
    setIsLoading(true);
    setErrorMsg(null);
    setStatusMessage(null);

    const run = async () => {
      try {
        const res = await apiPostJson<{ course: CollegeCourse; engine: string }>(
          '/api/college/scrape-url',
          { url: courseUrl.trim() },
          byok
        );
        onAddCourse(res.course);
        setCourseUrl('');
        setStatusMessage(`Extracted "${res.course.title}" via ${res.engine} + Goldfish URL verification.`);
        onMascotReact('Syllabus Parsed', `Extracted ${res.course.topics.length} study topics & traps!`, 'celebrate');
      } catch (err) {
        if (err instanceof ClientApiError && err.isByokRecoverable) {
          onByokNeeded(err, () => void run());
        } else {
          const msg = err instanceof Error ? err.message : 'Failed to scrape course URL.';
          setErrorMsg(msg);
          onMascotReact('Blocked', msg, 'warning');
        }
      } finally {
        setIsLoading(false);
      }
    };
    await run();
  };

  const handleImportIcs = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!icsUrl.trim() && !icsText.trim()) || isLoading) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      if (icsText.trim() && !icsUrl.trim()) {
        const deadlines = parseIcsDeadlines(icsText.trim());
        onAddCourse({
          id: `ics_${Date.now()}`,
          title: 'Imported Calendar Schedule',
          code: 'CAL-ICS',
          sourceType: 'ics',
          deadlines,
          topics: deadlines.map((d) => d.title).slice(0, 8),
          traps: [],
        });
        setIcsText('');
        setStatusMessage(`Imported ${deadlines.length} calendar deadlines.`);
      } else {
        const res = await apiPostJson<{ course: CollegeCourse }>(
          '/api/college/ics',
          { icsUrl: icsUrl.trim() || undefined, icsText: icsText.trim() || undefined },
          byok
        );
        onAddCourse(res.course);
        setIcsUrl('');
        setIcsText('');
        setStatusMessage(`Imported ${res.course.deadlines.length} calendar deadlines.`);
      }
      onMascotReact('Deadlines Synced', 'Imported calendar deadlines into your hub!', 'celebrate');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to parse ICS calendar.';
      setErrorMsg(msg);
      onMascotReact('ICS Notice', msg, 'warning');
    } finally {
      setIsLoading(false);
    }
  };

  const handleUploadSyllabus = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsLoading(true);
    setErrorMsg(null);
    setStatusMessage(null);

    const run = async () => {
      try {
        const extracted = await uploadAndExtractFile(file, byok);
        const res = await apiPostJson<{ course: CollegeCourse }>(
          '/api/college/parse-syllabus',
          { rawText: extracted.extractedText, fileName: extracted.fileName },
          byok
        );
        onAddCourse(res.course);
        setStatusMessage(`Parsed "${res.course.title}" (${res.course.topics.length} topics) via ${extracted.ocrEngine || 'Goldfish Gate'}.`);
        onMascotReact('Syllabus Uploaded', `Verified & extracted ${res.course.topics.length} topics from ${file.name}!`, 'celebrate');
      } catch (err) {
        if (err instanceof ClientApiError && err.isByokRecoverable) {
          onByokNeeded(err, () => void run());
        } else {
          const msg = err instanceof Error ? err.message : 'Failed to parse syllabus file.';
          setErrorMsg(msg);
          onMascotReact('Security Guard', msg, 'warning');
        }
      } finally {
        setIsLoading(false);
        e.target.value = '';
      }
    };
    await run();
  };

  const handleConnectMoodle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moodleUrl.trim() || !moodleToken.trim() || isLoading) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiPostJson<{ courses: CollegeCourse[] }>(
        '/api/college/moodle',
        { moodleUrl: moodleUrl.trim(), token: moodleToken.trim() },
        byok
      );
      for (const c of res.courses) onAddCourse(c);
      setStatusMessage(`Connected ${res.courses.length} Moodle courses.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to connect Moodle.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRunMcpTool = async () => {
    if (runningTool) return;
    setRunningTool(true);
    try {
      const parsedArgs = toolArgsJson.trim() ? JSON.parse(toolArgsJson) : {};
      const res = await fetch('/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mcpToken}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: { name: selectedTool, arguments: parsedArgs },
        }),
      });
      const json = await res.json();
      setToolOutput(JSON.stringify(json, null, 2));
    } catch (err) {
      setToolOutput(JSON.stringify({ error: err instanceof Error ? err.message : 'Invalid JSON arguments' }, null, 2));
    } finally {
      setRunningTool(false);
    }
  };

  const handleRefreshHealth = async () => {
    try {
      const res = await apiGetJson<{ egmGuardActive: boolean }>('/api/health');
      setStatusMessage(res.egmGuardActive ? 'Elephant-Goldfish Dual-Pass Guard & MCP Endpoint healthy.' : 'Health verified.');
    } catch {
      // Ignore
    }
  };

  return (
    <div
      data-testid="college-mcp-split-shell"
      className="nw-shell min-h-[calc(100vh-4rem)] flex flex-col lg:flex-row"
    >
      {/* LEFT PANE (~32%): NextWork Obsidian Course Copilot */}
      {!sidebarCollapsed && (
        <aside className="nw-sidebar w-full lg:w-[34%] xl:w-[31%] lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] border-b lg:border-b-0 lg:border-r flex flex-col justify-between p-5 sm:p-6">
          <div className="flex-1 overflow-y-auto pr-1 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              {copilotMsgs.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setCopilotMsgs([])}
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
                aria-label="Collapse sidebar"
                className="p-1.5 rounded-md text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] hover:bg-[var(--nw-card-matte)]"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>

            {copilotMsgs.length === 0 ? (
              <div className="my-auto py-8 space-y-8">
                <div className="space-y-1.5">
                  <h2 className="font-display text-2xl sm:text-[27px] font-normal leading-[1.25]">
                    Welcome to College MCP!
                    <br />
                    What are we studying today?
                  </h2>
                </div>

                <div className="space-y-2.5 pt-4">
                  <button
                    type="button"
                    onClick={() => void sendCopilotPrompt('Summarize my upcoming exams and priority study plan.')}
                    className="w-full px-4 py-2.5 rounded-lg nw-outline-btn text-left text-xs sm:text-[13px] flex items-center justify-between gap-2"
                  >
                    <span>Prioritize my upcoming deadlines</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)] shrink-0" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void sendCopilotPrompt('Quiz me on the trickiest exam trap in my synced courses.')}
                    className="w-full px-4 py-2.5 rounded-lg nw-outline-btn text-left text-xs sm:text-[13px] flex items-center justify-between gap-2"
                  >
                    <span>Quiz me on exam traps</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)] shrink-0" />
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadSamples}
                    className="w-full px-4 py-2.5 rounded-lg nw-outline-btn text-left text-xs sm:text-[13px] flex items-center justify-between gap-2"
                  >
                    <span>Load sample syllabi</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)] shrink-0" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 py-4 my-auto">
                {copilotMsgs.map((msg) => (
                  <div
                    key={msg.id}
                    className={msg.role === 'user' ? 'flex justify-end' : 'flex items-start'}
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
                    <span>Reviewing your synced courses…</span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="pt-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendCopilotPrompt(copilotInput);
              }}
              className="rounded-xl nw-matte-box p-3 space-y-2.5"
            >
              <input
                ref={copilotInputRef}
                type="text"
                value={copilotInput}
                onChange={(e) => setCopilotInput(e.target.value)}
                placeholder="Ask anything about your syllabi"
                className="w-full bg-transparent text-xs sm:text-sm text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
              />
              <div className="flex items-center justify-between text-[11px] text-[var(--nw-editorial-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  EGM Dual-Pass Active
                </span>
                <button
                  type="submit"
                  disabled={!copilotInput.trim() || copilotBusy}
                  aria-label="Send question"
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
      <div className="flex-1 bg-[var(--nw-canvas-bg)] px-6 sm:px-10 lg:px-14 pt-7 pb-28 overflow-y-auto relative">
        <div className="max-w-[760px] mx-auto space-y-8">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              {sidebarCollapsed && (
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(false)}
                  aria-label="Open sidebar"
                  className="p-1.5 rounded-md text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] hover:bg-[var(--nw-card-matte)]"
                >
                  <PanelLeft className="w-4 h-4" />
                </button>
              )}
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border border-[var(--nw-hairline-strong)] text-xs font-medium">
                College MCP
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleLoadSamples}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold hover:opacity-90"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Load Sample Courses
              </button>
              <button
                type="button"
                onClick={() => void handleRefreshHealth()}
                className="px-3.5 py-1.5 rounded-lg nw-outline-btn text-xs font-medium"
              >
                Verify Guard
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <h1 className="font-display text-3xl sm:text-[42px] font-semibold tracking-tight leading-[1.1]">
              Import Syllabi, PDFs &amp; Deadlines
            </h1>
            <p className="text-sm sm:text-[15px] text-[var(--nw-editorial-muted)] leading-relaxed">
              Connect course URLs, `.ics` calendars, PDF/image syllabi, or Moodle LMS — sanitized by Elephant-Goldfish Guard before launching your Cram Whiteboard.
            </p>
          </div>

          {/* Crisp 2x3 Unboxed Metadata Strip */}
          <div className="border-t border-b border-[var(--nw-hairline)] py-5 grid grid-cols-1 sm:grid-cols-3 gap-y-4 gap-x-6 text-xs">
            <div className="flex items-center gap-2.5">
              <Globe className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
              <span className="font-semibold uppercase tracking-wider text-[11px]">Sources</span>
              <span className="text-[var(--nw-editorial-muted)]">Web, PDF, ICS, Moodle</span>
            </div>
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="font-semibold uppercase tracking-wider text-[11px]">Security</span>
              <span className="text-[var(--nw-editorial-muted)]">EGM Dual-Pass</span>
            </div>
            <div className="flex items-center gap-2.5">
              <BookOpen className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
              <span className="font-semibold uppercase tracking-wider text-[11px]">Courses</span>
              <span className="text-[var(--nw-editorial-muted)]">{courses.length} synced</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Calendar className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
              <span className="font-semibold uppercase tracking-wider text-[11px]">Deadlines</span>
              <span className="text-[var(--nw-editorial-muted)]">{totalDeadlines} tracked</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Layers className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
              <span className="font-semibold uppercase tracking-wider text-[11px]">Topics</span>
              <span className="text-[var(--nw-editorial-muted)]">{totalTopics} cram targets</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Terminal className="w-4 h-4 text-[var(--nw-editorial-muted)] shrink-0" />
              <span className="font-semibold uppercase tracking-wider text-[11px]">MCP RPC</span>
              <span className="text-[var(--nw-editorial-muted)]">{mcpTools.length || 6} live tools</span>
            </div>
          </div>

          <section className="space-y-2">
            <h2 className="font-display text-2xl font-semibold">30 Second Summary</h2>
            <p className="text-sm sm:text-[15px] text-[var(--nw-editorial-muted)] leading-relaxed">
              Every uploaded file, scraped course page, and calendar feed passes strict SSRF and prompt-injection checks before generating structured topics, exam traps, and JSON-RPC endpoints you can query directly from VS Code.
            </p>
          </section>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg px-4 py-3 text-xs flex items-start gap-2 border border-rose-500/40 bg-rose-950/35 text-rose-200"
            >
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
          {statusMessage && (
            <div className="rounded-lg px-4 py-3 text-xs border border-emerald-500/40 bg-emerald-950/30 text-emerald-200">
              {statusMessage}
            </div>
          )}

          {/* TAB 1: Connectors */}
          {activeSectionTab === 'connectors' && (
            <section className="space-y-5 pt-2 border-t border-[var(--nw-hairline)]">
              <div className="flex flex-wrap gap-2">
                {[
                  { id: 'topic' as const, label: 'Topic Research', icon: Search },
                  { id: 'url' as const, label: 'Web URL', icon: Globe },
                  { id: 'file' as const, label: 'PDF / Image / TXT', icon: FileUp },
                  { id: 'ics' as const, label: 'ICS Calendar', icon: Calendar },
                  { id: 'moodle' as const, label: 'Moodle Token', icon: Server },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = activeConnector === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveConnector(tab.id)}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors ${
                        active
                          ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] border-[var(--nw-pill-active-bg)]'
                          : 'nw-outline-btn text-[var(--nw-editorial-muted)]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="rounded-xl border border-[var(--nw-hairline)] bg-[var(--nw-sidebar-bg)] p-5 space-y-4">
                {activeConnector === 'topic' && (
                  <div className="space-y-4">
                    <form onSubmit={handleResearchTopic} className="flex flex-col sm:flex-row gap-2.5">
                      <div className="relative flex-1">
                        <Search className="w-4 h-4 text-[var(--nw-editorial-muted)] absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={topicQuery}
                          onChange={(e) => setTopicQuery(e.target.value)}
                          placeholder="Enter any subject or course (e.g. Operating Systems Virtual Memory)"
                          className="w-full pl-9 pr-3.5 py-2 rounded-lg nw-matte-box text-xs sm:text-sm text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={isLoading || !topicQuery.trim()}
                        className="px-4 py-2 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold disabled:opacity-40"
                      >
                        {isLoading ? 'Researching…' : 'Research Topic'}
                      </button>
                    </form>

                    {topicPreview && (topicPreview.images.length > 0 || topicPreview.summary) && (
                      <div className="rounded-lg p-4 space-y-3 nw-matte-box">
                        {topicPreview.summary && (
                          <p className="text-xs text-[var(--nw-editorial-ink)] leading-relaxed">{topicPreview.summary}</p>
                        )}
                        {topicPreview.images.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            {topicPreview.images.slice(0, 3).map((img) => (
                              <div key={img.url} className="rounded-lg overflow-hidden border border-[var(--nw-hairline)] bg-[var(--nw-canvas-bg)]">
                                <img
                                  src={img.url}
                                  alt={img.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-24 object-cover"
                                />
                                <p className="px-2.5 py-1.5 text-[11px] text-[var(--nw-editorial-muted)] truncate">{img.title}</p>
                              </div>
                            ))}
                          </div>
                        )}
                        {topicPreview.resources.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {topicPreview.resources.slice(0, 4).map((res) => (
                              <a
                                key={res.id}
                                href={res.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md nw-outline-btn text-[11px]"
                              >
                                <span className="truncate max-w-[180px]">{res.title}</span>
                                <ExternalLink className="w-3 h-3 text-[var(--nw-editorial-muted)] shrink-0" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {activeConnector === 'url' && (
                  <form onSubmit={handleScrapeUrl} className="flex flex-col sm:flex-row gap-2.5">
                    <div className="relative flex-1">
                      <Link2 className="w-4 h-4 text-[var(--nw-editorial-muted)] absolute left-3 top-2.5" />
                      <input
                        type="url"
                        value={courseUrl}
                        onChange={(e) => setCourseUrl(e.target.value)}
                        placeholder="https://ocw.mit.edu/... or public syllabus link"
                        className="w-full pl-9 pr-3.5 py-2 rounded-lg nw-matte-box text-xs sm:text-sm text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={isLoading || !courseUrl.trim()}
                      className="px-4 py-2 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold disabled:opacity-40"
                    >
                      {isLoading ? 'Extracting…' : 'Extract Syllabus'}
                    </button>
                  </form>
                )}

                {activeConnector === 'file' && (
                  <div className="space-y-3">
                    <label className="block text-xs text-[var(--nw-editorial-muted)]">
                      Upload a syllabus PDF, slide photo (PNG/JPG/WEBP), Markdown, or TXT. Checked by Elephant-Goldfish Guard &amp; OCR.
                    </label>
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv"
                      onChange={(e) => void handleUploadSyllabus(e)}
                      disabled={isLoading}
                      className="block w-full text-xs text-[var(--nw-editorial-muted)] file:mr-4 file:py-2 file:px-3.5 file:rounded-lg file:border file:border-[var(--nw-hairline-strong)] file:text-xs file:font-semibold file:bg-[var(--nw-card-matte)] file:text-[var(--nw-editorial-ink)]"
                    />
                  </div>
                )}

                {activeConnector === 'ics' && (
                  <form onSubmit={handleImportIcs} className="space-y-3">
                    <input
                      type="url"
                      value={icsUrl}
                      onChange={(e) => setIcsUrl(e.target.value)}
                      placeholder="Optional public .ics calendar URL"
                      className="w-full px-3.5 py-2 rounded-lg nw-matte-box text-xs sm:text-sm text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
                    />
                    <textarea
                      rows={3}
                      value={icsText}
                      onChange={(e) => setIcsText(e.target.value)}
                      placeholder="Or paste raw BEGIN:VEVENT ... END:VEVENT calendar block"
                      className="w-full px-3.5 py-2 rounded-lg nw-matte-box text-xs font-mono-tabular text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={isLoading || (!icsUrl.trim() && !icsText.trim())}
                      className="px-4 py-2 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold disabled:opacity-40"
                    >
                      Import Deadlines
                    </button>
                  </form>
                )}

                {activeConnector === 'moodle' && (
                  <form onSubmit={handleConnectMoodle} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="url"
                      value={moodleUrl}
                      onChange={(e) => setMoodleUrl(e.target.value)}
                      placeholder="https://lms.youruniversity.edu"
                      className="px-3.5 py-2 rounded-lg nw-matte-box text-xs sm:text-sm text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
                    />
                    <input
                      type="password"
                      value={moodleToken}
                      onChange={(e) => setMoodleToken(e.target.value)}
                      placeholder="Moodle REST wstoken"
                      className="px-3.5 py-2 rounded-lg nw-matte-box text-xs sm:text-sm text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={isLoading || !moodleUrl.trim() || !moodleToken.trim()}
                      className="px-4 py-2 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold disabled:opacity-40"
                    >
                      Sync Moodle
                    </button>
                  </form>
                )}
              </div>
            </section>
          )}

          {/* Synced Courses (Shown in Courses tab AND right below Connectors when courses exist) */}
          {(activeSectionTab === 'courses' || activeSectionTab === 'connectors') && (
            <section className="space-y-4 pt-2 border-t border-[var(--nw-hairline)]">
              <div className="flex items-center justify-between pt-2">
                <h2 className="font-display text-2xl font-semibold">Synced Courses &amp; Cram Targets</h2>
                <span className="text-xs font-mono-tabular text-[var(--nw-editorial-muted)]">
                  {courses.length} course(s)
                </span>
              </div>

              {courses.length === 0 ? (
                <div className="rounded-xl border border-[var(--nw-hairline)] p-8 text-center space-y-2">
                  <p className="text-sm font-medium">No courses synced yet</p>
                  <p className="text-xs text-[var(--nw-editorial-muted)]">
                    Research any subject above, upload a syllabus PDF/image, or click &ldquo;Load Sample Courses&rdquo;.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {courses.map((course) => (
                    <article
                      key={course.id}
                      className="rounded-xl border border-[var(--nw-hairline)] bg-[var(--nw-sidebar-bg)] p-5 flex flex-col justify-between space-y-4"
                    >
                      <div className="space-y-4">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-[11px] font-mono-tabular uppercase tracking-wider text-[var(--nw-editorial-muted)]">
                              {course.code} · {course.sourceType.toUpperCase()}
                            </p>
                            <h3 className="font-display text-lg font-semibold leading-snug pt-0.5">{course.title}</h3>
                          </div>
                          {course.egmAudit?.safe !== false && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--nw-hairline)] text-[10px] font-mono-tabular text-emerald-400 shrink-0">
                              <ShieldCheck className="w-3 h-3" />
                              EGM
                            </span>
                          )}
                        </div>

                        {course.deadlines.length > 0 && (
                          <ul className="divide-y divide-[var(--nw-hairline)] border-t border-b border-[var(--nw-hairline)]">
                            {course.deadlines.slice(0, 4).map((dl) => (
                              <li
                                key={dl.id}
                                className="flex items-center justify-between gap-3 text-xs py-2"
                              >
                                <span className="truncate">{dl.title}</span>
                                <span className="font-mono-tabular text-[var(--nw-editorial-muted)] shrink-0">
                                  {dl.kind.toUpperCase()} · {dl.dueDate}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}

                        {course.topics.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {course.topics.slice(0, 6).map((topic) => (
                              <button
                                key={topic}
                                type="button"
                                onClick={() => void onLaunchCramBoard(course, topic)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md nw-outline-btn text-[11px]"
                              >
                                <span>{topic}</span>
                                <ArrowUpRight className="w-3 h-3 text-[var(--nw-editorial-muted)]" />
                              </button>
                            ))}
                          </div>
                        )}

                        {course.traps.length > 0 && (
                          <div className="rounded-lg p-3 border border-amber-500/35 bg-amber-950/25 space-y-1">
                            <p className="text-[11px] font-semibold flex items-center gap-1.5 text-amber-300">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Exam Trap
                            </p>
                            <p className="text-xs text-amber-100/85">{course.traps[0]}</p>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => void onLaunchCramBoard(course)}
                        className="w-full inline-flex items-center justify-between px-4 py-2 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold hover:opacity-90"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Zap className="w-3.5 h-3.5" />
                          Launch Cram Board
                        </span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* TAB 3: Live MCP JSON-RPC Tool Inspector */}
          {activeSectionTab === 'mcp' && (
            <section className="space-y-4 pt-4 border-t border-[var(--nw-hairline)]">
              <div className="space-y-1">
                <h2 className="font-display text-2xl font-semibold">Live College &amp; Study MCP Inspector</h2>
                <p className="text-xs text-[var(--nw-editorial-muted)]">
                  Execute JSON-RPC 2.0 calls directly against `/api/mcp` with Elephant-Goldfish input/output sanitization.
                </p>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-5 space-y-3">
                  <select
                    value={selectedTool}
                    onChange={(e) => {
                      const name = e.target.value;
                      setSelectedTool(name);
                      if (name === 'scrape_college_syllabus') {
                        setToolArgsJson(JSON.stringify({ url: 'https://example.com' }, null, 2));
                      } else if (name === 'discover_study_resources') {
                        setToolArgsJson(JSON.stringify({ query: 'Dynamic programming memoization tutorial' }, null, 2));
                      } else {
                        setToolArgsJson('{}');
                      }
                    }}
                    className="w-full px-3.5 py-2 rounded-lg nw-matte-box text-xs sm:text-sm font-mono-tabular text-[var(--nw-editorial-ink)]"
                  >
                    {(mcpTools.length > 0
                      ? mcpTools
                      : [
                          { name: 'get_college_deadlines', description: 'List synced college deadlines' },
                          { name: 'get_today_milestone', description: 'Fetch active roadmap milestone' },
                        ]
                    ).map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <textarea
                    rows={4}
                    value={toolArgsJson}
                    onChange={(e) => setToolArgsJson(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg nw-matte-box text-xs font-mono-tabular text-[var(--nw-editorial-ink)]"
                  />
                  <button
                    type="button"
                    onClick={handleRunMcpTool}
                    disabled={runningTool}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold"
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    {runningTool ? 'Executing RPC…' : 'Run MCP Tool'}
                  </button>
                </div>
                <div className="lg:col-span-7">
                  <pre className="rounded-xl bg-[var(--nw-code-bg)] border border-[var(--nw-hairline)] text-[#E5E0D8] p-4 text-xs font-mono-tabular overflow-x-auto max-h-[260px]">
                    {toolOutput || '// Click "Run MCP Tool" to inspect the live JSON-RPC 2.0 response'}
                  </pre>
                </div>
              </div>
            </section>
          )}
        </div>

        {/* Floating NextWork Bottom Dock */}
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
            onClick={() => setActiveSectionTab('connectors')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
              activeSectionTab === 'connectors'
                ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)]'
                : 'text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]'
            }`}
          >
            {activeSectionTab === 'connectors' ? (
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--nw-accent)]" />
            ) : (
              <Link2 className="w-3.5 h-3.5" />
            )}
            Connectors
          </button>
          <button
            type="button"
            onClick={() => setActiveSectionTab('courses')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
              activeSectionTab === 'courses'
                ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)]'
                : 'text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]'
            }`}
          >
            {activeSectionTab === 'courses' ? (
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--nw-accent)]" />
            ) : (
              <BookOpen className="w-3.5 h-3.5" />
            )}
            Courses
          </button>
          <button
            type="button"
            onClick={() => setActiveSectionTab('mcp')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
              activeSectionTab === 'mcp'
                ? 'bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)]'
                : 'text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]'
            }`}
          >
            {activeSectionTab === 'mcp' ? (
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--nw-accent)]" />
            ) : (
              <Terminal className="w-3.5 h-3.5" />
            )}
            Live MCP
          </button>
        </div>
      </div>
    </div>
  );
}
