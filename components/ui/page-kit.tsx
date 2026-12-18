"use client";

import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import {
  Activity,
  Cloud,
  DollarSign,
  FileSearch,
  MessageSquare,
  Rocket,
  Terminal,
  type LucideProps,
} from "lucide-react";

/**
 * One editorial language for the console: type sets the hierarchy, hairline rules separate sections,
 * figures sit in a ruled ledger, and colour is kept for state. No gradient bands, glows or tile grids.
 * Motion is short and off under prefers-reduced-motion.
 */

export const MOTION = "transition-[color,background-color,border-color,transform,opacity] duration-200 ease-out motion-reduce:transition-none";
/** A section: a hairline above, nothing around. */
export const SURFACE = "border-t border-[var(--rule)] bg-transparent";
/** Hover for a row or a section: the ink darkens a little, nothing floats. */
export const LIFT = `${MOTION} hover:bg-[color-mix(in_srgb,var(--ink)_3%,transparent)]`;
export const MUTED = "text-[var(--quiet)]";
export const INK = "text-[var(--ink)]";

type Icon = ComponentType<LucideProps>;

export function PageShell({ children, header, wide = false }: { children: ReactNode; header?: ReactNode; wide?: boolean }) {
  const width = wide ? "max-w-[88rem]" : "max-w-6xl";
  return (
    <div className="paper flex-1 overflow-auto">
      {header ? <div className={`mx-auto w-full ${width} px-6 lg:px-10`}>{header}</div> : null}
      <div className={`mx-auto w-full ${width} px-6 pt-8 pb-16 lg:px-10`}>{children}</div>
    </div>
  );
}

/** The page masthead: a small-caps section label, a set heading, a standfirst, and the page's tools on the right. */
export function PageHeader({
  icon: _icon,
  title,
  subtitle,
  actions,
  children,
  kicker,
}: {
  icon?: Icon;
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  wide?: boolean;
  kicker?: string;
}) {
  void _icon;
  return (
    <header className="pt-10 pb-6">
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5 border-b border-[var(--ink)] pb-5">
        <div className="min-w-0 max-w-3xl">
          <p className="smallcaps">{kicker || "Sprouts Ops"}</p>
          <h1 className={`display mt-2 text-[2.6rem] leading-[1.02] font-[420] ${INK}`}>{title}</h1>
          {subtitle ? <p className={`mt-3 max-w-2xl text-[15px] leading-7 ${MUTED}`}>{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-end gap-3">{actions}</div> : null}
      </div>
      {children ? <div className="mt-6">{children}</div> : null}
    </header>
  );
}

const FIGURE_TONES = {
  violet: "text-[var(--ink)]",
  green: "text-[var(--ok)]",
  amber: "text-[var(--warn)]",
  blue: "text-[var(--ink)]",
  rose: "text-[var(--bad)]",
  slate: "text-[var(--quiet)]",
} as const;
export type Tone = keyof typeof FIGURE_TONES;

/** One figure in the ledger: a label in small caps, the number set large, a note under it. */
export function StatTile({
  label,
  value,
  hint,
  tone = "violet",
  href,
  loading,
}: {
  icon?: Icon;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: Tone;
  href?: string;
  loading?: boolean;
}) {
  const body = (
    <div className={`${href ? "group" : ""} h-full py-1 pr-6`}>
      <p className="smallcaps">{label}</p>
      {loading ? (
        <Skeleton className="mt-2 h-9 w-16" />
      ) : (
        <p
          className={`figure mt-1 truncate text-[2.75rem] leading-none font-[380] ${FIGURE_TONES[tone]}`}
          title={typeof value === "string" || typeof value === "number" ? String(value) : undefined}
        >
          {value}
        </p>
      )}
      {hint ? <p className={`mt-2 truncate text-[13px] ${MUTED} ${href ? "group-hover:text-[var(--ink)]" : ""}`}>{hint}{href ? " →" : ""}</p> : null}
    </div>
  );
  return href ? (
    <Link href={href} className="block focus-visible:outline-1 focus-visible:outline-[var(--ink)]">
      {body}
    </Link>
  ) : (
    body
  );
}

/** Figures side by side, divided by hairlines, like a ledger line. */
export function StatRow({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-y-6 border-b border-[var(--rule)] pb-6 lg:grid-cols-4 lg:divide-x lg:divide-[var(--rule)] [&>*]:lg:pl-6 [&>*:first-child]:lg:pl-0">
      {children}
    </div>
  );
}

export function Card({ children, className = "", lift = false }: { children: ReactNode; className?: string; lift?: boolean }) {
  return <div className={`${SURFACE} ${lift ? LIFT : ""} ${className}`}>{children}</div>;
}

export function SectionHeading({ title, count, hint, right }: { title: string; count?: number; hint?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--rule)] pb-2">
      <div className="flex items-baseline gap-3">
        <h2 className={`display text-xl font-[460] ${INK}`}>{title}</h2>
        {count != null ? <span className={`figure text-base ${MUTED}`}>{count}</span> : null}
        {hint ? <p className={`hidden text-[13px] sm:block ${MUTED}`}>{hint}</p> : null}
      </div>
      {right}
    </div>
  );
}

