import { randomBytes } from "node:crypto";
import { sql } from "./db";
import type { Principal } from "./engine/runtime";

export type Project = { id: string; name: string; owner_id: string; created_at?: string };
export type Chat = {
  id: string;
  project_id: string;
  owner_id: string;
  title: string;
  report: string | null;
  run_id: string | null;
  created_at?: string;
};
export type ChatMessage = {
  id: string;
  chat_id: string;
  role: "user" | "assistant";
  content: string;
  payload: Record<string, unknown> | null;
};

function id(prefix: string) {
  return `${prefix}-${randomBytes(5).toString("hex")}`;
}

/** Admins see every project and chat. Every other role sees only rows they own. */
function canSee(principal: Principal, ownerId: string) {
  return principal.role === "admin" || ownerId === principal.userId;
}

export async function chatAccess(principal: Principal, chatId: string): Promise<"missing" | "forbidden" | "ok"> {
  const rows = await sql<{ owner_id: string }>("select owner_id from ops_chats where id=$1", [chatId]);
  if (!rows[0]) return "missing";
  if (!canSee(principal, rows[0].owner_id)) return "forbidden";
  return "ok";
}

/** Empty starter projects from the first boot. Real projects and any project that has a chat stay. */
const DUMMY_PROJECTS = ["Sprouts frontend", "NLP services", "Candidate platform"];
const seedLock = globalThis as unknown as { __workspaceSeed?: Promise<void> };

/** Keep the operator's projects. Drop empty starter rows that were inserted on first boot. */
export function ensureWorkspace(principal: Principal) {
  seedLock.__workspaceSeed ??= dropEmptyDummyProjects(principal).catch((error: unknown) => {
    seedLock.__workspaceSeed = undefined;
    throw error;
  });
  return seedLock.__workspaceSeed;
}

async function dropEmptyDummyProjects(principal: Principal) {
  const projects = await listProjects(principal);
  for (const project of projects) {
    if (!DUMMY_PROJECTS.includes(project.name)) continue;
    const chats = await sql<{ id: string }>("select id from ops_chats where project_id=$1", [project.id]);
    if (chats.length) continue;
    await deleteProject(principal, project.id);
  }
}

export async function listProjects(principal: Principal): Promise<Project[]> {
  if (principal.role === "admin") {
    return (await sql("select * from ops_projects order by created_at desc")) as Project[];
  }
  return (await sql("select * from ops_projects where owner_id=$1 order by created_at desc", [principal.userId])) as Project[];
}

export async function createProject(principal: Principal, name: string): Promise<Project> {
  const row: Project = { id: id("prj"), name: name.trim() || "Untitled project", owner_id: principal.userId };
  await sql("insert into ops_projects (id, name, owner_id) values ($1,$2,$3)", [row.id, row.name, row.owner_id]);
  const { docsUpsert } = await import("./mongo");
  await docsUpsert("projects", row.id, row).catch(() => undefined);
  return row;
}

export async function renameProject(principal: Principal, projectId: string, name: string) {
  const project = await getProject(principal, projectId);
  if (!project) return null;
  const next = name.trim();
  if (!next) throw new Error("name required");
  await sql("update ops_projects set name=$2 where id=$1", [projectId, next]);
  const saved = { ...project, name: next };
  const { docsUpsert } = await import("./mongo");
  await docsUpsert("projects", projectId, saved).catch(() => undefined);
  return saved;
}

/** Removes the project and every chat and message that belongs to it. */
export async function deleteProject(principal: Principal, projectId: string) {
  const project = await getProject(principal, projectId);
  if (!project) return false;
  const chats = await sql<{ id: string }>("select id from ops_chats where project_id=$1", [projectId]);
  const chatIds = chats.map((chat) => chat.id);
  if (chatIds.length) {
    await sql("delete from ops_messages where chat_id in (select id from ops_chats where project_id=$1)", [projectId]);
    await sql("delete from ops_chats where project_id=$1", [projectId]);
  }
  await sql("delete from ops_projects where id=$1", [projectId]);
  const { docsRemove } = await import("./mongo");
  await docsRemove("projects", projectId).catch(() => undefined);
  for (const chatId of chatIds) {
    await docsRemove("chats", chatId).catch(() => undefined);
    await docsRemove("reports", chatId).catch(() => undefined);
  }
  return true;
}

export async function deleteChat(principal: Principal, chatId: string) {
  const found = await getChat(principal, chatId);
  if (!found) return false;
  await sql("delete from ops_messages where chat_id=$1", [chatId]);
  await sql("delete from ops_chats where id=$1", [chatId]);
  const { docsRemove } = await import("./mongo");
  await docsRemove("chats", chatId).catch(() => undefined);
  await docsRemove("reports", chatId).catch(() => undefined);
  return true;
}

export async function getProject(principal: Principal, projectId: string) {
  const rows = await sql<Project>("select * from ops_projects where id=$1", [projectId]);
  const project = rows[0];
  if (!project || !canSee(principal, project.owner_id)) return null;
  return project;
}

export async function listChats(principal: Principal, projectId?: string): Promise<Chat[]> {
  if (principal.role === "admin") {
    return projectId
      ? ((await sql("select * from ops_chats where project_id=$1 order by created_at desc", [projectId])) as Chat[])
      : ((await sql("select * from ops_chats order by created_at desc")) as Chat[]);
  }
  return projectId
    ? ((await sql("select * from ops_chats where project_id=$1 and owner_id=$2 order by created_at desc", [projectId, principal.userId])) as Chat[])
    : ((await sql("select * from ops_chats where owner_id=$1 order by created_at desc", [principal.userId])) as Chat[]);
}

