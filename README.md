# Owlet Studio

**See a diagram → answer a quiz → plan the next step.**

Owlet Studio is a browser-based interactive learning studio combining **Owlet Whiteboard**, **Owlet Roadmaps**, **Owlet College**, and a **VS Code & MCP Bridge**. Try the sample whiteboard lesson, sample roadmaps, topic research, and syllabus/calendar parsers immediately—no account or API key required.

**[Try the live sample whiteboard →](https://owlet-studio.ai.studio/?demo=whiteboard)** · **[Open Owlet Studio](https://owlet-studio.ai.studio)** · **[AI-readable summary (`llms.txt`)](https://owlet-studio.ai.studio/llms.txt)**

![Owlet Studio interactive whiteboard showing a 1-step-below remediation board and checkpoint quiz](public/ahaboard-social.jpg)

---

## Try it right now (no sign-in needed)

| Workspace | Direct link | What works without an account |
| --- | --- | --- |
| **Owlet Whiteboard** | [/?demo=whiteboard](https://owlet-studio.ai.studio/?demo=whiteboard) | Step through the **Computer Vision: From Pixels to Meaning** lesson (starts muted), toggle narration, answer checkpoint quizzes, trigger built-in 1-step-below remediation on wrong answers, and annotate on your separate scratchpad. |
| **Owlet Roadmaps** | [/?view=roadmaps](https://owlet-studio.ai.studio/?view=roadmaps) | Browse and filter sample single-project and Course × Project tracks, open the workspace, track milestone progress and daily pacing, and download/preview starter config. |
| **Owlet College** | [/?view=college](https://owlet-studio.ai.studio/?view=college) | Load sample courses, research topics (keyless Wikimedia/web discovery), scrape public HTTPS syllabus pages, parse pasted/uploaded syllabus text (heuristic fallback), import `.ics` calendars, and run the MCP inspector. |
| **VS Code & MCP Bridge** | [/?view=vscode](https://owlet-studio.ai.studio/?view=vscode) | Inspect and copy `.vscode/mcp.json` and `ahaboard-mcp-bridge.mjs`, and sync your workspace payload to `/api/mcp/sync`. |

### What requires sign-in or your own API key (BYOK)

Live AI generation for **custom whiteboard lessons** (`/api/tutor/lesson`), **roadmap chat/generation** (`/api/roadmap/create-chat`, `/api/roadmap/generate`, `/api/roadmap/copilot-chat`), **mid-lecture AI clarification** (`/api/tutor/interrupt`), and **AI-generated starter scaffolds** (`/api/roadmap/scaffold`) require either **Google Sign-In** (rate-limited host quota) or your own API key (**Optional API Keys**).

---

## Features verified in this repository

- **Owlet Whiteboard**: Progressive step-by-step diagrams with Focus reading mode (mobile default) and full Canvas mode (desktop), checkpoint MCQ quizzes, step-below remediation for wrong answers, neural TTS (starts muted on shared links), keyboard shortcuts (`Space`, `ArrowLeft`/`ArrowRight`, `Escape`), and a separate student scratchpad.
- **Owlet Roadmaps**: Single side-project and Course × Project tracks with daily pacing rules, next-incomplete-milestone spotlight, Completed / Next up / Locked states, bookmarking, starter ZIP download, and GitHub export.
- **Owlet College**: Five import flows—Topic research, Public HTTPS URL, PDF/Image/Text upload, ICS Calendar feed/paste, and Moodle REST token (masked, ephemeral)—with clear per-connector loading, success, partial, invalid, and retry states.
- **VS Code & MCP Bridge**: Exposes 6 JSON-RPC 2.0 MCP tools:
  - `get_today_milestone`
  - `complete_roadmap_milestone`
  - `explain_concept_on_board`
  - `get_college_deadlines`
  - `scrape_college_syllabus`
  - `discover_study_resources`
- **Elephant-Goldfish Security Checks**: Stateless prompt-injection, XSS, RCE, and secret-leak scanning; DNS-validated SSRF blocking on outbound fetches; upload magic-byte verification (rejecting disguised executables and active-JS PDFs); scaffold path validation; `Cache-Control: no-store` on `/api/*`; and strict `403` enforcement for unapproved custom provider endpoints (never falling back to host API keys).

---

## Run locally

### Option A — Node.js 22+ (recommended if your Bun version is below 1.4)

```sh
npm install --no-package-lock --legacy-peer-deps
npm run dev
```

### Option B — Bun 1.4 (matches `bun.lock` v2)

```sh
bun install --frozen-lockfile
bun run dev
```

Open [http://localhost:3000/?demo=whiteboard](http://localhost:3000/?demo=whiteboard).

For live AI generation locally, copy `.env.example` to `.env` and set your server-side `GEMINI_API_KEY`. Google sign-in and Firestore cloud sync require a configured Firebase project; see [firebase-applet-config.json](firebase-applet-config.json) and [firestore.rules](firestore.rules).

---

## Verify & test

```sh
npm run lint    # TypeScript check (tsc --noEmit)
npm run test    # Unit & security tests (33 tests)
APP_URL=https://owlet-studio.ai.studio npm run build
```

Stdlib-only Python live QA harnesses are included in `scripts/qa/`:

```sh
# API contracts, SEO/GEO discovery endpoints, scroll frames, TTS, guest parsers, MCP flow
python3 scripts/qa/keploy_api_replay.py https://owlet-studio.ai.studio

# Auth boundaries, forged JWT, BYOK bypass, SSRF, prompt injection, upload guards, static leaks
python3 scripts/qa/shannon_live_probe.py https://owlet-studio.ai.studio
```

---

## Search & AI discovery

When built with `APP_URL` set to a public HTTPS origin (for example `APP_URL=https://owlet-studio.ai.studio npm run build`), Owlet Studio emits:

- Canonical link, Open Graph, Twitter Card (`summary_large_image`), and `/ahaboard-social.jpg` cover
- Schema.org JSON-LD (`WebSite` + `WebApplication` with verified features only)
- Dynamic `/robots.txt` (with AI search crawler groups and `Content-Signal`), `/sitemap.xml`, `/llms.txt`, and `/manifest.webmanifest`
- `Accept: text/markdown` delivery on `GET /` (with `Vary: Accept`) returning the concise product summary for AI agents without affecting browser HTML responses

---

## Production deployment & AI usage controls

Before exposing server-side provider keys publicly:

- **`REQUIRE_AUTH_FOR_HOST_AI`**: Defaults to `true` when `NODE_ENV=production` (`false` in development). Host-funded `GEMINI_API_KEY`, `NVIDIA_API_KEY`, and `TAVILY_API_KEY` calls require a verified Firebase ID token unless the caller supplies their own BYOK key.
- **`HOST_AI_DAILY_LIMIT_PER_USER`**: Daily UTC request limit per signed-in user (default `40`; set to `0` to disable host-funded AI).
- **`HOST_AI_DAILY_GLOBAL_LIMIT`**: Daily UTC request cap across all visitors (default `500`; set to `0` to disable host-funded AI).
- **`NVIDIA_ALLOWED_BASE_URLS`**: Optional comma-separated list of approved HTTPS provider base URLs. Custom endpoints always require the caller's own key and never fall back to host keys.
- Keep all server-side API keys in runtime environment secrets (never pass them as Docker build args).
- Add your production domain under **Firebase Authentication → Settings → Authorized domains** so Google sign-in and cloud sync work on the public origin.

### Container build

```sh
docker build --build-arg APP_URL=https://owlet-studio.ai.studio -t owlet-studio .
docker run -p 3000:3000 -e GEMINI_API_KEY=... owlet-studio
```

See [walkthrough.md](walkthrough.md) for the security architecture summary and verification notes.
