"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { stepLabel } from "@/lib/labels";
import { useMe } from "@/lib/me-context";
import { toast } from "sonner";
import { Check } from "lucide-react";

const TIER: Record<string, string> = {
  T0: "bg-gray-100 text-gray-700",
  T1: "bg-amber-100 text-amber-800",
  T2: "bg-red-100 text-red-700",
  T3: "bg-[repeating-linear-gradient(45deg,#fecaca,#fecaca_6px,#fff_6px,#fff_12px)] text-red-800",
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
    <div className="rounded-xl border border-[#E3E7EE] bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold">Plan · {run.workflow.replaceAll("_", " ")}</p>
          <p className="text-xs text-[#6B7280]">{plan.steps.length} steps</p>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TIER[plan.max_tier]}`}>{plan.max_tier}</span>
      </div>
      <ol className="space-y-2">
        {plan.steps.map((step) => (
          <li key={step.id} className="flex items-start gap-2 text-sm">
            <span className={`mt-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium ${TIER[step.tier]}`}>{step.tier}</span>
            <div>
              <div className="font-medium">{stepLabel(step.tool, step.args)}</div>
              {step.job && <div className="font-mono text-xs text-[#6B7280]">{step.job}</div>}
              {step.args?.command && <div className="font-mono text-xs text-[#6B7280]">{step.args.command}</div>}
              {step.summary && step.summary.length < 220 && !/untagged:|Deleted Images|Total reclaimed/i.test(step.summary) && (
                <div
                  className={`text-xs ${
                    step.status === "failed" ? "text-[#E5484D]" : step.status === "skipped" ? "text-[#6B7280]" : "text-[#16A34A]"
                  }`}
                >
                  {step.summary}
                </div>
              )}
            </div>
            {step.status && <Badge variant="outline" className="ml-auto text-[10px]">{step.status}</Badge>}
          </li>
        ))}
      </ol>
      {plan.max_tier === "T2" && waiting && (
        <div className="mt-3">
          <p className="mb-1 text-xs text-[#6B7280]">Type the target name to confirm this deletion: {plan.typed_target}</p>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={plan.typed_target} />
        </div>
      )}
      {waiting && (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" className="text-[#E5484D]" onClick={() => decide("cancel")}>
            Reject
          </Button>
          {canApprove ? (
            <Button className="bg-[#6D5EF6]" onClick={() => decide("approve")}>
              {run.gate === "requester" ? "Confirm" : "Approve"}
            </Button>
          ) : (
            <p className="text-xs text-[#6B7280]">Waiting for an admin. The email and the notification are already sent.</p>
          )}
        </div>
      )}
      {confirmed && (
        <p className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-[#15803D]">
          <Check className="h-4 w-4" /> Confirmed
        </p>
      )}
    </div>
  );
}
