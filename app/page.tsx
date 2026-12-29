"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Composer } from "@/components/chat/composer";
import { Recents } from "@/components/chat/recents";
import { Suspense } from "react";
import { SproutsBars } from "@/components/sprouts/bars";
import { TurnPanel } from "@/components/chat/live-panel";
import { sendTurn, useActiveTurn } from "@/lib/turn-client";
import { readJson } from "@/lib/api";
import { selectProject, useProjectFilter } from "@/lib/project-filter";
import { useStage } from "@/lib/stage-context";
import { displayServerName } from "@/lib/server-name";
import { toast } from "sonner";
import { EmptyState, Pill, StatRow, StatTile } from "@/components/ui/page-kit";

type Prompt = { id: string; title: string; prompt: string };
type Svc = { name: string; status: string };
type Note = { id: string; title: string; body: string; run_id?: string };

function HomeBody() {
  const search = useSearchParams();
  // "New conversation" on the projects page links here with its project. It becomes the picked one.
  const linked = search.get("project") || "";
  const filter = useProjectFilter();
  const projectId = linked || filter.id || undefined;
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
  useEffect(() => {
    if (!linked) return;
    selectProject(linked);
    router.replace("/");
  }, [linked, router]);
  const turn = useActiveTurn();
  const thread = useRef<HTMLDivElement>(null);
  // A long question fills the page. The live view below it is what changes, so it is brought into sight once.
  useEffect(() => {
    if (!pending || !turn?.id) return;
    const timer = setTimeout(() => thread.current?.scrollTo({ top: thread.current.scrollHeight }), 1500);
    return () => clearTimeout(timer);
  }, [pending, turn?.id]);

  async function startFromChip(prompt: string) {
    setPending(prompt);
    try {
      const res = await sendTurn("chats", { content: prompt, project_id: projectId }, { text: prompt });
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
      <div className="paper flex flex-1 flex-col items-center justify-center gap-3">
        <SproutsBars />
        <p className="display text-base italic text-[var(--quiet)]">Reading the morning papers…</p>
      </div>
    );
  }

  const hour = new Date().getHours();
  const greeting = hour < 5 ? "Working late" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const where = stage ? displayServerName(stage) : "";
  const headline = down
    ? `${down} service${down === 1 ? " is" : "s are"} down${where ? ` on ${where}` : ""}.`
    : approvals.length
      ? `${approvals.length} plan${approvals.length === 1 ? " is" : "s are"} waiting for you.`
      : degraded
        ? `${degraded} service${degraded === 1 ? "" : "s"} running rough${where ? ` on ${where}` : ""}.`
        : "Everything is quiet.";

  return (
    <div className="paper flex h-full min-h-0">
      {(openRecents || projectId) && <Recents filter={filter} />}
      <div className={pending ? "flex min-h-0 flex-1 flex-col" : "flex flex-1 flex-col overflow-auto"}>
        {/* Same parent and slot order in both views, so the composer stays mounted when the chat view opens. */}
        <div className={pending ? "flex min-h-0 w-full flex-1 flex-col" : "mx-auto flex w-full max-w-5xl flex-1 flex-col px-6 pt-12 pb-16 lg:px-10"}>
          {pending ? (
            <div ref={thread} className="flex-1 overflow-auto px-4 py-6">
              <div className="mx-auto max-w-3xl space-y-5">
                <p className="display ml-auto max-w-[80%] border-r-2 border-[var(--ink)] pr-4 text-right text-lg">{pending}</p>
                {turn ? <TurnPanel key={turn.id} turnId={turn.id} /> : null}
              </div>
            </div>
          ) : (
            <Masthead greeting={greeting} headline={headline} />
          )}
          <div className={pending ? "border-t border-[var(--rule)] px-4 py-3" : "mt-8"}>
            <Composer projectId={projectId} onSending={setPending} onStop={() => setPending("")} />
            {!pending && filter.name ? (
              <p className="mx-auto mt-1 w-full max-w-3xl px-1 text-[13px] text-[var(--quiet)]">
                This question goes to <span className="font-medium text-[var(--ink)]">{filter.name}</span>.{" "}
                <button type="button" className="ink-link" onClick={() => selectProject("")}>
                  Show all projects
                </button>
              </p>
            ) : null}
          </div>
          {!pending && (
            <>
              {prompts.length ? (
                <p className={`mt-4 text-[14px] leading-7 text-[var(--quiet)]`}>
                  <span className="smallcaps mr-3">Try</span>
                  {prompts.map((prompt, index) => (
                    <span key={prompt.id}>
                      {index ? <span className="mx-2 text-[var(--rule)]">/</span> : null}
                      <Chip title={prompt.title} onPick={() => void startFromChip(prompt.prompt)} />
                    </span>
                  ))}
                </p>
              ) : null}

              <div className="reveal mt-14 border-t border-[var(--ink)] pt-5">
                <StatRow>
                  <Stat tone={approvals.length ? "amber" : "green"} label="Needs approval" value={String(approvals.length)} href="/inbox" hint="review the plans" />
                  <Stat
                    tone={down ? "rose" : "green"}
                    label="Services healthy"
                    value={services.length ? `${healthy}/${services.length}` : "—"}
                    href="/health"
                    hint={[degraded ? `${degraded} degraded` : "", down ? `${down} down` : ""].filter(Boolean).join(" · ") || where || detail || "Grafana"}
                  />
                  <Stat tone="violet" label="Releases this week" value={String(releases)} href="/inbox" hint={failed ? `${failed} failed` : "none failed"} />
                  <Stat tone="blue" label="Reading from" value={where || "—"} href="/health" hint={detail || "from the Grafana server list"} />
                </StatRow>
              </div>

              <section className="mt-12 grid gap-8 md:grid-cols-[12rem_minmax(0,1fr)]">
                <div>
                  <h2 className="display text-2xl leading-tight">Needs your attention</h2>
                  <p className="mt-2 text-[13px] leading-6 text-[var(--quiet)]">Approvals first, then services that stopped answering.</p>
                </div>
                <ol className="reveal border-t border-[var(--rule)]">
                  {approvals.slice(0, 3).map((item, index) => (
                    <li key={item.id} style={{ ["--i" as string]: index }} className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-baseline gap-3 border-b border-[var(--rule)] py-3.5">
                      <span className="figure text-lg text-[var(--warn)]">{index + 1}</span>
                      <div className="min-w-0">
                        <p className="truncate text-[15px] font-semibold">{item.title}</p>
                        <p className="text-[13px] text-[var(--quiet)]">Waiting for an admin{where ? ` · ${where}` : ""}</p>
                      </div>
                      <Link href="/inbox" className="ink-link text-[13.5px] font-medium">
                        Review →
                      </Link>
                    </li>
                  ))}
                  {attention.slice(0, 4).map((service, index) => (
                    <li key={service.name} style={{ ["--i" as string]: index + 3 }} className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-baseline gap-3 border-b border-[var(--rule)] py-3.5">
                      <span className="figure text-lg text-[var(--bad)]">{approvals.slice(0, 3).length + index + 1}</span>
                      <div className="min-w-0">
                        <p className="truncate text-[15px] font-semibold">
                          {service.name} <Pill tone="bad">{service.status}</Pill>
                        </p>
                        <p className="text-[13px] text-[var(--quiet)]">From the latest health check{where ? ` · ${where}` : ""}</p>
                      </div>
                      <Link href={`/health?service=${encodeURIComponent(service.name)}`} className="ink-link text-[13.5px] font-medium">
                        Investigate →
                      </Link>
                    </li>
                  ))}
                  {approvals.length === 0 && attention.length === 0 && (
                    <li className="py-4">
                      <EmptyState title="All clear." body={`Nothing is waiting${where ? ` on ${where}` : ""}. Approvals and failing services show up here.`} />
                    </li>
                  )}
                </ol>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The masthead tilts a few degrees toward the pointer, slowly, like a printed card picked up off the desk.
 * The lines sit at different depths so they part a little as it turns. Off under reduced motion.
 */
function Masthead({ greeting, headline }: { greeting: string; headline: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    function move(event: PointerEvent) {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!node) return;
        const x = event.clientX / window.innerWidth - 0.5;
        const y = event.clientY / window.innerHeight - 0.5;
        node.style.setProperty("--tx", `${(x * 7).toFixed(2)}deg`);
        node.style.setProperty("--ty", `${(-y * 5).toFixed(2)}deg`);
      });
    }
    window.addEventListener("pointermove", move);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
    };
  }, []);
  const today = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  return (
    <div ref={ref} className="tilt" style={{ transformStyle: "preserve-3d" }}>
      <div className="flex items-baseline justify-between border-b-[3px] border-double border-[var(--ink)] pb-2" style={{ transform: "translateZ(10px)" }}>
        <span className="smallcaps">The operations desk</span>
        <span className="smallcaps">{today}</span>
      </div>
      <p className="display mt-6 text-[1.35rem] italic text-[var(--quiet)]" style={{ transform: "translateZ(24px)" }}>
        {greeting}.
      </p>
      <h1 className="display mt-1 max-w-4xl text-[clamp(2.6rem,6vw,4.6rem)] leading-[0.98] font-[380]" style={{ transform: "translateZ(40px)" }}>
        {headline}
      </h1>
      <p className="mt-5 max-w-xl text-[15px] leading-7 text-[var(--quiet)]" style={{ transform: "translateZ(18px)" }}>
        Ask about releases, incidents, cost or health. Reads and staging run at once; patches, production, machines and Azure wait for an admin.
      </p>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  href,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  href: string;
  tone: "violet" | "green" | "amber" | "blue" | "rose" | "slate";
}) {
  return <StatTile tone={tone} label={label} value={<span className={value.length > 8 ? "text-[1.6rem]" : ""}>{value}</span>} hint={hint} href={href} />;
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
    <button type="button" className="ink-link text-[var(--ink)]" onClick={onPick}>
      {title}
    </button>
  );
}
