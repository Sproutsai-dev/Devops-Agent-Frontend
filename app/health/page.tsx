"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown } from "lucide-react";
import { EmptyState, INK, MOTION, MUTED, PageHeader, PageShell, Pill, type PillTone, Skeleton, StatRow, StatTile } from "@/components/ui/page-kit";
import { toast } from "sonner";
import { readJson } from "@/lib/api";
import { useStage } from "@/lib/stage-context";
import { displayServerName } from "@/lib/server-name";
import { formatIst } from "@/lib/time";
import { TurnPanel } from "@/components/chat/live-panel";
import { sendTurn, useActiveTurn } from "@/lib/turn-client";

type Svc = {
  name: string;
  status: string;
  error_rate: number;
  tag: string;
  full_release: boolean;
  reason?: string;
  errors_per_min?: number;
  baseline_per_min?: number;
  cpu_pct?: number;
  mem_bytes?: number;
  mem_pct?: number;
  logs?: boolean;
  trace?: number[];
  trace_kind?: "errors" | "cpu" | "none";
  error_trace?: number[];
  cpu_trace?: number[];
};
type HealthBoard = { services?: Svc[]; source?: "prometheus" | "registry"; checked_at?: string; detail?: string };

const STATUS_TONE: Record<string, PillTone> = { healthy: "ok", degraded: "warn", down: "bad", unmonitored: "muted" };
const LAMP: Record<string, string> = {
  healthy: "bg-[var(--ok)]",
  degraded: "bg-[var(--warn)]",
  down: "bg-[var(--bad)]",
  unmonitored: "border border-[var(--quiet)] bg-transparent",
};

