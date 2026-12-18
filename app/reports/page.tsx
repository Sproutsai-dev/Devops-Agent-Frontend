"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/core";

type Run = { run_id: string; workflow: string; state: string; prompt: string; report?: string };

export default function ReportsPage() {
  const [runs, setRuns] = useState<Run[]>([]);
  useEffect(() => {
    api("runs")
      .then((r) => r.json())
      .then((d) => setRuns((d.runs || []).filter((r: Run) => r.state === "succeeded")));
  }, []);

  async function download(runId: string) {
    const res = await api(`reports/${runId}/download`);
    const file = await res.json();
    const blob = new Blob([file.content], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = file.filename;
    a.click();
  }

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6">
      <h1 className="mb-1 text-lg font-semibold">Reports</h1>
      <p className="mb-4 text-sm text-[var(--quiet)]">Finished runs export as Markdown. Cost reports stay in shadow until Azure is connected.</p>
      {runs.length === 0 && <p className="text-sm text-[var(--quiet)]">Finished runs appear here as PDF, DOCX or Markdown.</p>}
      <ul className="space-y-2">
        {runs.map((r) => (
          <li key={r.run_id} className="flex items-center justify-between gap-3 rounded-[3px] border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] px-4 py-3">
            <Link href={`/releases/${r.run_id}`} className="min-w-0 text-sm hover:text-[var(--signal)]">
              <div className="truncate font-medium">{r.prompt}</div>
              <div className="text-xs text-[var(--quiet)]">
                {r.run_id} · {r.workflow.replaceAll("_", " ")}
              </div>
            </Link>
            <Button variant="outline" size="sm" onClick={() => void download(r.run_id)}>
              Download
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
