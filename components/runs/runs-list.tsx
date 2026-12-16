"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/core";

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
    if (filter === "Failed" && r.state !== "failed") return false;
    if (q && !`${r.workflow} ${r.prompt}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden border-r border-[#E3E7EE] bg-white md:w-80 md:shrink-0">
      <div className="flex items-center gap-2 border-b border-[#E3E7EE] p-3">
        <select className="rounded-md border border-[#E3E7EE] px-2 py-1 text-sm" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option>All</option>
          <option>Needs approval</option>
          <option>Failed</option>
        </select>
        <input className="min-w-0 flex-1 rounded-md border border-[#E3E7EE] px-2 py-1 text-sm" placeholder="Search runs" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="flex-1 overflow-auto">
        {shown.length === 0 && <p className="p-4 text-sm text-[#6B7280]">No runs yet. Ask from Home.</p>}
        {shown.map((r) => (
          <Link
            key={r.run_id}
            href={`/releases/${r.run_id}`}
            className={`block border-b border-[#E3E7EE] px-4 py-3 hover:bg-[#F3F0FF] ${selectedId === r.run_id ? "bg-[#F3F0FF]" : ""}`}
          >
            <div className="text-sm font-medium">{r.prompt.slice(0, 72)}</div>
            <div className="text-xs text-[#6B7280]">
              {r.workflow.replaceAll("_", " ")} · {(r.services || []).join(", ")}
            </div>
            <div className="text-xs capitalize text-[#6B7280]">{r.state.replaceAll("_", " ")}</div>
          </Link>
        ))}
      </div>
    </aside>
  );
}
