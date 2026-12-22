# Owlet Studio — Feature Audit, Guided Roadmaps UI & Verification Walkthrough

# Security Summary

Owlet Studio applies the dual-pass architectural principles of `google/elephant-goldfish-model` (EGM): separating a **stateless, zero-history Goldfish auditor** (`/server/egmSecurityGuard.ts`, `/server/urlSecurity.ts`) from context-rich lesson generation, roadmap scaffolding, syllabus scraping, and MCP JSON-RPC execution across `/server.ts`, `/server/mcpServer.ts`, and `/server/scraperAndTavily.ts`.

## 1. EGM Dual-Pass Controls Implemented
- **Stateless Input & Prompt-Injection Audit (`auditTextWithGoldfish`)**:
  - Scans prompts, topic inputs, interrupt questions, remediation inputs, syllabus text, and MCP tool arguments against forged system delimiters (`<system>`, `[INST]`, `<|im_start|>system`), instruction-override strings, HTML/JS XSS payloads (`<script>`, `javascript:`, inline event handlers), shell/RCE payloads, secret patterns (`AKIA...`, `ghp_...`, `sk-proj-...`, `nvapi-...`, PEM private keys), and borderline structural markers (optional zero-history LLM verification via `role: 'egm_goldfish'`).
  - Wired across `/api/tutor/lesson`, `/api/tutor/lesson/expand`, `/api/tutor/remediate`, `/api/tutor/interrupt`, `/api/tutor/tts`, `/api/roadmap/create-chat`, `/api/roadmap/generate`, `/api/roadmap/copilot-chat`, `/api/college/research-topic`, `/api/college/parse-syllabus`, and `/api/mcp`.
- **Untrusted-Content Isolation (`isolateUntrustedData`)**:
  - Strips dangerous Unicode bidi/control characters (`stripDangerousControlChars`), neutralizes closing delimiter spoofing (`</untrusted_data>` → `[closed-tag]`), and wraps scraped web pages, OCR text, uploaded notes, and `.ics` calendar feeds inside `<untrusted_data source="..." treat_as_data_only="true">` boundaries before passing context to models.
- **SSRF & External Fetch Confinement (`auditUrlWithGoldfish`, `assertSafeExternalUrl`, `fetchSafeExternal`)**:
  - Restricts outbound fetches (`/api/media/image-proxy`, `/api/college/scrape-url`, `/api/college/moodle`, `/api/college/ics`, Jina Reader / DuckDuckGo helpers) to HTTP(S) schemes on ports 80/443, rejects embedded credentials, punycode/IDN hostnames (`xn--`), internal suffixes (`.localhost`, `.local`, `.internal`, `.arpa`, `.onion`), cloud metadata hosts (`169.254.169.254`, `metadata.google.internal`), executable extensions, and resolves DNS records to block private/reserved IPv4 & IPv6 ranges across redirect hops (`maxRedirects = 3`).
