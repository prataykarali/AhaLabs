# syntax=docker/dockerfile:1

FROM node:24-slim AS base
WORKDIR /app

# Install dependencies without baking any runtime secrets into the image
FROM base AS deps
COPY package.json bun.lock ./
RUN npm install --no-package-lock --legacy-peer-deps

# Build frontend with optional public HTTPS origin for canonical/OG tags
FROM deps AS build
ARG APP_URL=""
ENV APP_URL=${APP_URL}
COPY . .
RUN npm run build

# Lean production runtime running as non-root user
FROM node:24-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/server.ts ./server.ts
COPY --from=build /app/server ./server
COPY --from=build /app/src/shared ./src/shared
COPY --from=build /app/src/utils ./src/utils
COPY --from=build /app/firebase-applet-config.json ./firebase-applet-config.json

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npx", "tsx", "server.ts"]
