"use client";

import { Fragment } from "react";
import { Check, CircleDashed, Hammer, ListChecks, Loader2, Minus, Search, ShieldCheck, UserRound, X } from "lucide-react";
import type { AgentName, TeamLine } from "@/lib/decide";
import { teamState } from "@/lib/team-state";

export type TeamWork = {
  status: string;
  round: number;
  title?: string;
  team?: TeamLine[];
  plan?: { agent: string; task: string; status: string }[];
};

const AGENTS: { id: AgentName; name: string; does: string; Icon: typeof Search }[] = [
  { id: "orchestrator", name: "Orchestrator", does: "plans and assigns", Icon: ListChecks },
  { id: "research", name: "Research", does: "reads, never changes", Icon: Search },
  { id: "build", name: "Build", does: "writes one change", Icon: Hammer },
  { id: "review", name: "Review", does: "checks the others", Icon: ShieldCheck },
];
const NAMES: Record<string, string> = { orchestrator: "Orchestrator", research: "Research", build: "Build", review: "Review", person: "You" };
const VERDICT: Partial<Record<TeamLine["kind"], { label: string; cls: string }>> = {
  approve: { label: "agrees", cls: "text-[var(--ok)]" },
  revise: { label: "sends it back", cls: "text-[var(--warn)]" },
  reject: { label: "refuses it", cls: "text-[var(--bad)]" },
  fail: { label: "no result", cls: "text-[var(--bad)]" },
  stop: { label: "stops", cls: "text-[var(--warn)]" },
};
const TASK: Record<string, { Icon: typeof Check; cls: string; word: string }> = {
  done: { Icon: Check, cls: "text-[var(--ok)]", word: "done" },
  doing: { Icon: Loader2, cls: "text-[var(--warn)]", word: "in progress" },
  todo: { Icon: CircleDashed, cls: "text-[var(--quiet)]", word: "to do" },
  dropped: { Icon: X, cls: "text-[var(--quiet)]", word: "dropped" },
};

/** The agent team on one goal: who works now, the orchestrator's plan, and what each agent said. */
export function TeamPanel({ work }: { work: TeamWork }) {
  const lines = work.team || [];
  const { working, waiting, over } = teamState(work.status, lines);
  return (
    <section className="border-t border-[var(--ink)] pt-4 text-sm" aria-label="The agent team">
      <div className="flex items-baseline justify-between gap-4">
        <p className="smallcaps">The team</p>
        <p className="text-xs text-[var(--quiet)] tabular-nums">
          {waiting || (over ? "finished" : "working")} · round {work.round}
        </p>
      </div>

      <ul className="mt-3 grid grid-cols-2 border-y border-[var(--rule)] sm:grid-cols-4">
        {AGENTS.map(({ id, name, does, Icon }) => {
          const active = working.includes(id);
          const did = lines.filter((line) => line.agent === id).length;
          return (
            <li key={id} className={`flex items-start gap-2 px-2 py-2.5 ${active ? "bg-[color-mix(in_srgb,var(--signal)_9%,transparent)]" : ""}`}>
              {active ? (
                <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[var(--signal)] motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${did ? "text-[var(--ink)]" : "text-[var(--quiet)]"}`} aria-hidden="true" />
              )}
              <span className="min-w-0">
                <span className="block font-medium">{name}</span>
                <span className="block text-xs text-[var(--quiet)]">{active ? "working now" : does}</span>
              </span>
            </li>
          );
        })}
      </ul>

      {work.plan?.length ? (
        <ol className="mt-3 space-y-1">
          {work.plan.map((item, index) => {
            // A finished run has nothing in progress, whatever the last plan said.
            const look = over && item.status === "doing" ? { Icon: Minus, cls: "text-[var(--quiet)]", word: "not finished" } : TASK[item.status] || TASK.todo;
            return (
              <li key={`${index}-${item.task}`} className="flex items-start gap-2">
                <look.Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${look.cls}`} aria-label={look.word} />
                <span className={item.status === "dropped" ? "text-[var(--quiet)] line-through" : ""}>{item.task}</span>
                <span className="ml-auto shrink-0 text-xs text-[var(--quiet)]">{NAMES[item.agent] || item.agent}</span>
              </li>
            );
          })}
        </ol>
      ) : null}

      <details className="mt-3" open={!over}>
        <summary className="cursor-pointer text-xs text-[var(--quiet)]">What each agent did ({lines.length})</summary>
        <ol className="mt-2">
          {lines.map((line, index) => (
            <Fragment key={`${line.at}-${index}`}>
              {index === 0 || lines[index - 1].round !== line.round ? <li className="pt-2 pb-1 text-xs font-medium text-[var(--quiet)]">Round {line.round}</li> : null}
              <TeamRow line={line} />
            </Fragment>
          ))}
        </ol>
      </details>
    </section>
  );
}

function TeamRow({ line }: { line: TeamLine }) {
  const verdict = VERDICT[line.kind];
  return (
    <li className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 border-t border-[var(--rule)] py-2">
      <span className="flex items-start gap-1.5 font-medium">
        {line.agent === "person" ? <UserRound className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
        {NAMES[line.agent] || line.agent}
      </span>
      <div className="min-w-0 space-y-1 break-words">
        {line.question ? <p className="text-xs text-[var(--quiet)]">{line.question}</p> : null}
        <p>
          {verdict ? <span className={`font-medium ${verdict.cls}`}>{verdict.label}: </span> : null}
          {line.text}
          {line.confidence !== undefined && line.kind !== "fail" ? <span className="text-xs text-[var(--quiet)]"> ({line.confidence}% sure)</span> : null}
        </p>
        {line.concerns?.length && line.concerns.join("; ") !== line.text ? (
          <ul className="list-disc pl-5 text-xs">
            {line.concerns.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
        {line.step ? <p className="bg-[#1c1a16] px-2 py-1 font-mono text-xs text-[#e9e1cc]">{line.step}</p> : null}
        {line.to && line.tasks?.length ? (
          <ul className="text-xs text-[var(--quiet)]">
            {line.tasks.map((task) => (
              <li key={task}>
                → {NAMES[line.to!]}: {task}
              </li>
            ))}
          </ul>
        ) : null}
        {line.reads?.length ? (
          <details className="text-xs text-[var(--quiet)]">
            <summary className="cursor-pointer">
              {line.reads.length} read{line.reads.length === 1 ? "" : "s"}
            </summary>
            <ul className="mt-1 space-y-0.5 font-mono text-[11px]">
              {line.reads.map((read, index) => (
                <li key={`${index}-${read.what}`} className={read.ok ? "" : "text-[var(--bad)]"}>
                  {read.what}
                  {read.ok ? "" : " (no answer)"}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </li>
  );
}
