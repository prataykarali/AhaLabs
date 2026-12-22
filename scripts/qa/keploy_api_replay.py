#!/usr/bin/env python3
"""Keploy-style API contract cassette replay for Owlet Studio (stdlib only).

Usage:
  python3 scripts/qa/keploy_api_replay.py [https://owlet-studio.ai.studio]
"""

from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request
from typing import Any, Callable


def http_call(
    method: str,
    url: str,
    body: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    timeout: int = 20,
) -> tuple[int, dict[str, str], bytes]:
    req_headers = {"Accept": "*/*"}
    if headers:
        req_headers.update(headers)
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, resp_headers, resp.read()
    except urllib.error.HTTPError as err:
        resp_headers = {k.lower(): v for k, v in err.headers.items()}
        return err.code, resp_headers, err.read()


def main() -> int:
    base = (sys.argv[1] if len(sys.argv) > 1 else "https://owlet-studio.ai.studio").rstrip("/")
    mcp_token = "qa_keploy_token_0123456789abcdef"
    mcp_headers = {"Authorization": f"Bearer {mcp_token}"}

    passed = 0
    failed = 0

    def check(name: str, fn: Callable[[], tuple[bool, str]]) -> None:
        nonlocal passed, failed
        try:
            ok, detail = fn()
        except Exception as exc:  # noqa: BLE001
            ok, detail = False, f"exception: {exc}"
        tag = "PASS" if ok else "FAIL"
        print(f"[{tag}] {name} — {detail}")
        if ok:
            passed += 1
        else:
            failed += 1

    # 1. Health + security headers
    def c_health() -> tuple[bool, str]:
        status, h, raw = http_call("GET", f"{base}/api/health")
        data = json.loads(raw.decode("utf-8"))
        ok = (
            status == 200
            and data.get("ok") is True
            and data.get("egmGuardActive") is True
            and h.get("x-content-type-options") == "nosniff"
            and h.get("x-frame-options") == "DENY"
            and "no-store" in h.get("cache-control", "")
            and "x-powered-by" not in h
        )
        return ok, f"status={status} ok={data.get('ok')} gemini={data.get('geminiConfigured')}"

    # 2. Auth session (guest)
    def c_session() -> tuple[bool, str]:
        status, _, raw = http_call("GET", f"{base}/api/auth/session")
        data = json.loads(raw.decode("utf-8"))
        return status == 200 and data.get("authenticated") is False, f"status={status} auth={data.get('authenticated')}"

    # 3. Root HTML SEO/brand tags + JSON-LD + Twitter Card
    def c_root_html() -> tuple[bool, str]:
        status, h, raw = http_call("GET", f"{base}/", headers={"Accept": "text/html,application/xhtml+xml"})
        html = raw.decode("utf-8", errors="ignore")
        ok = (
            status == 200
            and "text/html" in h.get("content-type", "")
            and "Owlet Studio" in html
            and f'<link rel="canonical" href="{base}/">' in html
            and f'<meta property="og:url" content="{base}/">' in html
            and f'<meta property="og:image" content="{base}/ahaboard-social.jpg">' in html
            and 'name="twitter:title"' in html
            and 'application/ld+json' in html
            and '"@type":"WebApplication"' in html
            and "accept" in h.get("vary", "").lower()
        )
        return ok, f"status={status} ct={h.get('content-type')} vary={h.get('vary')} len={len(html)}"

    # 3b. Markdown delivery for AI agents on GET /
    def c_root_markdown() -> tuple[bool, str]:
        status, h, raw = http_call("GET", f"{base}/", headers={"Accept": "text/markdown"})
        text = raw.decode("utf-8", errors="ignore")
        ok = (
            status == 200
            and "text/markdown" in h.get("content-type", "")
            and "accept" in h.get("vary", "").lower()
            and "# Owlet Studio" in text
        )
        return ok, f"status={status} ct={h.get('content-type')} vary={h.get('vary')}"

    # 3c. robots.txt, sitemap.xml, llms.txt, manifest.webmanifest
    def c_robots() -> tuple[bool, str]:
        status, _, raw = http_call("GET", f"{base}/robots.txt")
        text = raw.decode("utf-8", errors="ignore")
        ok = (
            status == 200
            and "Disallow: /api/" in text
            and "Content-Signal:" in text
            and f"Sitemap: {base}/sitemap.xml" in text
        )
        return ok, f"status={status} len={len(text)}"

    def c_sitemap() -> tuple[bool, str]:
        status, h, raw = http_call("GET", f"{base}/sitemap.xml")
        text = raw.decode("utf-8", errors="ignore")
        ok = (
            status == 200
            and "xml" in h.get("content-type", "")
            and f"<loc>{base}/</loc>" in text
            and f"<loc>{base}/?demo=whiteboard</loc>" in text
        )
        return ok, f"status={status} ct={h.get('content-type')}"

    def c_llms() -> tuple[bool, str]:
        status, h, raw = http_call("GET", f"{base}/llms.txt")
        text = raw.decode("utf-8", errors="ignore")
        ok = status == 200 and "text/markdown" in h.get("content-type", "") and "Owlet Studio" in text
        return ok, f"status={status} ct={h.get('content-type')} len={len(text)}"

    def c_manifest() -> tuple[bool, str]:
        status, h, raw = http_call("GET", f"{base}/manifest.webmanifest")
        data = json.loads(raw.decode("utf-8"))
        ok = status == 200 and "manifest" in h.get("content-type", "") and data.get("name") == "Owlet Studio"
        return ok, f"status={status} name={data.get('name')}"

    # 4. Favicon
    def c_favicon() -> tuple[bool, str]:
        status, h, _ = http_call("GET", f"{base}/favicon.ico")
        return status == 200, f"status={status} ct={h.get('content-type')}"

    # 5. Key media & Pixar scroll frames
    def make_asset_check(path: str) -> Callable[[], tuple[bool, str]]:
        def _run() -> tuple[bool, str]:
            status, h, raw = http_call("GET", f"{base}{path}")
            return status == 200 and len(raw) > 500, f"status={status} bytes={len(raw)} ct={h.get('content-type')}"

        return _run

    # 6. Unknown route 404
    def c_404() -> tuple[bool, str]:
        status, _, _ = http_call("GET", f"{base}/nonexistent-qa-route")
        return status == 404, f"status={status}"

    # 7. Neural TTS
    def c_tts() -> tuple[bool, str]:
        status, h, raw = http_call("POST", f"{base}/api/tutor/tts", {"text": "Hello from Owlet Studio."})
        ok = status == 200 and len(raw) > 500 and "audio/" in h.get("content-type", "")
        return ok, f"status={status} bytes={len(raw)} ct={h.get('content-type')}"

    # 8. Deterministic quiz remediation
    def c_remediate() -> tuple[bool, str]:
        payload = {
            "lessonTitle": "Computer Vision",
            "stepTitle": "Convolution",
            "language": "English",
            "chosenOptionIndex": 0,
            "quiz": {
                "id": "q1",
                "question": "What does a convolution filter detect?",
                "options": ["Pixel file size", "Local spatial patterns", "Monitor refresh rate"],
                "correctIndex": 1,
                "trapNote": "File size is a storage property, not a visual feature.",
                "explanation": "Sliding a kernel over neighboring pixels highlights edges and textures.",
            },
        }
        status, _, raw = http_call("POST", f"{base}/api/tutor/remediate", payload)
        data = json.loads(raw.decode("utf-8"))
        step = data.get("remediationStep") or {}
        return status == 200 and step.get("isRemediation") is True, f"status={status} isRemediation={step.get('isRemediation')}"

    # 9. College topic research (keyless)
    def c_research_topic() -> tuple[bool, str]:
        status, _, raw = http_call("POST", f"{base}/api/college/research-topic", {"topic": "Binary Search Trees"})
        data = json.loads(raw.decode("utf-8"))
        ok = status == 200 and (data.get("egmAudit") or {}).get("safe") is True and bool((data.get("course") or {}).get("topics"))
        return ok, f"status={status} topics={len((data.get('course') or {}).get('topics') or [])}"

    # 10. College URL scrape (example.com)
    def c_scrape_url() -> tuple[bool, str]:
        status, _, raw = http_call("POST", f"{base}/api/college/scrape-url", {"url": "https://example.com"})
        data = json.loads(raw.decode("utf-8"))
        ok = status == 200 and (data.get("egmAudit") or {}).get("safe") is True and bool((data.get("course") or {}).get("title"))
        return ok, f"status={status} title={(data.get('course') or {}).get('title')}"

    # 11. College guest syllabus heuristic parse
    def c_parse_syllabus() -> tuple[bool, str]:
        sample_syllabus = (
            "CS 201 Data Structures Syllabus\n"
            "Week 1: Arrays, Linked Lists, and Complexity Analysis\n"
            "Week 2: Stacks, Queues, and Hash Tables\n"
            "Week 3: Binary Search Trees and Heaps\n"
            "Midterm Exam due 2027-02-15\n"
            "Lab 1 due 2027-01-28\n"
        )
        status, _, raw = http_call(
            "POST",
            f"{base}/api/college/parse-syllabus",
            {"fileName": "cs201_syllabus.txt", "rawText": sample_syllabus},
        )
        data = json.loads(raw.decode("utf-8"))
        course = data.get("course") or {}
        ok = (
            status == 200
            and (data.get("egmAudit") or {}).get("safe") is True
            and bool(course.get("topics"))
        )
        return ok, f"status={status} mode={data.get('parseMode')} code={course.get('code')} topics={len(course.get('topics') or [])}"

    # 12. College ICS parse
    def c_ics() -> tuple[bool, str]:
        ics = (
            "BEGIN:VCALENDAR\nVERSION:2.0\n"
            "BEGIN:VEVENT\nSUMMARY:CS 201 Midterm Exam\nDTSTART:20270315T090000Z\nEND:VEVENT\n"
            "BEGIN:VEVENT\nSUMMARY:Lab 2 Submission\nDTSTART:20270322T235900Z\nEND:VEVENT\n"
            "END:VCALENDAR\n"
        )
        status, _, raw = http_call("POST", f"{base}/api/college/ics", {"icsText": ics, "courseCode": "CS-201"})
        data = json.loads(raw.decode("utf-8"))
        deadlines = (data.get("course") or {}).get("deadlines") or []
        return status == 200 and len(deadlines) >= 2, f"status={status} deadlines={len(deadlines)}"

    # 13. MCP sync -> workspace -> initialize -> tools/list -> tools/call
    def c_mcp_flow() -> tuple[bool, str]:
        sync_status, _, _ = http_call(
            "POST",
            f"{base}/api/mcp/sync",
            {
                "courses": [
                    {
                        "id": "qa_c1",
                        "title": "QA Algorithms",
                        "code": "QA-101",
                        "sourceType": "sample",
                        "deadlines": [{"id": "d1", "title": "QA Quiz", "dueDate": "2027-04-01", "kind": "quiz"}],
                        "topics": ["Graphs"],
                        "traps": ["Negative weights"],
                    }
                ]
            },
            mcp_headers,
        )
        ws_status, _, _ = http_call("GET", f"{base}/api/mcp/workspace", headers=mcp_headers)
        init_status, _, init_raw = http_call(
            "POST", f"{base}/api/mcp", {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}, mcp_headers
        )
        list_status, _, list_raw = http_call(
            "POST", f"{base}/api/mcp", {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}, mcp_headers
        )
        dl_status, _, dl_raw = http_call(
            "POST",
            f"{base}/api/mcp",
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "get_college_deadlines", "arguments": {}}},
            mcp_headers,
        )
        ex_status, _, _ = http_call(
            "POST",
            f"{base}/api/mcp",
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "explain_concept_on_board", "arguments": {"topic": "Graph BFS"}},
            },
            mcp_headers,
        )
        tools = ((json.loads(list_raw.decode("utf-8")).get("result") or {}).get("tools")) or []
        server_info = ((json.loads(init_raw.decode("utf-8")).get("result") or {}).get("serverInfo")) or {}
        dl_res = (json.loads(dl_raw.decode("utf-8")).get("result")) or {}
        ok = (
            all(s == 200 for s in (sync_status, ws_status, init_status, list_status, dl_status, ex_status))
            and len(tools) >= 6
            and "QA Quiz" in json.dumps(dl_res)
        )
        return ok, f"statuses={(sync_status, ws_status, init_status, list_status, dl_status, ex_status)} tools={len(tools)} server={server_info.get('name')}"

    # 14. Guest lesson endpoint properly requires auth
    def c_lesson_auth_gate() -> tuple[bool, str]:
        status, _, raw = http_call("POST", f"{base}/api/tutor/lesson", {"prompt": "Explain gravity"})
        data = json.loads(raw.decode("utf-8"))
        return status == 401 and data.get("errorCode") == "AUTH_REQUIRED", f"status={status} code={data.get('errorCode')}"

    check("GET /api/health + headers", c_health)
    check("GET /api/auth/session (guest)", c_session)
    check("GET / SEO, JSON-LD & Owlet branding", c_root_html)
    check("GET / Accept: text/markdown", c_root_markdown)
    check("GET /robots.txt", c_robots)
    check("GET /sitemap.xml", c_sitemap)
    check("GET /llms.txt", c_llms)
    check("GET /manifest.webmanifest", c_manifest)
    check("GET /favicon.ico", c_favicon)
    check("GET /ahaboard-social.jpg", make_asset_check("/ahaboard-social.jpg"))
    check("GET owl tutor avatar", make_asset_check("/src/assets/images/owl_tutor_whiteboard_1797482880152.jpg"))
    check("GET VS Code bridge hero", make_asset_check("/src/assets/images/vscode_pixar_bridge_1797347790055.jpg"))
    check("GET home scroll frame 0001", make_asset_check("/frames/home/frame_0001.webp"))
    check("GET roadmaps scroll frame 0001", make_asset_check("/frames/roadmaps/frame_0001.webp"))
    check("GET college scroll frame 0001", make_asset_check("/frames/college/frame_0001.webp"))
    check("GET unknown route 404", c_404)
    check("POST /api/tutor/tts", c_tts)
    check("POST /api/tutor/remediate (fallback)", c_remediate)
    check("POST /api/college/research-topic", c_research_topic)
    check("POST /api/college/scrape-url (example.com)", c_scrape_url)
    check("POST /api/college/parse-syllabus (guest heuristic)", c_parse_syllabus)
    check("POST /api/college/ics", c_ics)
    check("MCP sync/workspace/init/list/call flow", c_mcp_flow)
    check("POST /api/tutor/lesson auth gate", c_lesson_auth_gate)

    print(f"\nKeploy API Replay Scorecard: {passed}/{passed + failed} PASS")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
