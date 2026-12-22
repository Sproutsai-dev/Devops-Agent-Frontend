"use client";

import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/core";
import { sendTurn } from "@/lib/turn-client";
import { MoreContextBox } from "@/components/chat/ask-card";

export type ChoiceCardChoice = {
  choice_id: string;
  kind: string;
  question: string;
  reason: string;
  options: { id: string; name: string; score: number; why: string }[];
};

const KIND: Record<string, string> = {
  intent: "What to do",
  service: "Service",
  jenkins_job: "Jenkins job",
  tag: "Image tag",
  machine: "Server",
  container: "Container",
  datasource: "Grafana datasource",
  resource_group: "Azure resource group",
};

/**
 * The agent was not certain (confidence below 100), so it asks instead of guessing.
 * Each option shows its score and why it matched. Picking one continues the same decision.
 */
export function ChoiceCard({ chatId, choice, onAnswered }: { chatId: string; choice: ChoiceCardChoice; onAnswered: () => void }) {
  const [busy, setBusy] = useState("");
  const [telling, setTelling] = useState(false);

  async function pick(optionId: string) {
    setBusy(optionId);
    const res = await sendTurn(`chats/${encodeURIComponent(chatId)}/choices/${encodeURIComponent(choice.choice_id)}`, { option_id: optionId }, { chatId });
    setBusy("");
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.detail || "That choice could not be saved.");
      return;
    }
    onAnswered();
  }

  async function cancel() {
    // "None of these" closes the options and opens a box: what the person types is read as detail for the same question.
    setBusy("cancel");
    await api(`chats/${encodeURIComponent(chatId)}/choices/${encodeURIComponent(choice.choice_id)}`, { method: "DELETE" });
    setBusy("");
    setTelling(true);
  }

  if (telling)
    return (
      <div className="mt-3 border-y border-[var(--ink)] py-4">
        <p className="text-xs font-medium tracking-wide text-[var(--signal)] uppercase">Tell me more</p>
        <p className="mt-1 text-sm font-semibold text-[var(--ink)]">None of those fit. What do you mean? Name the {KIND[choice.kind]?.toLowerCase() || "target"} or add any detail you have.</p>
        <MoreContextBox chatId={chatId} onSent={onAnswered} autoFocus />
      </div>
    );

  if (!choice.options.length) return null;
  return (
    <div className="mt-3 border-y border-[var(--ink)] py-4">
      <p className="text-xs font-medium tracking-wide text-[var(--signal)] uppercase">{KIND[choice.kind] || choice.kind}</p>
      <p className="mt-1 text-sm font-semibold text-[var(--ink)]">{choice.question}</p>
      {choice.reason && <p className="mt-1 text-xs text-[var(--quiet)]">{choice.reason}</p>}
      <div className="mt-3 space-y-2">
        {choice.options.map((option) => (
          <button
            key={option.id}
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void pick(option.id)}
            className="flex w-full items-start justify-between gap-3 border-b border-[var(--rule)] py-2.5 text-left hover:text-[var(--signal)] disabled:opacity-60"
          >
            <span>
              <span className="block text-sm font-medium text-[var(--ink)]">{option.name}</span>
              {option.why && <span className="block text-xs text-[var(--quiet)]">{option.why}</span>}
            </span>
            <span className="shrink-0 rounded-full bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] px-2 py-0.5 text-[11px] text-[var(--signal)]">
              {busy === option.id ? "…" : `score ${option.score}`}
            </span>
          </button>
        ))}
      </div>
      <button type="button" disabled={Boolean(busy)} onClick={() => void cancel()} className="mt-3 text-xs text-[var(--quiet)] hover:underline">
        None of these, tell me more
      </button>
    </div>
  );
}
