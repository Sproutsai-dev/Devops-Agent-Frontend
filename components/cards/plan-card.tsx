"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { stepLabel } from "@/lib/labels";
import { useMe } from "@/lib/me-context";
import { toast } from "sonner";
import { Check } from "lucide-react";

const TIER: Record<string, string> = {
  T0: "text-[var(--quiet)]",
  T1: "text-[var(--warn)]",
  T2: "text-[var(--bad)]",
  T3: "text-[var(--bad)] underline decoration-double",
};

export function PlanCard({
  run,
  onApproved,
  paused,
}: {
  run: {
    run_id: string;
    state: string;
    workflow: string;
    gate?: string;
    plan?: { hash: string; max_tier: string; typed_target?: string; steps: { id: number; tool: string; tier: string; job?: string; summary?: string; status?: string; args?: { command?: string; find?: string } }[] };
  };
  onApproved?: () => void;
  paused?: boolean;
}) {
  const [typed, setTyped] = useState("");
  const { me } = useMe();
  const plan = run.plan;
  // Approve is an admin action. The person who asked can still reject their own request.
  const canApprove = run.gate !== "admin" || me?.user.role !== "member";
  if (!plan) return null;
  // A stop that queued nothing is not an approval. Do not ask the admin to confirm it.
  const onlyHold = plan.steps.length > 0 && plan.steps.every((step) => step.tool === "plan.hold");
  const waiting = run.state === "awaiting_approval" && !onlyHold;
  const confirmed = run.state === "succeeded";

  async function decide(kind: "approve" | "cancel") {
    const url = kind === "approve" ? `/api/v1/runs/${run.run_id}/approve` : `/api/v1/runs/${run.run_id}/cancel`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan_hash: plan!.hash, typed_name: typed || undefined }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.detail || "Refused");
      return;
    }
    toast.success(kind === "approve" ? "Approved." : "Cancelled.");
    onApproved?.();
  }

  return (
    <div className="border-y border-[var(--ink)] py-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <p className="display text-lg capitalize">The plan: {run.workflow.replaceAll("_", " ")}</p>
          <p className="text-xs text-[var(--quiet)]">
            {plan.steps.length} step{plan.steps.length === 1 ? "" : "s"}
          </p>
        </div>
        <span className={`figure text-xl ${TIER[plan.max_tier]}`}>{plan.max_tier}</span>
      </div>
      <ol className="divide-y divide-[var(--rule)]">
        {plan.steps.map((step, index) => (
          <li key={step.id} className="relative flex items-start gap-3 py-2.5 text-sm">
            <span
              className={`figure flex w-7 shrink-0 justify-end pt-0.5 text-lg leading-none ${
                step.status === "succeeded" ? "text-[var(--ok)]" : step.status === "failed" ? "text-[var(--bad)]" : "text-[var(--quiet)]"
              }`}
            >
              {step.status === "succeeded" ? <Check className="h-4 w-4" /> : index + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{stepLabel(step.tool, step.args)}</span>
                <span className={`text-[10.5px] font-semibold tracking-[0.12em] ${TIER[step.tier]}`}>{step.tier}</span>
              </div>
              {step.job && <div className="mt-1 inline-block font-mono text-xs text-[var(--quiet)]">{step.job}</div>}
              {step.args?.command && <div className="mt-1 bg-[#1c1a16] px-2 py-1 font-mono text-xs text-[#e9e1cc]">$ {step.args.command}</div>}
              {step.summary && step.summary.length < 220 && !/untagged:|Deleted Images|Total reclaimed/i.test(step.summary) && (
                <div
                  className={`text-xs ${
                    step.status === "failed" ? "text-[var(--bad)]" : step.status === "skipped" ? "text-[var(--quiet)]" : "text-[var(--ok)]"
                  }`}
                >
                  {step.summary}
                </div>
              )}
            </div>
            {step.status && <span className="smallcaps ml-auto !text-[9.5px]">{step.status}</span>}
          </li>
        ))}
      </ol>
      {plan.max_tier === "T2" && waiting && (
        <div className="mt-3">
          <p className="mb-1 text-xs text-[var(--quiet)]">Type the target name to confirm this deletion: {plan.typed_target}</p>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={plan.typed_target} />
        </div>
      )}
      {waiting && (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" className="text-[var(--bad)] hover:bg-transparent hover:underline" onClick={() => decide("cancel")}>
            Reject
          </Button>
          {canApprove ? (
            <Button
              className="rounded-[3px] bg-[var(--ink)] px-5 text-[var(--paper)] hover:bg-[color-mix(in_srgb,var(--ink)_86%,var(--signal))]"
              onClick={() => decide("approve")}
            >
              {run.gate === "requester" ? "Confirm" : "Approve"}
            </Button>
          ) : (
            <p className="text-xs italic text-[var(--quiet)]">Waiting for an admin. The email and the notification are already sent.</p>
          )}
        </div>
      )}
      {confirmed && (
        <p className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-[var(--ok)]">
          <Check className="h-4 w-4" /> Confirmed
        </p>
      )}
    </div>
  );
}