export type PillTone = "ok" | "warn" | "bad" | "info" | "muted" | "violet";
const PILL: Record<PillTone, string> = {
  ok: "text-[var(--ok)]",
  warn: "text-[var(--warn)]",
  bad: "text-[var(--bad)]",
  info: "text-[var(--ink)]",
  muted: "text-[var(--quiet)]",
  violet: "text-[var(--signal)]",
};
const DOT: Record<PillTone, string> = {
  ok: "bg-[var(--ok)]",
  warn: "bg-[var(--warn)]",
  bad: "bg-[var(--bad)]",
  info: "bg-[var(--ink)]",
  muted: "bg-[var(--quiet)]",
  violet: "bg-[var(--signal)]",
};

/** State as a word in small caps, with a dot when asked. No filled lozenge. */
export function Pill({ tone = "muted", children, dot = false, title }: { tone?: PillTone; children: ReactNode; dot?: boolean; title?: string }) {
  return (
    <span title={title} className={`inline-flex shrink-0 items-center gap-1.5 text-[10.5px] font-semibold tracking-[0.12em] uppercase ${PILL[tone]}`}>
      {dot ? <span className={`h-1.5 w-1.5 rounded-full ${DOT[tone]}`} /> : null}
      {children}
    </span>
  );
}

/** A run state as a pill. */
export function stateTone(state?: string): PillTone {
  const s = (state || "").toLowerCase();
  if (/succeeded|success|healthy|ok|online|done|approved|confirmed/.test(s)) return "ok";
  if (/fail|error|down|rejected|cancel|missing|offline/.test(s)) return "bad";
  if (/await|pending|running|queued|degraded|waiting|starting/.test(s)) return "warn";
  return "muted";
}
export function StatePill({ state }: { state?: string }) {
  const label = (state || "unknown").replaceAll("_", " ");
  return (
    <Pill tone={stateTone(state)} dot>
      {label}
    </Pill>
  );
}

/** Nothing to show: a sentence, set like a printer's note. */
export function EmptyState({
  title,
  body,
  action,
}: {
  icon?: Icon;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="max-w-xl border-l-2 border-[var(--ink)] py-2 pl-5">
      <p className={`display text-xl italic ${INK}`}>{title}</p>
      {body ? <p className={`mt-2 text-[14px] leading-7 ${MUTED}`}>{body}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <span className={`block animate-pulse bg-[color-mix(in_srgb,var(--ink)_8%,transparent)] motion-reduce:animate-none ${className}`} />;
}

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <div className={`${SURFACE} space-y-3 py-5`}>
      <Skeleton className="h-4 w-1/2" />
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} className="h-3 w-full" />
      ))}
    </div>
  );
}

