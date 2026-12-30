"use client";

import { Fragment, useState, type ReactNode } from "react";
import { api } from "@/lib/core";
import { stripRichMarker } from "@/lib/report-text";
import type { SecurityAudit } from "@/lib/security-audit";

// ---------------------------------------------------------------- data

export type CostFinding = { area: string; target: string; action: string; evidence: string; monthly: number | null; upTo?: number | null; when?: "now" | "reservation" };
export type CostResource = { name: string; type: string; group: string; cost: number | null; next: number | null; usage: string[]; note: string };
export type CostVm = {
  name: string;
  size: string;
  state: string;
  cpuAvg: number | null;
  cpuP95: number | null;
  cpuMax?: number | null;
  memAvg: number | null;
  memP95: number | null;
  days: number | null;
  monthly: number | null;
  reserved: boolean;
  grafanaHost?: string | null;
  netIn?: number | null;
  netOut?: number | null;
};
export type CostReview = {
  days: number;
  /** "the last 30 days" or "1 to 30 November 2026". Reports made before periods were read do not have it. */
  label?: string;
  /** False when the period ended before yesterday: its rate is not today's. */
  current?: boolean;
  metricDays: number | null;
  resources: number;
  vms: number;
  currency: string;
  windowCost: number | null;
  monthlyCost: number | null;
  totalSaving: number | null;
  savingPct: number | null;
  pdf: string;
  services: { name: string; cost: number | null }[];
  vmRows: CostVm[];
  findings: CostFinding[];
  notes: string[];
  // Reports made before Azure Monitor usage was read do not have these.
  scope?: string;
  from?: string;
  to?: string;
  estimate?: { next30: number; low: number; high: number; weeks?: number; from: string; to: string } | null;
  billed?: { total: number; reservations: number } | null;
  savingNow?: number | null;
  savingLater?: number | null;
  /** The most that could be saved on top, depending on what is kept. Not in totalSaving. */
  possible?: number | null;
  weeks?: { from: string; cost: number }[];
  detail?: CostResource[];
  gone?: { name: string; type: string; cost: number; lastDay: string }[];
  missing?: string[];
};
export type AzureInventory = {
  total: number;
  scope?: string;
  source?: string;
  groups: { name: string; regions: string[]; resources: { name: string; type: string }[] }[];
  types: { type: string; count: number }[];
  health: { state: "read" | "empty" | "unknown"; total: number; unavailable: string[] };
};
export type RichReport =
  | { kind: "cost_review"; data: CostReview; text: string }
  | { kind: "azure_inventory"; data: AzureInventory; text: string }
  | { kind: "security_audit"; data: SecurityAudit; text: string };

