# Duskboard's server: the board's API, live updates, AI tools and the web app, on port 8080.
# The page is the same on every architecture, so it's built once, on the builder's own platform.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
# Electron's binary isn't needed for the page.
RUN ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
COPY index.html vite.config.ts tsconfig.json ./
COPY src src
COPY public public
# The shareable build (site/), which opens empty: the seeded one (dist/) is only for the browser tests.
RUN npx vite build
RUN npm ci --workspace=server --omit=dev --ignore-scripts

FROM node:24-alpine
LABEL org.opencontainers.image.title="Duskboard" \
  org.opencontainers.image.description="One task board across every repo, kept in step with each repo's TODO.md and your AI agents" \
  org.opencontainers.image.source="https://github.com/PytechNo/duskboard" \
  org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
ENV NODE_ENV=production DUSKBOARD_DB=/data/duskboard.db PORT=8080
COPY package.json ./
COPY --from=build /app/node_modules node_modules
COPY server server
COPY src/model.ts src/model.ts
COPY --from=build /app/site site
# A new volume on /data takes this owner when it is first created.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080
CMD ["node", "server/index.js"]
