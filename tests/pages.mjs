/** What the pages work out from the data of the backend. Run: npm test */
import assert from "node:assert/strict";
const { runProgress, terminalLines } = await import("../lib/run-progress.ts");
const { mayShowIdeas } = await import("../lib/where-next.ts");
const { teamState } = await import("../lib/team-state.ts");
const { answerMarkdown, chatMarkdown } = await import("../lib/chat-text.ts");
const { stopTarget } = await import("../lib/stop-target.ts");
let n = 0;
const check = async (name, fn) => { await fn(); n += 1; console.log(`ok   ${name}`); };

await check("the percent counts finished steps, and only a finished run is at 100", () => {
  const steps = [{ id: 1, status: "succeeded" }, { id: 2, status: "running" }, { id: 3 }, { id: 4 }];
  const events = [{ seq: 1, type: "live.stage", payload: { id: 2, text: "Writing", percent: 60 } }];
  assert.deepEqual(runProgress("running", steps, events), { percent: 40, done: 1, total: 4, current: 2, now: "Writing" });
  assert.equal(runProgress("succeeded", steps.map((step) => ({ ...step, status: "succeeded" })), events).percent, 100);
  const stopped = steps.map((step, i) => ({ ...step, status: ["succeeded", "failed", "skipped", "skipped"][i] }));
  assert.equal(runProgress("failed", stopped, events).percent < 100, true);
});

await check("the terminal keeps the order, and an older run still shows its steps", () => {
  const told = [["cmd", "ssh"], ["ok", "in"], ["out", "x"]].map(([kind, text], i) => ({ seq: i, type: "live", payload: { id: 1, kind, text } }));
  assert.deepEqual(terminalLines([...told, { seq: 9, type: "step.finished", payload: { id: 1, summary: "not twice" } }]).map((line) => line.text), ["ssh", "in", "x"]);
  assert.deepEqual(terminalLines([{ seq: 1, type: "step.started", payload: { id: 1, command: "ls" } }, { seq: 2, type: "step.finished", payload: { id: 1, summary: "a" } }]).map((line) => line.text), ["ls", "a"]);
});

await check("ideas for another question show for a greeting only", () => {
  assert.equal(mayShowIdeas([], false), true);
  assert.equal(mayShowIdeas(["hi there"], false), true);
  assert.equal(mayShowIdeas(["hello"], true), false);
  assert.equal(mayShowIdeas(["deploy sprouts backend dev deploy from jenkins"], false), false);
  assert.equal(mayShowIdeas(["is nginx down?"], false), false);
});

await check("who works now follows the last line", async () => {
  const line = (agent, kind, extra = {}) => ({ at: 1, round: 1, agent, kind, text: "", ...extra });
  const both = line("orchestrator", "assign", { to: "research", tasks: ["a", "b"] });
  assert.deepEqual(teamState("running", []).working, ["orchestrator"]);
  assert.deepEqual(teamState("running", [both, line("research", "report")]).working, ["research"]);
  assert.deepEqual(teamState("running", [both, line("research", "report"), line("research", "report")]).working, ["orchestrator"]);
  assert.deepEqual(teamState("running", [line("build", "change")]).working, ["review"]);
  assert.deepEqual(teamState("running", [line("review", "approve")]).working, []);
  assert.equal(teamState("awaiting_approval", [line("review", "approve")]).waiting, "waiting for an admin");
  assert.equal(teamState("fixed", [line("review", "approve")]).over, true);
});

