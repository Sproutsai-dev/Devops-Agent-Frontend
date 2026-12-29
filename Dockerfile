FROM node:22-bookworm-slim AS build
WORKDIR /srv/Devops-Agent-Ui
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm test && npm run build && npm prune --omit=dev

# Only the pages. Every password, service address and server key is in the backend.
FROM node:22-bookworm-slim
WORKDIR /srv/Devops-Agent-Ui
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /srv/Devops-Agent-Ui ./
USER node
EXPOSE 3847
CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3847"]
