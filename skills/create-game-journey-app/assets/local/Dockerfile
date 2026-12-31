FROM node:24.18.0-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS deploy
COPY convex ./convex
COPY ops/deploy.sh ./ops/deploy.sh
CMD ["bash","ops/deploy.sh"]

FROM deps AS build
COPY server ./server
COPY src ./src
COPY index.html vite.config.js ./
RUN npm run build && npm prune --offline --omit=dev --no-audit --no-fund

FROM node:24.18.0-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=4173
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# A private host umask must not prevent the non-root runtime reading the guide.
COPY --chmod=644 package.json ./
COPY --chmod=u=rwX,go=rX server ./server
COPY --chmod=u=rwX,go=rX data ./data
COPY --chmod=u=rwX,go=rX public ./dist
USER node
EXPOSE 4173
HEALTHCHECK --interval=15s --timeout=4s --start-period=10s --retries=4 CMD ["node","-e","fetch('http://127.0.0.1:4173/api/health').then(r=>{if(!r.ok) process.exit(1)})"]
CMD ["node","server/index.js"]