const num = (value: string | undefined) => {
  if (value == null) return null;
  const n = Number(value.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

/** Older runs have no marker. Their text keeps the same section headings, so the card is rebuilt from it. */
function recoverCostReview(text: string): CostReview | null {
  const head = text.match(/^Azure cost review for the last (\d+) days: (\d+) resources, (\d+) VMs\./m);
  if (!head) return null;
  const money = String.raw`([A-Z]{3}) ([\d,]+(?:\.\d+)?)`;
  const window = text.match(new RegExp(String.raw`^Cost over the window[^:]*: ${money} \(about [A-Z]{3} ([\d,.]+) a month\)`, "m"));
  const saving = text.match(/^Estimated savings: about [A-Z]{3} ([\d,.]+) a month from \d+ recommendations(?: \((\d+(?:\.\d+)?)% of the monthly bill\))?/m);
  const metricDays = text.match(/only holds about (\d+) days of host metrics/)?.[1];
  const section = (title: string) => {
    const at = text.indexOf(`\n${title}`);
    if (at < 0) return [] as string[];
    const body = text.slice(at + title.length + 1).split(/\n\s*\n/)[0];
    return body.split("\n").map((line) => line.trim()).filter(Boolean);
  };
  const services = section("Cost by service (window):")
    .map((line) => line.match(/^- (.+): [A-Z]{3} ([\d,.]+)$/))
    .filter((m): m is RegExpMatchArray => Boolean(m))
    .map((m) => ({ name: m[1], cost: num(m[2]) }));
  const vmLines = section("VM usage:");
  const reservedLine = vmLines.find((line) => line.startsWith("- Already on a reservation"));
  const reserved = new Set((reservedLine?.split(":")[1] || "").replace(/\.$/, "").split(",").map((n) => n.trim()).filter(Boolean));
  const hosts = new Map<string, string>();
  const matchedLine = vmLines.find((line) => line.startsWith("- Grafana instances matched"));
  for (const pair of (matchedLine?.split(": ").slice(1).join(": ") || "").replace(/\.$/, "").split(";")) {
    const [vm, host] = pair.split(" = ").map((part) => part?.trim());
    if (vm && host) hosts.set(vm, host);
  }
  const pctOf = (value: string) => (value === "n/a" ? null : num(value.replace("%", "")));
  const vmRows: CostVm[] = vmLines
    .map((line) =>
      line.match(/^- (\S+) \(([^,]+), ([^)]*)\): CPU avg (\S+) p95 (\S+), memory avg (\S+) p95 (\S+), (\S+) days of data, ~[A-Z]{3} (\S+)\/mo$/),
    )
    .filter((m): m is RegExpMatchArray => Boolean(m))
    .map((m) => ({
      name: m[1],
      size: m[2],
      state: m[3],
      cpuAvg: pctOf(m[4]),
      cpuP95: pctOf(m[5]),
      memAvg: pctOf(m[6]),
      memP95: pctOf(m[7]),
      days: num(m[8]),
      monthly: num(m[9]),
      reserved: reserved.has(m[1]),
      grafanaHost: hosts.get(m[1]) || null,
    }));
  const evidenceStart =
    /\s(?=Over \d+ days|Pay-as-you-go |Power state is|Deallocated\.|CPU p95 |\S+ \d+ GB, attached|\S+ IP \S* ?is not attached|\S+ replication on|\S+ \S+, access tier)/;
  const findings: CostFinding[] = section("Recommendations (largest saving first):")
    .map((line) => line.match(/^\d+\. \[([^\]]+)\] ([^:]+): (.+?) Saving: (?:[A-Z]{3} ([\d,.]+)\/mo|up to [A-Z]{3} ([\d,.]+)\/mo|not priced)\.$/))
    .filter((m): m is RegExpMatchArray => Boolean(m))
    .map((m) => {
      const split = m[3].search(evidenceStart);
      return {
        area: m[1],
        target: m[2],
        action: split > 0 ? m[3].slice(0, split).trim() : m[3],
        evidence: split > 0 ? m[3].slice(split).trim() : "",
        monthly: num(m[4]),
        upTo: num(m[5]),
      };
    });
  const notes: string[] = [];
  const unmatched = vmLines.find((line) => line.startsWith("- No Grafana host metrics matched"));
  if (unmatched) notes.push(unmatched.slice(2));
  const actualMissing = text.match(/^Actual cost: not available\. (.+)$/m)?.[1];
  if (actualMissing) notes.push(actualMissing);
  const tail = text.match(/^Estimates use Azure retail list prices.+$/m)?.[0];
  if (tail) notes.push(tail);
  const monthlyCost = num(window?.[3]);
  const totalSaving = num(saving?.[1]);
  return {
    days: Number(head[1]),
    metricDays: num(metricDays),
    resources: Number(head[2]),
    vms: Number(head[3]),
    currency: window?.[1] || "USD",
    windowCost: num(window?.[2]),
    monthlyCost,
    totalSaving,
    savingPct: num(saving?.[2]) ?? (monthlyCost && totalSaving != null ? (totalSaving / monthlyCost) * 100 : null),
    pdf: text.match(/^PDF report: (\S+)$/m)?.[1] || "",
    services,
    vmRows,
    findings,
    notes,
  };
}

