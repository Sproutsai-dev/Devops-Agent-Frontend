"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PlanCard } from "@/components/cards/plan-card";
import { AgentCanvas } from "@/components/canvas/agent-canvas";
import { RunsList } from "@/components/runs/runs-list";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/me-context";
import { api } from "@/lib/core";

type EventRow = { seq: number; type: string; payload?: Record<string, unknown>; ts?: number };

export default function RunPage() {
  const params = useParams<{ id: string }>();
  const { me } = useMe();
  const [missing, setMissing] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [data, setData] = useState<{
    run: {
      run_id: string;
      workflow: string;
      state: string;
      prompt: string;
      agent: string;
      gate?: string;
      report?: string;
      plan?: { hash: string; max_tier: string; typed_target?: string; steps: { id: number; tool: string; tier: string; job?: string; status?: string; summary?: string }[] };
    };
    events: EventRow[];
    kill_switch?: boolean;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    let gone = false;

    async function tick() {
      // A missing run must not keep polling; one 404 is enough.
      if (gone || cancelled) return;
      const res = await api(`runs/${params.id}`);
      if (cancelled) return;
      if (res.status === 404) {
        gone = true;
        setMissing(true);
        setData(null);
        if (timer) clearInterval(timer);
        return;
      }
      if (!res.ok) return;
      setMissing(false);
      setData(await res.json());
    }

    void tick().then(() => {
      if (gone || cancelled) return;
      timer = setInterval(() => {
        void tick();
      }, 2000);
    });

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [params.id, refreshToken]);

  if (missing) {
    return (
      <div className="flex h-full">
        <div className="hidden md:block">
          <RunsList selectedId={params.id} />
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-sm text-[var(--quiet)]">
          <p>Run not found. It may belong to another operator, or the id is wrong.</p>
          <Link href="/releases" className="rounded-lg border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] px-3 py-1.5 text-sm">
            Back to runs
          </Link>
        </div>
      </div>
    );
  }

  if (!data?.run) return <div className="p-8 text-sm text-[var(--quiet)]">Loading run…</div>;
  const run = data.run;
  const steps = run.plan?.steps || [];
  const paused = Boolean(data.kill_switch ?? me?.kill_switch);

  return (
    <div className="flex h-full min-h-0">
      <div className="hidden md:block">
        <RunsList selectedId={run.run_id} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex items-center justify-between gap-3 border-b border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] px-4 py-3 md:px-6">
          <div className="min-w-0">
            <Link href="/releases" className="text-xs text-[var(--signal)] md:hidden">
              ← Runs
            </Link>
            <h1 className="truncate text-base font-semibold">{run.prompt}</h1>
            <p className="text-xs text-[var(--quiet)]">
              <span className={`mr-2 inline-block h-2 w-2 rounded-full ${run.state === "succeeded" ? "bg-[#16A34A]" : run.state === "failed" || run.state === "cancelled" ? "bg-[#E5484D]" : "bg-[#D97706]"}`} />
              {run.state.replaceAll("_", " ")} · {run.agent} agent · shadow
            </p>
          </div>
        </header>
        {paused && run.state === "awaiting_approval" && (
          <p className="bg-amber-50 px-4 py-2 text-xs text-amber-900">Writes are paused. You can still reject this plan. Approving queues it until an admin resumes writes.</p>
        )}
        <Tabs defaultValue="conversation" className="flex min-h-0 flex-1 flex-col">
          <TabsList className="mx-4 mt-3 w-fit md:mx-6">
            <TabsTrigger value="conversation">Conversation</TabsTrigger>
            <TabsTrigger value="canvas">Canvas</TabsTrigger>
            <TabsTrigger value="steps">Steps {steps.length}</TabsTrigger>
            <TabsTrigger value="report">Report</TabsTrigger>
          </TabsList>
          <TabsContent value="conversation" className="flex-1 overflow-auto p-4 md:p-6">
            <PlanCard run={run} onApproved={() => setRefreshToken((n) => n + 1)} paused={paused} />
            <h2 className="mt-6 mb-2 text-sm font-semibold">What I did</h2>
            {data.events.length === 0 && <p className="text-sm text-[var(--quiet)]">No events yet.</p>}
            <ol className="space-y-2">
              {data.events.map((e) => (
                <li key={e.seq} className="rounded-lg border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] px-3 py-2 text-xs">
                  <span className="font-mono text-[var(--quiet)]">{e.seq}</span> {e.type}
                </li>
              ))}
            </ol>
          </TabsContent>
          <TabsContent value="canvas" className="flex-1 overflow-hidden p-4 md:p-6">
            <AgentCanvas workflow={run.workflow} steps={steps} />
          </TabsContent>
          <TabsContent value="steps" className="flex-1 overflow-auto p-4 md:p-6">
            <ol className="space-y-2">
              {steps.map((s) => (
                <li key={s.id} className="rounded-lg border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] p-3 text-sm">
                  <span className="font-mono text-xs">{s.tier}</span> {s.tool} {s.job || ""} {s.status || ""}
                  {s.summary && <p className="mt-1 text-xs text-[var(--ok)]">{s.summary}</p>}
                </li>
              ))}
            </ol>
          </TabsContent>
          <TabsContent value="report" className="flex-1 overflow-auto p-4 md:p-6">
            <pre className="rounded-[3px] border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] p-4 font-mono text-xs whitespace-pre-wrap">{run.report || "Report is written when the run finishes."}</pre>
            {run.report && (
              <Button
                className="mt-3"
                variant="outline"
                onClick={async () => {
                  const res = await api(`reports/${run.run_id}/download`);
                  const file = await res.json();
                  const blob = new Blob([file.content], { type: "text/markdown" });
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(blob);
                  a.download = file.filename;
                  a.click();
                }}
              >
                Download Markdown
              </Button>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
