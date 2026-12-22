"use client";

import { useEffect, useMemo, useState } from "react";
import { LivePanel } from "@/components/chat/live-panel";
import { api } from "@/lib/core";
import { stripRichMarker } from "@/lib/report-text";
import { runProgress, terminalLines, type RunEvent } from "@/lib/run-progress";

type Step = { id: number; tool: string; command?: string; status?: string; summary?: string };
type Run = { run_id: string; state: string; workflow?: string; release?: { phase: string }; plan?: { steps: Step[] } };

/**
 * Prune image ids stay in the stored log. The terminal shows the command and the reclaimed total.
 * A saved log that was cut off before that line says so, instead of listing image ids.
 */
function terminalOutput(raw: string) {
  const text = stripRichMarker(raw);
  const prune = /untagged:\s*sha256:|deleted:\s*sha256:|Deleted Images:|Total reclaimed space:/i.test(text);
  if (!prune) return text;
  const space = text.match(/Total reclaimed space:\s*\S+/i)?.[0];
  return space || "Total reclaimed space: not in the saved log.";
}

const ACTIVE = new Set(["running", "aborting"]);
const ENDING: Record<string, string> = { succeeded: "Finished", failed: "Stopped", aborted: "Aborted and undone", abort_failed: "The abort is incomplete", paused: "Paused", awaiting_input: "Waiting for you", awaiting_approval: "Waiting for approval", awaiting_review: "Waiting for your review" };

function titleFor(run: Run, running: boolean) {
  if (run.workflow === "ssh") return "Terminal";
  if (!running) return "What was done";
  if (run.state === "aborting") return "Aborting and undoing";
  if (run.release && ["monitoring", "rolling_back"].includes(run.release.phase)) return "Monitoring the release";
  if (run.workflow === "staging" || run.release) return "Deploying";
  if (run.workflow === "container_control") return "Changing containers";
  if (run.workflow === "file_edit") return "Updating files";
  if (run.workflow === "fix") return "Finding and fixing the failure";
  return "Running the plan";
}

/** The plan while it runs: the current operation, the percent and the live terminal. Afterwards, the same record. */
export function InvestigationTrace({ run }: { run: Run }) {
  const [events, setEvents] = useState<RunEvent[]>([]);
  const running = ACTIVE.has(run.state);

  useEffect(() => {
    let after = 0;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // While the run works, the next look starts when the last one is back, so a slow answer is never asked for twice.
    async function pull() {
      const res = await api(`runs/${run.run_id}/events?after=${after}`).catch(() => null);
      const next = res?.ok ? ((await res.json().catch(() => ({}))) as { events?: RunEvent[] }).events || [] : [];
      if (stop) return;
      if (next.length) {
        after = next[next.length - 1].seq;
        // The run is read again from its start when it ends. Each event is kept once.
        setEvents((all) => {
          const seen = new Set(all.map((event) => event.seq));
          const fresh = next.filter((event) => !seen.has(event.seq));
          return fresh.length ? [...all, ...fresh].sort((a, b) => a.seq - b.seq) : all;
        });
      }
      if (running) timer = setTimeout(() => void pull(), 700);
    }
    void pull();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [run.run_id, running]);

  const steps = useMemo(() => run.plan?.steps || [], [run.plan]);
  const progress = runProgress(run.state, steps, events);
  const lines = useMemo(() => {
    const told = terminalLines(events).map((line) => (line.kind === "out" ? { ...line, text: terminalOutput(line.text) } : line));
    if (told.length) return told;
    // A run from before events were kept still has its steps.
    return steps.flatMap((step) => [
      { kind: "cmd" as const, text: step.command || step.tool, step: step.id },
      ...(step.summary ? [{ kind: "out" as const, text: terminalOutput(step.summary), step: step.id }] : []),
    ]);
  }, [events, steps]);
  const first = events.find((event) => event.type === "step.started") || events[0];
  return (
    <LivePanel
      title={titleFor(run, running)}
      now={running ? progress.now || "Starting" : ENDING[run.state] || run.state}
      percent={progress.percent}
      right={steps.length ? (running && progress.current ? `step ${progress.current} of ${steps.length}` : `${progress.done} of ${steps.length} step${steps.length === 1 ? "" : "s"}`) : ""}
      lines={lines}
      running={running}
      startedAt={first?.ts}
      steps={steps.length > 1}
    />
  );
}
