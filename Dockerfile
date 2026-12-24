# syntax=docker/dockerfile:1.7
# quizmas — çok aşamalı, küçük ve root olmayan production imajı

ARG NODE_VERSION=24

# ---- 1) bağımlılıklar + build
FROM node:${NODE_VERSION}-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund \
 && npm rebuild esbuild
COPY tsconfig*.json vite.config.ts ./
COPY shared ./shared
COPY server ./server
COPY client ./client
# Vite bayrak eklentisi soru bankasından kullanılan bayrakları okur
COPY data ./data
RUN npm run build

# ---- 2) yalnızca production bağımlılıkları
FROM node:${NODE_VERSION}-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force

# ---- 3) çalışma imajı
FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
COPY --chown=node:node data ./data
# /data: host profilleri ve soru istatistikleri. Compose'da named volume bağlanır; boş volume ilk bağlanışta
# bu klasörün sahipliğini (node) devralır, böylece read-only kök dosya sisteminde de yazılabilir.
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1
# HOST_PASSWORD hesap davetidir; çalışma anında verilir (imaja gömülmez): docker run -e HOST_PASSWORD=...
CMD ["node", "dist/node/server/index.js"]
