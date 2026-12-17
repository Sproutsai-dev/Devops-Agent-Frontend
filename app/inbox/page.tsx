"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PlanCard } from "@/components/cards/plan-card";
import { api } from "@/lib/core";

type Related = { workflow?: string; service?: string; requester?: string; jobs?: string[]; prompt?: string };
type Item = { id: string; title: string; body: string; run_id?: string; related?: Related };
type History = { id: string; kind: string; title: string; detail: string; href?: string };
type Run = {
  run_id: string;
  state: string;
  workflow: string;
  gate?: string;
  plan?: { hash: string; max_tier: string; typed_target?: string; steps: { id: number; tool: string; tier: string; job?: string; summary?: string; status?: string }[] };
};

export default function InboxPage() {
  const [approvals, setApprovals] = useState<Item[]>([]);
  const [history, setHistory] = useState<History[]>([]);
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [chats, setChats] = useState<Record<string, string>>({});

  async function load() {
    const res = await api("notifications");
    const data = await res.json().catch(() => ({ approvals: [], history: [] }));
    const nextApprovals: Item[] = data.approvals || [];
    setApprovals(nextApprovals);
    setHistory(data.history || []);
    const nextRuns: Record<string, Run> = {};
    const nextChats: Record<string, string> = {};
    for (const item of nextApprovals) {
      if (!item.run_id) continue;
      const packed = await api(`runs/${item.run_id}`).then((r) => (r.ok ? r.json() : null));
      if (packed?.run) nextRuns[item.run_id] = packed.run;
      const chat = await api(`chats?run_id=${item.run_id}`).then((r) => (r.ok ? r.json() : null));
      if (chat?.chat?.id) nextChats[item.run_id] = chat.chat.id;
    }
    setRuns(nextRuns);
    setChats(nextChats);
  }

  useEffect(() => {
    // Loaded after the first paint; the state updates come from the response, not from the effect body.
    queueMicrotask(() => void load());
  }, []);

  return (
    <div className="flex-1 overflow-auto px-6 py-6">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Approvals</h1>
      <p className="mb-4 max-w-2xl text-sm text-[#6B7280]">
        One queue for plans that change something: an investigation that wants to write, a deployment, or a consumer created from Jenkins. Reads do not wait here.
      </p>

      <h2 className="mb-2 text-xs font-semibold tracking-wide text-[#9CA3AF]">NEEDS APPROVAL ({approvals.length})</h2>
      {approvals.length === 0 && (
        <div className="mb-6 max-w-2xl rounded-2xl border border-dashed border-[#E6E8EF] bg-white p-5">
          <p className="text-sm font-medium">Nothing is waiting for an admin.</p>
          <p className="mt-1 text-sm text-[#6B7280]">
            When a plan includes a create or update, it stops here until you approve it. Source alerts stay in the bell, not in this list.
          </p>
        </div>
      )}
      {approvals.map((item) => (
        <article key={item.id} className="mb-3 max-w-2xl rounded-2xl border border-[#E3E7EE] bg-white p-4">
          <div className="text-sm font-medium">{item.title}</div>
          {item.related && (
            <dl className="mt-2 space-y-0.5 text-xs text-[#6B7280]">
              <div>What: {(item.related.workflow || "").replaceAll("_", " ")}</div>
              <div>Service: {item.related.service}</div>
              <div>Requested by: {item.related.requester}</div>
              {item.related.jobs?.length ? <div>Jobs: {item.related.jobs.join(", ")}</div> : null}
            </dl>
          )}
          {item.run_id && runs[item.run_id] && (
            <div className="mt-3">
              <PlanCard run={runs[item.run_id]} onApproved={() => void load()} />
            </div>
          )}
          {item.run_id && chats[item.run_id] && (
            <Link href={`/chats/${chats[item.run_id]}`} className="mt-2 inline-block text-sm text-[#6D5EF6]">
              Open chat
            </Link>
          )}
        </article>
      ))}

      <h2 className="mt-6 mb-2 text-xs font-semibold tracking-wide text-[#9CA3AF]">ACTIVITY</h2>
      <p className="mb-3 text-xs text-[#6B7280]">Runs, source changes, and key updates. Notifications are not listed here.</p>
      {history.length === 0 && <p className="text-sm text-[#6B7280]">No history yet.</p>}
      <div className="max-w-2xl space-y-2">
        {history.map((event) => (
          <div key={event.id} className="rounded-xl border border-[#E6E8EF] bg-white px-4 py-3">
            <div className="text-sm font-medium">{event.title}</div>
            <p className="mt-1 line-clamp-2 text-xs text-[#6B7280]">{event.detail}</p>
            {event.href && (
              <Link href={event.href} className="mt-2 inline-block text-xs text-[#6D5EF6]">
                Open
              </Link>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
