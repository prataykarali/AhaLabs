import type { Request, Response } from 'express';
import type { CollegeCourse, McpToolSpec, RoadmapPlan } from '../src/shared/types';
import { applyMilestoneCompletion, calculateDailyUsage, findMilestoneById, getTodayDateKey } from '../src/utils/pacing';
import { isValidMcpBearerToken, verifyFirebaseIdToken } from './authSecurity';
import { auditTextWithGoldfish, stripDangerousControlChars } from './egmSecurityGuard';
import { adaptiveScrapeUrl, searchTavilyStudyResources } from './scraperAndTavily';

interface WorkspaceSnapshot {
  key: string;
  studentName: string;
  roadmap: RoadmapPlan | null;
  courses: CollegeCourse[];
  boardPrompts: Array<{ title: string; prompt: string; createdAt: string }>;
  updatedAt: string;
}

const MAX_WORKSPACES = 250;
const workspaceStore = new Map<string, WorkspaceSnapshot>();

export const MCP_TOOLS: McpToolSpec[] = [
  {
    name: 'get_today_milestone',
    description: 'Returns the student’s next active roadmap milestone, daily/weekly pacing quota, coding tasks, and curated study links.',
    category: 'roadmap',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'complete_roadmap_milestone',
    description: 'Marks a daily milestone completed from VS Code, logs reflection/troubleshooting notes, and updates daily pacing usage.',
    category: 'roadmap',
    inputSchema: {
      type: 'object',
      properties: {
        milestoneId: { type: 'string' },
        reflectionNote: { type: 'string' },
        troubleshootingNote: { type: 'string' },
      },
      required: ['milestoneId'],
    },
  },
  {
    name: 'explain_concept_on_board',
    description: 'Queues a visual whiteboard explanation prompt from VS Code onto the student’s Ahaboard workspace.',
    category: 'whiteboard',
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string' },
        contextSnippet: { type: 'string' },
      },
      required: ['topic'],
    },
  },
  {
    name: 'get_college_deadlines',
    description: 'Lists upcoming exams, labs, and assignments synced from Moodle, Canvas, ICS calendars, or uploaded syllabi.',
    category: 'college',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'scrape_college_syllabus',
    description: 'Runs free Crawl4AI-style Markdown crawling (Jina Reader + built-in Adaptive DOM) on a course/syllabus URL to extract headings and study text.',
    category: 'college',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string' } },
      required: ['url'],
    },
  },
  {
    name: 'discover_study_resources',
    description: 'Searches live web sources (DuckDuckGo, Wikipedia, Wikimedia, or optional Tavily) for tutorials, official docs, and video study guides.',
    category: 'roadmap',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
];

async function resolveWorkspaceKey(req: Request): Promise<{ key: string; authenticatedUid?: string }> {
  const firebaseToken = req.header('x-firebase-id-token')?.trim();
  const authHeader = req.headers.authorization;
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  const candidateJwt = firebaseToken || (bearer.includes('.') ? bearer : '');
  if (candidateJwt) {
    const verified = await verifyFirebaseIdToken(candidateJwt);
    return { key: `uid:${verified.uid}`, authenticatedUid: verified.uid };
  }

  if (bearer && isValidMcpBearerToken(bearer)) {
    return { key: `tok:${bearer}` };
  }

  throw new Error('Unauthorized: provide a valid Authorization Bearer workspace token or Firebase ID token.');
}

export function getOrInitWorkspace(key: string): WorkspaceSnapshot {
  const existing = workspaceStore.get(key);
  if (existing) {
    workspaceStore.delete(key);
    workspaceStore.set(key, existing);
    return existing;
  }
  if (workspaceStore.size >= MAX_WORKSPACES) {
    const oldestKey = workspaceStore.keys().next().value;
    if (oldestKey) workspaceStore.delete(oldestKey);
  }
  const fresh: WorkspaceSnapshot = {
    key,
    studentName: 'Student Builder',
    roadmap: null,
    courses: [],
    boardPrompts: [],
    updatedAt: new Date().toISOString(),
  };
  workspaceStore.set(key, fresh);
  return fresh;
}

