/**
 * In-process runtime used when the Python API is not configured.
 * Plans still classify in code. Steps call live Jenkins, Prometheus, Grafana, Azure and GitHub.
 */
import { createHash } from "node:crypto";
import { sql } from "../db";
import { acrTagNames, commandFor, executeStep, jenkinsCatalog, jenkinsConsumerCommands, jenkinsJobNames, jobForService, liveHealth, namedService, probeConnector } from "../connectors/live";
import { catalogServices, matchCatalog, pickStagingJob } from "../service-catalog";
import { configuredModel, defaultLlmSettings, llmComplete, type LlmSettings } from "../llm/hosted";
import { containerQueries } from "../container-request";
import { planPrompt } from "../planner";
import { applyStandards, getStandards, patchReleaseBranch, type Standards } from "../standards";
import { loadMachines, selectMachine } from "../machines";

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
    await sql(
      `insert into ops_runs (run_id, payload) values ($1, $2::jsonb)
       on conflict (run_id) do update set payload = excluded.payload, updated_at = now()`,
      [runId, JSON.stringify(payload)],
    );
  } catch {
    // Persistence is best-effort when the table is not migrated yet.
  }
}

async function hydrateRuns() {
  try {
    const rows = await sql<{ run_id: string; payload: unknown }>("select run_id, payload from ops_runs");
    for (const row of rows) {
      const payload = (typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload) as {
        run?: Run;
        events?: Event[];
        approvals?: Store["approvals"][string];
      };
      if (payload?.run) store.runs[payload.run.run_id] = payload.run;
      if (payload?.events) store.events[row.run_id] = payload.events;
      if (payload?.approvals) store.approvals[row.run_id] = payload.approvals;
    }
  } catch {
    // Table may not exist on first boot.
  }
}