export async function getChat(principal: Principal, chatId: string) {
  const rows = await sql<Chat>("select * from ops_chats where id=$1", [chatId]);
  const chat = rows[0];
  if (!chat || !canSee(principal, chat.owner_id)) return null;
  const messages = (await sql<ChatMessage>(
    "select id, chat_id, role, content, payload from ops_messages where chat_id=$1 order by created_at",
    [chatId],
  )).map((m) => ({
    ...m,
    payload: typeof m.payload === "string" ? (JSON.parse(m.payload) as Record<string, unknown>) : m.payload,
  }));
  return { chat, messages };
}

export async function ensureDefaultProject(principal: Principal) {
  const existing = await listProjects(principal);
  // Investigations without a project land on the backend workstream, not whichever row was inserted last.
  const preferred = existing.find((project) => project.name === "Sprouts backend");
  if (preferred) return preferred;
  if (existing[0]) return existing[0];
  return createProject(principal, "Sprouts backend");
}

/** The chat name is the question itself, cut at the first sentence. */
export function chatTitleFromQuestion(content: string) {
  const cleaned = content.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New chat";
  const sentence = cleaned.split(/(?<=[?.!])\s/)[0] || cleaned;
  return sentence.slice(0, 72);
}

export async function createChat(principal: Principal, title: string, projectId?: string) {
  const project = projectId ? await getProject(principal, projectId) : await ensureDefaultProject(principal);
  if (!project) throw new Error("missing project");
  const chat: Chat = {
    id: id("chat"),
    project_id: project.id,
    owner_id: principal.userId,
    title: chatTitleFromQuestion(title),
    report: null,
    run_id: null,
  };
  await sql("insert into ops_chats (id, project_id, owner_id, title) values ($1,$2,$3,$4)", [
    chat.id,
    chat.project_id,
    chat.owner_id,
    chat.title,
  ]);
  const { docsUpsert } = await import("./mongo");
  await docsUpsert("chats", chat.id, chat).catch(() => undefined);
  return chat;
}

export async function addMessage(
  chatId: string,
  role: "user" | "assistant",
  content: string,
  payload?: Record<string, unknown>,
) {
  const mid = id("msg");
  await sql("insert into ops_messages (id, chat_id, role, content, payload) values ($1,$2,$3,$4,$5::jsonb)", [
    mid,
    chatId,
    role,
    content,
    JSON.stringify(payload || {}),
  ]);
  const { docsUpsert } = await import("./mongo");
  await docsUpsert("messages", mid, { id: mid, chat_id: chatId, role, content, payload: payload || {} }).catch(() => undefined);
  if (role === "assistant") {
    await docsUpsert("responses", mid, { id: mid, chat_id: chatId, content, payload: payload || {} }).catch(() => undefined);
  } else {
    await docsUpsert("questions", mid, { id: mid, chat_id: chatId, content }).catch(() => undefined);
  }
  return mid;
}

export async function attachRun(chatId: string, runId: string, report?: string) {
  await sql("update ops_chats set run_id=$2, report=coalesce($3, report) where id=$1", [chatId, runId, report || null]);
  // The health reading is taken from the health endpoint when the chat opens. It is not stored as a Mongo report.
}

export async function storeChatReport(chatId: string, report: string) {
  await sql("update ops_chats set report=$2 where id=$1", [chatId, report]);
}

/** Investigation reports stay on the chat that started the run. */
export async function storeReportByRun(runId: string, report: string) {
  await sql("update ops_chats set report=$2 where run_id=$1", [runId, report]);
}

export async function getChatByRun(principal: Principal, runId: string) {
  const rows = await sql<Chat>("select * from ops_chats where run_id=$1 order by created_at desc limit 1", [runId]);
  const chat = rows[0];
  if (!chat || !canSee(principal, chat.owner_id)) return null;
  return chat;
}

/** Create or continue a chat, start the run, and store the investigation report on that chat. */
export async function startChatTurn(
  principal: Principal,
  content: string,
  opts: { projectId?: string; chatId?: string; origin?: string } = {},
) {
  const { startPrompt } = await import("./engine/runtime");
  let chat: Chat;
  if (opts.chatId) {
    const found = await getChat(principal, opts.chatId);
    if (!found) throw new Error("missing chat");
    chat = found.chat;
  } else {
    chat = await createChat(principal, content, opts.projectId);
  }
  await addMessage(chat.id, "user", content);
  const packed = await startPrompt(content, principal, opts.origin || "");
  const run = packed.run;
  const chips = [
    `Company: SproutsAI`,
    `Title: ${run.workflow.replaceAll("_", " ")}`,
    `Service: ${run.services.join(", ")}`,
    run.workflow === "investigate"
      ? "Sources: Prometheus, Loki, Grafana, Azure, VM"
      : run.gate
        ? `Gate: ${run.gate}`
        : `State: ${run.state}`,
    run.plan ? `Pipeline: ${run.plan.steps.length} steps` : "",
  ].filter(Boolean);
  const assistant =
    run.state === "awaiting_approval"
      ? `Here's a draft plan for ${run.workflow.replaceAll("_", " ")} on ${run.services.join(", ")}. Nothing runs until you approve it.`
      : run.state === "running"
        ? `Checking ${run.services[0] || "the service"}. The trace below shows each source and the command it is running. The report appears when those checks finish.`
        : `I checked ${run.services[0] || "the service"}. The investigation report below walks through each step and what it found.`;
  await addMessage(chat.id, "assistant", assistant, {
    chips,
    run_id: run.run_id,
    workflow: run.workflow,
    service: run.services[0],
    state: run.state,
    gate: run.gate,
    company: "SproutsAI",
  });
  await attachRun(chat.id, run.run_id, run.report);
  const latest = await getChat(principal, chat.id);
  return { chat: latest?.chat || chat, messages: latest?.messages || [], ...packed };
}
