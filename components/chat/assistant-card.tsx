"use client";

import { PlanCard } from "@/components/cards/plan-card";
import { ChoiceCard } from "@/components/chat/choice-card";
import { AskCard, sendMoreContext } from "@/components/chat/ask-card";
import { AnswerFeedback } from "@/components/chat/answer-feedback";
import { isMachineDump, parseApiFinding, settledText, stripRichMarker } from "@/lib/report-text";
import { Markdown } from "@/components/chat/markdown";
import { CodeBlock } from "@/components/chat/code-block";
import { consumerUseChip, stepTitle, workflowTitle } from "@/lib/labels";
import { sendTurn } from "@/lib/turn-client";

type Run = {
  run_id: string;
  workflow: string;
  state: string;
  gate?: string;
  report?: string;
  services?: string[];
  plan?: {
    hash: string;
    max_tier: string;
    typed_target?: string;
    steps: { id: number; tool: string; tier: string; job?: string; status?: string; summary?: string; args?: Record<string, string> }[];
  };
  choice?: { choice_id: string; kind: string; question: string; reason: string; multi?: boolean; options: { id: string; name: string; score: number; why: string; checked?: boolean }[] };
  confidence?: string[];
  /** Nothing matched or the ask was too vague: the question put back to the person. */
  ask?: { question: string; suggestions?: string[] } | null;
  /** "Explain X and then deploy Y": the order, offered as its own plan. */
  next_order?: string;
  failure?: { step_id: number; tool: string; system: string; target: string; error_class: string; message: string };
  /** The backend decision behind this answer; only those answers can be rated. */
  decision_id?: string;
  /** A monitored release: its report already explains what failed. */
  release?: { phase: string };
  feedback?: Record<string, { rating: "up" | "down"; note: string; at: string }>;
};

