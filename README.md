# Devops-Agent-Frontend

Next.js operations console. Chat, projects, approvals, settings, and notifications.

This repo is the **UI**: pages only. It has no password, token or service address. `app/api/v1/[...path]/route.ts` passes every call to `Devops-Agent-Backend` with the JWT of the signed-in person, and the backend signs and checks that JWT.

## Clone locally

```bash
git clone https://github.com/Sproutsai-dev/Devops-Agent-Frontend.git Devops-Agent-Ui
cd Devops-Agent-Ui
```

## Connect to the backend

1. Start `Devops-Agent-Backend` on `http://127.0.0.1:8847`.
2. Copy `.env.example` to `.env`. `OPS_AGENT_API_URL` is the only setting.
3. Run the console:

```bash
npm install
npm run dev
```

The app listens on `http://127.0.0.1:3847`. Tests: `npm test`.
