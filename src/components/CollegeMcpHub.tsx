import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  ExternalLink,
  FileUp,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  MessageSquare,
  PanelLeft,
  PanelLeftClose,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import type { ByokKeys, CollegeCourse, MascotTone, McpToolSpec } from '../shared/types';
import { ClientApiError, apiGetJson, apiPostJson, uploadAndExtractFile } from '../lib/apiClient';
import { SAMPLE_COURSES } from '../data/demoPresets';
import { parseIcsDeadlines } from '../utils/whiteboardMath';
import { AppleScrollyCanvas, type ScrollyBeatChapter } from './AppleScrollyCanvas';

const COLLEGE_CHAPTERS: ScrollyBeatChapter[] = [
  { id: 'college-courses', label: '01 · Courses', targetPercent: 0 },
  { id: 'college-import', label: '02 · Import', targetPercent: 0.55 },
  { id: 'college-mcp', label: '03 · MCP Tools', targetPercent: 0.94 },
];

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

type SectionTab = 'courses' | 'import' | 'mcp';
type ConnectorId = 'topic' | 'url' | 'file' | 'ics' | 'moodle';
type ConnectorStatusKind = 'idle' | 'loading' | 'success' | 'partial' | 'invalid' | 'error';

interface ConnectorState {
  status: ConnectorStatusKind;
  message: string;
  detail?: string;
}

const SAMPLE_COURSE_IDS = new Set(SAMPLE_COURSES.map((c) => c.id));

const INPUT_GUIDE: Array<{ id: ConnectorId; label: string; summary: string; icon: typeof Search }> = [
  { id: 'topic', label: 'Topic', summary: 'Research a subject name for public overview, visuals, and exam targets.', icon: Search },
  { id: 'url', label: 'Public URL', summary: 'Extract outline and study topics from an open HTTPS syllabus page.', icon: Globe },
  { id: 'file', label: 'PDF / Image / Text', summary: 'Upload a syllabus PDF, slide photo, Markdown, CSV, or TXT file.', icon: FileUp },
  { id: 'ics', label: 'ICS Calendar', summary: 'Paste VEVENT blocks or provide a public .ics link to pull due dates.', icon: Calendar },
  { id: 'moodle', label: 'Moodle', summary: 'Sync enrolled courses with your university URL and REST token.', icon: Server },
];

const FALLBACK_MCP_TOOLS: Array<{ name: string; description: string; sampleArgs: Record<string, unknown> }> = [
  {
    name: 'get_today_milestone',
    description: 'Returns the active roadmap project and next incomplete milestone.',
    sampleArgs: {},
  },
  {
    name: 'complete_roadmap_milestone',
    description: 'Marks a specific milestone as completed in the active roadmap.',
    sampleArgs: { milestoneId: 'm1' },
  },
  {
    name: 'explain_concept_on_board',
    description: 'Builds a structured explanation prompt to teach a concept on the whiteboard.',
    sampleArgs: { concept: 'Binary Search Trees' },
  },
  {
    name: 'get_college_deadlines',
    description: 'Lists imported course deadlines and exam targets for planning.',
    sampleArgs: {},
  },
  {
    name: 'scrape_college_syllabus',
    description: 'Extracts topics and deadlines from an approved public HTTPS syllabus URL.',
    sampleArgs: { url: 'https://example.com' },
  },
  {
    name: 'discover_study_resources',
    description: 'Searches public educational resources for a given study query.',
    sampleArgs: { query: 'Dynamic programming memoization tutorial' },
  },
];

const TOOL_PLAIN_LABELS: Record<string, string> = {
  get_today_milestone: 'Get today’s milestone',
  complete_roadmap_milestone: 'Complete a milestone',
  explain_concept_on_board: 'Explain concept on board',
  get_college_deadlines: 'List course deadlines',
  scrape_college_syllabus: 'Extract syllabus from URL',
  discover_study_resources: 'Find study resources',
};

const ALLOWED_FILE_EXTS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'txt', 'md', 'csv']);

function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function getSourceLabel(course: CollegeCourse, isSample: boolean): string {
  if (isSample || course.sourceType === 'sample') return 'Sample Course';
  switch (course.sourceType) {
    case 'url':
      return 'Public URL';
    case 'ics':
      return 'ICS Calendar';
    case 'moodle':
      return 'Moodle Sync';
    case 'canvas':
      return 'Canvas Sync';
    case 'pdf':
      return 'File Upload';
    default:
      return 'Topic Research';
  }
}

function makeDefaultArgs(toolName: string): Record<string, unknown> {
  const found = FALLBACK_MCP_TOOLS.find((t) => t.name === toolName);
  return found ? found.sampleArgs : {};
}

