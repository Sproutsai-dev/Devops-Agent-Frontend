import type { AgentName, TeamLine } from "./decide";

const WAITING: Record<string, string> = { awaiting_approval: "waiting for an admin", needs_review: "waiting for your review", watching: "watching the deploy" };
const WORKING = new Set(["running", "stopping"]);

/** Who works now, worked out from the last line: an assignment hands over, everything else goes back to the orchestrator. */
export function teamState(status: string, lines: TeamLine[]): { working: AgentName[]; waiting: string; over: boolean } {
  const waiting = WAITING[status] || "";
  if (waiting || !WORKING.has(status)) return { working: [], waiting, over: !waiting };
  const last = lines[lines.length - 1];
  if (!last) return { working: ["orchestrator"], waiting, over: false };
  if (last.kind === "assign" && last.to) return { working: [last.to], waiting, over: false };
  // Reviewed and allowed to run: code runs the change and its checks, no agent does.
  if (last.agent === "review" && last.kind === "approve") return { working: [], waiting: "running the change and its checks", over: false };
  if (last.agent === "build" && last.kind === "change") return { working: ["review"], waiting, over: false };
  if (last.agent === "review" && last.kind === "revise" && !last.text.startsWith("Not reached yet")) return { working: ["build"], waiting, over: false };
  if (last.agent === "research") {
    // Several research agents work at once: the others are still busy until every question has its report.
    const from = lines.findLastIndex((line) => line.kind === "assign" && line.to === "research");
    const open = (lines[from]?.tasks?.length || 0) - lines.slice(from + 1).filter((line) => line.agent === "research").length;
    if (open > 0) return { working: ["research"], waiting, over: false };
  }
  return { working: ["orchestrator"], waiting, over: false };
}
