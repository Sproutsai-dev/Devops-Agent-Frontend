FROM node:22-bookworm-slim AS build
# Same folder layout as the workspace: the console reads ../Devops-Agent-Backend/config and ../Devops-Sub-Agent.
WORKDIR /srv/Devops-Agent-Ui
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# The tailscale program only asks the server's own Tailscale (its socket is mounted by docker-compose.yml) for addresses.
FROM tailscale/tailscale:stable AS tailscale

FROM ubuntu:24.04
# ssh opens the DGX and Windows machines; az runs the Azure steps.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssh-client python3 python3-venv \
    && python3 -m venv /opt/az \
    && /opt/az/bin/pip install --no-cache-dir azure-cli==2.94.1 \
    && ln -s /opt/az/bin/az /usr/local/bin/az \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=tailscale /usr/local/bin/tailscale /usr/local/bin/tailscale
WORKDIR /srv/Devops-Agent-Ui
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 REPORTS_DIR=/data/reports AZURE_CORE_COLLECT_TELEMETRY=no
# uid 1000 (ubuntu) is the first user of an Ubuntu server (azureuser), who owns the mounted key files.
COPY --from=build --chown=ubuntu:ubuntu /srv/Devops-Agent-Ui ./
RUN mkdir -p /data/reports && chown -R ubuntu:ubuntu /data /srv/Devops-Agent-Ui/.next
USER ubuntu
EXPOSE 3847
ENTRYPOINT ["sh", "./docker-entrypoint.sh"]
CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3847"]