await check("copy gives the answer with its report, and the whole chat in order", () => {
  const run = { run_id: "R-1", workflow: "investigate", state: "succeeded", prompt: "is it up?", report: "x", services: ["api"], plan: { steps: [{ tool: "obs.service_health", tier: "T0", status: "succeeded", summary: "api is healthy.<!--report:cost_review {}-->" }] } };
  const asked = { role: "user", content: "is it up?\n\nAttached: a.log", payload: null };
  const answer = { role: "assistant", content: "**Yes.**", payload: { run_id: "R-1" } };
  const copied = answerMarkdown(answer, run);
  assert.match(copied, /^\*\*Yes\.\*\*\n\n[\s\S]*### 1\. Check whether api is up right now\n\napi is healthy\./);
  assert.doesNotMatch(copied, /<!--/);
  assert.equal(answerMarkdown(answer, { ...run, state: "running" }), "**Yes.**");
  assert.equal(answerMarkdown({ ...answer, content: "Run R-1\nSteps\n- a" }, run).startsWith("You asked"), true);
  assert.equal(answerMarkdown({ ...answer, content: "You asked: “is it up?”." }, run).split("You asked").length, 2);
  assert.equal(answerMarkdown({ ...answer, content: "" }, { ...run, workflow: "ssh", report: "up 3 days" }), "up 3 days");
  assert.equal(chatMarkdown("Up?", [asked, { ...answer, payload: null }], {}), "# Up?\n\n**You:**\n\nis it up?\n\n**SproutsAI:**\n\n**Yes.**");
});

await check("the audit shows the worst first, and offers a fix only where one is possible", async () => {
  const { fixOffer, shownFindings } = await import("../lib/security-audit.ts");
  const f = (id, severity, source, more = {}) => ({ id, severity, source, area: "Exposure", ready: false, ...more });
  const list = [f("A-000001", "low", "aws"), f("A-000002", "critical", "azure", { ready: true }), f("A-000003", "critical", "dns")];
  assert.deepEqual(shownFindings(list, "").map((group) => [group.severity, group.rows.length]), [["critical", 2], ["low", 1]]);
  assert.deepEqual(shownFindings(list, "dns").flatMap((group) => group.rows.map((row) => row.id)), ["A-000003"]);
  assert.deepEqual(fixOffer(list[1]), { label: "Fix this", prompt: "Fix finding A-000002" });
  assert.equal(fixOffer(list[0]).label, "Plan a fix");
  assert.equal(fixOffer(list[2]), null);
  assert.equal(fixOffer(f("A-000004", "high", "server", { area: "Attack signs" })), null);
});

await check("the audit groups problems in plain words, and a chosen source keeps only its places", async () => {
  const { shownEntries } = await import("../lib/security-audit.ts");
  const place = (id) => ({ id, name: id, detail: "", sure: true });
  const entry = (severity, ...ids) => ({ severity, title: severity, means: "", todo: "", care: "", who: "plan", places: ids.map(place) });
  const findings = [{ id: "A-1", source: "aws" }, { id: "A-2", source: "server" }, { id: "A-3", source: "aws" }];
  const list = [entry("low", "A-3"), entry("high", "A-1", "A-2")];
  assert.deepEqual(shownEntries(list, findings, "").map((group) => group.severity), ["high", "low"]);
  assert.deepEqual(shownEntries(list, findings, "server").map((group) => group.rows.map((row) => row.places.map((one) => one.id))), [[["A-2"]]]);
});

await check("the round button stops what is being worked on, and sends when nothing is", () => {
  const run = (state, ...tiers) => ({ run_id: "R-1", state, plan: { steps: tiers.map((tier) => ({ tier })) } });
  assert.equal(stopTarget({}), null);
  for (const state of ["succeeded", "failed", "aborted", "awaiting_approval", "awaiting_input", "paused"]) assert.equal(stopTarget({ run: run(state, "T1") }), null);
  assert.deepEqual(stopTarget({ turnId: "turn-1", run: run("running", "T0"), sending: true }), { kind: "turn", id: "turn-1" });
  assert.deepEqual(stopTarget({ run: run("running", "T0", "T0") }), { kind: "run", id: "R-1", asks: false });
  assert.deepEqual(stopTarget({ run: run("running", "T0", "T2") }), { kind: "run", id: "R-1", asks: true });
  assert.deepEqual(stopTarget({ run: { run_id: "R-1", state: "running" } }), { kind: "run", id: "R-1", asks: false });
  assert.deepEqual(stopTarget({ run: run("aborting", "T1") }), { kind: "wait" });
  assert.deepEqual(stopTarget({ sending: true }), { kind: "wait" });
});

await check("a Key Vault name and value follow Azure's rules", async () => {
  const { secretNameProblem, secretValueProblem } = await import("../lib/keyvault.ts");
  for (const name of ["partner-api-key", "A1", "x".repeat(127)]) assert.equal(secretNameProblem(name), "");
  for (const name of ["a_b", "a.b", "a b", "x".repeat(128)]) assert.match(secretNameProblem(name), /letters, digits and hyphens/);
  assert.equal(secretValueProblem("line\nline\n"), "");
  assert.notEqual(secretValueProblem("  "), "");
  assert.notEqual(secretValueProblem("é".repeat(12_801)), "");
});

await check("a connect card says how the account is connected, and the address back from a provider is told once", async () => {
  const { connectionPill, resultMessage } = await import("../lib/connections.ts");
  const item = { state: "none", pasted: false };
  assert.equal(connectionPill(item, false).text, "Not connected");
  assert.equal(connectionPill(item, true).text, "Connected with saved keys");
  assert.equal(connectionPill({ state: "connected", pasted: false }, true).text, "Signed in");
  assert.equal(connectionPill({ state: "ended" }, true).tone, "bad");
  assert.equal(resultMessage("github", "connected").ok, true);
  assert.match(resultMessage("github", "not-set-up").text, /not set up/);
  assert.equal(resultMessage("evil", "connected"), null);
  const { connectStep } = await import("../lib/connections.ts");
  const steps = [["github", false, false], ["github", false, true], ["azure", true, false], ["aws", false, true], ["aws", false, false], ["aws", true, true]];
  assert.deepEqual(steps.map(([id, ready, elsewhere]) => connectStep({ id, ready, state: "none" }, elsewhere)), ["setup", "setup", "go", "none", "setup", "go"]);
  assert.equal(resultMessage("azure", null), null);
});

console.log(`${n} passed`);
