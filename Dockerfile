FROM node:24-slim

ENV NODE_ENV=production \
    PORT=3000 \
    CATALOG_FILE=/app/catalog.json \
    STATE_FILE=/app/data/state.json

WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
# No build step: Node 24 runs the TypeScript sources directly.
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY public ./public
COPY scripts ./scripts
# The call simulator reads the catalog in data/. The server reads the copy outside the volume, because
# an empty disk mounted at /app/data would hide it and a reused volume would keep an old version.
COPY data/catalog.json ./data/catalog.json
COPY data/catalog.json ./catalog.json

# The store writes a temporary file next to STATE_FILE, so the whole directory must be writable.
RUN chown node:node /app/data
USER node

EXPOSE 3000
VOLUME /app/data

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

CMD ["npm", "start"]