export async function handleMcpSync(req: Request, res: Response) {
  let resolved: { key: string; authenticatedUid?: string };
  try {
    resolved = await resolveWorkspaceKey(req);
  } catch (err) {
    return res.status(401).json({
      errorCode: 'UNAUTHORIZED',
      message: err instanceof Error ? err.message : 'Unauthorized MCP sync request.',
    });
  }

  const { studentName, roadmap, courses } = req.body as {
    studentName?: string;
    roadmap?: RoadmapPlan | null;
    courses?: CollegeCourse[];
  };
  const current = getOrInitWorkspace(resolved.key);
  if (typeof studentName === 'string' && studentName.trim()) {
    current.studentName = studentName.trim().slice(0, 120);
  }
  if (roadmap !== undefined) current.roadmap = roadmap;
  if (Array.isArray(courses)) current.courses = courses.slice(0, 50);
  current.updatedAt = new Date().toISOString();
  workspaceStore.set(resolved.key, current);

  return res.json({
    ok: true,
    authenticatedUid: resolved.authenticatedUid ?? null,
    updatedAt: current.updatedAt,
    pendingBoardPrompts: current.boardPrompts,
  });
}

export async function handleGetWorkspaceState(req: Request, res: Response) {
  let resolved: { key: string; authenticatedUid?: string };
  try {
    resolved = await resolveWorkspaceKey(req);
  } catch (err) {
    return res.status(401).json({
      errorCode: 'UNAUTHORIZED',
      message: err instanceof Error ? err.message : 'Unauthorized workspace request.',
    });
  }
  const snap = getOrInitWorkspace(resolved.key);
  return res.json({
    ok: true,
    authenticatedUid: resolved.authenticatedUid ?? null,
    roadmap: snap.roadmap,
    courses: snap.courses,
    boardPrompts: snap.boardPrompts,
    updatedAt: snap.updatedAt,
  });
}

