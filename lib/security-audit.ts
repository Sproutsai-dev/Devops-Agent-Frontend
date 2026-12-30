/** The security audit as the engine writes it into its report (engine/lib/audit/index.ts). */
export type Severity = "critical" | "high" | "medium" | "low" | "info";
export type SecurityFinding = {
  id: string;
  severity: Severity;
  source: "azure" | "aws" | "gcp" | "server" | "dns" | "monitoring";
  area: string;
  target: string;
  title: string;
  evidence: string;
  risk: string;
  solution: string[];
  commands?: string[];
  effect?: string;
  /** False when it may be harmless and a person should look first. */
  sure: boolean;
  /** The agent has the exact steps. Without them it plans the change first. */
  ready: boolean;
};
export type Covered = { source: SecurityFinding["source"]; part: string; count: number; state: "checked" | "partly" | "not checked"; note: string };
/** One connection between two machines, or from a machine to storage or a database. */
export type Route = { from: string; to: string; kind: string; port: number; what: string; path: string; crypt: "encrypted" | "plain" | "unknown"; seen: string };
export type AuditEntry = {
  severity: Severity;
  title: string;
  means: string;
  todo: string;
  care: string;
  who: "agent" | "plan" | "team" | "";
  places: { id: string; name: string; detail: string; sure: boolean }[];
};
export type SecurityAudit = {
  about: string;
  at: string;
  counts: Record<Severity, number>;
  checked: string[];
  missing: string[];
  /** Absent in audits from before coverage was measured. */
  coverage?: Covered[];
  routes?: Route[];
  routeCount?: number;
  before: { new: string[]; gone: number; at: string } | null;
  pdf: string;
  /** The second file, with the evidence and the commands. */
  technical?: string;
  /** The same problems in plain words, one entry per kind. Absent in older audits. */
  entries?: AuditEntry[];
  findings: SecurityFinding[];
  more: number;
};

export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low", "info"];
export const SEVERITY_NAMES: Record<Severity, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low", info: "Good to know" };
/** When to act on each level, the same words as in the PDF. */
export const SEVERITY_WHEN: Record<Severity, string> = { critical: "Fix today", high: "Fix this week", medium: "Fix this month", low: "When there is time", info: "Nothing to fix" };
export const WHO_FIXES: Record<AuditEntry["who"], string> = {
  agent: "The agent can do this for you. It shows you its plan first and waits for your approval.",
  plan: "The agent can prepare a plan for you to approve.",
  team: "Your team has to do this. The steps are in the technical file.",
  "": "",
};
export const SOURCE_NAMES: Record<SecurityFinding["source"], string> = { azure: "Azure", aws: "AWS", gcp: "Google Cloud", server: "Servers", dns: "DNS", monitoring: "Monitoring" };

/** "31 of 40 parts fully checked, 6 partly, 3 not checked." */
export function coverageLine(rows: Covered[]) {
  const count = (state: Covered["state"]) => rows.filter((row) => row.state === state).length;
  return `${count("checked")} of ${rows.length} parts fully checked, ${count("partly")} partly, ${count("not checked")} not checked.`;
}

/** What the Fix button sends, and what it says. Attack signs need a person first, and Google Cloud is connected for reading only. */
export function fixOffer(finding: SecurityFinding): { label: string; prompt: string } | null {
  if (finding.severity === "info") return null;
  if (finding.ready) return { label: "Fix this", prompt: `Fix finding ${finding.id}` };
  if (finding.source === "gcp" || finding.source === "dns" || finding.area === "Attack signs") return null;
  return { label: "Plan a fix", prompt: `Fix finding ${finding.id}` };
}

/** The plain entries by level. With a source chosen, only the places there, and no entry without one. */
export function shownEntries(entries: AuditEntry[], findings: SecurityFinding[], source: string) {
  const from = new Map(findings.map((item) => [item.id, item.source]));
  const rows = source ? entries.map((entry) => ({ ...entry, places: entry.places.filter((place) => from.get(place.id) === source) })).filter((entry) => entry.places.length) : entries;
  return SEVERITIES.map((severity) => ({ severity, rows: rows.filter((entry) => entry.severity === severity) })).filter((group) => group.rows.length);
}

export function shownFindings(findings: SecurityFinding[], source: string) {
  const rows = source ? findings.filter((item) => item.source === source) : findings;
  return SEVERITIES.map((severity) => ({ severity, rows: rows.filter((item) => item.severity === severity) })).filter((group) => group.rows.length);
}
