"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CodeBlock, DiffBlock } from "@/components/chat/code-block";
import { changeCount } from "@/lib/diff-count";
import { stepLabel, stepTitle, workflowTitle } from "@/lib/labels";
import { useMe } from "@/lib/me-context";
import { toast } from "sonner";
import { Check, Loader2, OctagonX, RotateCcw, ShieldAlert, UserCheck } from "lucide-react";

const TIER: Record<string, string> = {
  T0: "text-[var(--quiet)]",
  T1: "text-[var(--warn)]",
  T2: "text-[var(--bad)]",
  T3: "text-[var(--bad)] underline decoration-double",
};

/** How each change is undone if the operation is aborted. */
const REV: Record<string, { label: string; cls: string; title: string }> = {
  reversible: { label: "Undo ready", cls: "text-[var(--ok)] border-[var(--ok)]", title: "If you abort, this change is undone right away." },
  async: {
    label: "Undo after it finishes",
    cls: "text-[var(--warn)] border-[var(--warn)]",
    title: "An outside service finishes this on its own clock. If you abort while it runs, the agent waits for it to finish and then undoes it.",
  },
  irreversible: { label: "Cannot be undone", cls: "text-[var(--bad)] border-[var(--bad)]", title: "An abort can only stop the steps after this one." },
};

const UNDO_STATUS: Record<string, { label: string; cls: string }> = {
  undone: { label: "undone", cls: "text-[var(--ok)]" },
  undoing: { label: "undoing…", cls: "text-[var(--warn)]" },
  undo_failed: { label: "not undone", cls: "text-[var(--bad)]" },
  cannot_undo: { label: "left as it is", cls: "text-[var(--bad)]" },
};

/** Runs that can still be stopped. A failed run can be aborted while a change it made is still there. */
const ABORTABLE = new Set(["awaiting_approval", "awaiting_review", "awaiting_input", "awaiting_choice", "running", "paused", "abort_failed"]);

type PlanStep = {
  id: number;
  tool: string;
  tier: string;
  job?: string;
  summary?: string;
  status?: string;
  command?: string;
  confidence?: number;
  undo_status?: string;
  undo_summary?: string;
  args?: Record<string, string>;
};

type ReviewItem = { step: number | null; tool: string; confidence: number; reason: string };