/** Tabs as words with an ink underline under the chosen one. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (next: T) => void;
  options: { value: T; label: string; count?: number }[];
}) {
  return (
    <div role="tablist" className="inline-flex flex-wrap gap-x-5 gap-y-1">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={`${MOTION} inline-flex items-baseline gap-1.5 border-b-2 pb-1 text-[14px] ${
              active ? "border-[var(--ink)] font-semibold text-[var(--ink)]" : "border-transparent text-[var(--quiet)] hover:text-[var(--ink)]"
            }`}
          >
            {option.label}
            {option.count != null ? <span className="figure text-[13px] text-[var(--quiet)]">{option.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

const PRIMARY = `${MOTION} inline-flex items-center gap-2 rounded-[3px] bg-[var(--ink)] px-4 py-2 text-[13.5px] font-medium text-[var(--paper)] hover:bg-[color-mix(in_srgb,var(--ink)_86%,var(--signal))] active:translate-y-px disabled:opacity-50`;

export function PrimaryButton({ children, onClick, href, type = "button", disabled }: { children: ReactNode; onClick?: () => void; href?: string; type?: "button" | "submit"; disabled?: boolean }) {
  return href ? (
    <Link href={href} className={PRIMARY}>
      {children}
    </Link>
  ) : (
    <button type={type} className={PRIMARY} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

/** Initials in the display face inside a hairline ring. */
export function Monogram({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  const words = name.split(/[\s_-]+/).filter(Boolean);
  const letters = (words.length > 1 ? `${words[0][0]}${words[1][0]}` : name.slice(0, 2)).toUpperCase();
  const dims = size === "lg" ? "h-12 w-12 text-lg" : size === "sm" ? "h-7 w-7 text-[11px]" : "h-10 w-10 text-[15px]";
  return (
    <span className={`display flex ${dims} shrink-0 items-center justify-center rounded-full border border-[var(--ink)] font-[500] text-[var(--ink)]`}>
      {letters}
    </span>
  );
}

/** What a chat or run is about, from its workflow or its words. */
export type Kind = "deploy" | "cost" | "azure" | "logs" | "investigate" | "ssh" | "chat";
export function kindOf(workflow?: string, text?: string): Kind {
  const w = `${workflow || ""} ${text || ""}`.toLowerCase();
  if (/cost|price|saving|bill/.test(w)) return "cost";
  if (/deploy|release|staging|patch|rollback|gold|candidate/.test(w)) return "deploy";
  if (/\bssh\b|vm\b|container|docker/.test(w)) return "ssh";
  if (/azure|resource|subscription/.test(w)) return "azure";
  if (/log|error|slow|latency/.test(w)) return "logs";
  if (/investigat|health|metric/.test(w)) return "investigate";
  return "chat";
}
const KIND_LABEL: Record<Kind, string> = {
  deploy: "Deploy",
  cost: "Cost",
  azure: "Azure",
  logs: "Logs",
  investigate: "Health",
  ssh: "Machine",
  chat: "Note",
};
const KIND_ICON: Record<Kind, Icon> = { deploy: Rocket, cost: DollarSign, azure: Cloud, logs: FileSearch, investigate: Activity, ssh: Terminal, chat: MessageSquare };
/** What a row is about, as a small line icon in ink; no coloured tile. */
export function KindIcon({ kind, size = "md" }: { kind: Kind; size?: "sm" | "md" }) {
  const IconCmp = KIND_ICON[kind];
  return (
    <span title={KIND_LABEL[kind]} className="flex shrink-0 items-center justify-center text-[var(--quiet)]">
      <IconCmp className={size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} strokeWidth={1.5} />
    </span>
  );
}
export function kindLabel(kind: Kind) {
  return KIND_LABEL[kind];
}

/** The assistant's mark: a set asterism, not a robot in a gradient tile. */
export function AssistantMark({ size = "md" }: { size?: "sm" | "md" }) {
  return (
    <span
      className={`display flex ${size === "sm" ? "h-7 w-7 text-base" : "h-8 w-8 text-lg"} shrink-0 items-center justify-center rounded-full border border-[var(--ink)] text-[var(--ink)]`}
      aria-hidden
    >
      ⁂
    </span>
  );
}

/** "5 min ago", "Yesterday", "12 Dec". */
export function relativeTime(iso?: string | null) {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const diff = Date.now() - then;
  const min = Math.round(diff / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export function dayBucket(iso?: string | null): "Today" | "Yesterday" | "Earlier" {
  if (!iso) return "Earlier";
  const d = new Date(iso);
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= start) return "Today";
  if (d.getTime() >= start - 86400000) return "Yesterday";
  return "Earlier";
}

export const SUGGESTED_PROMPTS = [
  { icon: DollarSign, title: "Azure cost review", prompt: "Review our Azure cost and VM CPU and memory over the last 90 days and recommend savings" },
  { icon: Cloud, title: "Azure inventory", prompt: "List all the Azure resources and services in our subscription" },
];

/** The fixed Azure chips plus questions about services running now (from /api/v1/suggestions). No fixed service names. */
export function suggestedPrompts(live: { kind: string; service: string; host: string; prompt: string }[]) {
  const extra = live.map((item) =>
    item.kind === "slow"
      ? { icon: Activity, title: `Is ${item.service} slow?`, prompt: item.prompt }
      : { icon: FileSearch, title: "Recent errors", prompt: item.prompt },
  );
  return [...SUGGESTED_PROMPTS, ...extra].slice(0, 4);
}

