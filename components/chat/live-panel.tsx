"use client";

import { useEffect, useRef, useState } from "react";
import type { TerminalLine } from "@/lib/run-progress";
import { api } from "@/lib/core";

const LOOK: Record<TerminalLine["kind"], { mark: string; cls: string }> = {
  info: { mark: "›", cls: "text-[#e9e1cc]" },
  ok: { mark: "✓", cls: "text-[#b9cf9a]" },
  fail: { mark: "✗", cls: "text-[#f0a897]" },
  cmd: { mark: "$", cls: "text-[#e2c77f]" },
  out: { mark: "", cls: "text-[#b5ac95]" },
};
const clock = (ts?: number) => (ts ? new Date(ts).toLocaleTimeString("en-GB") : "");
const span = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** What the engine says, line by line. It follows the newest line until the person scrolls up. */
export function Terminal({ lines, running, steps = false }: { lines: TerminalLine[]; running: boolean; steps?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const count = lines.length;
  const last = lines[count - 1]?.text;
  useEffect(() => {
    if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [count, last]);
  return (
    <div
      ref={box}
      tabIndex={0}
      role="log"
      aria-live="off"
      aria-label="Live terminal"
      onScroll={(event) => {
        const at = event.currentTarget;
        follow.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40;
      }}
      className="ops-terminal-log bg-[#1c1a16] p-3 font-mono text-xs leading-5"
    >
      {!count && <p className="text-[#d8c79a]">Waiting for the first line…</p>}
      {lines.map((line, index) => (
        <div key={index} className="flex gap-2">
          <span className="w-[4.1rem] shrink-0 text-[#8f866f] tabular-nums select-none">{line.kind === "out" ? "" : clock(line.ts)}</span>
          {steps ? <span className="w-4 shrink-0 text-right text-[#8f866f] tabular-nums select-none" title={line.step ? `Step ${line.step}` : undefined}>{line.step ?? ""}</span> : null}
          <span className={`w-3 shrink-0 select-none ${LOOK[line.kind].cls}`} aria-hidden="true">{LOOK[line.kind].mark}</span>
          <span className={`min-w-0 flex-1 break-words whitespace-pre-wrap ${LOOK[line.kind].cls}`}>
            {line.text}
            {running && index === count - 1 ? <span className="ops-terminal-cursor" /> : null}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The live view of one piece of work: what it is, where it is, how far it is, and the terminal. */
export function LivePanel({ title, now, percent, lines, running, startedAt, right, steps }: { title: string; now: string; percent: number; lines: TerminalLine[]; running: boolean; startedAt?: number; right?: string; steps?: boolean }) {
  const [clockNow, setClockNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setClockNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return (
    <section className="rounded-[3px] border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] p-4 dark:bg-transparent">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="font-medium">{title}</span>
        <span className="shrink-0 text-xs text-[var(--quiet)] tabular-nums">
          {[right, running && startedAt ? span(clockNow - startedAt) : "", `${percent}%`].filter(Boolean).join(" · ")}
        </span>
      </div>
      <p className="mt-0.5 mb-2 min-h-5 truncate text-[13px] text-[var(--quiet)]" role="status" aria-live="polite" title={now}>
        {now}
      </p>
      <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-[var(--rule)]" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={title}>
        <div className="h-full rounded-full bg-[var(--ink)] transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${percent}%` }} />
      </div>
      <Terminal lines={lines} running={running} steps={steps} />
    </section>
  );
}

type Turn = { id: string; stage: string; percent: number; started_at: number; done: boolean; lines: (TerminalLine & { seq: number })[] };

/** From Send until the plan or the answer is there. `onEnd` is called when a message that was sent elsewhere is answered. */
export function TurnPanel({ turnId, onEnd }: { turnId: string; onEnd?: () => void }) {
  const [turn, setTurn] = useState<Turn | null>(null);
  const [lines, setLines] = useState<(TerminalLine & { seq: number })[]>([]);
  const [sentAt] = useState(() => Date.now());
  const end = useRef(onEnd);
  useEffect(() => {
    end.current = onEnd;
  });
  useEffect(() => {
    let stop = false;
    let after = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let known = false;
    let gone = 0;
    async function pull() {
      const res = await api(`live?turn=${encodeURIComponent(turnId)}&after=${after}`).catch(() => null);
      const next = res?.ok ? ((await res.json().catch(() => ({}))) as { turn?: Turn | null }).turn : undefined;
      if (stop) return;
      if (next) {
        known = true;
        after = next.lines[next.lines.length - 1]?.seq || after;
        setTurn(next);
        if (next.lines.length) setLines((all) => [...all, ...next.lines.filter((line) => line.seq > (all[all.length - 1]?.seq || 0))]);
      }
      // null: the console was restarted while it worked. The chat itself has what was saved.
      if (next === null && known) gone += 1;
      if (next?.done || gone > 2) {
        end.current?.();
        return;
      }
      timer = setTimeout(() => void pull(), 600);
    }
    void pull();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [turnId]);
  return <LivePanel title="Preparing the plan" now={turn?.stage || "Sending the question"} percent={turn?.percent || 0} lines={lines} running startedAt={turn?.started_at || sentAt} />;
}
