/**
 * In-process runtime used when the Python API is not configured.
 * Jenkins deploys use the deployment plan. Every other question is planned by Claude.
 */
import { createHash } from "node:crypto";
import { find, insert, patch } from "../db";
import { acrTagNames, commandFor, executeStep, jenkinsJobNames, liveHealth, namedService, probeConnector } from "../connectors/live";
import { catalogServices, matchCatalog, pickStagingJob } from "../service-catalog";
import { defaultLlmSettings, type LlmSettings } from "../llm/hosted";
import { containerQueries } from "../container-request";
import { jenkinsDeployWorkflow, userSentence } from "../intent";
import { planPrompt } from "../planner";
import { FOLLOWUP_BUDGET_MS, MAX_FOLLOWUP_ROUNDS, isTransient, planFollowUp, wantsFollowUp } from "./followup";
import {
  answerRemediation,
  approvalMail,
  authorizeStep,
  BackendUnavailable,
  classifyError,
  closeGate,
  confidenceLines,
  decide,
  decideMode,
  gateAction,
  getRemediation,
  recordFailure,
  registerRun,
  submitSteps,
  extendRun,
  type Decision,
  type DecisionStep,
  type FailureRecord,
} from "../decide";
import { applyStandards, getStandards, patchReleaseBranch, type Standards } from "../standards";
export type Role = "admin" | "member";
export type Principal = {
  userId: string;
  role: Role;
  name: string;
  email: string;
  stage?: "production" | "preview";
};

export type Step = {
  id: number;
  tool: string;
  tier: "T0" | "T1" | "T2" | "T3";
  job?: string;
  args?: Record<string, string>;
  status?: string;
  summary?: string;
  command?: string;
  confidence?: number;
  /** The follow-up round that added this read, when it was not in the first plan. */
  followup?: number;
  error?: { system: string; class: string; target: string; message: string; output: string };
};

export type Run = {
  run_id: string;
  workflow: string;
  agent: string;
  mode: string;
  prompt: string;
  requested_by: string;
  requested_by_name?: string;
  requester_role: Role;
  state: string;
  services: string[];
  plan?: { hash: string; max_tier: string; typed_target?: string; steps: Step[] };
  gate?: string;
  report?: string;
  shadow: boolean;
  scope?: import("../intent").RequestScope;
  modelNote?: string;
  /** The backend decision this run came from. Every step is authorized against it. */
  decision_id?: string;
  chat_id?: string;
  /** Open choice card while the run waits for the person's pick. */
  choice?: import("../decide").Choice;
  /** One line per scored target: kind, chosen value, confidence and rule. */
  confidence?: string[];
  /** The failed step in detail. The fix loop starts from this record. */
  failure?: import("../decide").FailureRecord;
  remediation_id?: string;
  remediation?: import("../decide").Remediation;
};

export type Event = { seq: number; type: string; payload: Record<string, unknown>; ts: number };

export type Connector = {
  id: string;
  name: string;
  type: string;
  status: "ok" | "offline" | "disconnected";
  unencrypted?: boolean;
  lastTest?: string;
  note?: string;
};

export type PromptTemplate = {
  id: string;
  title: string;
  prompt: string;
  agent: "release" | "operations";
  enabled: boolean;
  adminOnly: boolean;
};

export type RelatedWork = {
  workflow: string;
  service: string;
  requester: string;
  jobs: string[];
  plan_hash?: string;
  prompt?: string;
};

export type OpsNotification = {
  id: string;
  title: string;
  /** One line for the bell. The full text stays on the notification page. */
  summary?: string;
  body: string;
  kind?: string;
  href?: string;
  /** admin: approval only. everyone: service down and the other alerts. */
  audience?: "admin" | "everyone";
  run_id?: string;
  ts: number;
  read: boolean;
  /** Operators who have dismissed this item. Read state is per viewer. */
  readBy?: string[];
  related?: RelatedWork;
};

export type HistoryEvent = {
  id: string;
  kind: "run" | "source" | "key";
  title: string;
  detail: string;
  ts: number;
  href?: string;
};

type Store = {
  runs: Record<string, Run>;
  events: Record<string, Event[]>;
  approvals: Record<string, { status: string; plan_hash: string; gate: string }[]>;
  questions: Record<string, { id: string; text: string; options?: string[]; answer?: string }[]>;
  seq: Record<string, number>;
  killSwitch: boolean;
  liveWrites: boolean;
  connectors: Connector[];
  prompts: PromptTemplate[];
  notifications: OpsNotification[];
  history: HistoryEvent[];
  llm: LlmSettings;
};

function defaultConnectors(): Connector[] {
  return [
    { id: "jenkins", name: "Jenkins", type: "jenkins", status: "disconnected", note: "Uses JENKINS_URL and JENKINS_ADMIN_TOKEN from Key Vault." },
    { id: "prometheus", name: "Prometheus", type: "prometheus", status: "disconnected", note: "Live /api/v1/query against PROMETHEUS_URL." },
    { id: "grafana", name: "Grafana metrics", type: "grafana", status: "disconnected", note: "GRAFANA_METRICS_URL." },
    { id: "grafana_logs", name: "Grafana logs", type: "grafana_logs", status: "disconnected", note: "Log lines from the Grafana logs datasource." },
    { id: "vm", name: "sprouts-test-db", type: "vm", status: "disconnected", note: "PEM is a file in the creds folder." },
    { id: "edge", name: "Sub-agent", type: "edge", status: "offline", note: "One sub-agent on each VM calls this console. This console does not open a connection to the VM." },
    { id: "azure", name: "Azure", type: "azure", status: "disconnected", note: "ARM + Cost Management via the Key Vault service principal." },
    { id: "github", name: "GitHub", type: "github", status: "disconnected", note: "GITHUB_TOKEN from Key Vault." },
  ];
}

function defaultPrompts(): PromptTemplate[] {
  return [
    { id: "p-staging", title: "Deploy a service", prompt: "Deploy sptsbackend to staging", agent: "release", enabled: true, adminOnly: false },
    { id: "p-patch", title: "Patch release", prompt: "Patch release resume match", agent: "release", enabled: true, adminOnly: true },
    { id: "p-slow", title: "Why is X slow?", prompt: "Why is sptsbackend slow since 3 pm?", agent: "operations", enabled: true, adminOnly: false },
    { id: "p-cost", title: "Cost PDF", prompt: "Give me a detailed cost analysis for November as a PDF", agent: "operations", enabled: true, adminOnly: true },
    { id: "p-cp", title: "Candidate platform", prompt: "Deploy frauddetection-cv to candidate platform", agent: "release", enabled: true, adminOnly: false },
    { id: "p-errors", title: "Recent errors", prompt: "Show errors for sproutsbackend in the last 30 minutes", agent: "operations", enabled: true, adminOnly: false },
    { id: "p-gold", title: "Full GOLD release", prompt: "Do a full release for assessment service", agent: "release", enabled: true, adminOnly: true },
    { id: "p-rollback", title: "Rollback", prompt: "Rollback assessment-service to the previous GOLD tag", agent: "release", enabled: true, adminOnly: true },
  ];
}

const g = globalThis as unknown as { __opsStore?: Store; __opsHydrated?: boolean };
if (!g.__opsStore) {
  g.__opsStore = {
    runs: {},
    events: {},
    approvals: {},
    questions: {},
    seq: { R: 0, N: 0, P: 0 },
    killSwitch: false,
    liveWrites: true,
    connectors: defaultConnectors(),
    prompts: defaultPrompts(),
    notifications: [],
    history: [],
    llm: defaultLlmSettings(),
  };
}
const store = g.__opsStore;

/** Open approvals only. This does not approve or reject any of them. */
export function pendingApprovalLines() {
  const open = Object.entries(store.approvals)
    .filter(([, rows]) => rows.some((row) => row.status === "pending"))
    .map(([id]) => id);
  if (!open.length) return "There are no open approvals. Nothing was approved.";
  return `Open approvals: ${open.join(", ")}. Nothing was approved.`;
}
if (!store.connectors || store.connectors.some((c) => (c.note || "").includes("Sample") || (c.note || "").includes("sample"))) {
  store.connectors = defaultConnectors();
}
// The edge card used to name only Amaara. The same sub-agent now covers every VM.
const edgeCard = store.connectors.find((c) => c.id === "edge");
if (edgeCard && /amaara/i.test(edgeCard.name)) {
  edgeCard.name = "Sub-agent";
  edgeCard.note = "One sub-agent on each VM calls this console. This console does not open a connection to the VM.";
}
if (!store.prompts) store.prompts = defaultPrompts();
if (!store.notifications) store.notifications = [];
if (!store.llm) store.llm = defaultLlmSettings();
if (!store.seq || Array.isArray(store.seq) || typeof (store.seq as unknown) === "number") {
  store.seq = { R: 0, N: 0, P: 0 };
}
if (store.liveWrites === undefined) store.liveWrites = true;
export const globalStore = store;

async function persistRun(runId: string) {
  const payload = {
    run: store.runs[runId],
    events: store.events[runId] || [],
    approvals: store.approvals[runId] || [],
  };
  try {
    const existing = await find("runs", { run_id: runId });
    if (existing[0]) await patch("runs", { run_id: runId }, { payload });
    else await insert("runs", { id: runId, run_id: runId, payload });
  } catch {
    // Persistence is best-effort when the table is not migrated yet.
  }
}

async function hydrateRuns(): Promise<boolean> {
  try {
    const rows = await find("runs");
    for (const row of rows) {
      const payload = (typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload) as {
        run?: Run;
        events?: Event[];
        approvals?: Store["approvals"][string];
      };
      const runId = String(row.run_id || "");
      if (payload?.run) store.runs[payload.run.run_id] = payload.run;
      if (payload?.events) store.events[runId] = payload.events;
      if (payload?.approvals) store.approvals[runId] = payload.approvals;
    }
    return true;
  } catch (err) {
    console.warn("runs not loaded yet:", err instanceof Error ? err.message : err);
    return false;
  }
}