function recoverInventory(text: string): AzureInventory | null {
  const head = text.match(/^Azure lists (\d+) resources in \d+ resource groups? for (.+?) \(read through (.+)\)\.$/m);
  if (!head) return null;
  const types: AzureInventory["types"] = [];
  const groups: AzureInventory["groups"] = [];
  let mode: "" | "types" | "groups" = "";
  for (const line of text.split("\n")) {
    if (line === "Services by type:") mode = "types";
    else if (line === "Resources by group:") mode = "groups";
    else if (!line.trim()) mode = "";
    else if (mode === "types") {
      const m = line.match(/^- (.+): (\d+)$/);
      if (m) types.push({ type: m[1], count: Number(m[2]) });
    } else if (mode === "groups") {
      const resource = line.match(/^ {2}- (.+) \(([^()]+)\)$/);
      const group = line.match(/^- (.+?)(?: \(([^)]*)\))?: (\d+)$/);
      if (resource && groups.length) groups[groups.length - 1].resources.push({ name: resource[1], type: resource[2] });
      else if (group) groups.push({ name: group[1], regions: (group[2] || "").split(",").map((r) => r.trim()).filter(Boolean), resources: [] });
    }
  }
  const healthLine = text.match(/^Resource health.*$/m)?.[0] || "";
  const bad = healthLine.match(/: (\d+) of (\d+) resources are not Available \((.+)\)\.$/);
  const fine = healthLine.match(/: (\d+) resources report Available/);
  const health: AzureInventory["health"] = bad
    ? { state: "read", total: Number(bad[2]), unavailable: bad[3].split(",").map((n) => n.trim()) }
    : fine
      ? { state: "read", total: Number(fine[1]), unavailable: [] }
      : /no health rows/.test(healthLine)
        ? { state: "empty", total: 0, unavailable: [] }
        : { state: "unknown", total: 0, unavailable: [] };
  return { total: Number(head[1]), scope: head[2], source: head[3], groups, types, health };
}

/** A step summary that carries a structured report, or that an older run wrote in the same shape. */
export function parseRichReport(summary: string | undefined | null): RichReport | null {
  if (!summary) return null;
  const text = stripRichMarker(summary);
  const marker = summary.match(/<!--report:(cost_review|azure_inventory|security_audit) ([\s\S]*?)-->/);
  if (marker) {
    try {
      const data = JSON.parse(marker[2]);
      if (marker[1] === "cost_review") return { kind: "cost_review", data: data as CostReview, text };
      if (marker[1] === "security_audit") return { kind: "security_audit", data: data as SecurityAudit, text };
      return { kind: "azure_inventory", data: data as AzureInventory, text };
    } catch {
      // Fall back to the text.
    }
  }
  const cost = recoverCostReview(summary);
  if (cost) return { kind: "cost_review", data: cost, text };
  const inventory = recoverInventory(summary);
  if (inventory) return { kind: "azure_inventory", data: inventory, text };
  return null;
}

// ---------------------------------------------------------------- pieces

const fmtMoney = (value: number | null | undefined, currency: string, digits?: number) =>
  value == null
    ? "n/a"
    : `${currency === "USD" ? "$" : `${currency} `}${value.toLocaleString("en-US", {
        maximumFractionDigits: digits ?? (Math.abs(value) < 100 ? 2 : 0),
        minimumFractionDigits: 0,
      })}`;

export const CARD = "border-t-[3px] border-double border-[var(--ink)] text-[14px] text-[var(--ink)]";
export const MUTED = "text-[var(--quiet)]";
export const SECTION = "border-t border-[var(--rule)] py-5";