- **Uploaded File & Magic-Byte Validation (`auditUploadedFileWithGoldfish`)**:
  - Enforces filename boundary checks (rejecting null bytes and `..`/`/`/`\` segments), a 12 MB size cap, executable/script extension blocking, magic-byte binary rejection (PE `MZ`, ELF, Mach-O, ZIP), strict `%PDF-` header checks + active PDF script/auto-launch rejection (`/JavaScript`, `/JS`, `/Launch`, `/OpenAction`, `/RichMedia`, `/SubmitForm`), real PNG/JPEG/WEBP magic-byte verification, and null-byte checks on plain text uploads across `/api/upload/extract` and `/api/college/parse-syllabus`.
- **Scaffold Path Confinement & Export Redaction (`auditScaffoldFilesWithGoldfish`, `sanitizeRelativeRepoPath`)**:
  - Enforces bounded relative paths before VS Code ZIP packaging or GitHub export (`/api/roadmap/scaffold`, `/api/roadmap/export-github`), blocks overwrites to `.git/`, `.github/workflows/`, `.exe`, and `.sh`, and fails closed if any generated file contains unredacted secrets or pipe-to-shell installers.
- **Rate Limiting & Safe DOM Output**:
  - Applies per-endpoint sliding-window rate limits in `/server.ts`, keeps secrets strictly server-side or BYOK-scoped in request headers (never hardcoded), and renders whiteboard/Owlet Studio split UI using safe React & SVG bindings.

---

## PoC Verification

### 1. Automated Unit & Security Test Suite (`node:test`)
- **Command**: `npx --yes tsx --test src/utils/*.test.ts server/*.test.ts`
- **Result**: **33 / 33 tests passed (`pass: 33, fail: 0`)** (after redesign & launch prep; originally 29 / 29):
  - `/server/security.test.ts`: Verified `auditUrlWithGoldfish` blocks `127.0.0.1`, `169.254.169.254`, `javascript:`, and `.exe` links; `auditTextWithGoldfish` blocks prompt injection, XSS, and `ghp_*` token leaks while allowing normal educational queries; `isolateUntrustedData` neutralizes delimiter escapes; `auditScaffoldFilesWithGoldfish` blocks `../../.ssh/authorized_keys` path traversal and embedded `sk-proj-*` secrets; and `auditUploadedFileWithGoldfish` rejects PE `MZ` executables disguised as `.png` and PDFs containing `/OpenAction` JavaScript.
  - `/src/utils/whiteboardMath.test.ts`: Verified column-scoped overlap prevention (`preventColumnOverlaps`) across stacked notes, top banners, horizontal column confinement, dynamic canvas height expansion (`computeStepBoardHeight`, up to `1280px`), full 1400px canvas horizontal distribution (`ensureFullBoardSpread`), auto concept sizing without chapter-spam (`classifyLectureSize`), bounded audio watchdog timing, and quiz/Socratic step transitions.
  - `/src/utils/scrollyFrames.test.ts`, `/src/utils/roadmapPacing.test.ts`, `/server/scraperAndTavily.test.ts`: Verified scroll frame blending, daily task pacing, topic keyword extraction, Jina Markdown parsing, DuckDuckGo redirect unwrapping, and heuristic syllabus extraction.

### 2. TypeScript Check & Production Build
- **Commands**: `tsc --noEmit` (`lint_applet`) and `vite build` (`compile_applet`)
- **Result**: **Both passed with 0 TypeScript errors and 0 build errors.**

### 3. Live Headless Browser Verification (`playwright-cli` + Chromium against `http://localhost:3000`)
- **Home & Desktop/Mobile Responsiveness**: Zero console errors, zero broken images (`brokenImgs: 0`), desktop `1440×900` and mobile `390×844` zero horizontal overflow (`scrollWidth === innerWidth`).
- **Owlet Studio Split-Screen UI (Roadmaps, College MCP, VS Code)**:
  - Verified obsidian/sunlit-paper split layout (`#171514` sidebar + greeting + rectangular arrow prompts + matte composer alongside `#1D1B1A` document pane with bordered rectangular tag, Fraunces heading, 2×3 metadata strip, `30 Second Summary`, right-edge tick rail, and floating bottom dock).
  - Verified `"Load Sample Courses"` on College MCP populates `BIO 110` & `CS 301` with green `EGM` security badges and synchronizes the amber indicator dot cleanly inside the active `Courses` pill.
- **Whiteboard Live Classroom — Step 3 Varied Diagrams & Zero Overlap**:
  - Launched Sample Board and advanced to Step 3 (`stepIndex: "2"`, `viewBox: "0 0 1400 695"`): visually verified the 3-node architecture diagram (`Camera Client` → `Inference API` → `Analytics Store`), non-overlapping `Latency Budget` right-column callout, `25ms Frame Time Split` SVG donut chart (`pieChart`), and `Real-Time Request Lifecycle` 5-node timeline (`timeline`) with `0` console errors and `0` broken images.
- **Wrong MCQ -> 1-Step-Below Remediation -> Return to Main Topic Flow**:
  - Opened `[data-testid="live-quiz-popup"]`, clicked wrong option A (`Softmax normalization`), and verified `POST /api/tutor/remediate` inserted the `1 Step Below Foundation` board step cleanly at `stepIndexWhileRemediating: "3"` with a single `[data-testid="remediation-step-header"]` (`headerCount: 1, duplicateResumeBannerCount: 0`).
  - Clicked **`[data-testid="return-main-topic-btn"]`** (`Return to Main Topic (Cloud Inference Architecture)`) and verified immediate restoration back to **`stepIndexAfterReturn: "2"`** with **`remediationBannerStillShown: false`**.