/** One run read from the store when it is not in memory, e.g. after the console restarted. */
export async function loadRun(runId: string): Promise<boolean> {
  if (globalStore.runs[runId]) return true;
  try {
    const rows = await find("runs", { run_id: runId });
    const raw = rows[0]?.payload as unknown;
    const payload = (typeof raw === "string" ? JSON.parse(raw) : raw) as { run?: Run; events?: Event[]; approvals?: Store["approvals"][string] } | undefined;
    if (!payload?.run) return false;
    store.runs[runId] = payload.run;
    if (payload.events) store.events[runId] = payload.events;
    if (payload.approvals) store.approvals[runId] = payload.approvals;
    const n = Number(runId.split("-").pop());
    if (Number.isFinite(n)) store.seq.R = Math.max(store.seq.R || 0, n);
    return true;
  } catch {
    return false;
  }
}

export async function ensureReady() {
  try {
    const rows = await find("settings", { key: "ops" });
    const raw = rows[0]?.value as unknown;
    const value = (typeof raw === "string" ? JSON.parse(raw) : raw) as
      | (LlmSettings & { liveWrites?: boolean; killSwitch?: boolean; llm?: LlmSettings })
      | undefined;
    if (value?.llm) {
      const loaded = value.llm as LlmSettings & { hostedTokenSecret?: string };
      delete loaded.hostedTokenSecret;
      store.llm = { ...defaultLlmSettings(), ...loaded };
    }
    const savedStandards = (value as { standards?: Standards } | undefined)?.standards;
    if (savedStandards) applyStandards(savedStandards);
    // Writes stay on. Pause/shadow toggles were confusing operators and the red banner never cleared.
    store.liveWrites = true;
    store.killSwitch = false;
  } catch {
    // Local first boot has no row yet.
  }
  if (!g.__opsHydrated) {
    const loaded = await hydrateRuns();
    for (const id of Object.keys(store.runs)) {
      const n = Number(String(id).split("-").pop());
      if (Number.isFinite(n)) store.seq.R = Math.max(store.seq.R || 0, n);
    }
    if (loaded) {
      await import("../templates").then((m) => m.seedTemplates()).catch(() => undefined);
      g.__opsHydrated = true;
    }
  }
  await hydrateNotifications();
  // Health and source probes every 3 minutes. startHealthWatch keeps a single timer.
  void import("../health-watch").then((mod) => mod.startHealthWatch()).catch(() => undefined);
}