function undoText(raw?: string) {
  if (!raw) return "";
  try {
    const undo = JSON.parse(raw) as { tool: string; args?: Record<string, string> };
    const a = undo.args || {};
    switch (undo.tool) {
      case "nginx.site":
        return `remove the ${a.domain} block from ${a.conf_path} and reload nginx`;
      case "vm.cron":
        return `remove the cron job ${a.name} and its script`;
      case "vm.write_file":
        return `restore ${a.path} from its backup (a new file is moved aside)`;
      case "vm.certbot":
        return `delete the certificate for ${a.domain}`;
      case "aws.route53_record":
        return `put ${a.name} ${a.type} back as it was (delete it if it was new)`;
      case "jenkins.delete_job":
        return `delete the new job ${a.name}`;
      case "jenkins.stop_build":
        return `stop the running build of ${a.job}`;
      case "az.cleanup":
        return `wait for Azure to finish, then delete ${a.of} ${a.name}${a.kind === "vm" ? " with its disks, network card, IP and security group" : ""}`;
      case "az.call":
        return a.command || "az";
      case "aws.call":
        return `aws ${a.service} ${a.operation} ${a.params || ""}`.trim();
      case "vm.ssh":
        return `on ${a.machine}: ${a.command}`;
      case "vm.containers":
        return `${a.action} ${a.targets || a.service || a.container || ""}`;
      default:
        return undo.tool;
    }
  } catch {
    return "";
  }
}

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
    requested_by?: string;
    review?: { items: ReviewItem[]; threshold: number; confidence: number } | null;
    peer_review?: { status?: string; verdict?: string; confidence?: number; summary?: string; replanned?: boolean };
    abort?: { state: string; detail: string; by_name: string } | null;
    plan?: { hash: string; max_tier: string; typed_target?: string; steps: PlanStep[] };
    rollback?: { steps: PlanStep[]; summary: string; unavailable?: string } | null;
    rollback_ok?: boolean;
    /** What approving this release covers: the monitoring, and the rollback of a service that crashes. */
    release_notice?: string;
  };
  onApproved?: () => void;
  paused?: boolean;
}) {
  const [typed, setTyped] = useState("");
  const [change, setChange] = useState("");
  const [busy, setBusy] = useState("");
  const [confirmAbort, setConfirmAbort] = useState(false);
  // Off by default: a rollback runs on its own only when the approving admin ticks this for the steps shown.
  const [autoRollback, setAutoRollback] = useState(false);
  const { me } = useMe();
  const plan = run.plan;
  // Approve is an admin action. The person who asked can still reject their own request.
  const canApprove = run.gate !== "admin" || me?.user.role !== "member";
  if (!plan) return null;
  // A stop that queued nothing is not an approval. Do not ask the admin to confirm it.
  const onlyHold = plan.steps.length > 0 && plan.steps.every((step) => step.tool === "plan.hold");
  const waiting = run.state === "awaiting_approval" && !onlyHold;
  const reviewing = run.state === "awaiting_review";
  const confirmed = run.state === "succeeded";
  const aborting = run.state === "aborting";
  const changes = plan.steps.filter((step) => step.tier !== "T0");
  const irreversible = changes.filter((step) => step.args?._rev === "irreversible");
  const changedSomething = plan.steps.some((step) => step.tier !== "T0" && step.status === "succeeded" && step.undo_status !== "undone");
  const canAbort = !onlyHold && (ABORTABLE.has(run.state) || (run.state === "failed" && changedSomething));

  async function post(path: string, body: Record<string, unknown>, done: string) {
    setBusy(path);
    try {
      const res = await fetch(`/api/v1/runs/${run.run_id}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) {
        const answer = await res.json().catch(() => ({}));
        toast.error(answer.detail || "Refused");
        return false;
      }
      toast.success(done);
      onApproved?.();
      return true;
    } finally {
      setBusy("");
    }
  }

  async function decide(kind: "approve" | "cancel") {
    await post(
      kind === "approve" ? "approve" : "cancel",
      { plan_hash: plan!.hash, typed_name: typed || undefined, auto_rollback: kind === "approve" && autoRollback },
      kind === "approve" ? "Approved." : "Cancelled.",
    );
  }

  return (
    <div className="border-y border-[var(--ink)] py-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <p className="display text-lg capitalize">The plan: {workflowTitle(run.workflow, plan.steps)}</p>
          <p className="text-xs text-[var(--quiet)]">
            {plan.steps.length} step{plan.steps.length === 1 ? "" : "s"}
            {changes.length ? ` · ${changes.length} change${changes.length === 1 ? "" : "s"}, each shown with how an abort undoes it` : ""}
          </p>
        </div>
        <span className={`figure text-xl ${TIER[plan.max_tier]}`}>{plan.max_tier}</span>
      </div>

      {reviewing && run.review && (
        <div className="mb-3 border-l-2 border-[var(--warn)] bg-[color-mix(in_srgb,var(--warn)_8%,transparent)] px-3 py-2 text-sm">
          <p className="flex items-center gap-1.5 font-medium">
            <ShieldAlert className="h-4 w-4 text-[var(--warn)]" /> Review this plan first: I am {run.review.confidence}% sure, below the {run.review.threshold}% needed for approval.
          </p>
          <ul className="mt-1.5 list-disc pl-5 text-xs">
            {run.review.items.map((item, index) => (
              <li key={index}>
                {item.step ? `Step ${item.step} (${stepLabel(item.tool)})` : "The plan"}: {item.reason} <span className="text-[var(--quiet)]">({item.confidence}%)</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {run.peer_review?.status && (
        <p className={`mb-3 flex items-start gap-1.5 border-l-2 px-3 py-1.5 text-xs ${run.peer_review.verdict === "approve" ? "border-[var(--ok)]" : "border-[var(--warn)]"}`}>
          <UserCheck className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${run.peer_review.verdict === "approve" ? "text-[var(--ok)]" : "text-[var(--warn)]"}`} />
          <span>
            <span className="font-medium">
              {run.peer_review.verdict === "approve" ? "The review agent agrees" : run.peer_review.status === "reviewed" ? "The review agent objects" : "Not checked by the review agent"}
              {run.peer_review.status === "reviewed" ? ` (${run.peer_review.confidence}% sure)` : ""}
            </span>
            {run.peer_review.replanned ? ", after the plan was changed once" : ""}. {run.peer_review.summary}
          </span>
        </p>
      )}

      {(waiting || reviewing) && irreversible.length > 0 && (
        <p className="mb-3 border-l-2 border-[var(--bad)] px-3 py-1.5 text-xs text-[var(--bad)]">
          {irreversible.length === 1 ? "One step cannot be undone" : `${irreversible.length} steps cannot be undone`}: {irreversible.map((step) => `step ${step.id}`).join(", ")}. If you abort after
          {irreversible.length === 1 ? " it" : " them"}, only the steps after are stopped.
        </p>
      )}

      <ol className="divide-y divide-[var(--rule)]">
        {plan.steps.map((step, index) => {
          const rev = step.tier !== "T0" ? REV[step.args?._rev || ""] : undefined;
          const undo = step.tier !== "T0" ? undoText(step.args?._undo) : "";
          const unsure = typeof step.confidence === "number" && run.review && step.confidence < run.review.threshold;
          const diff = step.tool === "vm.edit_file" ? step.args?.diff || "" : "";
          const over = ["succeeded", "failed", "skipped"].includes(step.status || "");
          const exact = diff ? "" : step.tier !== "T0" ? step.command || step.args?.command : step.args?.command;
          return (
            <li key={step.id} className="relative flex items-start gap-3 py-2.5 text-sm">
              <span
                className={`figure flex w-7 shrink-0 justify-end pt-0.5 text-lg leading-none ${
                  step.status === "succeeded" ? "text-[var(--ok)]" : step.status === "failed" ? "text-[var(--bad)]" : "text-[var(--quiet)]"
                }`}
              >
                {step.status === "succeeded" ? <Check className="h-4 w-4" /> : step.status === "running" ? <Loader2 className="h-4 w-4 animate-spin" /> : index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{stepTitle(step)}</span>
                  <span className={`text-[10.5px] font-semibold tracking-[0.12em] ${TIER[step.tier]}`}>{step.tier}</span>
                  {rev && (
                    <span title={rev.title} className={`border px-1.5 text-[10px] font-medium leading-4 ${rev.cls}`}>
                      {rev.label}
                    </span>
                  )}
                  {unsure && <span className="border border-[var(--warn)] px-1.5 text-[10px] leading-4 text-[var(--warn)]">{step.confidence}% sure</span>}
                  {step.undo_status && UNDO_STATUS[step.undo_status] && (
                    <span className={`text-[10.5px] font-semibold ${UNDO_STATUS[step.undo_status].cls}`}>
                      <RotateCcw className="mr-0.5 inline h-3 w-3" />
                      {UNDO_STATUS[step.undo_status].label}
                    </span>
                  )}
                </div>
                {step.job && <div className="mt-1 inline-block font-mono text-xs text-[var(--quiet)]">{step.job}</div>}
                {exact && exact.length < 160 && !exact.includes("\n") && <div className="mt-1 bg-[#1c1a16] px-2 py-1 font-mono text-xs text-[#e9e1cc]">$ {exact}</div>}
                {exact && (exact.length >= 160 || exact.includes("\n")) && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs text-[var(--quiet)]">Exactly what runs</summary>
                    <CodeBlock text={exact} lang="bash" title="Command" />
                  </details>
                )}
                {/* Open until the change is made: it is what the approval is for. The report shows it again afterwards. */}
                {diff && (
                  <details key={over ? "over" : "ahead"} className="mt-1" open={!over}>
                    <summary className="cursor-pointer text-xs text-[var(--quiet)]">
                      {over ? "Show the change" : "Exactly what changes"}: {changeCount(diff)}
                    </summary>
                    <DiffBlock text={diff} file={step.args?.path || ""} />
                  </details>
                )}
                {step.args?._expect && (
                  <div className="mt-1 text-xs text-[var(--quiet)]">
                    Expected: {step.args._expect}
                  </div>
                )}
                {undo && <div className="mt-0.5 text-xs text-[var(--quiet)]">If aborted: {undo}</div>}
                {step.args?._unsure && unsure && <div className="mt-0.5 text-xs text-[var(--warn)]">Unsure: {step.args._unsure}</div>}
                {step.summary && step.summary.length < 220 && !/untagged:|Deleted Images|Total reclaimed/i.test(step.summary) && (
                  <div
                    className={`text-xs ${
                      step.status === "failed" ? "text-[var(--bad)]" : step.status === "skipped" ? "text-[var(--quiet)]" : "text-[var(--ok)]"
                    }`}
                  >
                    {step.args?._expect && step.status === "succeeded" ? "Actual: " : ""}
                    {step.summary}
                  </div>
                )}
                {step.undo_summary && step.undo_status !== "undoing" && (
                  <div className={`text-xs ${step.undo_status === "undone" ? "text-[var(--ok)]" : "text-[var(--bad)]"}`}>
                    {step.undo_summary.split("\n").filter(Boolean).slice(-1)[0]}
                  </div>
                )}
              </div>
              {step.status && <span className="smallcaps ml-auto !text-[9.5px]">{step.status}</span>}
            </li>
          );
        })}
      </ol>

      {plan.max_tier === "T2" && waiting && (
        <div className="mt-3">
          <p className="mb-1 text-xs text-[var(--quiet)]">Type the target name to confirm this deletion: {plan.typed_target}</p>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={plan.typed_target} />
        </div>
      )}

      {reviewing && (
        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input value={change} onChange={(e) => setChange(e.target.value)} placeholder="What should change? e.g. use /swap.img, size 4G" className="min-w-[16rem] flex-1" />
            <Button variant="ghost" disabled={!change.trim() || !!busy} onClick={() => post("review", { action: "change", note: change }, "Sent. I will plan it again with your change.")}>
              Change it
            </Button>
          </div>
          <div className="flex justify-end">
            <Button
              disabled={!!busy}
              className="rounded-[3px] bg-[var(--ink)] px-5 text-[var(--paper)] hover:bg-[color-mix(in_srgb,var(--ink)_86%,var(--signal))]"
              onClick={() => post("review", { action: "confirm", note: change }, "Reviewed. It goes to an admin for approval.")}
            >
              The plan is right: send it for approval
            </Button>
          </div>
        </div>
      )}

      {run.release_notice && <p className="mt-3 border-l-2 border-[var(--signal)] px-3 py-2 text-xs font-medium">{run.release_notice}</p>}

      {run.rollback && (run.rollback.summary || run.rollback.unavailable) && (
        <div className="mt-3 border-l-2 border-[var(--quiet)] px-3 py-2 text-xs">
          <p className="font-medium">{run.release_notice ? "Then, in the background, " : "After the deploy, "}the agent watches errors and health for 10 minutes and checks the running image digest.</p>
          {run.rollback.summary ? (
            <>
              <p className="mt-1">{run.rollback.summary}</p>
              <ul className="mt-1 list-disc pl-5 font-mono text-[11px] text-[var(--quiet)]">
                {run.rollback.steps.map((step) => (
                  <li key={step.id}>
                    {stepLabel(step.tool)} {step.job} TAG={step.args?.TAG}
                  </li>
                ))}
              </ul>
              {waiting && canApprove && (
                <label className="mt-2 flex items-center gap-2">
                  <input type="checkbox" checked={autoRollback} onChange={(e) => setAutoRollback(e.target.checked)} />
                  Roll back on my approval, without asking again, if errors rise after the deploy
                </label>
              )}
              {!waiting && <p className="mt-1 text-[var(--quiet)]">{run.rollback_ok ? "Rollback pre-approved: it runs on its own if errors rise." : "A rollback, if needed, waits for an admin's approval."}</p>}
            </>
          ) : (
            <p className="mt-1 text-[var(--quiet)]">{run.rollback.unavailable}</p>
          )}
        </div>
      )}

      {waiting && paused && <p className="mt-3 text-xs text-[var(--warn)]">Writes are paused by the kill switch: an approved change waits until they are turned back on.</p>}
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

      {(aborting || run.abort) && (
        <p
          className={`mt-3 flex items-center gap-1.5 text-sm ${
            run.abort?.state === "aborted" ? "text-[var(--ok)]" : run.abort?.state === "failed" ? "text-[var(--bad)]" : "text-[var(--warn)]"
          }`}
        >
          {aborting && <Loader2 className="h-4 w-4 animate-spin" />}
          {run.abort?.detail || "Aborting…"}
          {run.abort?.by_name ? <span className="text-xs text-[var(--quiet)]"> · aborted by {run.abort.by_name}</span> : null}
        </p>
      )}

      {canAbort && (
        <div className="mt-3 flex items-center justify-end gap-2">
          {confirmAbort ? (
            <>
              <span className="text-xs text-[var(--quiet)]">
                {run.state === "running" ? "Stop now and undo what already ran?" : run.state === "abort_failed" ? "Try the clean-up again?" : "Abort this operation?"}
              </span>
              <Button variant="ghost" onClick={() => setConfirmAbort(false)}>
                Keep going
              </Button>
              <Button
                disabled={!!busy}
                className="rounded-[3px] bg-[var(--bad)] px-4 text-white hover:opacity-90"
                onClick={async () => {
                  if (await post("abort", {}, "Aborting. Anything that already changed is being undone.")) setConfirmAbort(false);
                }}
              >
                <OctagonX className="mr-1 h-4 w-4" /> {run.state === "abort_failed" ? "Retry clean-up" : "Abort"}
              </Button>
            </>
          ) : (
            <Button variant="ghost" className="text-[var(--bad)] hover:bg-transparent hover:underline" onClick={() => setConfirmAbort(true)}>
              <OctagonX className="mr-1 h-4 w-4" /> {run.state === "abort_failed" ? "Retry clean-up" : "Abort"}
            </Button>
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
