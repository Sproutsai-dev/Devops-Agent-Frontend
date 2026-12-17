"use client";

import { PlanCard } from "@/components/cards/plan-card";
import { ChoiceCard } from "@/components/chat/choice-card";
import { isMachineDump, parseApiFinding, stripReportMarkup } from "@/lib/report-text";
import { consumerUseChip } from "@/lib/labels";
import { api } from "@/lib/core";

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
  choice?: { choice_id: string; kind: string; question: string; reason: string; options: { id: string; name: string; score: number; why: string }[] };
  confidence?: string[];
  failure?: { step_id: number; tool: string; system: string; target: string; error_class: string; message: string };
};

export function AssistantCard({
  content,
  payload,
  run,
  chatId,
  onApproved,
}: {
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

  async function continueChat(prompt: string) {
    await api("chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: prompt, chat_id: chatId }),
    });
    onApproved();
  }

  return (
    <article className="rounded-2xl border border-[#E8ECF4] bg-white p-5 shadow-[0_8px_30px_rgba(31,99,255,0.06)]">
      {!conversational && (
      <p className="mb-1 text-xs font-medium text-[#6D5EF6]">
        {planTitle}
      </p>
      )}
      <p className="mb-3 text-sm whitespace-pre-wrap text-[#1F2937]">
        {isMachineDump(content)
          ? "I checked this request. The investigation report below explains each step in plain language."
          : finding
            ? `The most repeated API is ${finding.top.method} ${finding.top.path}. The report below lists it with the others.`
            : stripReportMarkup(content)}
      </p>
      {!conversational && (
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold capitalize">{workflow.replaceAll("_", " ")}</h2>
          <p className="text-xs text-[#6B7280]">SproutsAI</p>
        </div>
        <span className="text-xs text-[#9CA3AF]">
          {onlyHold ? "Nothing queued" : state === "awaiting_approval" ? "Awaiting confirmation" : state === "succeeded" ? "Done" : state === "failed" ? "Incomplete" : state === "cancelled" ? "Cancelled" : state}
        </span>
      </div>
      )}
      {chips.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {chips.map((c) => (
            <span key={c} className="rounded-full bg-[#ECFDF3] px-2 py-0.5 text-xs text-[#15803D]">
              {c}
            </span>
          ))}
        </div>
      )}
      {run?.state === "awaiting_choice" && run.choice && chatId && <ChoiceCard chatId={chatId} choice={run.choice} onAnswered={onApproved} />}
      {!conversational && run?.plan && <PlanCard run={run} onApproved={onApproved} />}
      {run?.failure && run.state === "failed" && (
        <div className="mt-3 rounded-xl border border-[#FBD5D5] bg-[#FFF5F5] p-3 text-xs text-[#7F1D1D]">
          <p className="font-semibold">
            Failed at step {run.failure.step_id}: {run.failure.tool}
            {run.failure.target ? ` on ${run.failure.target}` : ""}
          </p>
          <p className="mt-1">
            {run.failure.system} · {run.failure.error_class.replaceAll("_", " ")}
          </p>
          <p className="mt-1 whitespace-pre-wrap">{run.failure.message}</p>
          <p className="mt-2 text-[#6B7280]">Ask me to fix it in this chat and I will start from this failure.</p>
        </div>
      )}
      {!conversational && confidence.length > 0 && (
        <details className="mt-3 text-xs text-[#6B7280]" open>
          <summary className="cursor-pointer">How the targets were chosen</summary>
          <ul className="mt-1 list-disc pl-5">
            {confidence.map((line, index) => (
              <li key={`${index}-${line}`}>{line}</li>
            ))}
          </ul>
        </details>
      )}
      {!conversational && state !== "running" && <p className="mt-4 mb-2 text-[11px] tracking-wide text-[#9CA3AF]">TRY A PROMPT</p>}
      {!conversational && state !== "running" && <div className="flex flex-wrap gap-2">
        {followUps.map((p) => (
          <button
            key={p.title}
            type="button"
            className="rounded-full border border-[#D6DEF0] px-3 py-1 text-xs text-[#6D5EF6] hover:bg-[#F3F0FF]"
            onClick={() => void continueChat(p.prompt)}
          >
            {p.title}
          </button>
        ))}
      </div>}
    </article>
  );
}