/** Load stored notices once. Rows older than three days stay in the database and stay off the page. */
async function hydrateNotifications() {
  const gate = globalThis as unknown as { __opsNotesHydrated?: boolean };
  if (gate.__opsNotesHydrated) return;
  gate.__opsNotesHydrated = true;
  const { storeList } = await import("../core.js");
  const rows = (await storeList("notifications").catch(() => [])) as OpsNotification[];
  const known = new Set(store.notifications.map((note) => note.id));
  for (const row of rows) {
    // The next notice must not reuse an id that is already stored.
    const number = Number(String(row?.id || "").split("-").pop());
    if (Number.isFinite(number)) store.seq.N = Math.max(store.seq.N || 0, number);
    if (!row?.id || known.has(row.id)) continue;
    store.notifications.push(row);
    known.add(row.id);
  }
  store.notifications.sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

async function persistSettings() {
  try {
    const value = { llm: store.llm, liveWrites: store.liveWrites, killSwitch: store.killSwitch, standards: getStandards() };
    const existing = await find("settings", { key: "ops" });
    if (existing[0]) await patch("settings", { key: "ops" }, { value });
    else await insert("settings", { id: "ops", key: "ops", value });
  } catch {
    // Persistence is best-effort when MongoDB is down.
  }
}

function nextId(prefix: string) {
  const key = prefix in globalStore.seq ? prefix : "R";
  let id = "";
  do {
    globalStore.seq[key] = (globalStore.seq[key] || 0) + 1;
    id = `${prefix}-${String(globalStore.seq[key]).padStart(4, "0")}`;
  } while (prefix === "N" && globalStore.notifications.some((note) => note.id === id));
  return id;
}

function hashPlan(plan: unknown) {
  return "sha256:" + createHash("sha256").update(JSON.stringify(plan)).digest("hex");
}

function emit(runId: string, type: string, payload: Record<string, unknown>) {
  const list = globalStore.events[runId] ?? [];
  const event = { seq: list.length + 1, type, payload, ts: Date.now() };
  globalStore.events[runId] = [...list, event];
  return event;
}

/** Staging and the candidate-platform staging deploy run now. Patch, production, VM, and Azure writes still wait. */
const RUNS_WITHOUT_ADMIN = new Set(["staging", "candidate_platform"]);

async function stagingSteps(prompt: string, service: string): Promise<Step[]> {
  const catalog = matchCatalog(prompt);
  const name = catalog?.name || service;
  if (!catalog) {
    return [
      {
        id: 1,
        tool: "plan.hold",
        tier: "T0",
        args: { message: "No service in that question matched the registry, so nothing was deployed.", service: name },
      },
    ];
  }
  // Staging pipelines are named Service-Dev-Deploy in software-stack-pipelines.
  const jobs = await jenkinsJobNames();
  const job = pickStagingJob(catalog, prompt, jobs);
  if (!job) {
    return [
      {
        id: 1,
        tool: "plan.hold",
        tier: "T0",
        args: {
          service: name,
          message: `We cannot deploy ${name}. The staging view has no pipeline whose name matches it, so nothing was queued.`,
        },
      },
    ];
  }
  return [
    { id: 1, tool: "jenkins.build", tier: "T1", job, args: { service: name } },
    { id: 2, tool: "obs.verify_release", tier: "T0", args: { service: name } },
  ];
}

function holdStep(message: string): Step {
  // Nothing was queued. A stop is not a write, so it must not ask an admin to approve it.
  return { id: 1, tool: "plan.hold", tier: "T0", args: { message } };
}

/** Next patch number for a release, from the tags already in the registry. */
function nextPatchTag(tags: string[], release: string) {
  const prefix = `${release}.`;
  let max = 0;
  for (const tag of tags) {
    if (!tag.startsWith(prefix)) continue;
    const patch = Number(tag.slice(prefix.length));
    if (Number.isInteger(patch) && patch > max) max = patch;
  }
  return `${release}.${String(max + 1).padStart(2, "0")}`;
}

function numberReleaseSteps(steps: Omit<Step, "id">[]): Step[] {
  return steps.map((step, index) => ({ ...step, id: index + 1 }));
}

/** Patch releases pass the patch TAG. Full production keeps GOLD on prod jobs after the ACR scripts run. Nothing here starts Jenkins; approval still has to allow it. */
async function releaseParameterSteps(workflow: string, fullPrompt: string): Promise<Step[]> {
  // Tags, versions, and service names come from the person's sentence only. An attached file is context, never a parameter.
  const prompt = userSentence(fullPrompt);
  if (workflow === "patch_release") {
    const catalog = matchCatalog(prompt);
    const branch = patchReleaseBranch();
    const fromBranch = branch.match(/^release\/(\d+\.\d+\.\d+)$/)?.[1] || "";
    const release = prompt.match(/\b(\d+\.\d+\.\d+)\b/)?.[1] || fromBranch;
    if (!catalog?.patchBuild) return [holdStep("No patch pipeline is registered for that service, so nothing was queued.")];
    if (!branch || !release) return [holdStep("Set the patch release branch in Settings before a patch release. Nothing was queued.")];
    const explicit = prompt.match(/\b(\d+\.\d+\.\d+\.\d+)\b/)?.[1] || "";
    let tag = explicit;
    if (!tag) {
      if (!catalog.acrRepo) return [holdStep(`${catalog.name} has no image repository, so the patch tag was not chosen and nothing was queued.`)];
      try {
        tag = nextPatchTag(await acrTagNames(catalog.acrRepo), release);
      } catch (err) {
        const reason = err instanceof Error ? err.message : "the registry did not answer";
        return [holdStep(`The next image tag for ${catalog.name} was not read (${reason}), so nothing was queued.`)];
      }
    }
    const passed = { service: catalog.name, TAG: tag, BRANCH: branch };
    const steps: Omit<Step, "id">[] = [{ tool: "jenkins.build", tier: "T1", job: catalog.patchBuild, args: passed }];
    for (const job of catalog.prodJobs) {
      steps.push({ tool: "jenkins.set_tag", tier: "T1", job, args: { ...passed, tag } });
      steps.push({ tool: "jenkins.build", tier: "T1", job, args: passed });
    }
    steps.push({ tool: "obs.verify_release", tier: "T1", args: { service: catalog.name } });
    return numberReleaseSteps(steps);
  }
  // One named service. A full production release is the branch below this, and it covers every production job.
  if (workflow === "single_service_release" || workflow === "individual_prod_deploy") {
    const catalog = matchCatalog(prompt);
    if (!catalog?.prodJobs.length) return [holdStep("No production pipeline is registered for that service, so nothing was queued.")];
    // A four-part image tag is used as written. A three-part release still uses release-X.Y.Z.
    const explicitTag = prompt.match(/\b(\d+\.\d+\.\d+\.\d+)\b/)?.[1] || "";
    const namedRelease = explicitTag ? "" : prompt.match(/\b(\d+\.\d+\.\d+)\b/)?.[1] || "";
    const tag = explicitTag || (namedRelease ? `release-${namedRelease}` : "");
    const passed = tag
      ? { service: catalog.name, TAG: tag, tag, ...(namedRelease ? { BRANCH: `release/${namedRelease}` } : {}) }
      : { service: catalog.name };
    const one: Omit<Step, "id">[] = [];
    for (const job of catalog.prodJobs) {
      if (tag) one.push({ tool: "jenkins.set_tag", tier: "T1", job, args: { ...passed, tag } });
      one.push({ tool: "jenkins.build", tier: "T1", job, args: passed });
    }
    one.push({ tool: "obs.verify_release", tier: "T1", args: { service: catalog.name } });
    return numberReleaseSteps(one);
  }
  const release = prompt.match(/\b(\d+\.\d+\.\d+)\b/)?.[1] || "";
  if (!release) return [holdStep("Name the production release, for example 0.01.29. Nothing was queued.")];
  // azure-release.sh writes release-X.YY.ZZ and GOLD. Prod jobs keep GOLD as the deploy tag.
  const branch = `release/${release}`;
  const deployTag = "GOLD";
  const jobs: string[] = [];
  for (const service of catalogServices()) {
    if (!service.fullRelease) continue;
    for (const job of service.prodJobs) {
      if (/gtm/i.test(job) || jobs.includes(job)) continue;
      jobs.push(job);
    }
  }
  if (!jobs.length) return [holdStep("No production pipelines are registered, so nothing was queued.")];
  const steps: Omit<Step, "id">[] = [];
  // Rewrite each prod job to GOLD, then queue it. The versioned release tag is ACR-only.
  for (const job of jobs) {
    steps.push({ tool: "jenkins.set_tag", tier: "T1", job, args: { TAG: deployTag, tag: deployTag, BRANCH: branch } });
    steps.push({ tool: "jenkins.build", tier: "T1", job, args: { TAG: deployTag, BRANCH: branch } });
  }
  steps.push({ tool: "obs.verify_release", tier: "T1", args: { service: "production" } });
  return numberReleaseSteps(steps);
}

const ADMIN_ONLY = new Set([
  "patch_release",
  "cherry_pick",
  "single_service_release",
  "full_production_release",
  "individual_prod_deploy",
  "rollback",
  "pipeline_create",
  "cost_report",
  "acr_cleanup",
  "action",
]);

/** Jenkins deploys keep this plan. Every other question is planned by Claude. */
async function jenkinsDeployPlan(fullPrompt: string, workflow: string) {
  const prompt = userSentence(fullPrompt);
  const service = namedService(prompt);
  const steps = workflow === "staging" ? await stagingSteps(prompt, service) : await releaseParameterSteps(workflow, prompt);
  return {
    workflow,
    agent: "release",
    mode: "workflow",
    service: service || steps.find((item) => item.args?.service)?.args?.service || "",
    steps,
    reply: "",
    modelNote: "Jenkins deployment plan.",
  };
}

export function capabilities(role: Role) {
  const admin = role === "admin";
  return {
    staging: true,
    candidate_platform: true,
    investigation: true,
    logs: true,
    health: true,
    patch: admin,
    production: admin,
    azure: admin,
    vm: admin,
    cost: admin,
    settings: admin,
    agent_map: admin,
    connections: admin,
    kill_switch: admin,
    prompts: admin,
  };
}

export async function startPrompt(prompt: string, principal: Principal, origin = "", chatId = "", clientTurnId = "") {
  // Every chat question is decided by the backend: intent and every target are scored, and only a plan at 100 runs.
  if (chatId && decideMode()) {
    try {
      const decision = await decide(principal, chatId, prompt, clientTurnId);
      return await runFromDecision(decision, prompt, principal, origin);
    } catch (err) {
      if (!(err instanceof BackendUnavailable)) throw err;
      // The decision service is down. Reads may still be answered; nothing that writes is run.
      return startLegacy(prompt, principal, origin, { readOnly: true, note: err.message });
    }
  }
  return startLegacy(prompt, principal, origin, { readOnly: decideMode() });
}

async function startLegacy(prompt: string, principal: Principal, origin: string, opts: { readOnly: boolean; note?: string }) {
  // A Jenkins deploy uses the deployment plan. Every other question is sent to Claude, and only that plan runs.
  const jenkins = jenkinsDeployWorkflow(prompt);
  const planned: {
    workflow: string;
    agent: string;
    mode: string;
    service: string;
    steps: Step[];
    reply?: string;
    modelNote?: string;
    scope?: import("../intent").RequestScope;
  } = jenkins ? await jenkinsDeployPlan(prompt, jenkins) : ((await planPrompt(prompt, globalStore.llm)) as Awaited<ReturnType<typeof planPrompt>> & { steps: Step[] });
  if (opts.readOnly && planned.steps.some((step) => step.tier !== "T0")) {
    // Without the decision service a write cannot be authorized, so the plan is answered without it.
    return replyRun(
      prompt,
      principal,
      `Nothing was run. ${opts.note ? `The decision service did not answer (${opts.note}). ` : ""}A deploy, restart or other change needs the decision service to confirm the exact target first. Try again when it is back.`,
      "failed",
    );
  }
  if (planned.workflow === "reply") {
    const run_id = nextId("R");
    const run: Run = {
      run_id,
      workflow: "reply",
      agent: planned.agent,
      mode: "question",
      prompt,
      requested_by: principal.userId,
      requested_by_name: principal.name || principal.email,
      requester_role: principal.role,
      state: "succeeded",
      services: [],
      report: planned.reply || "I can't do that from here.",
      shadow: !globalStore.liveWrites,
      scope: planned.scope,
      modelNote: planned.modelNote,
    };
  globalStore.runs[run_id] = run;
  emit(run_id, "run.created", { workflow: "reply" });
    emit(run_id, "run.finished", { state: "succeeded" });
    await persistRun(run_id);
    return pack(run_id);
  }
  const intent = { workflow: planned.workflow, agent: planned.agent, mode: planned.mode };
  const service = planned.service;
  if (principal.role === "member" && ADMIN_ONLY.has(intent.workflow)) {
    const run_id = nextId("R");
    const run: Run = {
      run_id,
      workflow: intent.workflow,
      agent: intent.agent,
      mode: intent.mode,
      prompt,
      requested_by: principal.userId,
      requested_by_name: principal.name || principal.email,
      requester_role: principal.role,
      state: "failed",
      services: [service],
      shadow: !globalStore.liveWrites,
      report: "Refused: member cannot run admin workflows. Logged in audit.",
    };
    globalStore.runs[run_id] = run;
    emit(run_id, "run.created", { workflow: intent.workflow });
    emit(run_id, "run.finished", { state: "failed", reason: "member refused" });
    return pack(run_id);
  }
  const named = intent.workflow === "consumer_create" ? namedService(prompt) : service;
  const targets = intent.workflow === "container_control" ? containerQueries(prompt) : [];
  // The steps are the ones Claude returned. Staging, patch, and consumer sequences are not substituted.
  const steps: Step[] = planned.steps;
  const max = steps.reduce((m, s) => (s.tier > m ? s.tier : m), "T0" as Step["tier"]);
  const plan = {
    steps,
    max_tier: max,
    typed_target: intent.workflow === "acr_cleanup" ? "sptsbackend" : undefined,
    hash: "",
  };
  plan.hash = hashPlan(plan);
  const run_id = nextId("R");
  // Staging deploys and the test app VM run now. An admin's Jenkins deploy also runs now. A member still waits.
  const asked = prompt.toLowerCase();
  // sprouts-test-app is the staging app VM. Prod, database, and Metantz VMs still wait.
  const onTestApp =
    intent.workflow === "consumer_create" &&
    !/\b(prod|production|metantz|database|mongo|postgres|redis)\b/.test(asked) &&
    !/\bdb\b/.test(asked);
  // An admin runs a Jenkins deploy or a shell command now, including patch and production. A member still waits.
  const elevated = steps.filter((item) => item.tier !== "T0");
  const adminRunsNow =
    principal.role === "admin" &&
    elevated.length > 0 &&
    elevated.every((item) => item.tool === "vm.ssh" || item.tool === "jenkins.build" || item.tool === "jenkins.set_tag" || item.tool === "obs.verify_release");
  const needsAdmin = !adminRunsNow && max !== "T0" && !RUNS_WITHOUT_ADMIN.has(intent.workflow) && intent.workflow !== "container_control" && !onTestApp;
  const needsConfirm = false;
  const run: Run = {
    run_id,
    workflow: intent.workflow,
    agent: intent.agent,
    mode: intent.mode,
    prompt,
    requested_by: principal.userId,
    requested_by_name: principal.name || principal.email,
    requester_role: principal.role,
    state: needsAdmin || needsConfirm ? "awaiting_approval" : "running",
    services: (intent.workflow === "container_control" ? targets : [intent.workflow === "consumer_create" ? named : service]).filter(Boolean),
    plan,
    gate: needsConfirm ? "requester" : needsAdmin ? "admin" : undefined,
    shadow: principal.stage === "preview" ? true : !globalStore.liveWrites,
    scope: planned.scope,
    modelNote: planned.modelNote,
  };
  globalStore.runs[run_id] = run;
  emit(run_id, "run.created", { workflow: intent.workflow });
  emit(run_id, "plan.proposed", { plan, max_tier: max });
  if (needsAdmin || needsConfirm) {
    // Read steps run first. A failed check does not ask an admin to approve a write.
    const reads = (steps as Step[]).filter((step) => step.tier === "T0");
    for (const step of reads) {
      const current = step;
      if (run.scope && !run.scope.allowedTools.includes(current.tool)) {
        current.status = "failed";
        current.summary = `${current.tool} was rejected. It is outside ${run.scope.operation}.`;
        run.state = "failed";
        run.report = current.summary;
        emit(run_id, "run.finished", { state: "failed" });
        await persistRun(run_id);
        return pack(run_id);
      }
      step.command = commandFor(step);
      const result = await executeStep(step, globalStore.liveWrites && !run.shadow);
      step.status = result.ok ? "succeeded" : "failed";
      step.summary = result.summary;
      if (!result.ok) {
        run.state = "failed";
        const { investigationWriteup } = await import("../report-text");
        run.report = investigationWriteup({
          service: service || "the service",
          prompt,
          steps: steps
            .filter((item) => item.status && item.status !== "skipped")
            .map((item) => ({ tool: item.tool, status: item.status, summary: item.summary })),
        }).text;
        emit(run_id, "run.finished", { state: "failed" });
        await persistRun(run_id);
        return pack(run_id);
      }
    }
    globalStore.approvals[run_id] = [{ status: "pending", plan_hash: plan.hash, gate: run.gate || "admin" }];
    emit(run_id, "approval.requested", { gate: run.gate, plan });
    const jobs = steps.map((s) => s.job).filter(Boolean) as string[];
    const related: RelatedWork = {
      workflow: intent.workflow,
      service,
      requester: principal.name || principal.email,
      jobs,
      plan_hash: plan.hash,
      prompt,
    };
    const { renderTemplate } = await import("../templates");
    const rendered = await renderTemplate(intent.workflow, {
      requester: related.requester,
      service,
      jobs: jobs.join(", ") || "none",
      prompt,
      workflow: intent.workflow.replaceAll("_", " "),
    });
    // Approval stays on the admin account. Service-down notes stay visible to everyone.
    notify(rendered.title, rendered.body, run_id, related, { audience: "admin" });
    const { storeUpsert } = await import("../core.js");
    await storeUpsert("approvals", run_id, { id: run_id, status: "pending", related, template: rendered }).catch(() => undefined);
    // Email + in-app share the same related payload so either channel can approve once.
    // A run that is really waiting always mails the admins, preview stage included.
    {
      const { notifyAdminsOfApproval } = await import("../mail");
      await notifyAdminsOfApproval(origin || process.env.APP_PUBLIC_URL || "", {
        run_id,
        workflow: intent.workflow,
        service,
        requester: principal.name || principal.email,
        jobs,
        plan_hash: plan.hash,
        prompt,
      }).catch(() => undefined);
    }
    await persistRun(run_id);
    return pack(run_id);
  }
  // A held plan has the reason already. Wait so the chat can show it immediately.
  if (steps.every((step) => step.tool === "plan.hold")) {
    await finish(run_id);
    return pack(run_id);
  }
  // Return while the checks are still running so the chat can show progress.
  void finish(run_id).catch((err) => {
    const current = globalStore.runs[run_id];
    if (!current || current.state !== "running") return;
    current.state = "failed";
    current.report = err instanceof Error ? err.message : "The investigation stopped.";
    emit(run_id, "run.finished", { state: "failed" });
  });
  return pack(run_id);
}


// Decided runs ---------------------------------------------------------------------------------

function baseRun(prompt: string, principal: Principal, fields: Partial<Run>): Run {
  return {
    run_id: nextId("R"),
    workflow: "reply",
    agent: "operations",
    mode: "question",
    prompt,
    requested_by: principal.userId,
    requested_by_name: principal.name || principal.email,
    requester_role: principal.role,
    state: "succeeded",
    services: [],
    shadow: principal.stage === "preview" ? true : !globalStore.liveWrites,
    ...fields,
  };
}

/** A run that only answers. Nothing is executed. */
async function replyRun(prompt: string, principal: Principal, text: string, state = "succeeded", extra: Partial<Run> = {}) {
  const run = baseRun(prompt, principal, { workflow: "reply", state, report: text, ...extra });
  globalStore.runs[run.run_id] = run;
  emit(run.run_id, "run.created", { workflow: "reply" });
  emit(run.run_id, "run.finished", { state });
  await persistRun(run.run_id);
  return pack(run.run_id);
}

const PLAN_ATTEMPTS = 3;
const READ_ATTEMPTS = 3;
const READ_PARALLEL = 4;

/** A change no tool could plan: what was understood, and what can be done instead. */
function operationFallback(prompt: string, decision: Decision) {
  const target = decision.constraints?.machine || decision.constraints?.service || "";
  return [
    `I understood this as a change${target ? ` on ${target}` : ""}, but none of my tools can make it safely as asked.`,
    "I can run one shell command per step on a server (reads run at once; changes run for an admin, or wait for an admin's approval), restart, stop or start containers, deploy through Jenkins, and read logs, metrics, Azure and Jenkins.",
    "Tell me the server and the exact command or the end state you want, and I will plan it.",
  ].join(" ");
}

const RELEASE_WORKFLOWS = new Set(["patch_release", "single_service_release", "full_production_release", "individual_prod_deploy", "staging"]);

function asStep(step: DecisionStep, index: number): Step {
  return {
    id: step.id || index + 1,
    tool: step.tool,
    tier: step.tier === "T3" ? "T3" : step.tier,
    job: step.job || undefined,
    args: step.args || {},
    confidence: step.confidence ?? 100,
  };
}

function workflowForDecision(decision: Decision, steps: Step[]) {
  if (decision.workflow && decision.kind === "delegate") return decision.workflow;
  const jobs = steps.filter((step) => step.tool === "jenkins.build").map((step) => step.job || "");
  if (decision.intent === "deploy") {
    if (jobs.some((job) => /prod/i.test(job) && !/cp-prod|candidate/i.test(job))) return "individual_prod_deploy";
    if (jobs.some((job) => /cp-prod|candidate/i.test(job))) return "candidate_platform";
    return "staging";
  }
  if (decision.intent === "containers") return "container_control";
  if (decision.intent === "ssh") return "ssh";
  if (["logs", "metrics", "health", "azure", "cost", "cost_review", "jenkins_read"].includes(decision.intent)) return "investigate";
  return "question";
}

/** Turn a backend decision into a run: a choice card, a reply, a fix loop, or a plan that runs. */
export async function runFromDecision(decision: Decision, prompt: string, principal: Principal, origin: string): Promise<ReturnType<typeof pack>> {
  const lines = confidenceLines(decision);
  const common: Partial<Run> = { decision_id: decision.id, chat_id: decision.chat_id, confidence: lines };
  if (decision.kind === "choice" && decision.choice) {
    const choice = decision.choice;
    const text = [choice.question, choice.reason].filter(Boolean).join(" ");
    return replyRun(prompt, principal, text, "awaiting_choice", { ...common, workflow: "choice", choice });
  }
  if (decision.kind === "reply") return replyRun(prompt, principal, decision.reply || "I could not settle that question.", "succeeded", common);
  if (decision.kind === "refused") return replyRun(prompt, principal, decision.reply || "That is not allowed.", "failed", common);
  if (decision.kind === "remediate") return startFixRun(decision, prompt, principal, common);
  if (decision.kind === "plan" && decision.status !== "planned") {
    // The same turn was sent twice. Its plan already ran (or is running); it is not started again.
    return replyRun(prompt, principal, `This question was already handled (${decision.status}). Nothing was started again.`, "succeeded", common);
  }

  let steps: Step[] = decision.steps.map(asStep);
  let planHash = decision.plan_hash;
  let workflow = workflowForDecision(decision, steps);
  let reply = "";
  let scope: Run["scope"];
  let modelNote = "Decided by the backend: every target at confidence 100.";
  if (decision.kind === "delegate") {
    // Claude writes the steps; the backend checks them against the intent's tools and resolved targets.
    const constraints = { ...(decision.constraints || {}), workflow: decision.workflow };
    let drafted: Step[] = [];
    let checked: Awaited<ReturnType<typeof submitSteps>> | null = null;
    let feedback: string[] = [];
    // Self-correcting plan loop: a draft the backend refuses is redrafted with the reasons, up to three drafts.
    for (let attempt = 1; attempt <= PLAN_ATTEMPTS; attempt += 1) {
      if (RELEASE_WORKFLOWS.has(decision.workflow)) {
        drafted = await releaseParameterSteps(decision.workflow, prompt);
      } else {
        const planned = await planPrompt(prompt, globalStore.llm, feedback.length ? { ...constraints, feedback } : constraints);
        drafted = planned.steps as Step[];
        reply = planned.reply || "";
        scope = planned.scope;
        modelNote = planned.modelNote || modelNote;
        if (planned.workflow && planned.workflow !== "reply") workflow = decision.workflow === "question" ? planned.workflow : workflow;
        // The model did not answer or answered unreadably: one more try after a short pause.
        if (!drafted.length && /did not answer|could not be read|did not return|empty plan|not available/i.test(modelNote) && attempt < PLAN_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
          continue;
        }
      }
      if (drafted.some((step) => step.tool === "plan.hold")) {
        const held = drafted.find((step) => step.tool === "plan.hold");
        return replyRun(prompt, principal, held?.args?.message || "Nothing was queued.", "failed", common);
      }
      if (!drafted.length) {
        // Asked for a change but no tool fits: say what the agent can do instead of a bare failure.
        const fallback = decision.workflow === "operation" ? operationFallback(prompt, decision) : "";
        const modelDown = /did not answer|could not be read|did not return|empty plan|not available/i.test(modelNote);
        const text = (modelDown && fallback ? `${fallback} (The planning model did not answer: ${modelNote})` : reply || fallback) || "I could not plan that question. Please try again in a moment.";
        return replyRun(prompt, principal, text, "succeeded", { ...common, modelNote });
      }
      checked = await submitSteps(principal, decision.id, drafted.map((step) => ({ id: step.id, tool: step.tool, tier: step.tier, job: step.job, args: step.args })));
      if (checked.ok || RELEASE_WORKFLOWS.has(decision.workflow)) break;
      feedback = checked.rejected.map((row) => `Step ${row.step} (${row.tool}): ${row.reason}.`);
      modelNote = `Draft ${attempt} was refused by the checks and redrafted.`;
    }
    if (!checked || !checked.ok) {
      const why = (checked?.rejected || []).map((row) => `Step ${row.step} (${row.tool}): ${row.reason}.`).join("\n");
      return replyRun(prompt, principal, `Nothing was run. After ${PLAN_ATTEMPTS} drafts the plan still did not pass the checks for this question:\n${why}`, "failed", common);
    }
    steps = (checked.steps || []).map(asStep);
    planHash = checked.plan_hash;
  }
  if (!steps.length) return replyRun(prompt, principal, reply || decision.reply || "Nothing to run for that question.", "succeeded", common);

  let run_id = nextId("R");
  let gate: { state: string } | null = null;
  for (let attempt = 0; attempt < 50 && !gate; attempt += 1) {
    try {
      gate = await registerRun(principal, run_id, decision.id);
    } catch (err) {
      // A run id left from before a restart is taken; the next id is tried.
      if ((err as { status?: number }).status === 409 && /another decision/.test(String((err as Error).message)) && attempt < 49) {
        run_id = nextId("R");
        continue;
      }
      return replyRun(prompt, principal, `Nothing was run. ${err instanceof Error ? err.message : "The run could not be registered."}`, "failed", common);
    }
  }
  if (!gate) return replyRun(prompt, principal, "Nothing was run. The run could not be registered.", "failed", common);
  const max = steps.reduce((m, step) => (step.tier > m ? step.tier : m), "T0" as Step["tier"]);
  const plan = { steps, max_tier: max, hash: planHash };
  const needsAdmin = gate.state === "awaiting_approval";
  const service = decision.constraints?.service || String(decision.slots?.service || "") || steps.find((step) => step.args?.service)?.args?.service || "";
  const run: Run = {
    ...baseRun(prompt, principal, {}),
    run_id,
    workflow,
    agent: decision.intent === "deploy" || decision.intent === "release" ? "release" : "operations",
    mode: max === "T0" ? "question" : "operation",
    state: needsAdmin ? "awaiting_approval" : "running",
    services: [service || steps.find((step) => step.args?.machine)?.args?.machine || ""].filter(Boolean),
    plan,
    gate: needsAdmin ? "admin" : undefined,
    scope,
    modelNote,
    ...common,
  };
  globalStore.runs[run_id] = run;
  emit(run_id, "run.created", { workflow });
  emit(run_id, "plan.proposed", { plan, max_tier: max, confidence: lines });
  if (needsAdmin) {
    // Reads run first so the admin sees their result with the request.
    for (const step of steps.filter((item) => item.tier === "T0")) {
      const ok = await runOneStep(run, step);
      if (!ok) {
        run.state = "failed";
        run.report = failureReport(run);
        emit(run_id, "run.finished", { state: "failed" });
        await closeGate(principal, run_id, "failed");
        await persistRun(run_id);
        return pack(run_id);
      }
    }
    await requestAdminApproval(run, principal, origin);
    await persistRun(run_id);
    return pack(run_id);
  }
  void finish(run_id).catch((err) => {
    const current = globalStore.runs[run_id];
    if (!current || current.state !== "running") return;
    current.state = "failed";
    current.report = err instanceof Error ? err.message : "The run stopped.";
    emit(run_id, "run.finished", { state: "failed" });
  });
  return pack(run_id);
}

async function requestAdminApproval(run: Run, principal: Principal, origin: string) {
  const plan = run.plan!;
  globalStore.approvals[run.run_id] = [{ status: "pending", plan_hash: plan.hash, gate: "admin" }];
  emit(run.run_id, "approval.requested", { gate: "admin", plan });
  const jobs = plan.steps.map((step) => step.job).filter(Boolean) as string[];
  const related: RelatedWork = {
    workflow: run.workflow,
    service: run.services[0] || "",
    requester: principal.name || principal.email,
    jobs,
    plan_hash: plan.hash,
    prompt: run.prompt,
  };
  const { renderTemplate } = await import("../templates");
  const rendered = await renderTemplate(run.workflow, {
    requester: related.requester,
    service: related.service,
    jobs: jobs.join(", ") || "none",
    prompt: run.prompt,
    workflow: run.workflow.replaceAll("_", " "),
  });
  notify(rendered.title, rendered.body, run.run_id, related, { audience: "admin" });
  const { storeUpsert } = await import("../core.js");
  await storeUpsert("approvals", run.run_id, { id: run.run_id, status: "pending", related, template: rendered }).catch(() => undefined);
  // One mail per admin with one-time approve and reject links, sent through the backend outbox.
  const { find: findRows } = await import("../db");
  const { adminEmails } = await import("../operators");
  const operators = await findRows("operators", { role: "admin" }).catch(() => [] as Record<string, unknown>[]);
  const emails = await adminEmails().catch(() => [] as string[]);
  const admins = emails.map((email) => {
    const row = operators.find((item) => String(item.email || "").toLowerCase() === email);
    return { user_id: String(row?.id || row?.email || email), email };
  });
  await approvalMail(principal, run.run_id, admins, origin || process.env.APP_PUBLIC_URL || "", {
    title: `${run.workflow.replaceAll("_", " ")}${related.service ? ` for ${related.service}` : ""}`,
    requester: related.requester,
    question: userSentence(run.prompt),
    why: (run.confidence || []).join("; "),
  }).catch(() => undefined);
}

/** Authorize, run and record one step. Returns false when the step failed or was refused. */
async function runOneStep(run: Run, step: Step, onProgress?: (update: { summary: string; percent?: number }) => Promise<void>) {
  const principal: Principal = { userId: run.requested_by, role: run.requester_role, name: run.requested_by_name || "", email: "" };
  if (run.decision_id && run.plan) {
    const auth = await authorizeStep(principal, run.run_id, step.id, run.plan.hash, step);
    const unreachable = "unreachable" in auth && auth.unreachable;
    // Reads may continue while the decision service is briefly away. Writes never run unauthorized.
    if (!auth.ok && !(unreachable && step.tier === "T0")) {
      step.status = "failed";
      step.summary = `Not run: ${auth.reason}`;
      recordStepFailure(run, step, auth.reason, "");
      emit(run.run_id, "step.finished", { id: step.id, ok: false, summary: step.summary });
      return false;
    }
  }
  step.command = commandFor(step);
  emit(run.run_id, "step.started", { id: step.id, tool: step.tool, tier: step.tier, command: step.command });
  emit(run.run_id, "tool.called", { tool: step.tool, tier: step.tier, job: step.job, command: step.command });
  let result: { ok: boolean; summary: string } = { ok: false, summary: "" };
  // A read that fails on the network or a busy upstream is tried again; a write is never repeated on its own.
  const attempts = step.tier === "T0" ? READ_ATTEMPTS : 1;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      // A shadow run (preview stage or live writes off) never reaches Jenkins, SSH, or Azure writes.
      result = await executeStep(step, globalStore.liveWrites && !run.shadow, onProgress);
    } catch (err) {
      result = { ok: false, summary: err instanceof Error ? err.message : String(err) };
    }
    if (result.ok || attempt === attempts || !isTransient(result.summary)) break;
    emit(run.run_id, "step.retry", { id: step.id, attempt: attempt + 1, reason: result.summary.split("\n")[0].slice(0, 200) });
    await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (attempt - 1)));
  }
  step.status = result.ok ? "succeeded" : "failed";
  step.summary = result.summary;
  if (!result.ok) recordStepFailure(run, step, result.summary, result.summary);
  const readable = result.summary.replace(/<!--report:[a-z_]+ [\s\S]*?-->/g, "").replace(/^PDF report: \S+[ \t]*$/gm, "").trim();
  const trace = step.tool === "vm.ssh" ? readable : readable.length > 280 ? `${readable.slice(0, 240).trim()}…` : readable;
  emit(run.run_id, "step.finished", { id: step.id, ok: result.ok, summary: trace });
  return result.ok;
}

