"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/core";

const ABORTABLE = new Set(["awaiting_approval", "awaiting_review", "awaiting_input", "running", "paused", "abort_failed"]);

export type RunSummary = {
  run_id: string;
  workflow: string;
  state: string;
  services: string[];
  prompt: string;
  agent: string;
};

export function RunsList({
  selectedId,
  agent,
}: {
  selectedId?: string;
  agent?: string;
}) {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("All");

  useEffect(() => {
    api("runs")
      .then((r) => r.json())
      .then((d) => setRuns(d.runs || []));
  }, [selectedId]);

  const shown = runs.filter((r) => {
    if (agent && r.agent !== agent) return false;
    if (filter === "Needs approval" && r.state !== "awaiting_approval") return false;
    if (filter === "Waiting for you" && r.state !== "awaiting_input" && r.state !== "awaiting_choice") return false;
    if (filter === "Failed" && r.state !== "failed" && r.state !== "abort_failed") return false;
    if (filter === "Needs review" && r.state !== "awaiting_review") return false;
    if (filter === "Aborted" && !["aborting", "aborted", "abort_failed"].includes(r.state)) return false;
    if (q && !`${r.workflow} ${r.prompt}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden border-r border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] md:w-80 md:shrink-0">
      <div className="flex items-center gap-2 border-b border-[var(--rule)] p-3">
        <select className="rounded-md border border-[var(--rule)] px-2 py-1 text-sm" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option>All</option>
          <option>Needs approval</option>
          <option>Waiting for you</option>
          <option>Needs review</option>
          <option>Aborted</option>
          <option>Failed</option>
        </select>
        <input className="min-w-0 flex-1 rounded-md border border-[var(--rule)] px-2 py-1 text-sm" placeholder="Search runs" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="flex-1 overflow-auto">
        {shown.length === 0 && <p className="p-4 text-sm text-[var(--quiet)]">No runs yet. Ask from Home.</p>}
        {shown.map((r) => (
          <Link
            key={r.run_id}
            href={`/releases/${r.run_id}`}
            className={`block border-b border-[var(--rule)] px-4 py-3 hover:bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] ${selectedId === r.run_id ? "bg-[color-mix(in_srgb,var(--ink)_4%,transparent)]" : ""}`}
          >
            <div className="text-sm font-medium">{r.prompt.slice(0, 72)}</div>
            <div className="text-xs text-[var(--quiet)]">
              {r.workflow.replaceAll("_", " ")} · {(r.services || []).join(", ")}
            </div>
            <div className="flex items-center justify-between text-xs capitalize text-[var(--quiet)]">
              <span>{r.state.replaceAll("_", " ")}</span>
              {ABORTABLE.has(r.state) && (
                <button
                  type="button"
                  className="text-[11px] font-medium normal-case text-[var(--bad)] hover:underline"
                  onClick={async (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (!window.confirm(`Abort "${r.prompt.slice(0, 60)}"? Anything that already changed is undone.`)) return;
                    const res = await api(`runs/${r.run_id}/abort`, { method: "POST", body: "{}" });
                    const body = await res.json().catch(() => ({}));
                    if (res.ok) setRuns((list) => list.map((item) => (item.run_id === r.run_id ? { ...item, state: body.run?.state || "aborting" } : item)));
                    else window.alert(body.detail || "The abort was refused.");
                  }}
                >
                  Abort
                </button>
              )}
            </div>
          </Link>
        ))}
      </div>
    </aside>
  );
}
