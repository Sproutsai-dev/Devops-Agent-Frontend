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
  findings: SecurityFinding[];
  more: number;
};

export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low", "info"];
export const SEVERITY_NAMES: Record<Severity, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low", info: "Good to know" };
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

export function shownFindings(findings: SecurityFinding[], source: string) {
  const rows = source ? findings.filter((item) => item.source === source) : findings;
  return SEVERITIES.map((severity) => ({ severity, rows: rows.filter((item) => item.severity === severity) })).filter((group) => group.rows.length);
}