export function Header({ eyebrow, title, subtitle, action }: { eyebrow: string; title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="relative pb-4 pt-4">
      <div className="relative flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="smallcaps">{eyebrow}</p>
          <h2 className="display mt-1 text-[1.6rem] leading-tight font-[440]">{title}</h2>
          {subtitle ? <p className={`mt-1 line-clamp-2 text-xs leading-5 ${MUTED}`} title={subtitle}>{subtitle}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    </div>
  );
}

export function Kpi({ label, value, hint, tone = "plain" }: { label: string; value: string; hint?: string; tone?: "plain" | "good" }) {
  return (
    <div
      className="py-1 pr-4"
    >
      <p className="smallcaps">{label}</p>
      <p className={`figure mt-1 text-[2rem] leading-none ${tone === "good" ? "text-[var(--ok)]" : ""}`}>{value}</p>
      {hint ? <p className={`mt-1.5 text-[12px] ${MUTED}`}>{hint}</p> : null}
    </div>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <h3 className="display text-lg">{children}</h3>
      {right}
    </div>
  );
}

function meterTone(value: number) {
  if (value > 80) return { bar: "bg-[var(--bad)]", text: "text-[var(--bad)]" };
  if (value >= 50) return { bar: "bg-[var(--warn)]", text: "text-[var(--warn)]" };
  return { bar: "bg-[var(--ink)]", text: "text-[var(--ink)]" };
}

function Meter({ value, title }: { value: number | null; title?: string }) {
  if (value == null) return <span className={`text-xs ${MUTED}`}>no data</span>;
  const tone = meterTone(value);
  return (
    <div className="flex items-center gap-2" title={title}>
      <div className="h-[3px] w-16 overflow-hidden bg-[var(--rule)]">
        <div className={`h-full ${tone.bar}`} style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
      </div>
      <span className={`figure w-12 text-right text-[14px] ${tone.text}`}>{value.toFixed(1)}%</span>
    </div>
  );
}

const AREA_STYLE: Record<string, string> = {
  Rightsize: "text-[var(--signal)]",
  Storage: "text-[var(--ink)]",
  Network: "text-[var(--ink)]",
  Reservation: "text-[var(--warn)]",
  Compute: "text-[var(--ok)]",
  Capacity: "text-[var(--bad)]",
};

export function Badge({ children, className = "", title }: { children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={`inline-flex shrink-0 items-center text-[10.5px] font-semibold tracking-[0.12em] uppercase ${className}`}>
      {children}
    </span>
  );
}

/** The cost review's PDF. Fetched with the console session, then saved under its own file name. */
export function PdfDownload({ path, compact = false, label = "Download PDF report" }: { path: string; compact?: boolean; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const clean = path.replace(/^\/?api\/v1\//, "");
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={busy}
        className={`inline-flex items-center gap-1.5 rounded-[3px] bg-[var(--ink)] text-[var(--paper)] transition hover:bg-[color-mix(in_srgb,var(--ink)_86%,var(--signal))] disabled:opacity-50 ${
          compact ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm"
        }`}
        onClick={async () => {
          setBusy(true);
          setFailed("");
          try {
            const res = await api(clean);
            if (!res.ok) throw new Error(res.status === 404 ? "The PDF is no longer on the console." : `Download failed (${res.status}).`);
            const url = URL.createObjectURL(await res.blob());
            const link = document.createElement("a");
            link.href = url;
            link.download = clean.split("/").pop() || "report.pdf";
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
          } catch (err) {
            setFailed(err instanceof Error ? err.message : "Download failed.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4" aria-hidden>
          <path d="M10 2.5a.75.75 0 0 1 .75.75v7.69l2.47-2.47a.75.75 0 1 1 1.06 1.06l-3.75 3.75a.75.75 0 0 1-1.06 0L5.72 9.53a.75.75 0 1 1 1.06-1.06l2.47 2.47V3.25A.75.75 0 0 1 10 2.5Z" />
          <path d="M3.5 13.25a.75.75 0 0 0-1.5 0v1.5A2.75 2.75 0 0 0 4.75 17.5h10.5A2.75 2.75 0 0 0 18 14.75v-1.5a.75.75 0 0 0-1.5 0v1.5c0 .69-.56 1.25-1.25 1.25H4.75c-.69 0-1.25-.56-1.25-1.25v-1.5Z" />
        </svg>
        {busy ? "Preparing PDF…" : label}
      </button>
      {failed ? <span className="text-xs text-[var(--bad)]">{failed}</span> : null}
    </div>
  );
}

// ---------------------------------------------------------------- cost review

const fmtBytes = (value: number | null | undefined) => {
  if (value == null) return "n/a";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  const at = value > 0 ? Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024))) : 0;
  const n = value / 1024 ** at;
  return `${n.toFixed(at && n < 100 ? 1 : 0)} ${units[at]}`;
};

/** Every resource with its usage and cost, one fold per type. */
function ResourceUsage({ rows, currency }: { rows: CostResource[]; currency: string }) {
  const estimated = rows.some((row) => row.next != null);
  const types = [...new Set(rows.map((row) => row.type))];
  return (
    <section className={SECTION}>
      <SectionTitle right={<span className={`text-xs ${MUTED}`}>{estimated ? "window cost, and the next 30 days" : "window cost"}</span>}>Every resource</SectionTitle>
      {types.map((type) => {
        const items = rows.filter((row) => row.type === type);
        const known = items.filter((row) => row.cost != null);
        const cost = known.reduce((sum, row) => sum + (row.cost ?? 0), 0);
        return (
          <details key={type} className="border-b border-[var(--rule)]">
            <summary className="flex cursor-pointer items-baseline gap-2 py-2 hover:text-[var(--signal)]">
              <span className="font-medium">{type}</span>
              <span className={`figure text-[14px] ${MUTED}`}>{items.length}</span>
              <span className="figure ml-auto">{known.length ? fmtMoney(cost, currency) : "n/a"}</span>
            </summary>
            <ul className="mb-2 border-l border-[var(--rule)] pl-4">
              {items.map((row, i) => (
                <li key={`${row.group}/${row.name}/${i}`} className="py-1.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate" title={`${row.name} in ${row.group}`}>{row.name}</span>
                    <span className="figure shrink-0 text-[14px]">
                      {fmtMoney(row.cost, currency)}
                      {estimated ? <span className={`ml-2 text-xs ${MUTED}`}>{fmtMoney(row.next, currency)}</span> : null}
                    </span>
                  </div>
                  <p className={`text-xs leading-5 ${MUTED}`}>{[...row.usage, row.note].filter(Boolean).join(" · ")}</p>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </section>
  );
}

export function CostReviewCard({ data, question }: { data: CostReview; question?: string }) {
  const c = data.currency || "USD";
  const services = [...(data.services || [])].filter((s) => s.cost != null).sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0));
  const serviceTotal = services.reduce((sum, s) => sum + (s.cost ?? 0), 0) || 1;
  const topService = services[0]?.cost ?? 1;
  const findings = [...(data.findings || [])].sort((a, b) => (b.monthly ?? -1) - (a.monthly ?? -1) || (b.upTo ?? -1) - (a.upTo ?? -1));
  const label = data.label || `the last ${data.days} days`;
  const past = data.current === false;
  const shortMetrics = data.metricDays != null && data.metricDays < data.days * 0.9;
  return (
    <article className={CARD}>
      <Header
        eyebrow="Azure cost review"
        title={`${label.replace(/^the last/, "Last")} · ${data.scope || "whole subscription"}`}
        subtitle={question ? `You asked: “${question}”` : undefined}
        action={data.pdf ? <PdfDownload path={data.pdf} /> : undefined}
      />
      <div className="grid grid-cols-2 gap-y-4 border-t border-[var(--rule)] py-4 sm:grid-cols-4 sm:divide-x sm:divide-[var(--rule)] [&>*]:sm:pl-4 [&>*:first-child]:sm:pl-0">
        <Kpi label={past ? "Average a month" : "Monthly cost"} value={fmtMoney(data.monthlyCost, c, 0)} hint={data.windowCost != null ? `${fmtMoney(data.windowCost, c, 0)} for ${label}` : "cost not available"} />
        <Kpi label="Est. savings / mo" value={fmtMoney(data.totalSaving, c, 0)} hint={data.savingLater ? `${fmtMoney(data.savingNow, c, 0)} now, ${fmtMoney(data.savingLater, c, 0)} when reservations change` : data.possible && !data.totalSaving ? `up to ${fmtMoney(data.possible, c, 0)} more to decide on` : `${findings.length} recommendation${findings.length === 1 ? "" : "s"}`} tone="good" />
        {data.estimate ? (
          <Kpi label="Next 30 days" value={fmtMoney(data.estimate.next30, c, 0)} hint={data.estimate.weeks != null && data.estimate.weeks < 2 ? "from the daily average" : `${fmtMoney(data.estimate.low, c, 0)} to ${fmtMoney(data.estimate.high, c, 0)}`} />
        ) : (
          <Kpi label="Savings" value={data.savingPct != null ? `${Math.round(data.savingPct)}%` : "n/a"} hint="of the monthly bill" />
        )}
        <Kpi label="Resources" value={String(data.resources)} hint={`${data.vms} VM${data.vms === 1 ? "" : "s"}`} />
      </div>

      {data.missing?.length ? (
        <section className={SECTION}>
          <SectionTitle>Missing or incomplete</SectionTitle>
          <ul className="space-y-1 text-[13px] leading-5">
            {data.missing.map((note) => (
              <li key={note} className="border-l-2 border-[var(--warn)] pl-3">{note}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {findings.length ? (
        <section className={SECTION}>
          <SectionTitle right={<span className={`text-xs ${MUTED}`}>largest saving first</span>}>Recommendations</SectionTitle>
          <ol className="divide-y divide-[var(--rule)]">
            {findings.map((f, i) => (
              <li key={`${f.target}-${i}`} className="flex gap-4 py-3">
                <span className="figure w-6 shrink-0 text-xl leading-none text-[var(--quiet)]">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className={AREA_STYLE[f.area] || "text-[var(--quiet)]"}>{f.area}</Badge>
                    <span className="break-all font-semibold">{f.target}</span>
                  </div>
                  <p className="mt-1.5 leading-6">{f.action}</p>
                  {f.evidence ? <p className={`mt-1 text-xs leading-5 ${MUTED}`}>{f.evidence}</p> : null}
                </div>
                <div className="shrink-0 self-start">
                  {f.monthly != null ? (
                    <Badge className="figure !text-[1.35rem] !tracking-[-0.02em] !normal-case text-[var(--ok)]">
                      −{fmtMoney(f.monthly, c)}/mo
                    </Badge>
                  ) : (
                    <Badge className={MUTED}>{f.upTo != null ? `up to ${fmtMoney(f.upTo, c)}/mo` : "not priced"}</Badge>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {services.length ? (
        <section className={SECTION}>
          <SectionTitle right={<span className={`text-xs ${MUTED}`}>{data.days === 1 ? label : `${data.days}-day total`}</span>}>Cost by service</SectionTitle>
          <ul className="space-y-2">
            {services.map((s) => (
              <li key={s.name} className="grid grid-cols-[8.5rem_1fr_auto] items-center gap-3">
                <span className="truncate" title={s.name}>{s.name}</span>
                <div className="h-[3px] overflow-hidden bg-[var(--rule)]">
                  <div
                    className="h-full bg-[var(--ink)]"
                    style={{ width: `${Math.max(1, ((s.cost ?? 0) / topService) * 100)}%` }}
                  />
                </div>
                <span className="w-28 text-right tabular-nums">
                  <span className="font-medium">{fmtMoney(s.cost, c)}</span>
                  <span className={`ml-1.5 text-xs ${MUTED}`}>{Math.round(((s.cost ?? 0) / serviceTotal) * 100)}%</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data.weeks?.length ? (
        <section className={SECTION}>
          <SectionTitle right={<span className={`text-xs ${MUTED}`}>{data.from} to {data.to}</span>}>Cost by week</SectionTitle>
          <div className="flex h-24 items-end gap-1">
            {data.weeks.map((week) => (
              <div
                key={week.from}
                className="flex-1 bg-[var(--ink)]"
                title={`Week from ${week.from}: ${fmtMoney(week.cost, c)}`}
                style={{ height: `${Math.max(1, (week.cost / Math.max(...data.weeks!.map((w) => w.cost), 0.01)) * 100)}%` }}
              />
            ))}
          </div>
          <div className={`mt-1 flex justify-between text-xs ${MUTED}`}>
            <span>{data.weeks[0].from}: {fmtMoney(data.weeks[0].cost, c)}</span>
            <span>{data.weeks[data.weeks.length - 1].from}: {fmtMoney(data.weeks[data.weeks.length - 1].cost, c)}</span>
          </div>
        </section>
      ) : null}

      {data.vmRows?.length ? (
        <section className={SECTION}>
          <SectionTitle
            right={
              shortMetrics ? (
                <Badge
                  className="text-[var(--warn)]"
                  title={`Usage could be read for ${data.metricDays} of the ${data.days} days, so sizing uses only those.`}
                >
                  ⚠ {data.metricDays} of {data.days} days of metrics
                </Badge>
              ) : null
            }
          >
            VM usage
          </SectionTitle>
          <div className="-mx-1 overflow-x-auto">
            <table className="w-full min-w-[34rem] text-left">
              <thead>
                <tr className="smallcaps">
                  <th className="px-1 pb-2 font-medium">VM</th>
                  <th className="px-1 pb-2 font-medium">CPU p95</th>
                  <th className="px-1 pb-2 font-medium">Memory p95</th>
                  <th className="px-1 pb-2 text-right font-medium">{data.detail ? "Cost / mo with disks" : "Cost / mo"}</th>
                </tr>
              </thead>
              <tbody>
                {data.vmRows.map((vm) => (
                  <tr key={vm.name} className="border-t border-[var(--rule)] align-middle">
                    <td className="px-1 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium">{vm.name}</span>
                        {vm.reserved ? <Badge className="text-[var(--signal)]">Reserved</Badge> : null}
                      </div>
                      <div className={`text-xs ${MUTED}`}>
                        {vm.size} · {vm.state || "unknown"}
                        {vm.days != null ? ` · ${vm.days}d data` : ""}
                        {vm.netOut != null ? ` · ${fmtBytes(vm.netIn)} in, ${fmtBytes(vm.netOut)} out` : ""}
                      </div>
                    </td>
                    <td className="px-1 py-2">
                      <Meter value={vm.cpuP95} title={vm.cpuAvg != null ? `avg ${vm.cpuAvg}%${vm.cpuMax != null ? `, max ${vm.cpuMax}%` : ""}` : undefined} />
                    </td>
                    <td className="px-1 py-2">
                      <Meter value={vm.memP95} title={vm.memAvg != null ? `avg ${vm.memAvg}%` : undefined} />
                    </td>
                    <td className="figure px-1 py-2 text-right text-[15px]">{fmtMoney(vm.monthly, c, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {data.detail?.length ? <ResourceUsage rows={data.detail} currency={c} /> : null}

      {data.gone?.length ? (
        <section className={SECTION}>
          <SectionTitle>Billed in the window, no longer listed</SectionTitle>
          <ul className="text-[13px]">
            {data.gone.map((item, i) => (
              <li key={`${item.name}-${i}`} className="flex justify-between gap-3 py-0.5">
                <span className="min-w-0 truncate" title={item.name}>{item.type} {item.name}</span>
                <span className={`shrink-0 ${MUTED}`}>{fmtMoney(item.cost, c)}, last charged {item.lastDay}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data.notes?.length ? (
        <p className={`border-t border-[var(--rule)] py-3 text-xs leading-5 italic ${MUTED}`}>
          {data.notes.join(" ")}
        </p>
      ) : null}
    </article>
  );
}

// ---------------------------------------------------------------- inventory

function shortName(name: string) {
  // OS disk names end in a 32-character id: keep the readable part.
  const disk = name.match(/^(.*_OsDisk_\d+)_[0-9a-f]{32}$/i);
  if (disk) return `${disk[1]}_…`;
  return name.length > 48 ? `${name.slice(0, 45)}…` : name;
}

export function AzureInventoryCard({ data, question }: { data: AzureInventory; question?: string }) {
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    const biggest = [...(data.groups || [])].sort((a, b) => b.resources.length - a.resources.length)[0]?.name;
    return biggest ? { [biggest]: true } : {};
  });
  const health =
    data.health.state === "read"
      ? data.health.unavailable.length
        ? { value: `${data.health.unavailable.length} down`, hint: `of ${data.health.total} reporting` }
        : { value: "All OK", hint: `${data.health.total} report Available` }
      : data.health.state === "empty"
        ? { value: "No rows", hint: "Azure returned no health rows" }
        : { value: "Unknown", hint: "health could not be read" };
  return (
    <article className={CARD}>
      <Header
        eyebrow="Azure inventory"
        title={`${data.total} resources in ${data.groups.length} resource group${data.groups.length === 1 ? "" : "s"}`}
        subtitle={question ? `You asked: “${question}”` : data.source ? `Read through ${data.source}` : undefined}
      />
      <div className="grid grid-cols-2 gap-y-4 border-t border-[var(--rule)] py-4 sm:grid-cols-4 sm:divide-x sm:divide-[var(--rule)] [&>*]:sm:pl-4 [&>*:first-child]:sm:pl-0">
        <Kpi label="Resources" value={String(data.total)} hint={data.scope} />
        <Kpi label="Groups" value={String(data.groups.length)} hint={`${new Set(data.groups.flatMap((g) => g.regions)).size} regions`} />
        <Kpi label="Types" value={String(data.types.length)} hint="kinds of resource" />
        <Kpi label="Health" value={health.value} hint={health.hint} tone={data.health.state === "read" && !data.health.unavailable.length ? "good" : "plain"} />
      </div>

      {data.types.length ? (
        <section className={SECTION}>
          <SectionTitle>Services by type</SectionTitle>
          <div className="flex flex-wrap gap-1.5">
            {data.types.map((t) => (
              <span key={t.type} className="inline-flex items-baseline gap-1.5 text-[13px]">
                {t.type}
                <span className="figure text-[15px]">{t.count}</span>
              </span>
            ))}
          </div>
        </section>
      ) : null}

      <section className={SECTION}>
        <SectionTitle>Resources by group</SectionTitle>
        <div className="space-y-2">
          {data.groups.map((g) => {
            const isOpen = Boolean(open[g.name]);
            return (
              <div key={g.name} className="border-b border-[var(--rule)]">
                <button
                  type="button"
                  className="flex w-full items-baseline gap-2 py-2 text-left hover:text-[var(--signal)]"
                  onClick={() => setOpen((cur) => ({ ...cur, [g.name]: !isOpen }))}
                  aria-expanded={isOpen}
                >
                  <span className={`text-xs transition-transform ${isOpen ? "rotate-90" : ""} ${MUTED}`}>▶</span>
                  <span className="font-medium">{g.name}</span>
                  <span className={`figure text-[14px] ${MUTED}`}>{g.resources.length}</span>
                  <span className={`ml-auto truncate text-xs ${MUTED}`}>{g.regions.join(", ")}</span>
                </button>
                {isOpen ? (
                  <ul className="mb-2 border-l border-[var(--rule)] pl-4">
                    {g.resources.map((r, i) => (
                      <li key={`${r.name}-${i}`} className="flex items-center justify-between gap-3 py-1">
                        <span className="min-w-0 truncate" title={r.name}>
                          {shortName(r.name)}
                        </span>
                        <Badge className={MUTED}>{r.type}</Badge>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>
      {data.health.unavailable.length ? (
        <p className="border-l-2 border-[var(--bad)] py-1 pl-4 text-xs text-[var(--bad)]">
          Not Available: {data.health.unavailable.join(", ")}
        </p>
      ) : null}
    </article>
  );
}

export function RichReportCard({ report, question }: { report: Exclude<RichReport, { kind: "security_audit" }>; question?: string }) {
  return report.kind === "cost_review" ? <CostReviewCard data={report.data} question={question} /> : <AzureInventoryCard data={report.data} question={question} />;
}

// ---------------------------------------------------------------- plain summaries

const EMPHASIS = /((?:USD|INR|EUR|GBP|\$|₹)\s?[\d,]+(?:\.\d+)?(?:\s?[kKmM]\b)?|\b\d+(?:\.\d+)?%)/g;

function emphasize(line: string): ReactNode {
  const parts = line.split(EMPHASIS);
  return parts.map((part, i) => (i % 2 === 1 ? <strong key={i} className="font-semibold text-[var(--ink)]">{part}</strong> : <Fragment key={i}>{part}</Fragment>));
}

/** A step summary with light structure: headings, real lists, and figures in bold. */
export function FormattedSummary({ text }: { text: string }) {
  const lines = stripRichMarker(text).split("\n");
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    blocks.push(
      <Tag key={`l${blocks.length}`} className={`my-1 space-y-0.5 pl-5 ${list.ordered ? "list-decimal" : "list-disc"} marker:text-[var(--quiet)]`}>
        {list.items.map((item, i) => (
          <li key={i}>{emphasize(item)}</li>
        ))}
      </Tag>,
    );
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-•*]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (bullet || numbered) {
      const ordered = Boolean(numbered);
      if (list && list.ordered !== ordered) flush();
      if (!list) list = { ordered, items: [] };
      list.items.push((bullet || numbered)![1]);
      continue;
    }
    flush();
    if (!line.trim()) continue;
    if (/:$/.test(line.trim()) && line.trim().length < 80) {
      blocks.push(
        <p key={`h${blocks.length}`} className="smallcaps mt-3 !text-[var(--ink)]">
          {line.trim().replace(/:$/, "")}
        </p>,
      );
      continue;
    }
    blocks.push(
      <p key={`p${blocks.length}`} className="leading-6">
        {emphasize(line)}
      </p>,
    );
  }
  flush();
  return <div className="mt-1 space-y-1 text-[var(--ink)]/85">{blocks}</div>;
}
