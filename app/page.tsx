"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Composer } from "@/components/chat/composer";
import { Recents } from "@/components/chat/recents";
import { Suspense } from "react";
import { SproutsBars } from "@/components/sprouts/bars";
import { ProcessingCard } from "@/components/chat/processing";
import { readJson } from "@/lib/api";
import { useStage } from "@/lib/stage-context";
import { displayServerName } from "@/lib/server-name";
import { toast } from "sonner";
import { api } from "@/lib/core";

type Prompt = { id: string; title: string; prompt: string };
type Svc = { name: string; status: string };
type Note = { id: string; title: string; body: string; run_id?: string };

function HomeBody() {
  const search = useSearchParams();
  const projectId = search.get("project") || undefined;
  const { stage, detail } = useStage();
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [openRecents, setOpenRecents] = useState(false);
  const [approvals, setApprovals] = useState<Note[]>([]);
  const [services, setServices] = useState<Svc[]>([]);
  const [releases, setReleases] = useState(0);
  const [failed, setFailed] = useState(0);
  const [booting, setBooting] = useState(true);
  // The question just sent. While it is set the page shows the chat view, before the plan comes back.
  const [pending, setPending] = useState("");
  const router = useRouter();

  async function startFromChip(prompt: string) {
    setPending(prompt);
    try {
      const res = await api("chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: prompt, project_id: projectId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.chat?.id) {
        toast.error(data.detail || "Could not start this chat.");
        setPending("");
        return;
      }
      if (data.run?.state === "awaiting_approval") toast.success("Plan is waiting for approval.");
      router.push(`/chats/${data.chat.id}`);
    } catch {
      toast.error("Could not reach the operations API.");
      setPending("");
    }
  }

  useEffect(() => {
    let gone = false;
    // The dashboard stays on the loader until the first set of tiles has answered.
    void Promise.all([
      readJson<{ prompts?: Prompt[] }>("/api/v1/prompts"),
      readJson<{ chats?: unknown[] }>("/api/v1/chats"),
      readJson<{ approvals?: Note[] }>("/api/v1/notifications"),
      readJson<{ runs?: { state?: string; workflow?: string }[] }>("/api/v1/runs"),
    ])
      .then(([promptData, chatData, noteData, runData]) => {
        if (gone) return;
        setPrompts(promptData?.prompts || []);
        setOpenRecents((chatData?.chats || []).length > 0);
        setApprovals(noteData?.approvals || []);
        const runs = runData?.runs || [];
        const releaseRuns = runs.filter((run) => /release|deploy|patch|staging/i.test(run.workflow || ""));
        setReleases(releaseRuns.length);
        setFailed(releaseRuns.filter((run) => run.state === "failed").length);
      })
      .finally(() => {
        if (!gone) setBooting(false);
      });
    return () => {
      gone = true;
    };
  }, []);

  useEffect(() => {
    if (!stage) return;
    void readJson<{ services?: Svc[] }>(`/api/v1/health/services?instance=${encodeURIComponent(stage)}`).then((d) => setServices(d?.services || []));
  }, [stage]);

  const healthy = services.filter((service) => service.status === "healthy").length;
  const degraded = services.filter((service) => service.status === "degraded").length;
  const down = services.filter((service) => service.status === "down").length;
  const attention = services.filter((service) => service.status === "down");

  if (booting) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <SproutsBars />
        <p className="text-sm text-[#6B7280]">Loading the dashboard</p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0">
      {openRecents && <Recents />}
      <div className={pending ? "flex min-h-0 flex-1 flex-col" : "flex flex-1 flex-col overflow-auto"}>
        {/* Same parent and slot order in both views, so the composer stays mounted when the chat view opens. */}
        <div className={pending ? "flex min-h-0 w-full flex-1 flex-col" : "mx-auto flex w-full max-w-4xl flex-1 flex-col px-6 py-8"}>
          {pending ? (
            <div className="flex-1 overflow-auto px-4 py-6">
              <div className="mx-auto max-w-2xl space-y-4">
                <div className="flex justify-end">
                  <div className="max-w-[80%] rounded-2xl bg-[#6D5EF6] px-4 py-2 text-sm text-white">{pending}</div>
                </div>
                <ProcessingCard />
              </div>
            </div>
          ) : (
            <div>
              <h1 className="mb-2 text-center text-3xl font-semibold tracking-tight text-[#1F2430]">What can I help you with?</h1>
              <p className="mb-6 text-center text-sm text-[#6B7280]">
                Ask about releases, incidents, costs or health. Reads and staging run now. Patch, production, VM, and Azure wait for an admin.
              </p>
            </div>
          )}
          <div className={pending ? "border-t border-[#E3E7EE] bg-[#F7F8FB] px-4 py-3" : ""}>
            <Composer projectId={projectId} onSending={setPending} onStop={() => setPending("")} />
          </div>
          {!pending && (
          <>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {prompts.map((prompt) => (
              <Chip key={prompt.id} title={prompt.title} onPick={() => void startFromChip(prompt.prompt)} />
            ))}
          </div>

          <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Needs approval" value={String(approvals.length)} href="/inbox" hint="Review plans" />
            <Stat
              label="Services healthy"
              value={services.length ? `${healthy}/${services.length}` : "—"}
              href="/health"
              hint={[degraded ? `${degraded} degraded` : "", down ? `${down} down` : ""].filter(Boolean).join(" · ") || (stage ? displayServerName(stage) : "") || detail || "Grafana"}
            />
            <Stat label="Releases this week" value={String(releases)} href="/inbox" hint={failed ? `${failed} failed` : "0 failed"} />
            <Stat label="Environment" value={stage ? displayServerName(stage) : "—"} href="/health" hint={detail || "From the Grafana server list"} />
          </div>

          <h2 className="mt-8 mb-3 text-xs font-semibold tracking-wide text-[#9CA3AF]">NEEDS YOUR ATTENTION</h2>
          <div className="space-y-2">
            {approvals.slice(0, 3).map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-3 rounded-2xl border border-[#E6E8EF] bg-white px-4 py-3 dark:border-white/10 dark:bg-[#1C2230]">
                <div>
                  <div className="text-sm font-medium">{item.title}</div>
                  <div className="text-xs text-[#6B7280]">Waiting for an admin{stage ? ` · ${displayServerName(stage)}` : ""}</div>
                </div>
                <Link href="/inbox" className="rounded-lg px-3 py-1.5 text-sm font-medium text-white" style={{ background: "#6D5EF6" }}>
                  Review
                </Link>
              </div>
            ))}
            {attention.slice(0, 4).map((service) => (
              <div key={service.name} className="flex items-center justify-between gap-3 rounded-2xl border border-[#E6E8EF] bg-white px-4 py-3 dark:border-white/10 dark:bg-[#1C2230]">
                <div>
                  <div className="text-sm font-medium">
                    <span className={service.status === "down" ? "text-[#E5484D]" : "text-[#D97706]"}>{service.status}</span>{" "}
                    {service.name}
                  </div>
                  <div className="text-xs text-[#6B7280]">From the latest health check{stage ? ` · ${displayServerName(stage)}` : ""}</div>
                </div>
                <Link
                  href={`/health?service=${encodeURIComponent(service.name)}`}
                  className="rounded-lg bg-[#6D5EF6] px-3 py-1.5 text-sm font-medium text-white"
                >
                  Investigate
                </Link>
              </div>
            ))}
            {approvals.length === 0 && attention.length === 0 && (
              <p className="text-sm text-[#6B7280]">Nothing is waiting{stage ? ` in ${displayServerName(stage)}` : ""}.</p>
            )}
          </div>
          </>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, hint, href }: { label: string; value: string; hint: string; href: string }) {
  return (
    <Link href={href} className="rounded-2xl border border-[#E6E8EF] bg-white p-4 dark:border-white/10 dark:bg-[#1C2230]">
      <div className="text-xs text-[#6B7280]">{label}</div>
      <div className="mt-1 text-2xl font-semibold capitalize">{value}</div>
      <div className="mt-1 text-xs text-[#6D5EF6]">{hint}</div>
    </Link>
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center">
          <SproutsBars />
        </div>
      }
    >
      <HomeBody />
    </Suspense>
  );
}

function Chip({ title, onPick }: { title: string; onPick: () => void }) {
  return (
    <button
      type="button"
      className="rounded-full border border-[#E6E8EF] bg-white px-3 py-1.5 text-sm text-[#374151] hover:bg-[#F3F0FF] dark:border-white/10 dark:bg-[#1C2230]"
      onClick={onPick}
    >
      {title}
    </button>
  );
}