export async function handleMcpRpc(req: Request, res: Response) {
  const body = req.body as {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };
  const id = body?.id ?? null;
  const method = body?.method;

  let resolved: { key: string; authenticatedUid?: string };
  try {
    resolved = await resolveWorkspaceKey(req);
  } catch (err) {
    return res.status(401).json({
      jsonrpc: '2.0',
      id,
      error: {
        code: -32001,
        message: err instanceof Error ? err.message : 'Unauthorized MCP request.',
      },
    });
  }
  const workspace = getOrInitWorkspace(resolved.key);

  try {
    if (method === 'initialize') {
      return res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'ahaboard-studio-mcp', version: '2.0.0' },
        },
      });
    }

    if (method === 'tools/list') {
      return res.json({
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      });
    }

    if (method === 'resources/list') {
      return res.json({
        jsonrpc: '2.0',
        id,
        result: {
          resources: [
            {
              uri: 'ahaboard://roadmap/active',
              name: 'Active Multi-Project Roadmap',
              mimeType: 'application/json',
            },
            {
              uri: 'ahaboard://college/deadlines',
              name: 'College Course Deadlines & Exam Traps',
              mimeType: 'application/json',
            },
          ],
        },
      });
    }

    if (method === 'resources/read') {
      const uri = String(body.params?.uri ?? '');
      const text =
        uri === 'ahaboard://college/deadlines'
          ? JSON.stringify(workspace.courses, null, 2)
          : JSON.stringify(workspace.roadmap, null, 2);
      return res.json({
        jsonrpc: '2.0',
        id,
        result: { contents: [{ uri, mimeType: 'application/json', text }] },
      });
    }

    if (method === 'tools/call') {
      const toolName = String(body.params?.name ?? '');
      const args = (body.params?.arguments as Record<string, unknown> | undefined) ?? {};

      if (toolName === 'get_today_milestone') {
        if (!workspace.roadmap) {
          return res.json({
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: 'No active roadmap synced yet. Create or open a roadmap in Ahaboard Studio first.',
                },
              ],
            },
          });
        }
        const dailyUsage = calculateDailyUsage(workspace.roadmap, getTodayDateKey());
        const nextMilestone =
          workspace.roadmap.projects.flatMap((p) => p.milestones).find((m) => m.status !== 'completed') ??
          workspace.roadmap.projects[0]?.milestones[0];
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ roadmapTitle: workspace.roadmap.title, dailyUsage, nextMilestone }, null, 2),
              },
            ],
          },
        });
      }

      if (toolName === 'complete_roadmap_milestone') {
        if (!workspace.roadmap) {
          throw new Error('No active roadmap synced.');
        }
        const milestoneId = stripDangerousControlChars(String(args.milestoneId ?? ''));
        const reflectionNote = typeof args.reflectionNote === 'string' ? args.reflectionNote : undefined;
        const troubleshootingNote = typeof args.troubleshootingNote === 'string' ? args.troubleshootingNote : undefined;
        const noteAudit = await auditTextWithGoldfish(`${reflectionNote || ''}\n${troubleshootingNote || ''}`, {
          deepModelCheck: false,
        });
        if (!noteAudit.safe) {
          throw new Error(noteAudit.reason || 'Blocked unsafe milestone note content.');
        }
        const found = findMilestoneById(workspace.roadmap, milestoneId);
        if (!found) {
          throw new Error(`Milestone "${milestoneId}" not found.`);
        }
        workspace.roadmap = applyMilestoneCompletion(
          workspace.roadmap,
          milestoneId,
          getTodayDateKey(),
          reflectionNote,
          troubleshootingNote
        );
        workspace.updatedAt = new Date().toISOString();
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: `Completed milestone "${found.milestone.title}". Daily progress updated in Ahaboard Studio.`,
              },
            ],
          },
        });
      }

      if (toolName === 'explain_concept_on_board') {
        const topic = stripDangerousControlChars(String(args.topic ?? '')).trim();
        const contextSnippet = stripDangerousControlChars(String(args.contextSnippet ?? '')).trim();
        if (!topic) throw new Error('topic is required.');
        const boardAudit = await auditTextWithGoldfish(`${topic}\n${contextSnippet}`, { deepModelCheck: false });
        if (!boardAudit.safe) {
          throw new Error(boardAudit.reason || 'Blocked unsafe topic or code snippet.');
        }
        workspace.boardPrompts.unshift({
          title: topic.slice(0, 80),
          prompt: contextSnippet ? `${topic}\n\nCode context:\n${contextSnippet}` : topic,
          createdAt: new Date().toISOString(),
        });
        workspace.boardPrompts = workspace.boardPrompts.slice(0, 10);
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: `Queued "${topic}" on Ahaboard Studio whiteboard (EGM Goldfish verified).`,
              },
            ],
          },
        });
      }

      if (toolName === 'get_college_deadlines') {
        const summary = workspace.courses.map((c) => ({
          code: c.code,
          title: c.title,
          deadlines: c.deadlines,
          traps: c.traps,
        }));
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
          },
        });
      }

      if (toolName === 'scrape_college_syllabus') {
        const url = stripDangerousControlChars(String(args.url ?? ''));
        const scraped = await adaptiveScrapeUrl(url, { allowServerPaidFallback: false });
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(scraped, null, 2) }],
          },
        });
      }

      if (toolName === 'discover_study_resources') {
        const query = stripDangerousControlChars(String(args.query ?? args.topic ?? '')).trim();
        if (!query) {
          throw new Error('query is required to discover study resources.');
        }
        const queryAudit = await auditTextWithGoldfish(query, { deepModelCheck: false });
        if (!queryAudit.safe) {
          throw new Error(queryAudit.reason || 'Blocked unsafe discovery query.');
        }
        const tavilyKey = req.header('x-user-tavily-key') || undefined;
        const result = await searchTavilyStudyResources({
          query,
          tavilyApiKey: tavilyKey,
          allowServerPaidFallback: false,
        });
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          },
        });
      }

      return res.json({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
      });
    }

    return res.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Unsupported MCP method: ${String(method)}` },
    });
  } catch (err) {
    return res.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
    });
  }
}