function initialConnectorStates(): Record<ConnectorId, ConnectorState> {
  return {
    topic: { status: 'idle', message: '' },
    url: { status: 'idle', message: '' },
    file: { status: 'idle', message: '' },
    ics: { status: 'idle', message: '' },
    moodle: { status: 'idle', message: '' },
  };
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
  const [activeSectionTab, setActiveSectionTab] = useState<SectionTab>('courses');
  const [desktopAssistantOpen, setDesktopAssistantOpen] = useState(true);
  const [mobileAskOpen, setMobileAskOpen] = useState(false);

  const [activeConnector, setActiveConnector] = useState<ConnectorId>('topic');
  const [connectorStates, setConnectorStates] = useState<Record<ConnectorId, ConnectorState>>(initialConnectorStates);
  const [lastRetryAction, setLastRetryAction] = useState<Partial<Record<ConnectorId, () => void>>>({});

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
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [bannerStatus, setBannerStatus] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(null);

  const [mcpTools, setMcpTools] = useState<McpToolSpec[]>([]);
  const [selectedTool, setSelectedTool] = useState('get_college_deadlines');
  const [showRawJson, setShowRawJson] = useState(false);
  const [toolArgsJson, setToolArgsJson] = useState('{}');
  const [toolOutput, setToolOutput] = useState<string>('');
  const [toolError, setToolError] = useState<string | null>(null);
  const [toolSucceeded, setToolSucceeded] = useState<boolean | null>(null);
  const [runningTool, setRunningTool] = useState(false);

  const [copilotMsgs, setCopilotMsgs] = useState<CopilotMsg[]>([]);
  const [copilotInput, setCopilotInput] = useState('');
  const [copilotBusy, setCopilotBusy] = useState(false);
  const copilotInputRef = useRef<HTMLInputElement | null>(null);
  const coursesSectionRef = useRef<HTMLElement | null>(null);
  const mainScrollRef = useRef<HTMLDivElement | null>(null);

  const setConnectorState = (id: ConnectorId, state: ConnectorState) => {
    setConnectorStates((prev) => ({ ...prev, [id]: state }));
  };

  const revealCoursesSection = () => {
    setActiveSectionTab('courses');
    window.requestAnimationFrame(() => {
      coursesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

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

  useEffect(() => {
    if (!mobileAskOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileAskOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileAskOpen]);

  const totalDeadlines = useMemo(
    () => courses.reduce((sum, c) => sum + c.deadlines.length, 0),
    [courses]
  );

  const totalTopics = useMemo(
    () => courses.reduce((sum, c) => sum + c.topics.length, 0),
    [courses]
  );

  const sampleCount = useMemo(
    () => courses.filter((c) => SAMPLE_COURSE_IDS.has(c.id)).length,
    [courses]
  );

  const availableTools = useMemo(() => {
    if (mcpTools.length > 0) return mcpTools;
    return FALLBACK_MCP_TOOLS.map((t) => ({ name: t.name, description: t.description }));
  }, [mcpTools]);

  const selectedToolMeta = useMemo(
    () => availableTools.find((t) => t.name === selectedTool) ?? availableTools[0],
    [availableTools, selectedTool]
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
          roadmapTitle: 'Owlet College Syllabus & Study Hub',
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
    setBannerStatus({
      tone: 'info',
      text: `Loaded ${SAMPLE_COURSES.length} sample courses with example dates. Use "Study on Whiteboard" on any course or topic.`,
    });
    revealCoursesSection();
    onMascotReact('Courses Loaded', 'Sample CS 301 & BIO 110 courses ready — launch any whiteboard!', 'celebrate');
  };

  const runTopicResearch = async (query: string) => {
    const clean = query.trim();
    if (!clean) {
      setConnectorState('topic', {
        status: 'invalid',
        message: 'Enter a subject or course name before starting research.',
      });
      return;
    }
    if (isLoading) return;
    setIsLoading(true);
    setBannerStatus(null);
    setConnectorState('topic', { status: 'loading', message: `Researching public study sources for “${clean}”…` });

    const execute = async () => {
      try {
        const res = await apiPostJson<{
          course: CollegeCourse;
          info: {
            summary: string;
            images: Array<{ url: string; title: string }>;
            resources: Array<{ id: string; title: string; url: string; source: string }>;
          };
        }>('/api/college/research-topic', { topic: clean }, byok);
        onAddCourse(res.course);
        setTopicPreview(res.info);
        setTopicQuery('');
        const isPartial = res.course.deadlines.length === 0;
        setConnectorState('topic', {
          status: isPartial ? 'partial' : 'success',
          message: `Added “${res.course.title}” with ${res.course.topics.length} topic(s) and ${res.info.resources.length} reference(s).`,
          detail: isPartial ? 'Topic research does not include exam due dates. Add an ICS calendar if you want deadlines.' : undefined,
        });
        setBannerStatus({
          tone: 'success',
          text: `Added “${res.course.title}” (${res.course.topics.length} topics).`,
        });
        revealCoursesSection();
        onMascotReact('Topic Researched', `Fetched public info & ${res.course.topics.length} study targets!`, 'celebrate');
      } catch (err) {
        if (err instanceof ClientApiError && (err.isAuthRequired || err.isByokRecoverable)) {
          onByokNeeded(err, () => void execute());
          setConnectorState('topic', {
            status: 'error',
            message: 'Sign in or add your API key to run live topic research.',
          });
        } else {
          const msg = err instanceof Error ? err.message : 'Failed to research topic.';
          setConnectorState('topic', { status: 'error', message: msg });
          setLastRetryAction((prev) => ({ ...prev, topic: () => void runTopicResearch(clean) }));
          onMascotReact('Notice', msg, 'warning');
        }
      } finally {
        setIsLoading(false);
      }
    };
    await execute();
  };

  const runScrapeUrl = async (rawUrl: string) => {
    const clean = rawUrl.trim();
    if (!clean || !isValidHttpUrl(clean)) {
      setConnectorState('url', {
        status: 'invalid',
        message: 'Enter a valid public http:// or https:// syllabus URL (for example, https://ocw.mit.edu/...).',
      });
      return;
    }
    if (isLoading) return;
    setIsLoading(true);
    setBannerStatus(null);
    setConnectorState('url', { status: 'loading', message: 'Fetching and validating the syllabus URL…' });

    const execute = async () => {
      try {
        const res = await apiPostJson<{ course: CollegeCourse; engine: string }>(
          '/api/college/scrape-url',
          { url: clean },
          byok
        );
        onAddCourse(res.course);
        setCourseUrl('');
        const isPartial = res.course.deadlines.length === 0;
        setConnectorState('url', {
          status: isPartial ? 'partial' : 'success',
          message: `Imported “${res.course.title}” (${res.course.topics.length} topics, ${res.course.deadlines.length} deadlines) via ${res.engine}.`,
          detail: isPartial ? 'No due dates were detected on that page. You can still study all extracted topics or add an ICS feed.' : undefined,
        });
        setBannerStatus({ tone: 'success', text: `Imported “${res.course.title}” from public URL.` });
        revealCoursesSection();
        onMascotReact('Syllabus Parsed', `Extracted ${res.course.topics.length} study topics!`, 'celebrate');
      } catch (err) {
        if (err instanceof ClientApiError && (err.isAuthRequired || err.isByokRecoverable)) {
          onByokNeeded(err, () => void execute());
          setConnectorState('url', {
            status: 'error',
            message: 'Sign in or add your API key to extract this URL.',
          });
        } else {
          const msg = err instanceof Error ? err.message : 'Failed to import course URL.';
          setConnectorState('url', { status: 'error', message: msg });
          setLastRetryAction((prev) => ({ ...prev, url: () => void runScrapeUrl(clean) }));
          onMascotReact('Import blocked', msg, 'warning');
        }
      } finally {
        setIsLoading(false);
      }
    };
    await execute();
  };

  const runImportIcs = async (rawUrl: string, rawText: string) => {
    const cleanUrl = rawUrl.trim();
    const cleanText = rawText.trim();
    if (!cleanUrl && !cleanText) {
      setConnectorState('ics', {
        status: 'invalid',
        message: 'Paste VEVENT calendar text or enter a public .ics calendar URL.',
      });
      return;
    }
    if (cleanUrl && !isValidHttpUrl(cleanUrl)) {
      setConnectorState('ics', {
        status: 'invalid',
        message: 'The calendar URL must start with https:// or http://.',
      });
      return;
    }
    if (!cleanUrl && cleanText && !cleanText.includes('BEGIN:VEVENT')) {
      setConnectorState('ics', {
        status: 'invalid',
        message: 'No BEGIN:VEVENT blocks found in the pasted calendar text.',
      });
      return;
    }
    if (isLoading) return;
    setIsLoading(true);
    setBannerStatus(null);
    setConnectorState('ics', { status: 'loading', message: 'Parsing calendar deadlines…' });

    try {
      if (cleanText && !cleanUrl) {
        const deadlines = parseIcsDeadlines(cleanText);
        if (deadlines.length === 0) {
          setConnectorState('ics', {
            status: 'partial',
            message: 'Calendar block parsed, but no upcoming deadlines with readable dates were found.',
          });
          return;
        }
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
        setConnectorState('ics', {
          status: 'success',
          message: `Imported ${deadlines.length} calendar deadline(s).`,
        });
        setBannerStatus({ tone: 'success', text: `Imported ${deadlines.length} calendar deadline(s).` });
        revealCoursesSection();
      } else {
        const res = await apiPostJson<{ course: CollegeCourse }>(
          '/api/college/ics',
          { icsUrl: cleanUrl || undefined, icsText: cleanText || undefined },
          byok
        );
        onAddCourse(res.course);
        setIcsUrl('');
        setIcsText('');
        const count = res.course.deadlines.length;
        setConnectorState('ics', {
          status: count === 0 ? 'partial' : 'success',
          message: count === 0
            ? 'Calendar loaded, but no deadlines were found.'
            : `Imported ${count} calendar deadline(s) into “${res.course.title}”.`,
        });
        setBannerStatus({ tone: 'success', text: `Imported “${res.course.title}” (${count} deadlines).` });
        revealCoursesSection();
      }
      onMascotReact('Deadlines Synced', 'Imported calendar deadlines into Owlet College!', 'celebrate');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to parse ICS calendar.';
      setConnectorState('ics', { status: 'error', message: msg });
      setLastRetryAction((prev) => ({ ...prev, ics: () => void runImportIcs(cleanUrl, cleanText) }));
      onMascotReact('ICS Notice', msg, 'warning');
    } finally {
      setIsLoading(false);
    }
  };

  const runUploadFile = async (file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!ALLOWED_FILE_EXTS.has(ext)) {
      setConnectorState('file', {
        status: 'invalid',
        message: `Unsupported file type (.${ext || 'unknown'}). Upload PDF, PNG, JPG, WEBP, TXT, MD, or CSV.`,
      });
      return;
    }
    if (file.size === 0) {
      setConnectorState('file', { status: 'invalid', message: 'The selected file is empty.' });
      return;
    }
    setLastFile(file);
    setIsLoading(true);
    setBannerStatus(null);
    setConnectorState('file', { status: 'loading', message: `Scanning and reading ${file.name}…` });

    const execute = async () => {
      try {
        const extracted = await uploadAndExtractFile(file, byok);
        const res = await apiPostJson<{ course: CollegeCourse }>(
          '/api/college/parse-syllabus',
          { rawText: extracted.extractedText, fileName: extracted.fileName },
          byok
        );
        onAddCourse(res.course);
        const isPartial = res.course.deadlines.length === 0;
        setConnectorState('file', {
          status: isPartial ? 'partial' : 'success',
          message: `Imported “${res.course.title}” (${res.course.topics.length} topics, ${res.course.deadlines.length} deadlines) from ${file.name}.`,
          detail: isPartial ? 'No explicit deadlines were found in the file text.' : undefined,
        });
        setBannerStatus({ tone: 'success', text: `Parsed “${res.course.title}” from ${file.name}.` });
        revealCoursesSection();
        onMascotReact('Syllabus Uploaded', `Extracted ${res.course.topics.length} topics from ${file.name}!`, 'celebrate');
      } catch (err) {
        if (err instanceof ClientApiError && (err.isAuthRequired || err.isByokRecoverable)) {
          onByokNeeded(err, () => void execute());
          setConnectorState('file', {
            status: 'error',
            message: 'Sign in or add your API key to parse uploaded files.',
          });
        } else {
          const msg = err instanceof Error ? err.message : 'Failed to parse syllabus file.';
          setConnectorState('file', { status: 'error', message: msg });
          setLastRetryAction((prev) => ({ ...prev, file: () => void runUploadFile(file) }));
          onMascotReact('Upload notice', msg, 'warning');
        }
      } finally {
        setIsLoading(false);
      }
    };
    await execute();
  };

  const handleUploadSyllabus = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void runUploadFile(file);
  };

  const runConnectMoodle = async (rawUrl: string, rawToken: string) => {
    const cleanUrl = rawUrl.trim();
    const cleanToken = rawToken.trim();
    if (!cleanUrl || !isValidHttpUrl(cleanUrl)) {
      setConnectorState('moodle', {
        status: 'invalid',
        message: 'Enter a valid university Moodle URL starting with https://.',
      });
      return;
    }
    if (!cleanToken) {
      setConnectorState('moodle', {
        status: 'invalid',
        message: 'Enter your Moodle REST web-service token before syncing.',
      });
      return;
    }
    if (isLoading) return;
    setIsLoading(true);
    setBannerStatus(null);
    setConnectorState('moodle', { status: 'loading', message: 'Connecting to Moodle and fetching enrolled courses…' });

    try {
      const res = await apiPostJson<{ courses: CollegeCourse[] }>(
        '/api/college/moodle',
        { moodleUrl: cleanUrl, token: cleanToken },
        byok
      );
      for (const c of res.courses) onAddCourse(c);
      setMoodleToken('');
      if (res.courses.length === 0) {
        setConnectorState('moodle', {
          status: 'partial',
          message: 'Connected to Moodle, but no enrolled courses were returned for this token.',
        });
      } else {
        setConnectorState('moodle', {
          status: 'success',
          message: `Synced ${res.courses.length} course(s) from Moodle. Your token was cleared from this form.`,
        });
        setBannerStatus({ tone: 'success', text: `Synced ${res.courses.length} Moodle course(s).` });
        revealCoursesSection();
      }
    } catch (err) {
      setMoodleToken('');
      const msg = err instanceof Error ? err.message : 'Failed to connect Moodle.';
      setConnectorState('moodle', {
        status: 'error',
        message: msg,
        detail: 'For privacy, the token was cleared from the input. Re-enter it only if you want to try again.',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleRunMcpTool = async () => {
    if (runningTool) return;
    setRunningTool(true);
    setToolError(null);
    setToolSucceeded(null);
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
      const json = (await res.json()) as { error?: { message?: string } };
      setToolOutput(JSON.stringify(json, null, 2));
      if (!res.ok || json.error) {
        setToolSucceeded(false);
        setToolError(json.error?.message || `Request returned HTTP ${res.status}.`);
      } else {
        setToolSucceeded(true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON arguments.';
      setToolSucceeded(false);
      setToolError(msg);
      setToolOutput(JSON.stringify({ error: msg }, null, 2));
    } finally {
      setRunningTool(false);
    }
  };

  const handleRefreshHealth = async () => {
    try {
      const res = await apiGetJson<{ egmGuardActive: boolean }>('/api/health');
      setBannerStatus({
        tone: 'success',
        text: res.egmGuardActive
          ? 'Server health check passed. URL, file-header, and prompt checks are active.'
          : 'Server health check passed.',
      });
    } catch (err) {
      setBannerStatus({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to reach server health check.',
      });
    }
  };

  const selectTool = (name: string) => {
    setSelectedTool(name);
    setToolArgsJson(JSON.stringify(makeDefaultArgs(name), null, 2));
    setToolError(null);
    setToolSucceeded(null);
  };

  const renderConnectorFeedback = (id: ConnectorId) => {
    const st = connectorStates[id];
    if (st.status === 'idle') return null;

    const retry = lastRetryAction[id];
    const styles: Record<Exclude<ConnectorStatusKind, 'idle'>, string> = {
      loading: 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-ink)]',
      success: 'border-emerald-600/35 bg-emerald-500/10 text-[var(--text-ink)]',
      partial: 'border-amber-600/40 bg-amber-500/10 text-[var(--text-ink)]',
      invalid: 'border-amber-600/45 bg-amber-500/10 text-[var(--text-ink)]',
      error: 'border-rose-600/45 bg-rose-500/10 text-[var(--text-ink)]',
    };

    const Icon =
      st.status === 'loading'
        ? Loader2
        : st.status === 'success'
          ? CheckCircle2
          : st.status === 'error'
            ? ShieldAlert
            : AlertTriangle;

    return (
      <div
        role={st.status === 'error' || st.status === 'invalid' ? 'alert' : 'status'}
        className={`rounded-xl px-4 py-3 text-xs border flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 ${styles[st.status]}`}
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${st.status === 'loading' ? 'animate-spin' : ''}`} />
          <div className="space-y-1 min-w-0">
            <p className="font-semibold leading-snug">{st.message}</p>
            {st.detail && <p className="text-[var(--text-muted)] leading-snug">{st.detail}</p>}
          </div>
        </div>
        {st.status === 'error' && retry && (
          <button
            type="button"
            onClick={retry}
            className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] text-xs font-semibold hover:bg-[var(--bg-elevated)] shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        )}
      </div>
    );
  };

  const renderAssistantBody = (isSheet: boolean) => (
    <div className="flex flex-col h-full justify-between">
      <div className="flex-1 overflow-y-auto px-4 pt-4 pb-3 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-full overflow-hidden ring-2 ring-[var(--accent-gold)]/60 shrink-0">
              <img
                src="/src/assets/images/owl_tutor_whiteboard_1797482880152.jpg"
                alt="Owlet study assistant"
                className="w-full h-full object-cover object-top"
              />
            </span>
            <span className="text-sm font-semibold text-[var(--text-ink)]">Ask Owlet College</span>
          </div>
          <div className="flex items-center gap-1">
            {copilotMsgs.length > 0 && (
              <button
                type="button"
                onClick={() => setCopilotMsgs([])}
                className="px-2 min-h-[36px] text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-ink)]"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={() => (isSheet ? setMobileAskOpen(false) : setDesktopAssistantOpen(false))}
              aria-label={isSheet ? 'Close assistant' : 'Hide assistant sidebar'}
              className="p-2 min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-ink)] hover:bg-[var(--bg-elevated)]"
            >
              {isSheet ? <X className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {copilotMsgs.length === 0 ? (
          <div className="space-y-4 pt-2">
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Ask about deadlines, exam traps, or what to review first across your {courses.length > 0 ? `${courses.length} course(s)` : 'courses once imported'}.
            </p>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => void sendCopilotPrompt('Summarize my upcoming exams and priority study plan.')}
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] text-left text-xs font-medium flex items-center justify-between gap-2"
              >
                <span>Prioritize my upcoming deadlines</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => void sendCopilotPrompt('Quiz me on the trickiest exam trap in my synced courses.')}
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] text-left text-xs font-medium flex items-center justify-between gap-2"
              >
                <span>Quiz me on exam traps</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => {
                  handleLoadSamples();
                  if (isSheet) setMobileAskOpen(false);
                }}
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] text-left text-xs font-medium flex items-center justify-between gap-2"
              >
                <span>Load sample courses</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 py-1">
            {copilotMsgs.map((msg) => (
              <div
                key={msg.id}
                className={msg.role === 'user' ? 'flex justify-end' : 'flex items-start'}
              >
                <div
                  className={`rounded-xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'max-w-[85%] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-ink)]'
                      : 'w-full text-[var(--text-ink)] border-l-2 border-[var(--accent-gold)] pl-3'
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            ))}
            {copilotBusy && (
              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] pl-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-gold)]" />
                <span>Reviewing your courses…</span>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="p-4 border-t border-[var(--border-subtle)] pb-safe">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendCopilotPrompt(copilotInput);
          }}
          className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] p-2.5 flex items-center gap-2"
        >
          <input
            ref={isSheet ? undefined : copilotInputRef}
            type="text"
            value={copilotInput}
            onChange={(e) => setCopilotInput(e.target.value)}
            aria-label="Ask a question about your courses"
            placeholder="Ask about a syllabus or deadline"
            className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none px-1.5"
          />
          <button
            type="submit"
            disabled={!copilotInput.trim() || copilotBusy}
            aria-label="Send question"
            className="w-10 h-10 rounded-lg bg-[var(--accent-gold)] text-[#1a1612] flex items-center justify-center shrink-0 disabled:opacity-35"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );

  return (
    <AppleScrollyCanvas frameSet="college" scrimVariant="workspace" chapters={COLLEGE_CHAPTERS}>
    <div
      data-testid="college-mcp-split-shell"
      className="min-h-[calc(100vh-4rem)] flex flex-col lg:flex-row text-[var(--text-ink)]"
    >
      {/* Desktop Collapsible Assistant Sidebar (Hidden on mobile — mobile uses bottom Ask sheet) */}
      {desktopAssistantOpen && (
        <aside
          aria-label="Owlet College assistant"
          className="hidden lg:flex lg:w-[310px] xl:w-[340px] shrink-0 lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] border-r border-[var(--border-subtle)] bg-[var(--card-bg)] backdrop-blur-md flex-col"
        >
          {renderAssistantBody(false)}
        </aside>
      )}

      {/* Mobile Ask Sheet */}
      {mobileAskOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Ask Owlet College"
          className="lg:hidden fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex flex-col justify-end"
          onClick={() => setMobileAskOpen(false)}
        >
          <div
            className="w-full max-h-[82dvh] h-[72dvh] rounded-t-3xl bg-[var(--bg-card)] border-t border-[var(--border-strong)] shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {renderAssistantBody(true)}
          </div>
        </div>
      )}

      {/* Main Content Area — Courses & Import ALWAYS come first over Pixar College Library canvas */}
      <div
        ref={mainScrollRef}
        className="flex-1 min-w-0 px-4 sm:px-8 lg:px-10 pt-5 sm:pt-7 pb-28 lg:pb-14"
      >
        <div className="max-w-[860px] mx-auto space-y-6 sm:space-y-8 rounded-3xl p-4 sm:p-7 bg-[var(--card-bg)] backdrop-blur-md border border-[var(--border-subtle)] shadow-lg">
          {/* Desktop / Tablet single top toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {!desktopAssistantOpen && (
                <button
                  type="button"
                  onClick={() => setDesktopAssistantOpen(true)}
                  aria-label="Show assistant sidebar"
                  className="hidden lg:inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] text-xs font-medium hover:bg-[var(--bg-elevated)]"
                >
                  <PanelLeft className="w-4 h-4" />
                  Show Assistant
                </button>
              )}
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--border-strong)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Owlet College
              </span>
            </div>

            {/* Desktop tab bar — single clean nav surface */}
            <nav aria-label="College sections" className="hidden lg:flex items-center gap-1 p-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
              {(
                [
                  { id: 'courses' as const, label: `Courses${courses.length ? ` (${courses.length})` : ''}`, icon: BookOpen },
                  { id: 'import' as const, label: 'Import', icon: Link2 },
                  { id: 'mcp' as const, label: 'Developer / MCP', icon: Code2 },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeSectionTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setActiveSectionTab(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[var(--accent-gold)] text-[#1a1612]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-ink)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Lead: Bring your course */}
          <header className="space-y-4">
            <div className="space-y-2">
              <h1 className="font-display text-3xl sm:text-[40px] font-bold tracking-tight leading-[1.1] text-balance">
                Bring your course
              </h1>
              <p className="text-sm sm:text-[15px] text-[var(--text-muted)] leading-relaxed max-w-2xl">
                Turn a syllabus, calendar feed, or course link into study topics, deadlines, and focused whiteboard sessions.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5">
              <button
                type="button"
                onClick={handleLoadSamples}
                className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-xl bg-[var(--accent-gold)] text-[#1a1612] text-sm font-bold hover:opacity-95 transition-opacity"
              >
                <Sparkles className="w-4 h-4 shrink-0" />
                Load Sample Courses
              </button>
              <button
                type="button"
                onClick={() => setActiveSectionTab('import')}
                className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] text-sm font-semibold hover:bg-[var(--bg-elevated)] transition-colors"
              >
                <FileUp className="w-4 h-4 shrink-0" />
                Import Course
              </button>
              <button
                type="button"
                onClick={() => setActiveSectionTab('mcp')}
                className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-xl border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-ink)] hover:bg-[var(--bg-elevated)] transition-colors"
              >
                <Terminal className="w-3.5 h-3.5 shrink-0" />
                Developer / MCP
              </button>
            </div>

            {/* Honest summary metrics */}
            <div className="border-t border-b border-[var(--border-subtle)] py-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">Courses</p>
                <p className="font-mono-tabular text-sm font-semibold pt-0.5">
                  {courses.length} {sampleCount > 0 ? `(${sampleCount} sample)` : ''}
                </p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">Deadlines</p>
                <p className="font-mono-tabular text-sm font-semibold pt-0.5">{totalDeadlines} listed</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">Topics</p>
                <p className="font-mono-tabular text-sm font-semibold pt-0.5">{totalTopics} ready</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">MCP Tools</p>
                <p className="font-mono-tabular text-sm font-semibold pt-0.5">{availableTools.length} available</p>
              </div>
            </div>
          </header>

          {bannerStatus && (
            <div
              role={bannerStatus.tone === 'error' ? 'alert' : 'status'}
              className={`rounded-xl px-4 py-3 text-xs border flex items-start gap-2.5 ${
                bannerStatus.tone === 'error'
                  ? 'border-rose-600/45 bg-rose-500/10 text-[var(--text-ink)]'
                  : bannerStatus.tone === 'success'
                    ? 'border-emerald-600/35 bg-emerald-500/10 text-[var(--text-ink)]'
                    : 'border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-ink)]'
              }`}
            >
              {bannerStatus.tone === 'error' ? (
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-500" />
              )}
              <span className="leading-snug flex-1">{bannerStatus.text}</span>
              <button
                type="button"
                aria-label="Dismiss message"
                onClick={() => setBannerStatus(null)}
                className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-ink)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Supported inputs overview (always clear before asking for any credential) */}
          {activeSectionTab === 'courses' && courses.length === 0 && (
            <section aria-label="Supported import sources" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-xl font-bold">Ways to add a course</h2>
                <button
                  type="button"
                  onClick={() => void handleRefreshHealth()}
                  className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-ink)] underline underline-offset-4"
                >
                  Check server status
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {INPUT_GUIDE.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveConnector(item.id);
                        setActiveSectionTab('import');
                      }}
                      className="text-left rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] hover:border-[var(--accent-gold)]/70 p-4 space-y-2 transition-colors min-h-[108px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-sm font-semibold">
                          <Icon className="w-4 h-4 text-[var(--accent-gold)] shrink-0" />
                          {item.label}
                        </span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                      </div>
                      <p className="text-xs text-[var(--text-muted)] leading-relaxed">{item.summary}</p>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-[var(--text-muted)] leading-relaxed flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  URL, file-header, and prompt checks run on the server before course data is imported. Credentials are only requested when you choose Moodle.
                </span>
              </p>
            </section>
          )}

          {/* TAB: COURSES */}
          {activeSectionTab === 'courses' && (
            <section
              ref={coursesSectionRef}
              aria-label="Your courses"
              className="space-y-4 pt-2 border-t border-[var(--border-subtle)] scroll-mt-20"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <h2 className="font-display text-2xl font-bold">Courses &amp; Deadlines</h2>
                <span className="text-xs font-mono-tabular text-[var(--text-muted)]">
                  {courses.length === 0 ? 'None loaded yet' : `${courses.length} course${courses.length === 1 ? '' : 's'}`}
                </span>
              </div>

              {courses.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-card)] p-6 sm:p-8 text-center space-y-3">
                  <p className="text-sm font-semibold">No courses loaded yet</p>
                  <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto leading-relaxed">
                    Try the example CS 301 and BIO 110 courses to explore the workflow, or import your own syllabus above.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleLoadSamples}
                      className="px-4 min-h-[44px] rounded-xl bg-[var(--accent-gold)] text-[#1a1612] text-xs font-bold"
                    >
                      Load Sample Courses
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSectionTab('import')}
                      className="px-4 min-h-[44px] rounded-xl border border-[var(--border-strong)] text-xs font-semibold hover:bg-[var(--bg-elevated)]"
                    >
                      Go to Import
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {courses.map((course) => {
                    const isSample = SAMPLE_COURSE_IDS.has(course.id);
                    const sourceLabel = getSourceLabel(course, isSample);
                    return (
                      <article
                        key={course.id}
                        className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-4">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5 pb-1">
                                <span className="text-[11px] font-mono-tabular uppercase tracking-wider text-[var(--text-muted)]">
                                  {course.code}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                    isSample
                                      ? 'border-amber-600/40 bg-amber-500/10 text-[var(--accent-gold)]'
                                      : 'border-emerald-600/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                  }`}
                                >
                                  {isSample ? 'Sample' : 'Imported'}
                                </span>
                                <span className="text-[10px] text-[var(--text-muted)] border border-[var(--border-subtle)] px-2 py-0.5 rounded-full">
                                  {sourceLabel}
                                </span>
                              </div>
                              <h3 className="font-display text-lg font-bold leading-snug">{course.title}</h3>
                            </div>
                          </div>

                          {/* Deadlines — handle empty explicitly */}
                          <div className="border-t border-b border-[var(--border-subtle)] py-2.5 space-y-1.5">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                              Deadlines
                            </p>
                            {course.deadlines.length === 0 ? (
                              <p className="text-xs text-[var(--text-muted)] py-1">
                                No upcoming deadlines found for this course.
                              </p>
                            ) : (
                              <ul className="divide-y divide-[var(--border-subtle)]">
                                {course.deadlines.slice(0, 4).map((dl) => (
                                  <li
                                    key={dl.id}
                                    className="flex flex-wrap items-center justify-between gap-2 text-xs py-1.5"
                                  >
                                    <span className="font-medium min-w-0">{dl.title}</span>
                                    <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] shrink-0">
                                      {isSample ? 'Sample date · ' : ''}{dl.dueDate}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>

                          {course.topics.length > 0 && (
                            <div className="space-y-1.5">
                              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                                Topics
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {course.topics.slice(0, 6).map((topic) => (
                                  <button
                                    key={topic}
                                    type="button"
                                    onClick={() => void onLaunchCramBoard(course, topic)}
                                    className="inline-flex items-center gap-1 px-2.5 min-h-[36px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)]/60 hover:border-[var(--accent-gold)] text-[11px] font-medium text-left"
                                  >
                                    <span>{topic}</span>
                                    <ArrowUpRight className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {course.traps.length > 0 && (
                            <div className="rounded-xl p-3 border border-amber-600/35 bg-amber-500/10 space-y-1">
                              <p className="text-[11px] font-semibold flex items-center gap-1.5 text-[var(--accent-gold)]">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                Common exam trap
                              </p>
                              <p className="text-xs leading-relaxed text-[var(--text-ink)] opacity-90">{course.traps[0]}</p>
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => void onLaunchCramBoard(course)}
                          className="w-full inline-flex items-center justify-between px-4 min-h-[44px] rounded-xl bg-[var(--accent-gold)] text-[#1a1612] text-xs font-bold hover:opacity-95 transition-opacity"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <Zap className="w-4 h-4 shrink-0" />
                            Study on Whiteboard
                          </span>
                          <ArrowUpRight className="w-4 h-4 shrink-0" />
                        </button>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* TAB: IMPORT */}
          {activeSectionTab === 'import' && (
            <section aria-label="Import a course" className="space-y-5 pt-2 border-t border-[var(--border-subtle)]">
              <div className="space-y-1 pt-2">
                <h2 className="font-display text-2xl font-bold">Import a course</h2>
                <p className="text-xs sm:text-sm text-[var(--text-muted)] leading-relaxed">
                  Choose an input source below. URL, file-header, and prompt checks run before course data is added.
                </p>
              </div>

              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Course import methods">
                {INPUT_GUIDE.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeConnector === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveConnector(tab.id)}
                      className={`inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl text-xs font-semibold border transition-colors ${
                        active
                          ? 'bg-[var(--accent-gold)] text-[#1a1612] border-[var(--accent-gold)]'
                          : 'border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 space-y-4">
                {activeConnector === 'topic' && (
                  <div className="space-y-4">
                    <p className="text-xs text-[var(--text-muted)]">
                      Enter a course or topic name to gather public overview notes, reference links, and study targets.
                    </p>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runTopicResearch(topicQuery);
                      }}
                      className="flex flex-col sm:flex-row gap-2.5"
                    >
                      <div className="relative flex-1">
                        <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-3.5 pointer-events-none" />
                        <input
                          type="text"
                          value={topicQuery}
                          onChange={(e) => setTopicQuery(e.target.value)}
                          aria-label="Course or topic name"
                          placeholder="e.g. Operating Systems Virtual Memory"
                          className="w-full min-h-[44px] pl-9 pr-3.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={isLoading}
                        className="px-5 min-h-[44px] rounded-xl bg-[var(--accent-gold)] text-[#1a1612] text-xs font-bold disabled:opacity-45 shrink-0"
                      >
                        {connectorStates.topic.status === 'loading' ? 'Researching…' : 'Research Topic'}
                      </button>
                    </form>
                    {renderConnectorFeedback('topic')}

                    {topicPreview && (topicPreview.images.length > 0 || topicPreview.summary) && (
                      <div className="rounded-xl p-4 space-y-3 bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                        {topicPreview.summary && (
                          <p className="text-xs leading-relaxed">{topicPreview.summary}</p>
                        )}
                        {topicPreview.images.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            {topicPreview.images.slice(0, 3).map((img) => (
                              <div key={img.url} className="rounded-lg overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                                <img
                                  src={img.url}
                                  alt={img.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-24 object-cover"
                                />
                                <p className="px-2.5 py-1.5 text-[11px] text-[var(--text-muted)] truncate">{img.title}</p>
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
                                className="inline-flex items-center gap-1.5 px-2.5 min-h-[34px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] text-[11px]"
                              >
                                <span className="truncate max-w-[180px]">{res.title}</span>
                                <ExternalLink className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {activeConnector === 'url' && (
                  <div className="space-y-4">
                    <p className="text-xs text-[var(--text-muted)]">
                      Paste a public syllabus URL (non-private HTTP/HTTPS). Login-protected campus portals are not fetched directly.
                    </p>
                    <form
                      noValidate
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runScrapeUrl(courseUrl);
                      }}
                      className="flex flex-col sm:flex-row gap-2.5"
                    >
                      <div className="relative flex-1">
                        <Link2 className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-3.5 pointer-events-none" />
                        <input
                          type="url"
                          value={courseUrl}
                          onChange={(e) => setCourseUrl(e.target.value)}
                          aria-label="Public syllabus URL"
                          placeholder="https://ocw.mit.edu/... or public syllabus link"
                          className="w-full min-h-[44px] pl-9 pr-3.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={isLoading}
                        className="px-5 min-h-[44px] rounded-xl bg-[var(--accent-gold)] text-[#1a1612] text-xs font-bold disabled:opacity-45 shrink-0"
                      >
                        {connectorStates.url.status === 'loading' ? 'Extracting…' : 'Extract Syllabus'}
                      </button>
                    </form>
                    {renderConnectorFeedback('url')}
                  </div>
                )}

                {activeConnector === 'file' && (
                  <div className="space-y-4">
                    <label htmlFor="syllabus-file-input" className="block text-xs text-[var(--text-muted)] leading-relaxed">
                      Upload a syllabus PDF, slide image (PNG, JPG, WEBP), Markdown, CSV, or plain TXT file. File signatures are checked before extraction.
                    </label>
                    <input
                      id="syllabus-file-input"
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv"
                      onChange={handleUploadSyllabus}
                      disabled={isLoading}
                      className="block w-full text-xs text-[var(--text-muted)] file:mr-4 file:min-h-[44px] file:px-4 file:rounded-xl file:border file:border-[var(--border-strong)] file:text-xs file:font-semibold file:bg-[var(--bg-elevated)] file:text-[var(--text-ink)] file:cursor-pointer"
                    />
                    {lastFile && connectorStates.file.status === 'error' && (
                      <p className="text-[11px] text-[var(--text-muted)]">Last file: {lastFile.name}</p>
                    )}
                    {renderConnectorFeedback('file')}
                  </div>
                )}

                {activeConnector === 'ics' && (
                  <div className="space-y-4">
                    <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                      Add a public .ics calendar URL or paste raw VEVENT entries directly. Pasted blocks are parsed right in your browser.
                    </p>
                    <form
                      noValidate
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runImportIcs(icsUrl, icsText);
                      }}
                      className="space-y-3"
                    >
                      <input
                        type="url"
                        value={icsUrl}
                        onChange={(e) => setIcsUrl(e.target.value)}
                        aria-label="Public ICS calendar URL"
                        placeholder="Optional public .ics calendar URL (https://...)"
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
                      />
                      <textarea
                        rows={4}
                        value={icsText}
                        onChange={(e) => setIcsText(e.target.value)}
                        aria-label="Paste ICS VEVENT blocks"
                        placeholder="Or paste BEGIN:VEVENT ... END:VEVENT calendar text"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs font-mono-tabular text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={isLoading}
                        className="px-5 min-h-[44px] rounded-xl bg-[var(--accent-gold)] text-[#1a1612] text-xs font-bold disabled:opacity-45"
                      >
                        {connectorStates.ics.status === 'loading' ? 'Importing…' : 'Import Deadlines'}
                      </button>
                    </form>
                    {renderConnectorFeedback('ics')}
                  </div>
                )}

                {activeConnector === 'moodle' && (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs text-[var(--text-muted)] leading-relaxed flex items-start gap-2.5">
                      <KeyRound className="w-4 h-4 text-[var(--accent-gold)] shrink-0 mt-0.5" />
                      <span>
                        <strong className="text-[var(--text-ink)]">Where your token goes:</strong> your Moodle REST token is sent over HTTPS to the server only for this sync request. It is not saved to browser storage, Firestore, or server logs, and is cleared from this form after syncing.
                      </span>
                    </div>
                    <form
                      noValidate
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runConnectMoodle(moodleUrl, moodleToken);
                      }}
                      className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                    >
                      <input
                        type="url"
                        value={moodleUrl}
                        onChange={(e) => setMoodleUrl(e.target.value)}
                        aria-label="Moodle university URL"
                        placeholder="https://lms.youruniversity.edu"
                        autoComplete="url"
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
                      />
                      <input
                        type="password"
                        value={moodleToken}
                        onChange={(e) => setMoodleToken(e.target.value)}
                        aria-label="Moodle REST token"
                        placeholder="Moodle REST wstoken (masked)"
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
                      />
                      <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
                        <button
                          type="submit"
                          disabled={isLoading}
                          className="px-5 min-h-[44px] rounded-xl bg-[var(--accent-gold)] text-[#1a1612] text-xs font-bold disabled:opacity-45"
                        >
                          {connectorStates.moodle.status === 'loading' ? 'Syncing Moodle…' : 'Sync Moodle'}
                        </button>
                      </div>
                    </form>
                    {renderConnectorFeedback('moodle')}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                <span>Want to preview the layout before importing?</span>
                <button
                  type="button"
                  onClick={handleLoadSamples}
                  className="font-semibold text-[var(--text-ink)] underline underline-offset-4 min-h-[36px]"
                >
                  Load sample courses
                </button>
              </div>
            </section>
          )}

          {/* TAB: DEVELOPER / MCP */}
          {activeSectionTab === 'mcp' && (
            <section aria-label="Developer MCP inspector" className="space-y-5 pt-2 border-t border-[var(--border-subtle)]">
              <div className="space-y-1.5 pt-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Code2 className="w-3.5 h-3.5" />
                  Developer / MCP
                </span>
                <h2 className="font-display text-2xl font-bold">Study &amp; College MCP Tools</h2>
                <p className="text-xs sm:text-sm text-[var(--text-muted)] leading-relaxed">
                  Connect editors like VS Code to Owlet Studio through <code className="font-mono-tabular">/api/mcp</code> using JSON-RPC 2.0. Pick a tool below to read its purpose or run a test request with your session token.
                </p>
              </div>

              {/* Plain-language tool cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {availableTools.map((tool) => {
                  const selected = tool.name === selectedTool;
                  return (
                    <button
                      key={tool.name}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => selectTool(tool.name)}
                      className={`text-left rounded-2xl border p-4 space-y-1.5 transition-colors ${
                        selected
                          ? 'border-[var(--accent-gold)] bg-[var(--bg-elevated)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-card)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <p className="text-sm font-semibold">
                        {TOOL_PLAIN_LABELS[tool.name] || tool.name}
                      </p>
                      <p className="text-[11px] font-mono-tabular text-[var(--text-muted)]">{tool.name}</p>
                      <p className="text-xs text-[var(--text-muted)] leading-snug pt-0.5">{tool.description}</p>
                    </button>
                  );
                })}
              </div>

              {/* Runner panel */}
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">Selected tool</p>
                    <p className="text-sm font-bold font-mono-tabular">{selectedToolMeta?.name || selectedTool}</p>
                  </div>
                  <button
                    type="button"
                    aria-expanded={showRawJson}
                    onClick={() => setShowRawJson((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-xl border border-[var(--border-strong)] text-xs font-semibold hover:bg-[var(--bg-elevated)]"
                  >
                    {showRawJson ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    {showRawJson ? 'Hide raw JSON' : 'Edit raw JSON'}
                  </button>
                </div>

                {showRawJson && (
                  <div className="space-y-1.5">
                    <label htmlFor="mcp-raw-json" className="block text-xs text-[var(--text-muted)]">
                      JSON-RPC arguments object
                    </label>
                    <textarea
                      id="mcp-raw-json"
                      rows={4}
                      value={toolArgsJson}
                      onChange={(e) => setToolArgsJson(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs font-mono-tabular text-[var(--text-ink)] focus:outline-none"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleRunMcpTool()}
                    disabled={runningTool}
                    className="inline-flex items-center gap-2 px-5 min-h-[44px] rounded-xl bg-[var(--accent-gold)] text-[#1a1612] text-xs font-bold disabled:opacity-50"
                  >
                    {runningTool ? <Loader2 className="w-4 h-4 animate-spin" /> : <Terminal className="w-4 h-4" />}
                    {runningTool ? 'Running tool…' : 'Run MCP Tool'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRefreshHealth()}
                    className="px-4 min-h-[44px] rounded-xl border border-[var(--border-strong)] text-xs font-semibold hover:bg-[var(--bg-elevated)]"
                  >
                    Check server status
                  </button>
                </div>

                {toolSucceeded === false && toolError && (
                  <div role="alert" className="rounded-xl px-4 py-3 text-xs border border-rose-600/45 bg-rose-500/10 flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                    <span>{toolError}</span>
                  </div>
                )}
                {toolSucceeded === true && (
                  <div role="status" className="rounded-xl px-4 py-2.5 text-xs border border-emerald-600/35 bg-emerald-500/10 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>Tool returned a valid JSON-RPC response.</span>
                  </div>
                )}

                <pre className="rounded-xl bg-[#141318] border border-[var(--border-subtle)] text-[#EAE4D9] p-4 text-xs font-mono-tabular overflow-x-auto max-h-[280px]">
                  {toolOutput || '// Select a tool and click "Run MCP Tool" to inspect the response'}
                </pre>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Single Mobile Bottom Navigation Bar (viewport-fitting, safe-area aware, no overflow) */}
      <nav
        aria-label="College mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border-strong)] bg-[var(--bg-elevated)]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-4 gap-1 px-2 py-1.5 max-w-md mx-auto">
          <button
            type="button"
            aria-current={activeSectionTab === 'courses' && !mobileAskOpen ? 'page' : undefined}
            onClick={() => {
              setMobileAskOpen(false);
              setActiveSectionTab('courses');
            }}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl text-[11px] font-semibold transition-colors ${
              activeSectionTab === 'courses' && !mobileAskOpen
                ? 'bg-[var(--accent-gold)] text-[#1a1612]'
                : 'text-[var(--text-muted)]'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span className="truncate max-w-full">Courses</span>
          </button>
          <button
            type="button"
            aria-current={activeSectionTab === 'import' && !mobileAskOpen ? 'page' : undefined}
            onClick={() => {
              setMobileAskOpen(false);
              setActiveSectionTab('import');
            }}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl text-[11px] font-semibold transition-colors ${
              activeSectionTab === 'import' && !mobileAskOpen
                ? 'bg-[var(--accent-gold)] text-[#1a1612]'
                : 'text-[var(--text-muted)]'
            }`}
          >
            <Link2 className="w-4 h-4" />
            <span className="truncate max-w-full">Import</span>
          </button>
          <button
            type="button"
            aria-expanded={mobileAskOpen}
            onClick={() => setMobileAskOpen((open) => !open)}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl text-[11px] font-semibold transition-colors ${
              mobileAskOpen ? 'bg-[var(--accent-gold)] text-[#1a1612]' : 'text-[var(--text-muted)]'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            <span className="truncate max-w-full">Ask</span>
          </button>
          <button
            type="button"
            aria-current={activeSectionTab === 'mcp' && !mobileAskOpen ? 'page' : undefined}
            onClick={() => {
              setMobileAskOpen(false);
              setActiveSectionTab('mcp');
            }}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl text-[11px] font-semibold transition-colors ${
              activeSectionTab === 'mcp' && !mobileAskOpen
                ? 'bg-[var(--accent-gold)] text-[#1a1612]'
                : 'text-[var(--text-muted)]'
            }`}
          >
            <Code2 className="w-4 h-4" />
            <span className="truncate max-w-full">Dev/MCP</span>
          </button>
        </div>
      </nav>
    </div>
    </AppleScrollyCanvas>
  );
}
