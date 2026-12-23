"use client";

import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/core";
import { sendTurn } from "@/lib/turn-client";
import { MoreContextBox } from "@/components/chat/ask-card";
import { Button } from "@/components/ui/button";

export type ChoiceCardChoice = {
  choice_id: string;
  kind: string;
  question: string;
  reason: string;
  /** Several options may be picked and submitted together. */
  multi?: boolean;
  options: { id: string; name: string; score: number; why: string; checked?: boolean }[];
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
 * Each option shows its score and why it matched. Picking one continues the same decision. Where the plan can cover
 * several targets, the options are tick boxes and one button submits all of them.
 */
export function ChoiceCard({ chatId, choice, onAnswered }: { chatId: string; choice: ChoiceCardChoice; onAnswered: () => void }) {
  const [busy, setBusy] = useState("");
  const [telling, setTelling] = useState(false);
  const [ticked, setTicked] = useState(() => choice.options.filter((option) => option.checked).map((option) => option.id));

  async function pick(optionIds: string[]) {
    setBusy(choice.multi ? "submit" : optionIds[0]);
    const res = await sendTurn(`chats/${encodeURIComponent(chatId)}/choices/${encodeURIComponent(choice.choice_id)}`, { option_ids: optionIds }, { chatId });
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
        {choice.multi && <p className="text-xs text-[var(--quiet)]">Select one or more, then submit.</p>}
        {choice.options.map((option) => choice.multi ? (
          <label
            key={option.id}
            className="flex w-full cursor-pointer items-start gap-3 border-b border-[var(--rule)] py-2.5 text-left hover:text-[var(--signal)] has-disabled:opacity-60"
          >
            <input
              type="checkbox"
              className="mt-1 size-4 shrink-0 accent-[var(--ink)]"
              checked={ticked.includes(option.id)}
              disabled={Boolean(busy)}
              onChange={(event) => setTicked((now) => (event.target.checked ? [...now, option.id] : now.filter((id) => id !== option.id)))}
            />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium break-words text-[var(--ink)]">{option.name}</span>
              {option.why && <span className="block text-xs text-[var(--quiet)]">{option.why}</span>}
            </span>
            <span className="shrink-0 rounded-full bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] px-2 py-0.5 text-[11px] text-[var(--signal)]">{`score ${option.score}`}</span>
          </label>
        ) : (
          <button
            key={option.id}
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void pick([option.id])}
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
      {choice.multi && (
        <Button type="button" className="mt-3 mr-4" disabled={Boolean(busy) || !ticked.length} onClick={() => void pick(ticked)}>
          {busy === "submit" ? "Submitting…" : ticked.length > 1 ? `Submit ${ticked.length} selected` : "Submit"}
        </Button>
      )}
      <button type="button" disabled={Boolean(busy)} onClick={() => void cancel()} className="mt-3 text-xs text-[var(--quiet)] hover:underline">
        None of these, tell me more
      </button>
    </div>
  );
}
