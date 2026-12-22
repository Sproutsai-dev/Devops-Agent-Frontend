/** How far a run is and what it is doing, worked out from its steps and from what the engine said. Used in the browser. */
export type RunEvent = {
  seq: number;
  type: string;
  ts?: number;
  payload: { id?: number; kind?: string; text?: string; planning?: boolean; command?: string; summary?: string; ok?: boolean; tool?: string; percent?: number };
};
export type TerminalLine = { kind: "info" | "ok" | "fail" | "cmd" | "out"; text: string; ts?: number; step?: number };
type Step = { id: number; tool?: string; status?: string; summary?: string; command?: string };

const ENDED = new Set(["succeeded", "failed", "skipped"]);
/** A line that only counts on replaces the one before it: a Jenkins build that is still running, a countdown. */
const same = (text: string) => text.replace(/\d+/g, "#");

/**
 * Finished steps count whole, a running one by the part it reported. So 100% is only reached when everything is done,
 * and a run that stopped early stays where it stopped.
 */
export function runProgress(state: string, steps: Step[], events: RunEvent[]) {
  const total = Math.max(1, steps.length);
  const part = new Map<number, number>();
  let now = "";
  for (const event of events) {
    const { id, percent } = event.payload;
    if ((event.type === "live.stage" || event.type === "step.progress") && id !== undefined && typeof percent === "number") part.set(id, Math.max(part.get(id) || 0, Math.min(95, percent)));
    if (event.type === "live.stage" && event.payload.text) now = event.payload.text;
    else if (event.type === "step.progress" && event.payload.summary) now = event.payload.summary.split("\n")[0];
    else if (event.type === "live" && event.payload.text && !["out", "cmd"].includes(event.payload.kind || "")) now = event.payload.text;
  }
  const done = steps.filter((step) => ENDED.has(step.status || "")).length;
  const running = steps.filter((step) => step.status === "running");
  const sum = done + running.reduce((all, step) => all + (part.get(step.id) || 0) / 100, 0);
  const percent = state === "succeeded" ? 100 : Math.min(99, Math.round((sum / total) * 100));
  return { percent, done, total: steps.length, current: running[0]?.id, now };
}

/** The live terminal, in the order things happened. Runs from before the live lines show their steps and summaries. */
export function terminalLines(events: RunEvent[]): TerminalLine[] {
  const live = events.some((event) => event.type === "live");
  const lines: TerminalLine[] = [];
  const add = (line: TerminalLine, counts = false) => {
    if (counts) {
      const last = lines.findLastIndex((item) => item.step === line.step);
      if (last >= 0 && lines[last].kind === line.kind && same(lines[last].text) === same(line.text)) {
        lines[last] = line;
        return;
      }
    }
    lines.push(line);
  };
  for (const event of events) {
    const { id: step, kind, text, command, summary, ok } = event.payload;
    const at = { ts: event.ts, step };
    if (event.type === "live" && text) lines.push({ kind: (kind || "info") as TerminalLine["kind"], text, ...at });
    else if (event.type === "step.progress" && summary) add({ kind: "info", text: summary, ...at }, true);
    else if (event.type === "abort.progress" && summary) add({ kind: "info", text: summary, ...at }, true);
    else if (!live && event.type === "step.started" && command) lines.push({ kind: "cmd", text: command, ...at });
    else if (!live && event.type === "step.finished") lines.push({ kind: ok === false ? "fail" : "out", text: summary || (ok === false ? "failed" : "done"), ...at });
  }
  return lines;
}
