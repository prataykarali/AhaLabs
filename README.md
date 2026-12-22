# Owlet Studio

**See a diagram → answer a quiz → plan the next step.** Owlet Studio brings together **Owlet Whiteboard** (step-by-step visual lessons with checkpoint quizzes and a separate scratchpad), **Owlet Roadmaps** (guided project and course tracks), and **Owlet College** (syllabus, calendar, and MCP tooling).

## Try the sample

Open **Try Sample Whiteboard** on the home page to explore **Computer Vision: From Pixels to Meaning**. You can step through the diagrams, open a quiz, or switch to your notes scratchpad. The sample board loads without a sign-in or AI API key.

On a running instance, use `/?demo=whiteboard` to open this board directly. The shared link starts muted; use the speaker button to turn on narration. Wrong quiz answers use a built-in step-below explanation when no account or AI key is configured.

## Run locally

Use Node.js 24 and Bun 1.4 (the versions verified for this lockfile).

```sh
bun install --frozen-lockfile
bun run dev
```

Open [localhost:3000](http://localhost:3000/?demo=whiteboard). For live AI generation, copy `.env.example` to `.env` and set your server-side `GEMINI_API_KEY`. Optional provider keys are listed in the template. Google sign-in and cloud sync require a configured Firebase project; see [the app configuration](firebase-applet-config.json) and [Firestore rules](firestore.rules).

## Check or serve a build

```sh
bun run lint
bun run test
bun run build
bun run start
```

`bun run start` serves the built frontend and the API together on port 3000 by default. The [verification walkthrough](walkthrough.md) describes the main flows and the server's input checks.

## Production deployment & AI controls

Set `APP_URL` to your public HTTPS origin before running the build (for example, `APP_URL=https://studio.example bun run build`). A production build then sets that origin as the canonical homepage and uses the hosted quiz cover (`/ahaboard-social.jpg`) for social previews. Leave `APP_URL` unset for a local build with no public canonical URL.

Before exposing paid provider keys publicly:

- **`REQUIRE_AUTH_FOR_HOST_AI`**: Defaults to `true` when `NODE_ENV=production` (`false` in development). Server-hosted `GEMINI_API_KEY`, `NVIDIA_API_KEY`, and `TAVILY_API_KEY` calls require a verified Firebase ID token unless visitors supply their own BYOK key.
- **`HOST_AI_DAILY_LIMIT_PER_USER`**: Daily UTC request limit per signed-in user (default `40`; set to `0` to disable host-funded AI).
- **`HOST_AI_DAILY_GLOBAL_LIMIT`**: Daily UTC request cap across all visitors (default `500`; set to `0` to disable host-funded AI).
- **`NVIDIA_ALLOWED_BASE_URLS`**: Optional comma-separated list of approved HTTPS provider base URLs. Custom endpoints always require the caller's own key. Leave unset to allow only the built-in NVIDIA endpoint.
- Keep all server-side API keys in runtime environment secrets (never pass them as Docker build args).
- Add your production domain under **Firebase Authentication → Settings → Authorized domains** so Google sign-in and cloud sync work on the public origin.

### Container build

```sh
docker build --build-arg APP_URL=https://owlet-studio.ai.studio -t owlet-studio .
docker run -p 3000:3000 -e GEMINI_API_KEY=... owlet-studio
```
