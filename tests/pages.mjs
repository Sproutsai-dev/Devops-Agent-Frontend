/** What the pages work out from the data of the backend. Run: npm test */
import assert from "node:assert/strict";
const { runProgress, terminalLines } = await import("../lib/run-progress.ts");
const { mayShowIdeas } = await import("../lib/where-next.ts");
const { teamState } = await import("../lib/team-state.ts");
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

console.log(`${n} passed`);
