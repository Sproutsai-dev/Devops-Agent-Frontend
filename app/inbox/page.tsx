"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PlanCard } from "@/components/cards/plan-card";
import { api } from "@/lib/core";
import {
  EmptyState,
  INK,
  MOTION,
  MUTED,
  PageHeader,
  PageShell,
  Pill,
  Segmented,
  Skeleton,
  StatePill,
  StatRow,
  StatTile,
  relativeTime,
} from "@/components/ui/page-kit";

type Related = { workflow?: string; service?: string; requester?: string; jobs?: string[]; prompt?: string };
type Item = { id: string; title: string; body: string; run_id?: string; related?: Related; ts?: number | string; created_at?: string };
type History = { id: string; kind: string; title: string; detail: string; href?: string; ts?: number | string };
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
  const [tab, setTab] = useState<"approvals" | "activity">("approvals");
  const [loaded, setLoaded] = useState(false);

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
    setLoaded(true);
  }

  useEffect(() => {
    // Loaded after the first paint; the state updates come from the response, not from the effect body.
    queueMicrotask(() => void load());
  }, []);

  const sources = history.filter((event) => event.kind === "source");
  const latestSource = sources[0];
  const offline = (latestSource?.detail || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => ({ name: part.split(":")[0].trim(), status: (part.split(":")[1] || "offline").trim() }));
  // Source changes collapse into one card at the place of the newest one. Every other event keeps its own row.
  const timeline = history.filter((event) => event.kind !== "source" || event.id === latestSource?.id);
  const runEvents = history.filter((event) => event.kind === "run");
  const succeeded = runEvents.filter((event) => /succeeded/.test(event.title)).length;
  const failedRuns = runEvents.filter((event) => /failed|cancel|rejected/.test(event.title)).length;
  const when = (value?: number | string) => (value == null ? "" : relativeTime(typeof value === "number" ? new Date(value).toISOString() : value));

  const [open, setOpen] = useState("");
  const opened = open || approvals[0]?.id || "";

  return (
    <PageShell header={
      <PageHeader
        kicker="Changes waiting"
        title="Approvals"
        subtitle="Plans that change something stop here: an investigation that wants to write, a deployment, a consumer created from Jenkins. Reads never wait."
        actions={
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: "approvals", label: "Needs approval", count: approvals.length },
              { value: "activity", label: "Activity", count: history.length },
            ]}
          />
        }
      >
        <StatRow>
          <StatTile label="Waiting for you" value={approvals.length} tone={approvals.length ? "amber" : "green"} hint={approvals.length ? "plans need a decision" : "the queue is clear"} loading={!loaded} />
          <StatTile label="Runs succeeded" value={succeeded} tone="green" hint="in recent activity" loading={!loaded} />
          <StatTile label="Runs failed" value={failedRuns} tone={failedRuns ? "rose" : "slate"} hint="in recent activity" loading={!loaded} />
          <StatTile label="Sources offline" value={offline.length} tone={offline.length ? "rose" : "green"} hint={offline.length ? "need a URL or token" : "all answering"} href="/settings?tab=integration" loading={!loaded} />
        </StatRow>
      </PageHeader>
    }>
      <div className="grid items-start gap-12 lg:grid-cols-[minmax(0,1fr)_17rem]">
        {tab === "approvals" ? (
          <section className="min-w-0">
            {!loaded ? (
              <div className="space-y-4">
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-5 w-1/2" />
              </div>
            ) : approvals.length === 0 ? (
              <EmptyState
                title="Nothing is waiting for an admin."
                body="When a plan includes a create, update or deploy, it stops here until you approve it. Source alerts stay with the notices."
                action={
                  <button type="button" onClick={() => setTab("activity")} className="ink-link text-sm font-medium">
                    See recent activity →
                  </button>
                }
              />
            ) : null}
            {/* An inbox: one line per request, the open one unfolds beneath its line with the plan. */}
            <ol className="reveal border-t border-[var(--ink)]">
              {approvals.map((item, index) => {
                const run = item.run_id ? runs[item.run_id] : undefined;
                const tier = run?.plan?.max_tier || "";
                const isOpen = opened === item.id;
                const high = tier === "T2" || tier === "T3";
                return (
                  <li key={item.id} style={{ ["--i" as string]: index }} className="border-b border-[var(--rule)]">
                    <button
                      type="button"
                      onClick={() => setOpen(isOpen ? "-" : item.id)}
                      aria-expanded={isOpen}
                      className={`${MOTION} grid w-full grid-cols-[1.25rem_minmax(0,1fr)_auto] items-baseline gap-4 py-4 text-left hover:bg-[color-mix(in_srgb,var(--ink)_3%,transparent)]`}
                    >
                      <span className={`h-2 w-2 translate-y-[-1px] rounded-full ${high ? "bg-[var(--bad)]" : "bg-[var(--warn)]"}`} />
                      <span className="min-w-0">
                        <span className={`display block truncate text-[1.25rem] ${INK} ${isOpen ? "" : "font-[440]"}`}>{item.title}</span>
                        <span className={`mt-0.5 flex flex-wrap gap-x-3 text-[13px] ${MUTED}`}>
                          {item.related?.requester ? <span>from {item.related.requester}</span> : null}
                          {item.related?.workflow ? <span className="capitalize">{item.related.workflow.replaceAll("_", " ")}</span> : null}
                          {item.related?.service ? <span>{item.related.service}</span> : null}
                          {item.run_id ? <span className="font-mono text-[12px]">{item.run_id}</span> : null}
                        </span>
                      </span>
                      <span className="flex items-baseline gap-4 text-[13px]">
                        {tier ? <Pill tone={high ? "bad" : tier === "T1" ? "warn" : "muted"}>Risk {tier}</Pill> : null}
                        <span className={`figure w-16 text-right ${MUTED}`}>{when(item.ts || item.created_at)}</span>
                      </span>
                    </button>
                    {isOpen ? (
                      <div className="pb-6 pl-9">
                        {item.related?.jobs?.length ? (
                          <p className={`mb-3 text-[13px] ${MUTED}`}>
                            Jobs: <span className="font-mono text-[12.5px] text-[var(--ink)]">{item.related.jobs.join(", ")}</span>
                          </p>
                        ) : null}
                        {item.related?.prompt ? <blockquote className="display mb-4 border-l-2 border-[var(--ink)] pl-4 text-[1.05rem] italic">“{item.related.prompt}”</blockquote> : null}
                        {run ? <PlanCard run={run} onApproved={() => void load()} /> : <p className={`text-sm ${MUTED}`}>{item.body}</p>}
                        {item.run_id && chats[item.run_id] ? (
                          <Link href={`/chats/${chats[item.run_id]}`} className="ink-link mt-4 inline-block text-sm font-medium">
                            Open the conversation →
                          </Link>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </section>
        ) : (
          <section className="min-w-0">
            {!loaded ? <Skeleton className="h-5 w-1/2" /> : null}
            {loaded && timeline.length === 0 ? <EmptyState title="No activity yet." body="Runs, source changes and key updates appear here as they happen." /> : null}
            {/* A log book: time in the margin, the entry beside it. */}
            <ol className="reveal border-t border-[var(--ink)]">
              {timeline.map((event, index) => {
                const isSource = event.kind === "source";
                const isRun = event.kind === "run";
                const state = isRun ? event.title.split(" ").pop() : "";
                const workflow = isRun ? event.title.split(" ").slice(0, -1).join(" ") : "";
                return (
                  <li key={event.id} style={{ ["--i" as string]: Math.min(index, 20) }} className="grid grid-cols-[6rem_minmax(0,1fr)] gap-5 border-b border-[var(--rule)] py-4">
                    <span className={`figure pt-0.5 text-[14px] ${MUTED}`}>{when(event.ts)}</span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <p className={`text-[15px] font-semibold first-letter:uppercase ${INK}`}>{isRun ? workflow : isSource ? "Sources need attention" : event.title}</p>
                        {isRun ? <StatePill state={state} /> : null}
                        {isSource ? <Pill tone="bad">{offline.length} offline</Pill> : null}
                        {event.kind === "key" ? <Pill tone="warn">key</Pill> : null}
                      </div>
                      {isSource ? (
                        <p className={`mt-1 text-[13.5px] ${MUTED}`}>
                          {offline.map((source) => source.name).join(", ")}
                          {sources.length > 1 ? ` · ${sources.length - 1} earlier source change${sources.length - 1 === 1 ? "" : "s"} folded in` : ""}
                        </p>
                      ) : (
                        <p className={`mt-1 line-clamp-2 text-[13.5px] leading-6 ${MUTED}`}>{event.detail}</p>
                      )}
                      {event.href ? (
                        <Link href={isSource ? "/settings?tab=integration" : event.href} className="ink-link mt-1 inline-block text-[13px] font-medium">
                          {isSource ? "Open settings →" : "Open →"}
                        </Link>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        )}
        <aside className="space-y-10 lg:sticky lg:top-6">
          <div>
            <div className="mb-3 flex items-baseline justify-between border-b border-[var(--ink)] pb-1.5">
              <p className="smallcaps !text-[var(--ink)]">Lately</p>
              {tab === "approvals" ? (
                <button type="button" onClick={() => setTab("activity")} className="ink-link text-xs font-medium">
                  All activity
                </button>
              ) : null}
            </div>
            {timeline.length === 0 ? <p className={`text-sm italic ${MUTED}`}>Nothing yet.</p> : null}
            <ol className="space-y-3">
              {timeline.slice(0, 5).map((event) => (
                <li key={event.id} className="text-[13px] leading-5">
                  <span
                    className={`mr-2 inline-block h-1.5 w-1.5 -translate-y-px rounded-full ${
                      event.kind === "source" || /failed|cancel/.test(event.title) ? "bg-[var(--bad)]" : event.kind === "key" ? "bg-[var(--warn)]" : "bg-[var(--ok)]"
                    }`}
                  />
                  <span className={`font-medium first-letter:uppercase ${INK}`}>{event.kind === "source" ? "Sources need attention" : event.title}</span>
                  <span className={`line-clamp-1 pl-3.5 ${MUTED}`}>{event.detail}</span>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <p className="smallcaps mb-3 border-b border-[var(--ink)] pb-1.5 !text-[var(--ink)]">Risk tiers</p>
            <dl className="space-y-3 text-[13px] leading-5">
              <div className="grid grid-cols-[2rem_1fr] gap-2">
                <dt className="figure text-base">T0</dt>
                <dd className={MUTED}>Reads. They run at once and never wait here.</dd>
              </div>
              <div className="grid grid-cols-[2rem_1fr] gap-2">
                <dt className="figure text-base text-[var(--warn)]">T1</dt>
                <dd className={MUTED}>Changes such as a deploy. One admin approves.</dd>
              </div>
              <div className="grid grid-cols-[2rem_1fr] gap-2">
                <dt className="figure text-base text-[var(--bad)]">T2</dt>
                <dd className={MUTED}>Deletions. The admin also types the target name.</dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>
    </PageShell>
  );
}