export async function ensureReady() {
  try {
    const rows = await sql<{ value: LlmSettings & { liveWrites?: boolean; killSwitch?: boolean; llm?: LlmSettings } }>(
      "select value from ops_settings where key = $1",
      ["ops"],
    );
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
    await import("../templates").then((m) => m.seedTemplates()).catch(() => undefined);
    await hydrateRuns();
    for (const id of Object.keys(store.runs)) {
      const n = Number(String(id).split("-").pop());
      if (Number.isFinite(n)) store.seq.R = Math.max(store.seq.R || 0, n);
    }
    g.__opsHydrated = true;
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
  // JSON string so both Postgres and local PGlite accept jsonb.
  try {
    await sql(
      `insert into ops_settings (key, value) values ($1, $2::jsonb)
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      ["ops", JSON.stringify({ llm: store.llm, liveWrites: store.liveWrites, killSwitch: store.killSwitch, standards: getStandards() })],
    );
  } catch {
    // Persistence is best-effort on this VM without DATABASE_URL.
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
  return { id: 1, tool: "plan.hold", tier: "T1", args: { message } };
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

/** Patch and production releases pass TAG and BRANCH. Nothing here starts Jenkins; approval still has to allow it. */
async function releaseParameterSteps(workflow: string, prompt: string): Promise<Step[]> {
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
  const release = prompt.match(/\b(\d+\.\d+\.\d+)\b/)?.[1] || "";
  if (!release) return [holdStep("Name the production release, for example 0.01.29. Nothing was queued.")];
  const tag = `release-${release}`;
  const branch = `release/${release}`;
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
  for (const job of jobs) {
    steps.push({ tool: "jenkins.set_tag", tier: "T1", job, args: { TAG: tag, tag, BRANCH: branch } });
    steps.push({ tool: "jenkins.build", tier: "T1", job, args: { TAG: tag, BRANCH: branch } });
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

async function modelMachine(prompt: string) {
  const ruled = selectMachine(prompt);
  const explicit = /\b(prod|production|test|staging|metantz|database|mongo|postgres|redis)\b/.test(prompt.toLowerCase()) || /\bdb\b/.test(prompt.toLowerCase());
  if (explicit) return ruled;
  try {
    const result = await Promise.race([
      llmComplete(
        globalStore.llm,
        `Reply with one machine id and nothing else. Ids: ${loadMachines().map((item) => item.id).join(", ")}. A consumer that does not name prod, a database, or metantz uses sprouts-test-app. Request: ${prompt}`,
      ),
      new Promise<{ error: string }>((resolve) => setTimeout(() => resolve({ error: "The hosted model did not answer in time." }), 6000)),
    ]);
    if ("error" in result) return ruled;
    const id = result.content.trim().split(/\s+/)[0] || "";
    return loadMachines().find((item) => item.id === id) || ruled;
  } catch {
    return ruled;
  }
}

async function consumerSteps(prompt: string, service: string): Promise<Step[]> {
  const machine = await modelMachine(prompt);
  // A spin-up needs a service name. Logs, Loki, and Grafana are not part of this plan.
  if (!service) {
    return [
      {
        id: 1,
        tool: "plan.hold",
        tier: "T0",
        args: {
          service: "",
          machine: machine.id,
          message: "We couldn't find any service with the name in Jenkins. Please provide the correct service name.",
        },
      },
    ];
  }
  const catalog = await jenkinsCatalog();
  if (catalog.refusal) {
    return [{ id: 1, tool: "plan.hold", tier: "T0", args: { service, machine: machine.id, message: catalog.refusal } }];
  }
  const job = jobForService(service, catalog.names);
  // A matching job with a docker run is the source. The running container is not read.
  if (job) {
    const commands = await jenkinsConsumerCommands(job);
    if (commands.length) {
      return commands.map((command, index) => ({
        id: index + 1,
        tool: "vm.replay",
        tier: "T1" as const,
        job,
        args: { service, machine: machine.id, command },
      }));
    }
  }
  // No pipeline run command. Copy the container that is already running on this VM.
  return [
    { id: 1, tool: "vm.inspect", tier: "T0", job: job || undefined, args: { service, machine: machine.id } },
    { id: 2, tool: "vm.clone", tier: "T1", job: job || undefined, args: { service, machine: machine.id } },
  ];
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

export async function startPrompt(prompt: string, principal: Principal, origin = "") {
  // Claude designs the plan from the question. A code sequence is not substituted.
  const planned = await planPrompt(prompt, globalStore.llm);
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
  const steps = planned.steps;
  const max = steps.reduce((m, s) => (s.tier > m ? s.tier : m), "T0" as Step["tier"]);
  const plan = {
    steps,
    max_tier: max,
    typed_target: intent.workflow === "acr_cleanup" ? "sptsbackend" : undefined,
    hash: "",
  };
  plan.hash = hashPlan(plan);
  const run_id = nextId("R");
  // Staging deploys and the test app VM run now. Prod, patch, database VMs, and Azure still wait.
  const asked = prompt.toLowerCase();
  // sprouts-test-app is the staging app VM. Prod, database, and Metantz VMs still wait.
  const onTestApp =
    intent.workflow === "consumer_create" &&
    !/\b(prod|production|metantz|database|mongo|postgres|redis)\b/.test(asked) &&
    !/\bdb\b/.test(asked);
  // A named container stop runs now. Prod releases still wait for approval.
  // An admin running a shell write does not wait. A member's write waits for an admin.
  const shellWrite = steps.length > 0 && steps.every((item) => item.tool === "vm.ssh" && item.tier === "T1");
  const adminRunsWrite = principal.role === "admin" && shellWrite;
  const needsAdmin = !adminRunsWrite && max !== "T0" && !RUNS_WITHOUT_ADMIN.has(intent.workflow) && intent.workflow !== "container_control" && !onTestApp;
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
    const reads = steps.filter((step) => step.tier === "T0");
    for (const step of reads) {
      const current = step as Step;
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
      const result = await executeStep(step, globalStore.liveWrites);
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
    if (principal.stage !== "preview") {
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
  let failed = 0;
  for (const step of run.plan.steps) {
    // The trace shows this line before the source answers.
    if (run.scope?.allowedTools.length && !run.scope.allowedTools.includes(step.tool)) {
      step.status = "failed";
      step.summary = `${step.tool} was rejected. It is outside ${run.scope.operation}.`;
      failed += 1;
      emit(runId, "step.finished", { id: step.id, status: "failed", summary: step.summary });
      continue;
    }
    // A member cannot reach a write unless an admin already approved this run.
    if (step.tool === "vm.ssh" && step.tier === "T1" && run.requester_role !== "admin") {
      const approved = (globalStore.approvals[runId] || []).some((item) => item.status === "decided");
      if (!approved) {
        step.status = "failed";
        step.summary = "This write needs an admin. It was not run.";
        failed += 1;
        emit(runId, "step.finished", { id: step.id, status: "failed", summary: step.summary });
        continue;
      }
    }
    step.command = commandFor(step);
    emit(runId, "step.started", { id: step.id, tool: step.tool, tier: step.tier, command: step.command });
    emit(runId, "tool.called", { tool: step.tool, tier: step.tier, job: step.job, command: step.command });
    const result = await executeStep(step, globalStore.liveWrites, async (update) => {
      // The chat polls this summary, so the bar can move while Jenkins is still building.
      step.summary = update.summary;
      emit(runId, "step.progress", { id: step.id, summary: update.summary, percent: update.percent });
      await persistRun(runId);
    });
    step.status = result.ok ? "succeeded" : "failed";
    step.summary = result.summary;
    if (!result.ok) failed += 1;
    // The terminal keeps the command log, including a long prune. Other checks stay short.
    const trace = result.summary.startsWith("AZURE_ACCOUNT")
      ? "The result is in the report."
      : step.tool === "vm.ssh"
        ? result.summary
        : result.summary.length > 280
          ? `${result.summary.slice(0, 240).trim()}…`
          : result.summary;
    emit(runId, "step.finished", { id: step.id, ok: result.ok, summary: trace });
    // A failed deploy must not be followed by a "release is healthy" check.
    if (!result.ok && (step.tool === "jenkins.build" || step.tool === "plan.hold")) {
      for (const later of run.plan.steps) {
        if (!later.status) {
          later.status = "skipped";
          later.summary = "Not run, because the deploy did not finish.";
        }
      }
      break;
    }
  }
  run.state = failed ? "failed" : "succeeded";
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
  // The VM readings come from the sub-agent. The console cannot collect them itself.
  const { subAgentEvidence } = await import("../fleet");
  const evidence = await subAgentEvidence(run.prompt, run.services[0] || "");
  run.report = `${writeup}\n\n${evidence}`;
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

export async function approve(runId: string, principal: Principal, planHash: string, typedName?: string) {
  const run = requireOwnedRun(runId, principal);
  if (!run.plan) throw new Error("missing run");
  // One-shot: finished, cancelled, or in-flight plans cannot be executed again.
  if (run.state !== "awaiting_approval") throw new Error("already decided");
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

export async function reject(runId: string, principal: Principal) {
  const run = requireOwnedRun(runId, principal);
  if (run.state !== "awaiting_approval") throw new Error("already decided");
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