function stepTarget(step: Step) {
  return step.job || step.args?.machine || step.args?.group || step.args?.container || step.args?.service || "";
}

function recordStepFailure(run: Run, step: Step, message: string, output: string) {
  const { system, error_class } = classifyError(step.tool, message);
  const target = stepTarget(step);
  step.error = { system, class: error_class, target, message: message.split("\n")[0].slice(0, 400), output: output.slice(0, 3000) };
  const failure: FailureRecord = {
    run_id: run.run_id,
    step_id: step.id,
    tool: step.tool,
    job: step.job,
    args: step.args,
    system,
    target,
    error_class,
    message: step.error.message,
    output: step.error.output,
    service: run.services[0],
    machine: step.args?.machine,
    at: new Date().toISOString(),
  };
  run.failure = failure;
  if (run.chat_id) {
    const principal: Principal = { userId: run.requested_by, role: run.requester_role, name: "", email: "" };
    void recordFailure(principal, run.chat_id, failure);
  }
}

/** The fixed failure layout every failed run uses. */
function failureReport(run: Run) {
  const failure = run.failure;
  const steps = run.plan?.steps || [];
  const done = steps.filter((step) => step.status === "succeeded").length;
  if (!failure) return `${done} of ${steps.length} steps finished.`;
  return [
    `Failed at step ${failure.step_id} of ${steps.length}: ${failure.tool}${failure.target ? ` on ${failure.target}` : ""}.`,
    `System: ${failure.system}. Error class: ${failure.error_class}.`,
    `Error: ${failure.message}`,
    failure.output && failure.output !== failure.message ? `Output:\n${failure.output.slice(0, 1500)}` : "",
    `Steps finished before it: ${done}. Later steps were not run.`,
    "Ask me to fix it in this chat and I will investigate from this failure.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** A fix question starts the backend fix loop. This run mirrors its rounds into steps and the report. */
async function startFixRun(decision: Decision, prompt: string, principal: Principal, common: Partial<Run>) {
  const run = baseRun(prompt, principal, {
    ...common,
    workflow: "fix",
    agent: "operations",
    mode: "operation",
    state: "running",
    remediation_id: decision.remediation_id,
    remediation: decision.remediation,
    services: [String(decision.constraints?.service || "")].filter(Boolean),
    plan: { steps: [], max_tier: "T0", hash: "" },
  });
  globalStore.runs[run.run_id] = run;
  emit(run.run_id, "run.created", { workflow: "fix" });
  if (!decision.remediation_id) {
    run.state = "failed";
    run.report = "The fix loop did not start.";
    emit(run.run_id, "run.finished", { state: "failed" });
    return pack(run.run_id);
  }
  void followRemediation(run.run_id, principal);
  await persistRun(run.run_id);
  return pack(run.run_id);
}

function fixReport(remediation: NonNullable<Run["remediation"]>) {
  const lines = remediation.rounds.map((round) => {
    const ran = round.results.map((item) => `  ${item.ok ? "ok" : "failed"}: ${item.tool}${item.job ? ` ${item.job}` : ""}${item.args?.command ? ` (${item.args.command})` : ""}${item.error?.message ? ` - ${item.error.message}` : ""}`);
    const refused = round.rejected.map((item) => `  refused: ${item.tool} - ${item.reason}`);
    return [`Round ${round.round}: ${round.cause || "investigating"} (confidence ${round.confidence}). Result: ${round.outcome.replace("_", " ")}.`, ...ran, ...refused].join("\n");
  });
  const head =
    remediation.status === "fixed"
      ? `Fixed after ${remediation.round} round${remediation.round === 1 ? "" : "s"} and ${remediation.commands} command${remediation.commands === 1 ? "" : "s"}.`
      : remediation.status === "awaiting_approval"
        ? "The next fix steps change something, so an admin must approve them. Nothing has run yet."
        : remediation.status === "stopped"
          ? `Stopped: ${remediation.stop_reason}`
          : `Investigating, round ${remediation.round}.`;
  return [head, ...lines].join("\n\n");
}

async function followRemediation(runId: string, principal: Principal) {
  const started = Date.now();
  let notified = false;
  while (Date.now() - started < 35 * 60_000) {
    const run = globalStore.runs[runId];
    if (!run?.remediation_id) return;
    let remediation;
    try {
      remediation = await getRemediation(principal, run.remediation_id);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      continue;
    }
    run.remediation = remediation;
    run.plan = {
      steps: remediation.rounds.flatMap((round) =>
        round.results.map((item, index) => ({
          id: round.round * 10 + index + 1,
          tool: item.tool,
          tier: item.tier,
          job: item.job,
          args: item.args,
          status: item.ok ? "succeeded" : "failed",
          summary: item.summary || item.error?.message || "",
        })),
      ),
      max_tier: "T1",
      hash: "",
    };
    run.report = fixReport(remediation);
    if (remediation.status === "awaiting_approval") {
      run.state = "awaiting_approval";
      run.gate = "admin";
      if (!notified) {
        notified = true;
        globalStore.approvals[runId] = [{ status: "pending", plan_hash: "", gate: "admin" }];
        notify("Fix steps need approval", run.report, runId, relatedFromRun(run), { audience: "admin" });
        emit(runId, "approval.requested", { gate: "admin", steps: remediation.pending_steps });
      }
    } else if (remediation.status === "running" || remediation.status === "stopping") {
      run.state = "running";
    } else {
      run.state = remediation.status === "fixed" ? "succeeded" : "failed";
      emit(runId, "run.finished", { state: run.state });
      await persistRun(runId);
      try {
        const { saveTurnAnswer, storeReportByRun } = await import("../workspace");
        await storeReportByRun(runId, run.report || "");
        await saveTurnAnswer(runId, run.report.split("\n")[0], run.report || "", run.state);
      } catch {
        // The chat row may be gone.
      }
      return;
    }
    await persistRun(runId);
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

/** The internal execute route used by the fix loop. The backend already decided and approved the step. */
export async function executeForBackend(step: Step) {
  const prepared: Step = { ...step, id: step.id || 1, tier: step.tier || "T0", args: step.args || {} };
  try {
    const result = await executeStep(prepared, globalStore.liveWrites && !globalStore.killSwitch);
    if (result.ok) return { ok: true, summary: result.summary };
    const { system, error_class } = classifyError(prepared.tool, result.summary);
    return { ok: false, summary: result.summary, error: { class: error_class, system, message: result.summary.split("\n")[0].slice(0, 400) } };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const { system, error_class } = classifyError(prepared.tool, message);
    return { ok: false, summary: "", error: { class: error_class, system, message } };
  }
}

/** The person picked an option on a choice card. The old run closes; the next decision starts a new run. */
export async function answerChoice(principal: Principal, chatId: string, choiceId: string, optionId: string, origin: string) {
  const { choose } = await import("../decide");
  const decision = await choose(principal, chatId, choiceId, optionId);
  const previous = Object.values(globalStore.runs).find((run) => run.choice?.choice_id === choiceId);
  if (previous) {
    const picked = previous.choice?.options.find((option) => option.id === optionId);
    previous.state = "succeeded";
    previous.report = `${previous.choice?.question} You chose ${picked?.name || optionId}.`;
    previous.choice = { ...previous.choice!, options: [] };
    emit(previous.run_id, "run.finished", { state: "succeeded" });
    await persistRun(previous.run_id);
  }
  return runFromDecision(decision, previous?.prompt || "", principal, origin);
}

/** Whether one step may run at all: the run's scope, and a member's command waiting for an admin. */
function stepAllowed(run: Run, step: Step) {
  if (run.scope?.allowedTools.length && !run.scope.allowedTools.includes(step.tool)) {
    step.status = "failed";
    step.summary = `${step.tool} was rejected. It is outside ${run.scope.operation}.`;
    emit(run.run_id, "step.finished", { id: step.id, status: "failed", summary: step.summary });
    return false;
  }
  // A member cannot reach a write unless an admin already approved this run.
  if (step.tool === "vm.ssh" && step.tier !== "T0" && run.requester_role !== "admin") {
    const approved = (globalStore.approvals[run.run_id] || []).some((item) => item.status === "decided");
    if (!approved) {
      step.status = "failed";
      step.summary = "This command needs an admin. It was not run.";
      emit(run.run_id, "step.finished", { id: step.id, status: "failed", summary: step.summary });
      return false;
    }
  }
  return true;
}

/**
 * Run steps in order. Reads next to each other run together (up to four at a time), so a question that
 * needs logs, metrics and health waits for the slowest of them, not their sum. A write is a barrier: it
 * runs alone, and a failed write (or a failed deploy step) skips everything after it.
 */
async function runSteps(run: Run, steps: Step[]) {
  let failed = 0;
  const pending = steps.filter((step) => step.status !== "succeeded");
  let index = 0;
  while (index < pending.length) {
    const step = pending[index];
    const isRead = step.tier === "T0" && step.tool !== "plan.hold" && step.tool !== "jenkins.set_tag" && step.tool !== "jenkins.build";
    if (isRead) {
      const group: Step[] = [];
      while (index < pending.length && group.length < READ_PARALLEL) {
        const next = pending[index];
        const nextRead = next.tier === "T0" && next.tool !== "plan.hold" && next.tool !== "jenkins.set_tag" && next.tool !== "jenkins.build";
        if (!nextRead) break;
        group.push(next);
        index += 1;
      }
      const results = await Promise.all(
        group.map(async (item) => {
          if (!stepAllowed(run, item)) return false;
          return runOneStep(run, item, async (update) => {
            item.summary = update.summary;
            emit(run.run_id, "step.progress", { id: item.id, summary: update.summary, percent: update.percent });
            await persistRun(run.run_id);
          });
        }),
      );
      failed += results.filter((ok) => !ok).length;
      continue;
    }
    index += 1;
    if (!stepAllowed(run, step)) {
      failed += 1;
      continue;
    }
    const ok = await runOneStep(run, step, async (update) => {
      // The chat polls this summary, so the bar can move while Jenkins is still building.
      step.summary = update.summary;
      emit(run.run_id, "step.progress", { id: step.id, summary: update.summary, percent: update.percent });
      await persistRun(run.run_id);
    });
    if (!ok) {
      failed += 1;
      // A failed deploy must not be followed by a "release is healthy" check.
      for (const later of steps) {
        if (!later.status) {
          later.status = "skipped";
          later.summary = "Not run, because the step before it failed.";
        }
      }
      break;
    }
  }
  return failed;
}

/** Up to three rounds of extra reads, each checked by the backend before it runs. Returns how many failed. */
async function followUpRounds(run: Run) {
  if (!run.plan) return 0;
  const started = Date.now();
  const principal: Principal = { userId: run.requested_by, role: run.requester_role, name: "", email: "" };
  const machine = run.plan.steps.find((step) => step.args?.machine)?.args?.machine || "";
  let failed = 0;
  for (let round = 1; round <= MAX_FOLLOWUP_ROUNDS; round += 1) {
    if (Date.now() - started > FOLLOWUP_BUDGET_MS) break;
    if (!wantsFollowUp(run.prompt, run.workflow, run.plan.steps)) break;
    const next = await planFollowUp(run.prompt, run.plan.steps, globalStore.llm, round, machine);
    if (!next.steps.length) break;
    let extended: Awaited<ReturnType<typeof extendRun>>;
    try {
      extended = await extendRun(principal, run.run_id, next.steps.map((step) => ({ id: 0, tool: step.tool, tier: "T0" as const, job: step.job, args: step.args })));
    } catch {
      break; // the backend refused another round or is away; the answer stands as it is
    }
    if (!extended.ok || !extended.added.length) break;
    const added = extended.added.map((step, index) => ({ ...asStep(step, run.plan!.steps.length + index), followup: round }));
    run.plan.steps.push(...added);
    run.plan.hash = extended.plan_hash;
    emit(run.run_id, "plan.extended", { round, why: next.note, steps: added.map((step) => ({ id: step.id, tool: step.tool, args: step.args })) });
    failed += await runSteps(run, added);
    await persistRun(run.run_id);
  }
  return failed;
}

async function finish(runId: string) {
  const run = globalStore.runs[runId];
  if (!run?.plan) return;
  if (globalStore.killSwitch && run.plan.max_tier !== "T0") {
    run.state = "paused";
    run.report = "Kill switch: writes paused";
    emit(runId, "run.finished", { state: "paused" });
    return;
  }
  run.state = "running";
  let failed = await runSteps(run, run.plan.steps);
  // Observe and read more: when the reads did not answer the question, Claude may add read-only steps.
  if (run.decision_id && !run.plan.steps.some((step) => step.tier !== "T0" && step.status === "failed")) {
    failed += await followUpRounds(run);
  }
  // A follow-up read that found the answer makes up for a first read that did not.
  const writesFailed = run.plan.steps.some((step) => step.tier !== "T0" && step.status === "failed");
  const lastReadOk = run.plan.steps.filter((step) => step.status && step.status !== "skipped").slice(-1)[0]?.status === "succeeded";
  if (failed && !writesFailed && lastReadOk && run.plan.steps.some((step) => step.followup)) failed = 0;
  run.state = failed ? "failed" : "succeeded";
  if (run.decision_id) {
    const owner: Principal = { userId: run.requested_by, role: run.requester_role, name: "", email: "" };
    await closeGate(owner, runId, run.state);
  }
  if (run.workflow === "ssh") {
    const { classifyIntent, operationReport } = await import("../intent");
    const { machinePhrase } = await import("../labels");
    const happened = run.plan.steps.map((step) => step.summary || "").filter(Boolean).join(" ");
    const target = run.services[0] || "";
    const label = target === "sprouts-prod-app" ? "the SproutsAI production application server" : `the ${machinePhrase(target)}`;
    run.report = operationReport({
      prompt: run.prompt,
      scope: run.scope || classifyIntent(run.prompt),
      targetLabel: label,
      ok: failed === 0 && run.plan.steps.every((step) => step.status === "succeeded"),
      summary: happened || "The sign-in did not finish.",
      modelNote: run.modelNote || "",
    });
    emit(runId, "run.finished", { state: run.state });
    await persistRun(runId);
    try {
      const { saveTurnAnswer, storeReportByRun } = await import("../workspace");
      await storeReportByRun(runId, run.report || "");
      // Keep this answer on its own message. The next question must not overwrite it.
      await saveTurnAnswer(runId, run.report || "", run.report || "", run.state);
    } catch {
      // Chat row may not exist for legacy runs.
    }
    return;
  }
  // Plain language only. The writeup uses the step summaries and does not invent metrics.
  const { investigationWriteup } = await import("../report-text");
  const written = investigationWriteup({
    service: run.services[0] || "the service",
    prompt: run.prompt.split("\nAttached file:")[0].trim(),
    steps: run.plan.steps
      .filter((step) => step.status && step.status !== "skipped")
      .map((step) => ({ tool: step.tool, status: step.status, summary: step.summary })),
  });
  const writeup = written.text;
  // A failed run leads with the failed step in detail. Sub-agent readings are added only when a step asked for them.
  const confidence = run.confidence?.length ? `\n\nHow the targets were chosen:\n${run.confidence.map((line) => `- ${line}`).join("\n")}` : "";
  run.report = run.state === "failed" && run.failure ? `${failureReport(run)}\n\n${writeup}${confidence}` : `${writeup}${confidence}`;
  emit(runId, "run.finished", { state: run.state });
  const { noticeCopy } = await import("../notice-templates");
  const service = run.services[0] || "the service";
  const workflow = run.workflow.replaceAll("_", " ");
  const investigating = /investigat|why |slow|error|health/i.test(run.prompt) || run.workflow === "investigation";
  const copy = investigating
    ? noticeCopy(run.state === "succeeded" ? "investigation_done" : "investigation_failed", { service, workflow }, `/inbox`)
    : noticeCopy(run.state === "succeeded" ? "success" : "failure", { service, workflow });
  notify(copy.title, copy.body, runId, relatedFromRun(run), { summary: copy.summary, kind: copy.kind, href: copy.href });
  recordHistory({ kind: "run", title: `${workflow} ${run.state}`, detail: run.prompt, href: "/inbox" });
  await persistRun(runId);
  try {
    const { saveTurnAnswer, storeReportByRun } = await import("../workspace");
    await storeReportByRun(runId, run.report || "");
    await saveTurnAnswer(runId, written.lead, run.report || "", run.state);
  } catch {
    // Chat row may not exist for legacy runs.
  }
}

/** Admins see every run; members only see runs they requested. */
export function canAccessRun(run: Run | undefined, principal: Principal): run is Run {
  if (!run) return false;
  return principal.role === "admin" || run.requested_by === principal.userId;
}

function requireOwnedRun(runId: string, principal: Principal): Run {
  const run = globalStore.runs[runId];
  if (!canAccessRun(run, principal)) throw new Error("missing run");
  return run;
}

export async function approve(runId: string, principal: Principal, planHash: string, typedName?: string, gateDecided = false) {
  const run = requireOwnedRun(runId, principal);
  if (!run.plan) throw new Error("missing run");
  // One-shot: finished, cancelled, or in-flight plans cannot be executed again.
  if (run.state !== "awaiting_approval") throw new Error("already decided");
  if (run.remediation_id) {
    // Fix steps are approved on the backend; the fix loop then runs them.
    if (principal.role !== "admin") throw new Error("admin approval required");
    await answerRemediation(principal, run.remediation_id, true);
    run.state = "running";
    const pendingFix = (globalStore.approvals[runId] || []).find((a) => a.status === "pending");
    if (pendingFix) pendingFix.status = "decided";
    emit(runId, "approval.decided", { decision: "approved", by: principal.name || principal.userId, role_at_time: principal.role });
    void followRemediation(runId, principal);
    return pack(runId);
  }
  if (run.decision_id && !gateDecided) {
    // The backend run gate is the authority. A refusal there stops the approval here.
    if (principal.role !== "admin") throw new Error("admin approval required");
    await gateAction(principal, runId, "approve");
  }
  if (run.plan.hash !== planHash) throw new Error("plan hash mismatch");
  if (run.gate === "admin" && principal.role !== "admin") throw new Error("admin approval required");
  if (run.plan.max_tier === "T2" && typedName !== run.plan.typed_target) throw new Error("type the target name");
  const pending = (globalStore.approvals[runId] || []).find((a) => a.status === "pending" && a.plan_hash === planHash);
  if (!pending) throw new Error("already decided");
  pending.status = "decided";
  run.state = "running";
  emit(runId, "approval.decided", { decision: "approved", by: principal.name || principal.userId, role_at_time: principal.role });
  notify("Confirmed", `${run.workflow.replaceAll("_", " ")} for ${run.services[0]} was confirmed.`, runId, relatedFromRun(run));
  const { storeUpsert } = await import("../core.js");
  await storeUpsert("approvals", runId, { id: runId, status: "confirmed", related: relatedFromRun(run) }).catch(() => undefined);
  // Burn email tokens so the same plan cannot be approved twice.
  const { markRunTokensUsed } = await import("../mail");
  await markRunTokensUsed(runId).catch(() => undefined);
  await finish(runId);
  return pack(runId);
}

/** Email and console share this path so a used token cannot start a second run. */
export async function approveByToken(token: string, principal: Principal, decision: "approve" | "reject") {
  // Links from the backend outbox carry their own action and are used once, on the backend.
  const { peekToken, consumeToken } = await import("../decide");
  const v2 = await peekToken(principal, token).catch(() => null);
  if (v2 && (v2.ok || v2.run_id)) {
    const runId = v2.run_id || "";
    if (!v2.ok) return { already: true, ...pack(runId) };
    const gate = await consumeToken(principal, token);
    const run = globalStore.runs[runId];
    if (!run || run.state !== "awaiting_approval") return { already: true, ...pack(runId) };
    if (gate.state === "rejected") return { already: false, ...(await reject(runId, principal, true)) };
    return { already: false, ...(await approve(runId, principal, run.plan?.hash || "", undefined, true)) };
  }
  const { consumeApprovalToken, peekApprovalToken } = await import("../mail");
  const peek = await peekApprovalToken(token);
  if (!peek) throw new Error("missing token");
  const run = globalStore.runs[peek.run_id];
  if (!run) throw new Error("missing run");
  if (run.state !== "awaiting_approval" || peek.used_at) {
    return { already: true, ...pack(peek.run_id) };
  }
  const claimed = await consumeApprovalToken(token);
  if (!claimed || claimed.already) return { already: true, ...pack(peek.run_id) };
  if (decision === "reject") return { already: false, ...(await reject(peek.run_id, principal)) };
  return { already: false, ...(await approve(peek.run_id, principal, peek.plan_hash)) };
}

export async function reject(runId: string, principal: Principal, gateDecided = false) {
  const run = requireOwnedRun(runId, principal);
  if (run.state !== "awaiting_approval") throw new Error("already decided");
  if (run.remediation_id) {
    await answerRemediation(principal, run.remediation_id, false);
    void followRemediation(runId, principal);
  } else if (run.decision_id && !gateDecided) {
    await gateAction(principal, runId, "reject");
  }
  if (run.decision_id) await closeGate(principal, runId, "cancelled");
  run.state = "cancelled";
  const pending = (globalStore.approvals[runId] || []).find((a) => a.status === "pending");
  if (pending) pending.status = "decided";
  emit(runId, "approval.decided", { decision: "rejected", by: principal.userId });
  emit(runId, "run.finished", { state: "cancelled" });
  const { markRunTokensUsed } = await import("../mail");
  await markRunTokensUsed(runId).catch(() => undefined);
  await persistRun(runId);
  return pack(runId);
}

export function pack(runId: string) {
  const run = globalStore.runs[runId];
  return {
    run,
    events: globalStore.events[runId] || [],
    approvals: globalStore.approvals[runId] || [],
    questions: globalStore.questions[runId] || [],
  };
}

/** Pack a run only when the caller may see it; otherwise null so the route can 404. */
export function packFor(runId: string, principal: Principal) {
  const run = globalStore.runs[runId];
  if (!canAccessRun(run, principal)) return null;
  return pack(runId);
}

export function listRuns(principal: Principal) {
  return Object.values(globalStore.runs)
    .filter((r) => canAccessRun(r, principal))
    .sort((a, b) => b.run_id.localeCompare(a.run_id));
}

function relatedFromRun(run: Run): RelatedWork {
  return {
    workflow: run.workflow,
    service: run.services[0] || "",
    requester: run.requested_by_name || run.requested_by,
    jobs: (run.plan?.steps || []).map((s) => s.job).filter(Boolean) as string[],
    plan_hash: run.plan?.hash,
    prompt: run.prompt,
  };
}

export function recordAlert(title: string, body: string, extra?: { summary?: string; kind?: string; href?: string; audience?: "admin" | "everyone" }) {
  notify(title, body, undefined, undefined, { ...extra, audience: extra?.audience || "everyone" });
}

/** Run, source, and key changes. These stay on the activity list, not in the bell. */
export function recordHistory(event: Omit<HistoryEvent, "id" | "ts">) {
  const store = globalStore;
  store.history = store.history || [];
  store.history.unshift({ ...event, id: nextId("H"), ts: Date.now() });
  store.history = store.history.slice(0, 80);
}

function notify(
  title: string,
  body: string,
  runId?: string,
  related?: RelatedWork,
  extra?: { summary?: string; kind?: string; href?: string; audience?: "admin" | "everyone" },
) {
  const note: OpsNotification = {
    id: nextId("N"),
    title,
    summary: extra?.summary || title,
    body,
    kind: extra?.kind,
    href: extra?.href,
    audience: extra?.audience,
    run_id: runId,
    ts: Date.now(),
    read: false,
    readBy: [],
    related,
  };
  globalStore.notifications.unshift(note);
  // Keep the row after it drops off the page. The list hides anything older than three days.
  void import("../core.js").then((mod) => mod.storeUpsert("notifications", note.id, note)).catch(() => undefined);
}

function isReadBy(note: OpsNotification, userId: string) {
  return Boolean(note.readBy?.includes(userId) || (note.read && !note.readBy));
}

/** Approvals first, then activity, so the inbox and bell stay in sync with Home. */
export function listInbox(principal: Principal) {
  // Approval cards are for the admin account. Members still see their own finished runs.
  const approvals: OpsNotification[] = principal.role === "admin"
    ? listRuns(principal)
    .filter((run) => run.state === "awaiting_approval")
    .map((run) => ({
      id: `pending-${run.run_id}`,
      title: run.gate === "requester" ? "Confirm your plan" : "Admin approval needed",
      body: run.prompt,
      run_id: run.run_id,
      ts: Date.now(),
      read: false,
      related: relatedFromRun(run),
    }))
    : [];
  // Older notes stay stored. The page and the bell only show the last three days.
  const notes = globalStore.notifications
    .filter((note) => withinThreeDays(note.ts))
    .filter((note) => note.audience !== "admin" || principal.role === "admin")
    .map((note) => ({
      ...note,
      read: isReadBy(note, principal.userId),
      href: note.href || (/source/i.test(note.title) ? "/settings?tab=integration" : /health|degraded|down/i.test(note.title) ? "/health" : "/inbox"),
      summary: note.summary || note.title,
    }));
  const history = historyFor(principal);
  return {
    approvals,
    notifications: notes,
    history,
    unread: notes.filter((note) => !note.read).length,
  };
}

const THREE_DAYS = 3 * 24 * 60 * 60 * 1000;

/** Hide a row from the page after three days. A missing clock stays visible so a real run is not dropped. */
function withinThreeDays(ts: number) {
  if (!ts) return true;
  return Date.now() - ts < THREE_DAYS;
}

/** Runs already stored, plus source and key changes recorded after this process started. */
function historyFor(principal: Principal): HistoryEvent[] {
  const runs = listRuns(principal)
    .map((run) => ({
      id: `run-${run.run_id}`,
      kind: "run" as const,
      title: `${run.workflow.replaceAll("_", " ")} · ${run.state}`,
      detail: run.prompt,
      ts: globalStore.events[run.run_id]?.[0]?.ts || 0,
      href: "/inbox",
    }))
    .filter((event) => withinThreeDays(event.ts));
  const extra = (globalStore.history || []).filter((event) => event.kind !== "run" && withinThreeDays(event.ts));
  return [...extra, ...runs].slice(0, 40);
}

export function listNotifications() {
  return globalStore.notifications;
}

export function markAllNotificationsRead(principal: Principal) {
  // The page only lists the last three days. Mark every copy of those ids so a duplicate cannot stay unread.
  const ids = new Set(
    globalStore.notifications
      .filter((note) => withinThreeDays(note.ts) && (note.audience !== "admin" || principal.role === "admin"))
      .map((note) => note.id),
  );
  let marked = 0;
  for (const id of ids) {
    if (markNotificationRead(id, principal)) marked += 1;
  }
  return { marked };
}

export function markNotificationRead(id: string, principal: Principal) {
  // Older notices can share an id. Mark every copy, or the bell keeps showing the unread one.
  const items = globalStore.notifications.filter((note) => note.id === id);
  if (!items.length) return null;
  for (const item of items) {
    item.readBy = item.readBy || [];
    if (!item.readBy.includes(principal.userId)) item.readBy.push(principal.userId);
    item.read = true;
  }
  const saved = items[items.length - 1];
  void import("../core.js").then((mod) => mod.storeUpsert("notifications", saved.id, { ...saved })).catch(() => undefined);
  return { ...saved, read: true };
}

export function listPrompts(principal: Principal) {
  return globalStore.prompts.filter((p) => p.enabled && (!p.adminOnly || principal.role === "admin"));
}

export function upsertPrompt(principal: Principal, input: Partial<PromptTemplate> & { title: string; prompt: string }) {
  if (principal.role !== "admin") throw new Error("admin only");
  const existing = input.id ? globalStore.prompts.find((p) => p.id === input.id) : undefined;
  if (existing) {
    existing.title = input.title;
    existing.prompt = input.prompt;
    existing.agent = input.agent || existing.agent;
    existing.enabled = input.enabled ?? existing.enabled;
    existing.adminOnly = input.adminOnly ?? existing.adminOnly;
    return existing;
  }
  const created: PromptTemplate = {
    id: nextId("P"),
    title: input.title,
    prompt: input.prompt,
    agent: input.agent || "operations",
    enabled: input.enabled ?? true,
    adminOnly: input.adminOnly ?? false,
  };
  globalStore.prompts.push(created);
  return created;
}

export function setPromptEnabled(id: string, enabled: boolean, principal: Principal) {
  if (principal.role !== "admin") throw new Error("admin only");
  const prompt = globalStore.prompts.find((p) => p.id === id);
  if (!prompt) throw new Error("missing prompt");
  prompt.enabled = enabled;
  return prompt;
}

export function listConnectors() {
  return globalStore.connectors;
}

export async function testConnector(id: string) {
  const connector = globalStore.connectors.find((c) => c.id === id);
  if (!connector) return null;
  const result = await probeConnector(id);
  connector.lastTest = new Date().toISOString();
  connector.status = result.status;
  connector.note = result.detail;
  return {
    ok: result.ok,
    fingerprint: result.fingerprint,
    hostname: connector.name,
    status: connector.status,
    detail: result.detail,
  };
}

export function setConnectorStatus(id: string, status: Connector["status"]) {
  const connector = globalStore.connectors.find((c) => c.id === id);
  if (!connector) return null;
  connector.status = status;
  connector.lastTest = new Date().toISOString();
  return connector;
}

export function getLlmSettings() {
  return globalStore.llm;
}

export async function saveStandards(input: { patchBranch?: unknown; extras?: unknown }) {
  const saved = applyStandards(input);
  if ("error" in saved) return saved;
  await persistSettings();
  return saved;
}

export async function updateLlmSettings(patch: Partial<LlmSettings>) {
  if (patch.mode === "hosted" || patch.mode === "api_key") globalStore.llm.mode = patch.mode;
  if (patch.hostedBaseUrlSecret) globalStore.llm.hostedBaseUrlSecret = patch.hostedBaseUrlSecret.trim();
  if (patch.hostedModelSecret) globalStore.llm.hostedModelSecret = patch.hostedModelSecret.trim();
  if (typeof patch.apiBaseUrl === "string") globalStore.llm.apiBaseUrl = patch.apiBaseUrl;
  if (typeof patch.apiKeySet === "boolean") globalStore.llm.apiKeySet = patch.apiKeySet;
  await persistSettings();
  return globalStore.llm;
}

export async function setLiveWrites(on: boolean) {
  globalStore.liveWrites = on;
  await persistSettings();
  return globalStore.liveWrites;
}

export async function persistKillSwitch() {
  await persistSettings();
}

export function reportDownload(runId: string, principal: Principal) {
  const packed = packFor(runId, principal);
  if (!packed?.run) return null;
  const body = packed.run.report || `Run ${runId} has no report yet.`;
  return {
    filename: `${runId}-${packed.run.workflow}.md`,
    content: `# ${packed.run.prompt}\n\n${body}\n`,
  };
}

export async function healthServices(instance = "") {
  return liveHealth(instance);
}

export function connectors() {
  return listConnectors();
}
