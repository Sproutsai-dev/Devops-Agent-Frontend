# Devops-Agent-Frontend

Next.js operations console. Chat, projects, approvals, settings, and notifications.

This repo is the **UI**. Clone it next to `Devops-Agent-Backend`. All `/api/v1` calls are proxied to that FastAPI backend when `OPS_AGENT_API_URL` is set.

## Clone locally

```bash
git clone https://github.com/Sproutsai-dev/Devops-Agent-Frontend.git Devops-Agent-Ui
cd Devops-Agent-Ui
```

## Connect to the backend

1. Start `Devops-Agent-Backend` on `http://127.0.0.1:8847`.
2. Copy `.env.example` to `.env` (already set to that URL).
3. Run the console:

```bash
npm install
npm run dev
```

The app listens on `http://127.0.0.1:3847`. If `OPS_AGENT_API_URL` is empty, the in-process Next.js runtime is used instead (published app path).
