import { randomBytes } from "node:crypto";
import { consumerUseChip, machinePhrase } from "./labels";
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
  const { storeUpsert } = await import("./core.js");
  await storeUpsert("projects", row.id, row).catch(() => undefined);
  return row;
}

export async function renameProject(principal: Principal, projectId: string, name: string) {
  const project = await getProject(principal, projectId);
  if (!project) return null;
  const next = name.trim();
  if (!next) throw new Error("name required");
  await sql("update ops_projects set name=$2 where id=$1", [projectId, next]);
  const saved = { ...project, name: next };
  const { storeUpsert } = await import("./core.js");
  await storeUpsert("projects", projectId, saved).catch(() => undefined);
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
  const { storeRemove } = await import("./core.js");
  await storeRemove("projects", projectId).catch(() => undefined);
  for (const chatId of chatIds) {
    await storeRemove("chats", chatId).catch(() => undefined);
    await storeRemove("reports", chatId).catch(() => undefined);
  }
  return true;
}

export async function deleteChat(principal: Principal, chatId: string) {
  const found = await getChat(principal, chatId);
  if (!found) return false;
  await sql("delete from ops_messages where chat_id=$1", [chatId]);
  await sql("delete from ops_chats where id=$1", [chatId]);
  const { storeRemove } = await import("./core.js");
  await storeRemove("chats", chatId).catch(() => undefined);
  await storeRemove("reports", chatId).catch(() => undefined);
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

/** The file body saved after "Attached file:" in a run. Empty when that run did not keep the upload. */
function fileTextFromPrompt(prompt: string, name: string) {
  const marker = `\nAttached file: ${name}.\n`;
  const at = prompt.indexOf(marker);
  if (at < 0) return "";
  const rest = prompt.slice(at + marker.length);
  const note = "The text below is only context for the question above. Do not start a health check, a log search, or a metrics query unless that question asked for one.\n";
  return rest.startsWith(note) ? rest.slice(note.length) : rest;
}

/** Older questions stored only the file name. Copy the upload out of the run so the chat can open it. */
async function keepUploadedFiles(messages: ChatMessage[]) {
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const named = message.content.match(/\n\nAttached: (.+)$/);
    if (!named) continue;
    const current = message.payload?.file;
    if (current && typeof current === "object" && typeof (current as { text?: unknown }).text === "string") continue;
    const name = named[1].trim();
    const next = messages.slice(index + 1).find((item) => item.role === "assistant" && item.payload?.run_id);
    const runId = String(next?.payload?.run_id || "");
    if (!name || !runId) continue;
    const rows = await sql<{ payload: unknown }>("select payload from ops_runs where run_id=$1", [runId]);
    const raw = rows[0]?.payload;
    const stored = (typeof raw === "string" ? JSON.parse(raw) : raw) as { run?: { prompt?: string } } | null;
    const text = fileTextFromPrompt(stored?.run?.prompt || "", name);
    if (!text) continue;
    const question = message.content.replace(/\n\nAttached: [\s\S]+$/, "").trim();
    const file = { name, text };
    await sql(
      "update ops_messages set content=$2, payload=coalesce(payload, '{}'::jsonb) || jsonb_build_object('file', $3::jsonb) where id=$1",
      [message.id, question, JSON.stringify(file)],
    );
    message.content = question;
    message.payload = { ...(message.payload || {}), file };
  }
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
  await keepUploadedFiles(messages);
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
  const { storeUpsert } = await import("./core.js");
  await storeUpsert("chats", chat.id, chat).catch(() => undefined);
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
  const { storeUpsert } = await import("./core.js");
  await storeUpsert("messages", mid, { id: mid, chat_id: chatId, role, content, payload: payload || {} }).catch(() => undefined);
  if (role === "assistant") {
    await storeUpsert("responses", mid, { id: mid, chat_id: chatId, content, payload: payload || {} }).catch(() => undefined);
  } else {
    await storeUpsert("questions", mid, { id: mid, chat_id: chatId, content }).catch(() => undefined);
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

/** Write this run's answer onto its own message, so a later question cannot replace it. */
export async function saveTurnAnswer(runId: string, content: string, report: string, state: string) {
  await sql(
    `update ops_messages set content=$2, payload=coalesce(payload, '{}'::jsonb) || jsonb_build_object('report', $3::text, 'state', $4::text)
     where id = (
       select id from ops_messages
       where role='assistant' and payload->>'run_id'=$1
       order by created_at desc
       limit 1
     )`,
    [runId, content, report, state],
  );
}

export async function getChatByRun(principal: Principal, runId: string) {
  const rows = await sql<Chat>("select * from ops_chats where run_id=$1 order by created_at desc limit 1", [runId]);
  const chat = rows[0];
  if (!chat || !canSee(principal, chat.owner_id)) return null;
  return chat;
}

export type AttachedFile = { name: string; text: string };

/** Turn an uploaded file into the facts the planner is allowed to act on. The chat stores the file beside the question. */
export function promptFromAttachment(content: string, attachment?: AttachedFile) {
  const question = content.trim();
  if (!attachment?.text?.trim()) return { shown: question, prompt: question, note: "", file: undefined as AttachedFile | undefined };
  // Keep the run prompt bounded. The message keeps the same excerpt so the chat can open it later.
  const excerpt = attachment.text.replace(/\u0000/g, "").slice(0, 12000);
  const name = attachment.name.slice(0, 180) || "upload.txt";
  // The question stays first. The file is context and must not become its own operation.
  const lead = question || `Explain ${name}.`;
  const note = `I read ${name}.`;
  const prompt = [
    lead,
    `Attached file: ${name}.`,
    "The text below is only context for the question above. Do not start a health check, a log search, or a metrics query unless that question asked for one.",
    excerpt,
  ].join("\n");
  return { shown: lead, prompt, note, file: { name, text: excerpt } };
}

/** Create or continue a chat, start the run, and store the investigation report on that chat. */
export async function startChatTurn(
  principal: Principal,
  content: string,
  opts: { projectId?: string; chatId?: string; origin?: string; attachment?: AttachedFile } = {},
) {
  const { startPrompt } = await import("./engine/runtime");
  const brief = promptFromAttachment(content, opts.attachment);
  let chat: Chat;
  if (opts.chatId) {
    const found = await getChat(principal, opts.chatId);
    if (!found) throw new Error("missing chat");
    chat = found.chat;
  } else {
    chat = await createChat(principal, brief.shown, opts.projectId);
  }
  // The question text stays the sentence. The file itself is stored on the message so the chat can open it.
  await addMessage(chat.id, "user", brief.shown, brief.file ? { file: brief.file } : undefined);
  const packed = await startPrompt(brief.prompt, principal, opts.origin || "");
  const run = packed.run;
  // The running container is mentioned only when the plan actually reads it.
  const consumerSteps = run.plan?.steps || [];
  const consumerMachine = consumerSteps.find((step) => step.args?.machine)?.args?.machine || "";
  const usesContainer = consumerSteps.some((step) => step.tool === "vm.inspect" || step.tool === "vm.clone");
  const writeStep = consumerSteps.find((step) => step.tool === "vm.ssh" && step.tier === "T1");
  const writeCommand = writeStep?.args?.command || "";
  const writeWhere = writeStep?.args?.machine || "";
  const conversational = (run.workflow === "reply" || run.workflow === "ssh") && !writeCommand;
  const chips = conversational
    ? []
    : [
    `Company: SproutsAI`,
    `Title: ${run.workflow.replaceAll("_", " ")}`,
    `Service: ${run.services.join(", ") || "not named"}`,
    run.workflow === "investigate"
      ? "Sources: only what the question asked for"
      : run.workflow === "container_control"
        ? consumerUseChip(consumerMachine, false)
      : run.workflow === "consumer_create"
        ? consumerUseChip(consumerMachine, usesContainer)
      : run.gate
        ? `Gate: ${run.gate}`
        : `State: ${run.state}`,
    run.plan ? `Pipeline: ${run.plan.steps.length} steps` : "",
  ].filter(Boolean);
  const assistant = brief.note
    ? `${brief.note} ${
        run.state === "awaiting_approval"
          ? `Next step is ${run.workflow.replaceAll("_", " ")} on ${run.services.join(", ")}. Nothing runs until you approve it.`
          : `Next step is ${run.workflow.replaceAll("_", " ")} on ${run.services.join(", ")}. The report below is that check.`
      }`
    : run.workflow === "reply"
      ? run.report || "I can't do that from here."
    : run.plan?.steps.find((step) => step.tool === "plan.hold")
      ? run.plan.steps.find((step) => step.tool === "plan.hold")?.args?.message ||
        "That staging deploy did not start."
      : run.workflow === "staging" && run.state !== "awaiting_approval"
      ? `Staging deploy for ${run.services[0] || "the named service"} uses only that service's Jenkins jobs.`
      : run.workflow === "consumer_create"
      ? usesContainer
        ? `A new consumer on the ${machinePhrase(consumerMachine)} uses the container already running there. Logs are not part of this plan.`
        : `A new consumer on the ${machinePhrase(consumerMachine)} uses the run commands from its Jenkins pipeline.`
      : writeCommand && run.state === "awaiting_approval"
      ? `${writeCommand} on ${machinePhrase(writeWhere)} changes that server. An email and a notification were sent to an admin. Nothing runs until an admin approves it.`
      : writeCommand && principal.role === "admin"
      ? `Running ${writeCommand} on ${machinePhrase(writeWhere)}.`
      : run.state === "awaiting_approval"
      ? `Here's a draft plan for ${run.workflow.replaceAll("_", " ")} on ${run.services.join(", ")}. Nothing runs until you approve it.`
      : run.workflow === "ssh"
        ? ""
      : run.workflow === "question"
        ? "Reading only what you asked. No deploy is included."
      : run.workflow === "container_control"
        ? `Changing the containers you named on the ${machinePhrase(consumerMachine)}. Health, logs, and metrics are not part of this.`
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
