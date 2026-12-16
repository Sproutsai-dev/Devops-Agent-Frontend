"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/core";

type Step = { id: number; tool: string; command?: string; status?: string; summary?: string };
type Run = { run_id: string; state: string; workflow?: string; plan?: { steps: Step[] } };
type TraceEvent = {
  seq: number;
  type: string;
  payload: { command?: string; summary?: string; ok?: boolean; tool?: string; percent?: number };
};

/**
 * Prune image ids stay in the stored log. The terminal shows the command and the reclaimed total.
 * A saved log that was cut off before that line says so, instead of listing image ids.
 */
function terminalOutput(text: string) {
  const prune = /untagged:\s*sha256:|deleted:\s*sha256:|Deleted Images:|Total reclaimed space:/i.test(text);
  if (!prune) return text;
  const space = text.match(/Total reclaimed space:\s*\S+/i)?.[0];
  return space || "Total reclaimed space: not in the saved log.";
}

/** Live percent and the commands the investigation is running, then the same trace after it finishes. */
export function InvestigationTrace({ run }: { run: Run }) {
  const [events, setEvents] = useState<TraceEvent[]>([]);
  const total = Math.max(run.plan?.steps.length || 1, 1);
  const fromPlan = run.plan?.steps.filter((step) => step.status === "succeeded" || step.status === "failed").length || 0;
  const fromEvents = events.filter((event) => event.type === "step.finished").length;
  const done = Math.max(fromPlan, fromEvents);
  const running = run.state === "running";
  const livePercent = [...events].reverse().find((event) => event.type === "step.progress")?.payload.percent;
  const pct = !running ? 100 : typeof livePercent === "number" ? Math.min(99, Math.max(livePercent, Math.round((done / total) * 100))) : Math.min(99, Math.round((done / total) * 100));

  useEffect(() => {
    let after = 0;
    let stop = false;
    // Pull new events. While the run is open, keep pulling so the terminal moves with the checks.
    async function pull() {
      const res = await api(`runs/${run.run_id}/events?after=${after}`);
      if (!res.ok) return;
      const data = (await res.json()) as { events?: TraceEvent[] };
      const next = data.events || [];
      if (!next.length) return;
      after = next[next.length - 1].seq;
      // A second fetch after the run finishes repeats seq 1. Keep each event once.
      setEvents((prev) => {
        const seen = new Set(prev.map((event) => event.seq));
        const fresh = next.filter((event) => !seen.has(event.seq));
        return fresh.length ? [...prev, ...fresh] : prev;
      });
    }
    void pull();
    if (!running) return;
    const timer = setInterval(() => {
      if (!stop) void pull();
    }, 800);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [run.run_id, running]);

  const lines: { kind: "cmd" | "out"; text: string }[] = [];
  if (events.length) {
    const progress: string[] = [];
    for (const event of events) {
      if (event.type === "step.started" && event.payload.command) {
        progress.length = 0;
        lines.push({ kind: "cmd", text: event.payload.command });
      }
      // Connection lines stay. A repeating build line replaces only the previous build line.
      if (event.type === "step.progress" && event.payload.summary) {
        const text = event.payload.summary;
        if (text.startsWith("$ ")) lines.push({ kind: "cmd", text: text.slice(2) });
        else if (progress[progress.length - 1] !== text) {
          const previous = progress[progress.length - 1] || "";
          if (/^(Build |Waiting )/.test(text) && /^(Build |Waiting )/.test(previous)) progress[progress.length - 1] = text;
          else progress.push(text);
        }
      }
      if (event.type === "step.finished") {
        progress.length = 0;
        const fromPlan = run.plan?.steps.find((step) => step.summary && step.summary.length > (event.payload.summary || "").length)?.summary || "";
        const text = fromPlan || event.payload.summary || (event.payload.ok ? "done" : "failed");
        if (!text.startsWith("AZURE_ACCOUNT")) lines.push({ kind: "out", text: terminalOutput(text) });
      }
    }
    for (const text of progress) lines.push({ kind: "out", text: terminalOutput(text) });
  } else {
    for (const step of run.plan?.steps || []) {
      lines.push({ kind: "cmd", text: step.command || step.tool });
      if (step.summary) lines.push({ kind: "out", text: terminalOutput(step.summary) });
    }
  }

  return (
    <section className="rounded-xl border border-[#E3E7EE] bg-white p-4">
      <div className="mb-2 flex items-center justify-between text-sm">
        <span className="font-medium">
          {run.workflow === "ssh"
            ? "Terminal"
            : running
              ? run.workflow === "staging"
                ? "Deploying"
                : run.workflow === "container_control"
                  ? "Changing containers"
                  : "Preparing the report"
              : run.workflow === "container_control"
                ? "Container change"
                : "Investigation trace"}
        </span>
        <span className="tabular-nums text-[#6B7280]">{pct}%</span>
      </div>
      <div
        className="mb-3 h-2 overflow-hidden rounded-full bg-[#E3E7EE]"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Investigation progress"
      >
        <div className="h-full rounded-full bg-[#6D5EF6] transition-all" style={{ width: `${pct}%` }} />
      </div>
      <div className="ops-terminal-log rounded-lg bg-[#0F172A] p-3 font-mono text-xs leading-5 text-[#E5E7EB]">
        {lines.length === 0 && <p className="text-[#93C5FD]">Waiting for the first source…</p>}
        {lines.map((line, index) => (
          <p key={`${line.kind}-${index}`} className={line.kind === "cmd" ? "whitespace-pre-wrap text-[#93C5FD]" : "whitespace-pre-wrap text-[#D1D5DB]"}>
            {line.kind === "cmd"
              ? line.text.split("\n").map((part, partIndex) => (
                  <span key={`${index}-${partIndex}`} className="block">
                    $ {part}
                  </span>
                ))
              : line.text}
            {running && index === lines.length - 1 ? <span className="ops-terminal-cursor" /> : null}
          </p>
        ))}
      </div>
    </section>
  );
}
