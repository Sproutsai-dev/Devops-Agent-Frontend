"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { RunsList, type RunSummary } from "@/components/runs/runs-list";
import { api } from "@/lib/core";

export default function InvestigationsPage() {
  const router = useRouter();
  const [text, setText] = useState("Why is sptsbackend slow since 3 pm?");
  const [busy, setBusy] = useState(false);
  const [runs, setRuns] = useState<RunSummary[]>([]);

  useEffect(() => {
    api("runs")
      .then((r) => r.json())
      .then((d) => setRuns((d.runs || []).filter((r: RunSummary) => r.agent === "operations")));
  }, []);

  async function start(prompt: string) {
    setBusy(true);
    const res = await api("conversations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: prompt }),
    });
    const data = await res.json();
    setBusy(false);
    if (data.run?.run_id) router.push(`/releases/${data.run.run_id}`);
  }

  return (
    <div className="flex h-full min-h-0">
      <div className="hidden md:block">
        <RunsList agent="operations" />
      </div>
      <div className="flex-1 overflow-auto p-4 md:p-6">
        <h1 className="mb-2 text-lg font-semibold">Investigations</h1>
        <p className="mb-4 max-w-2xl text-sm text-[#6B7280]">
          Anyone signed in can start a read-only investigation. Members see logs, metrics, alerts, health and release history. Azure, VM and cost stay admin-only.
        </p>
        <div className="max-w-xl rounded-xl border border-[#E3E7EE] bg-white p-4">
          <p className="text-sm font-medium">Start an investigation</p>
          <Textarea className="mt-2" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button className="bg-[#6D5EF6]" disabled={busy} onClick={() => void start(text)}>
              Run investigation
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void start("Show errors for sproutsbackend in the last 30 minutes")}>
              Recent errors
            </Button>
          </div>
        </div>
        <div className="mt-6 max-w-xl rounded-xl border border-[#E3E7EE] bg-white p-4">
          <p className="text-sm font-medium">Sample alert · sptsbackend timeout pattern</p>
          <p className="mt-1 text-xs text-[#6B7280]">The sub-agent forwards Alertmanager fingerprints here when the edge is enrolled.</p>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
            <li>Hypothesis: patch 12 minutes earlier coincides with a new Loki error pattern.</li>
            <li>Evidence: error rate 0.2% → timeouts grouped 14 times; deploy marker on the chart.</li>
            <li>Recommended action: rollback to previous tag (T1, admin approval).</li>
          </ul>
        </div>
        <ul className="mt-6 space-y-2 md:hidden">
          {runs.map((r) => (
            <li key={r.run_id}>
              <button className="w-full rounded-xl border border-[#E3E7EE] bg-white p-3 text-left text-sm" onClick={() => router.push(`/releases/${r.run_id}`)}>
                {r.prompt}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