export default function HealthPage() {
  const [services, setServices] = useState<Svc[]>([]);
  const [source, setSource] = useState<"prometheus" | "registry" | "">("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [checkedAt, setCheckedAt] = useState("");
  const [busy, setBusy] = useState("");
  const [focus, setFocus] = useState("");
  const router = useRouter();
  const turn = useActiveTurn();
  const { stage, servers, entries, problems, setStage } = useStage();
  const current = entries.find((entry) => entry.id === stage);
  const noMetrics = Boolean(current && !current.metrics);
  const labelFor = (id: string) => entries.find((entry) => entry.id === id)?.label || displayServerName(id);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function close(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  async function load(instance: string) {
    const data = await readJson<HealthBoard>(`/api/v1/health/services?instance=${encodeURIComponent(instance)}`);
    // Keep the last board on a failed refresh so the page does not flash empty.
    if (!data) {
      setError(true);
      setLoading(false);
      return;
    }
    setServices(data.services || []);
    setSource(data.source || "registry");
    setCheckedAt(data.checked_at || "");
    setError(false);
    setLoading(false);
  }

  useEffect(() => {
    // The address bar is only readable in the browser, so the focus is set after mount.
    queueMicrotask(() => setFocus(new URLSearchParams(window.location.search).get("service") || ""));
  }, []);

  useEffect(() => {
    // The board is the selected instance only. Wait until the menu has a name.
    if (!stage) return;
    if (noMetrics) {
      // Nothing scrapes this server, so there is no board to read.
      queueMicrotask(() => {
        setServices([]);
        setLoading(false);
        setError(false);
        setCheckedAt("");
      });
      return;
    }
    queueMicrotask(() => {
      setLoading(true);
      void load(stage);
    });
    const timer = setInterval(() => void load(stage), 3 * 60 * 1000);
    return () => clearInterval(timer);
  }, [stage, noMetrics]);

  useEffect(() => {
    if (!focus || loading) return;
    document.getElementById(`service-${focus}`)?.scrollIntoView({ block: "center" });
  }, [focus, loading, services]);

  async function investigate(name: string) {
    const status = services.find((service) => service.name === name)?.status;
    const how = status === "degraded" || status === "down" ? status : "slow";
    setBusy(name);
    const res = await sendTurn("chats", { content: `Why is ${name} ${how}${stage ? ` on ${displayServerName(stage)}` : ""} in the last hour?` }, { text: name });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.chat?.id) {
      toast.error(data.detail || "Could not start this check.");
      setBusy("");
      return;
    }
    toast.success(data.run?.state === "awaiting_approval" ? "Plan is waiting for approval." : "Started the check.");
    router.push(`/chats/${data.chat.id}`);
    setBusy("");
  }

  // The board shows the service cards and one highlighted clock. The longer explanation stays off this page.
  const checked = !loading && checkedAt ? formatIst(checkedAt) : "";

  const count = (status: string) => services.filter((service) => service.status === status).length;
  const order: Record<string, number> = { down: 0, degraded: 1, healthy: 2, unmonitored: 3 };
  const sorted = [...services].sort((a, b) => (order[a.status] ?? 4) - (order[b.status] ?? 4) || a.name.localeCompare(b.name));

  const picker = (
    <div ref={menuRef} className="relative shrink-0">
      <p className="smallcaps mb-1">Reading from</p>
      <button
        type="button"
        aria-label="Environment"
        aria-expanded={menuOpen}
        disabled={!servers.length}
        onClick={() => setMenuOpen((open) => !open)}
        className={`${MOTION} display flex w-64 items-baseline gap-2 border-b border-[var(--ink)] pb-1 text-xl text-[var(--ink)] outline-none focus-visible:border-[var(--signal)] disabled:opacity-60`}
      >
        <span className="flex-1 truncate text-left">{stage ? labelFor(stage) : "No hosts"}</span>
        <ChevronDown className={`${MOTION} h-4 w-4 shrink-0 self-center text-[var(--quiet)] ${menuOpen ? "rotate-180" : ""}`} />
      </button>
      {menuOpen && (
        <div className="paper absolute right-0 z-30 mt-2 max-h-[28rem] w-72 overflow-auto border border-[var(--ink)] p-1 ">
          {(entries.length ? entries : servers.map((id) => ({ id, label: displayServerName(id), aliases: [] as string[], group: "Servers", metrics: true }))).map((entry, index, list) => {
            const selected = entry.id === stage;
            const problem = problems.find((item) => item.id === entry.id);
            const trouble = problem ? [problem.down ? `${problem.down} down` : "", problem.degraded ? `${problem.degraded} degraded` : ""].filter(Boolean).join(" · ") : "";
            const header = index === 0 || list[index - 1].group !== entry.group;
            return (
              <div key={entry.id.toLowerCase()}>
                {header ? <p className={`smallcaps px-3 pt-3 pb-1 ${index ? "mt-1 border-t border-[var(--rule)]" : ""}`}>{entry.group}</p> : null}
                <button
                  type="button"
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${
                    selected ? "font-semibold text-[var(--ink)]" : "text-[var(--ink)] hover:bg-[color-mix(in_srgb,var(--ink)_5%,transparent)]"
                  }`}
                  onClick={() => {
                    setStage(entry.id);
                    setMenuOpen(false);
                  }}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{entry.label}</span>
                    {entry.aliases.length ? <span className={`block truncate text-[11px] font-normal ${MUTED}`}>{entry.aliases.join(" · ")}</span> : null}
                  </span>
                  {trouble ? (
                    <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-normal text-[var(--bad)]">
                      {trouble}
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--bad)]" aria-hidden />
                    </span>
                  ) : null}
                  {!entry.metrics ? <span className={`shrink-0 text-[11px] italic ${MUTED}`}>no metrics</span> : null}
                  {selected ? <Check className="h-4 w-4 shrink-0" /> : null}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <PageShell
      wide
      header={
        <PageHeader
          wide
          kicker="Observability"
          title="Service health"
          subtitle={
            <span>
              Live readings for every service on {stage ? <b className={INK}>{displayServerName(stage)}</b> : "the chosen host"}.{" "}
              {checked ? (
                <>
                  Last read at <span className="font-medium text-[var(--ink)]">{checked}</span>, again every three minutes.
                </>
              ) : loading ? (
                "Checking now…"
              ) : null}
            </span>
          }
          actions={picker}
        >
          <StatRow>
            <StatTile label="Healthy" value={count("healthy")} tone="green" hint={services.length ? `of ${services.length} services` : "no services yet"} loading={loading} />
            <StatTile label="Degraded" value={count("degraded")} tone={count("degraded") ? "amber" : "slate"} hint="errors over baseline, restart loop, limit" loading={loading} />
            <StatTile label="Down" value={count("down")} tone={count("down") ? "rose" : "slate"} hint={count("down") ? "needs a look" : "nothing down"} loading={loading} />
            <StatTile label="Unmonitored" value={count("unmonitored")} tone="slate" hint={source === "prometheus" ? "no Prometheus target" : "Prometheus did not answer"} loading={loading} />
          </StatRow>
        </PageHeader>
      }
    >
      {busy && turn ? (
        <div className="mb-6">
          <TurnPanel key={turn.id} turnId={turn.id} />
        </div>
      ) : null}
      {loading && services.length === 0 ? (
        <div className="space-y-4">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-11/12" />
          <Skeleton className="h-6 w-10/12" />
        </div>
      ) : !loading && error && services.length === 0 ? (
        <EmptyState title="Service health could not be loaded" body="Prometheus or the console did not answer. The check will try again on its own." />
      ) : noMetrics ? (
        <EmptyState
          title={`${labelFor(stage)} has no metrics.`}
          body={`This server is in the fleet${current?.aliases.length ? ` (${current.aliases.join(", ")})` : ""}, but Prometheus is not scraping it: no node-exporter or cAdvisor target reports for it. Add it as a scrape target and its services appear here.`}
        />
      ) : services.length === 0 ? (
        <EmptyState
          title={stage ? `No services on ${displayServerName(stage)}` : "Choose a host"}
          body={stage ? "Pick another host from Environment. Services appear when Prometheus reports a container or job for this host." : "Hosts come from Grafana. Pick one from Environment to see its services."}
        />
      ) : (
        <div>
          {/* A strip per service: the lamp, the name and its note, the reading set in figures, and a twelve-tick trace. */}
          <div className="smallcaps grid grid-cols-[1.5rem_minmax(0,1fr)_minmax(0,14rem)_minmax(0,14rem)_9rem] items-end gap-4 border-b border-[var(--ink)] pb-2 max-md:hidden">
            <span />
            <span>Service</span>
            <span>Errors · last hour</span>
            <span>CPU · last hour</span>
            <span />
          </div>
          <ol className="reveal">
            {sorted.map((service, index) => {
              const tone = STATUS_TONE[service.status] || "muted";
              const bad = service.status === "down" || service.status === "degraded";
              // The first line says why (when there is a why); the second says where the up/down evidence came from.
              const why =
                service.reason ||
                (service.status === "unmonitored"
                  ? source === "prometheus"
                    ? "No cAdvisor series for this container"
                    : "Prometheus did not answer"
                  : service.status === "down"
                    ? "Prometheus reports this target down"
                    : "");
              const evidence = service.tag && service.tag !== "unmonitored" && service.tag !== "registry" ? service.tag : "";
              const errorsReading = errorsFor(service);
              const cpuReading = cpuFor(service);
              const errorPoints = service.error_trace ?? (service.trace_kind === "errors" ? service.trace || [] : []);
              const cpuPoints = service.cpu_trace ?? (service.trace_kind === "cpu" ? service.trace || [] : []);
              return (
                <li
                  key={service.name}
                  id={`service-${service.name}`}
                  style={{ ["--i" as string]: Math.min(index, 20) }}
                  className={`${MOTION} grid grid-cols-[1.5rem_minmax(0,1fr)_minmax(0,14rem)_minmax(0,14rem)_9rem] items-center gap-4 border-b border-[var(--rule)] py-3.5 max-md:grid-cols-[1.5rem_minmax(0,1fr)_5rem_5rem] hover:bg-[color-mix(in_srgb,var(--ink)_3%,transparent)] ${
                    focus === service.name ? "bg-[color-mix(in_srgb,var(--signal)_7%,transparent)]" : ""
                  }`}
                >
                  <span className={`h-2.5 w-2.5 justify-self-center rounded-full ${LAMP[service.status] || LAMP.unmonitored} ${service.status === "down" ? "led" : ""}`} />
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-3">
                      <h2 className={`truncate text-[15.5px] font-semibold ${INK}`} title={service.name}>{service.name}</h2>
                      <Pill tone={tone}>{service.status}</Pill>
                    </div>
                    {why && (
                      <p className={`mt-0.5 truncate text-[13px] ${bad ? "text-[var(--ink)]" : MUTED}`} title={why}>
                        {why}
                      </p>
                    )}
                    <p className={`mt-0.5 truncate text-[12px] ${MUTED}`} title={evidence}>
                      {evidence || (service.full_release ? "In the GOLD release" : "Excluded from GOLD")}
                      {service.logs ? <span className="ml-2 text-[11px] tracking-wide">· logs in Loki</span> : null}
                    </p>
                  </div>
                  <Metric status={service.status} reading={errorsReading} points={errorPoints} kind="errors" />
                  <Metric status={service.status} reading={cpuReading} points={cpuPoints} kind="cpu" />
                  <div className="text-right max-md:col-span-4 max-md:text-left">
                    <button
                      type="button"
                      disabled={busy === service.name}
                      onClick={() => void investigate(service.name)}
                      className={`${MOTION} text-[13px] font-medium disabled:opacity-50 ${bad ? "rounded-[3px] bg-[var(--ink)] px-3 py-1.5 text-[var(--paper)]" : "ink-link text-[var(--quiet)] hover:text-[var(--ink)]"}`}
                    >
                      {busy === service.name ? "Opening…" : bad ? "Investigate →" : service.status === "unmonitored" ? "Ask →" : "Why slow? →"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
          <p className={`mt-4 max-w-3xl text-[12.5px] leading-relaxed ${MUTED}`}>
            Up or down comes from Prometheus: cAdvisor&apos;s last sighting of each container. Degraded means error lines in Loki at least three times the
            service&apos;s own last-24-hour rate (and at least 30 in the hour), three or more restarts in 30 minutes, an out-of-memory kill, or memory or CPU at 90% of
            its limit. Each row shows both readings: error lines a minute from Loki with their trace per five minutes, and CPU (percent of one core) from cAdvisor with its trace, both over the last hour. A dash means that source has nothing for the container.
          </p>
        </div>
      )}
    </PageShell>
  );
}

type Reading = { value: string; unit: string; title: string; muted?: boolean };

function memTextFor(service: Svc) {
  const mem = Number(service.mem_bytes ?? -1);
  return mem >= 0 ? (mem >= 1024 ** 3 ? `${(mem / 1024 ** 3).toFixed(1)} GB` : `${Math.round(mem / 1024 ** 2)} MB`) : "";
}

/** Errors a minute when Loki has the container. A dash when it has no logs, so CPU is never shown in its place. */
function errorsFor(service: Svc): Reading {
  const errors = Number(service.errors_per_min ?? -1);
  if (service.status === "down") return { value: "Down", unit: "not seen", title: "" };
  if (errors < 0) return { value: "—", unit: "errors/min", title: "No logs in Loki for this container", muted: true };
  const base = Number(service.baseline_per_min ?? -1);
  return {
    value: errors >= 10 ? errors.toFixed(0) : errors >= 1 ? errors.toFixed(1) : errors > 0 ? errors.toFixed(2) : "0",
    unit: "errors/min",
    title: base >= 0 ? `Usual: ${base.toFixed(2)}/min over the previous 23 h.` : "",
  };
}

/** CPU as a percent of one core, from cAdvisor. Memory goes in the tooltip. */
function cpuFor(service: Svc): Reading {
  const cpu = Number(service.cpu_pct ?? -1);
  const memText = memTextFor(service);
  const memPct = Number(service.mem_pct ?? -1);
  const title = memText ? `Memory ${memText}${memPct >= 0 ? ` (${memPct.toFixed(0)}% of its limit)` : ""}` : "";
  if (cpu < 0) return { value: "—", unit: "cpu", title: title || "No CPU series in Prometheus for this container", muted: true };
  return { value: `${cpu.toFixed(cpu < 10 ? 1 : 0)}%`, unit: "cpu", title };
}

/** One reading: the figure and its unit, with its own last-hour trace beside it. */
function Metric({ status, reading, points, kind }: { status: string; reading: Reading; points: number[]; kind: "errors" | "cpu" }) {
  const tone = reading.muted || status === "unmonitored" ? MUTED : status === "down" && kind === "errors" ? "text-[var(--bad)]" : INK;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="w-[4.75rem] shrink-0 text-right" title={reading.title}>
        <p className={`figure text-[1.45rem] leading-none ${tone}`}>{reading.value}</p>
        <p className="smallcaps mt-1 !text-[9.5px]">{reading.unit}</p>
      </div>
      <div className="min-w-0 flex-1">
        <Trace status={status} points={points} kind={points.length ? kind : "none"} />
      </div>
    </div>
  );
}

/** The real last hour: twelve five-minute points, scaled to the row's own peak. */
function Trace({ status, points, kind }: { status: string; points: number[]; kind: "errors" | "cpu" | "none" }) {
  const color = status === "down" ? "var(--bad)" : status === "degraded" ? "var(--warn)" : status === "healthy" ? "var(--ink)" : "var(--quiet)";
  if (!points.length || kind === "none") {
    return (
      <svg viewBox="0 0 176 28" className="h-7 w-full max-md:hidden" aria-label="No readings for the last hour" preserveAspectRatio="none">
        <line x1="0" y1="27.5" x2="176" y2="27.5" stroke="var(--rule)" strokeWidth="1" strokeDasharray="2 3" />
      </svg>
    );
  }
  const peak = Math.max(...points, kind === "errors" ? 1 : 0.01);
  const step = points.length > 1 ? 176 / (points.length - 1) : 0;
  const line = points.map((value, i) => `${(i * step).toFixed(1)},${(26 - (value / peak) * 22).toFixed(1)}`);
  const label = kind === "errors" ? `Error lines per 5 minutes, peak ${Math.round(peak)}` : `CPU per 5 minutes, peak ${(peak * 100).toFixed(0)}%`;
  return (
    <svg viewBox="0 0 176 28" className="h-7 w-full max-md:hidden" aria-label={label} preserveAspectRatio="none">
      <title>{label}</title>
      <line x1="0" y1="27.5" x2="176" y2="27.5" stroke="var(--rule)" strokeWidth="1" />
      <polyline points={line.join(" ")} fill="none" stroke={color} strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={kind === "cpu" ? "3 2" : undefined} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