export function AssistantCard({
  content,
  payload,
  run,
  chatId,
  onApproved,
  latest = true,
}: {
  latest?: boolean;
  content: string;
  payload: Record<string, unknown> | null;
  run: Run | null;
  chatId?: string;
  onApproved: () => void;
}) {
  const steps = run?.plan?.steps || [];
  const consumerMachine = steps.find((step) => step.args?.machine)?.args?.machine || "";
  const usesContainer = steps.some((step) => step.tool === "vm.inspect" || step.tool === "vm.clone");
  const workflowName = String(payload?.workflow || run?.workflow || "");
  // Older plans stored one chip for every consumer. Show the container only when this plan reads it.
  const consumerLine = workflowName === "consumer_create" && (consumerMachine || steps.length) ? consumerUseChip(consumerMachine, usesContainer) : "";
  const liveState = String(run?.state || "");
  const chips = ((payload?.chips as string[]) || [])
    .map((chip) => (chip.startsWith("State:") && liveState ? `State: ${liveState}` : chip))
    .filter((chip) => !chip.startsWith("Model:"))
    .flatMap((chip) => {
      if (!consumerLine) return [chip];
      if (chip.startsWith("Uses the VM key") || chip.startsWith("Using ")) return [consumerLine];
      return [chip];
    })
    .filter((chip, index, list) => chip && list.indexOf(chip) === index);
  const workflow = String(payload?.workflow || run?.workflow || "");
  const service = String(payload?.service || run?.services?.[0] || "");
  const shellWrite = steps.some((step) => step.tool === "vm.ssh" && step.tier === "T1");
  // Lines from the run, else from the message. Blank or malformed entries are dropped, never shown as empty bullets.
  const rawConfidence: unknown[] = Array.isArray(run?.confidence) && run.confidence.length
    ? run.confidence
    : Array.isArray(payload?.confidence) ? (payload.confidence as unknown[]) : [];
  const confidence = rawConfidence
    .map((line) => {
      if (typeof line === "string") return line.trim();
      if (line && typeof line === "object") {
        const item = line as { kind?: string; chosen?: { name?: string }; confidence?: number; rule?: string };
        return item.kind ? `${item.kind.replaceAll("_", " ")}: ${item.chosen?.name || "none"} (confidence ${item.confidence ?? "?"}${item.rule ? `, ${item.rule.replaceAll("_", " ")}` : ""})` : "";
      }
      return "";
    })
    .filter(Boolean);
  const conversational = (workflow === "reply" || workflow === "ssh" || !steps.length) && !shellWrite;
  const state = String(run?.state || payload?.state || "");
  const onlyHold = steps.length > 0 && steps.every((step) => step.tool === "plan.hold");
  const finding = parseApiFinding(content);
  // Release plan is only a deploy. A health check is an investigation. Every other plan is an execution.
  const planTitle = /^(staging|patch_release|full_production_release|individual_prod_deploy|single_service_release|production_deploy|full_release)$/.test(workflow)
    ? "Release plan"
    : /investig|troubleshoot/.test(workflow)
      ? "Investigation plan"
      : "Execution plan";
  const followUps = [
    { title: "Shorten the plan", prompt: `Shorten the ${workflow.replaceAll("_", " ")} plan for ${service}` },
    { title: "Make the tone more senior", prompt: `Explain the ${workflow.replaceAll("_", " ")} plan for ${service} for a senior operator` },
    { title: "Show investigation report", prompt: `Give me the investigation report for ${service}` },
  ];

  const failedStep = run?.failure ? steps.find((step) => step.id === run.failure?.step_id) : undefined;

  async function continueChat(prompt: string) {
    await sendTurn("chats", { content: prompt, chat_id: chatId }, { chatId, text: prompt });
    onApproved();
  }

  return (
    <article className="border-t border-[var(--ink)] pt-4">
      {!conversational && (
      <p className="mb-1 text-xs font-medium text-[var(--signal)]">
        {planTitle}
      </p>
      )}
      {isMachineDump(content) || finding ? (
        <p className={`${conversational ? "" : "mb-3"} text-[15px] leading-7 whitespace-pre-wrap text-[var(--ink)]`}>
          {finding
            ? `The most repeated API is ${finding.top.method} ${finding.top.path}. The report below lists it with the others.`
            : "I checked this request. The investigation report below explains each step in plain language."}
        </p>
      ) : (
        // Every written answer goes through one markdown renderer: tables, steps, callouts and code read as a document.
        <Markdown text={settledText(stripRichMarker(content), state)} className={conversational ? "" : "mb-3"} />
      )}
      {!conversational && (
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold capitalize">{workflowTitle(workflow, steps)}</h2>
          <p className="text-xs text-[var(--quiet)]">SproutsAI</p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 text-[10.5px] font-semibold tracking-[0.12em] uppercase ${
            state === "succeeded"
              ? "text-[var(--ok)]"
              : state === "failed" || state === "cancelled" || state === "abort_failed"
                ? "text-[var(--bad)]"
                : state === "awaiting_approval" || state === "running" || state === "awaiting_input" || state === "awaiting_review" || state === "aborting" || state === "aborted"
                  ? "text-[var(--warn)]"
                  : "bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] text-[var(--quiet)]"
          }`}
        >
          {onlyHold
            ? "Nothing queued"
            : ({
                awaiting_approval: "Awaiting confirmation",
                awaiting_input: "Waiting for you",
                awaiting_review: "Review needed",
                succeeded: "Done",
                failed: "Incomplete",
                cancelled: "Cancelled",
                aborting: "Aborting",
                aborted: "Aborted",
                abort_failed: "Abort incomplete",
              } as Record<string, string>)[state] || state}
        </span>
      </div>
      )}
      {chips.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {chips.map((c) => (
            <span key={c} className="border-b border-[var(--rule)] text-xs text-[var(--quiet)]">
              {c}
            </span>
          ))}
        </div>
      )}
      {run?.state === "awaiting_choice" && run.choice && chatId && <ChoiceCard chatId={chatId} choice={run.choice} onAnswered={onApproved} />}
      {run?.ask?.question && chatId ? <AskCard chatId={chatId} ask={run.ask} open={latest} onAnswered={onApproved} /> : null}
      {run?.next_order && chatId && latest ? (
        <div className="mt-3 border-l-2 border-[var(--signal)] py-1 pl-3 text-sm">
          <p className="text-xs text-[var(--quiet)]">You also asked for this. It is not started yet: it becomes its own plan when you click it.</p>
          <button type="button" className="ink-link mt-1 text-[13px] font-medium text-[var(--ink)]" onClick={() => void sendMoreContext(chatId, run.next_order || "").then(onApproved)}>
            {run.next_order}
          </button>
        </div>
      ) : null}
      {!conversational && run?.plan && <PlanCard run={run} onApproved={onApproved} />}
      {run?.failure && run.state === "failed" && run.release?.phase !== "done" && (
        <div className="mt-3 border-l-2 border-[var(--bad)] py-1 pl-3 text-xs text-[var(--bad)]">
          <p className="font-semibold">
            Failed at step {run.failure.step_id}: {failedStep ? stepTitle(failedStep) : `${run.failure.tool}${run.failure.target ? ` on ${run.failure.target}` : ""}`}
          </p>
          <p className="mt-1">
            {run.failure.system} · {run.failure.error_class.replaceAll("_", " ")}
          </p>
          {run.failure.message.trim().includes("\n") ? <CodeBlock text={run.failure.message.trim()} title="Error" /> : <p className="mt-1">{run.failure.message}</p>}
          <p className="mt-2 text-[var(--quiet)]">Ask me to fix it in this chat and I will start from this failure.</p>
        </div>
      )}
      {!conversational && confidence.length > 0 && (
        <details className="mt-3 text-xs text-[var(--quiet)]" open>
          <summary className="cursor-pointer">How the targets were chosen</summary>
          <ul className="mt-1 list-disc pl-5">
            {confidence.map((line, index) => (
              <li key={`${index}-${line}`}>{line}</li>
            ))}
          </ul>
        </details>
      )}
      {run?.decision_id && run.run_id && state !== "running" && state !== "awaiting_choice" && !run.ask?.question ? (
        <AnswerFeedback runId={run.run_id} feedback={run.feedback} />
      ) : null}
      {!conversational && state !== "running" && <p className="mt-4 mb-2 text-[11px] tracking-wide text-[var(--quiet)]">TRY A PROMPT</p>}
      {!conversational && state !== "running" && <div className="flex flex-wrap gap-2">
        {followUps.map((p) => (
          <button
            key={p.title}
            type="button"
            className="ink-link text-[13px] font-medium text-[var(--ink)]"
            onClick={() => void continueChat(p.prompt)}
          >
            {p.title}
          </button>
        ))}
      </div>}
    </article>
  );
}
