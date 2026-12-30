import { Markdown } from "@/components/chat/markdown";
import { RichReportCard, parseRichReport } from "@/components/chat/rich-report";
import { SecurityAuditCard } from "@/components/chat/security-report";
import { StepBlocks } from "@/components/chat/step-blocks";
import { hasReport, reportAsWritten, type TextRun } from "@/lib/chat-text";
import { investigationWriteup, writeupFromStored, type Writeup } from "@/lib/report-text";

/** The report below an answer. Nothing while the run still works or waits. `onAsk` sends a message in this chat; a shared page has none. */
export function reportFor(run: TextRun, onAsk?: (prompt: string) => void) {
  if (!hasReport(run) || !run.report) return null;
  if (reportAsWritten(run)) {
    return (
      <article className="border-t border-[var(--ink)] pt-4 text-sm">
        <p className="smallcaps mb-2">{run.release ? "Release report" : "Deploy report"}</p>
        <Markdown text={run.report} />
      </article>
    );
  }
  const question = run.prompt.split("\nAttached file:")[0];
  // A cost review or inventory step gets its own card. Any other step stays in the plain report.
  const steps = (run.plan?.steps || []).filter((step) => step.status && step.status !== "skipped");
  const rich = steps.map((step) => (step.status === "succeeded" ? parseRichReport(step.summary) : null));
  const plain = steps.filter((_, index) => !rich[index]);
  const cards = rich.filter((item): item is NonNullable<typeof item> => Boolean(item));
  // This card belongs to this run only. A later question has its own run.
  const fromRun = !cards.length
    ? run.plan?.steps?.length
      ? investigationWriteup({
          service: run.services?.[0] || "the service",
          prompt: question,
          steps: run.plan.steps.map((step) => ({ tool: step.tool, status: step.status, summary: step.summary, args: step.args })),
        })
      : writeupFromStored(run.report, run.services?.[0] || "the service", run.prompt)
    : plain.length
      ? investigationWriteup({
          service: run.services?.[0] || "the service",
          prompt: question,
          steps: plain.map((step) => ({ tool: step.tool, status: step.status, summary: step.summary, args: step.args })),
        })
      : null;
  return (
    <>
      {cards.map((report, index) =>
        report.kind === "security_audit" ? (
          <SecurityAuditCard key={`${run.run_id}-${index}`} data={report.data} onAsk={onAsk} />
        ) : (
          <RichReportCard key={`${run.run_id}-${index}`} report={report} question={question} />
        ),
      )}
      {fromRun || !cards.length ? <ReportCard writeup={fromRun} fallback={run.report} changed={Boolean(run.plan?.steps.some((step) => step.tier !== "T0"))} /> : null}
    </>
  );
}

function ReportCard({ writeup, fallback, changed = false }: { writeup: Writeup | null; fallback: string | null; changed?: boolean }) {
  if (!writeup) {
    return (
      <article className="border-t border-[var(--ink)] pt-4 text-sm">
        <p className="smallcaps mb-2">Investigation report</p>
        <Markdown text={fallback || ""} />
      </article>
    );
  }
  return (
    <article className="border-t border-[var(--ink)] pt-4 text-[14.5px] text-[var(--ink)]">
      <p className="smallcaps mb-2">{changed ? "Change report" : "Investigation report"}</p>
      <p className="mb-4 leading-6">{writeup.lead}</p>
      <ol className="space-y-4">
        {writeup.steps.map((step, index) => (
          <li key={`${index}-${step.title}`} className="leading-6">
            <p className="font-medium">
              {index + 1}. {step.title}
            </p>
            <StepBlocks blocks={step.blocks} />
          </li>
        ))}
      </ol>
      <p className="display mt-4 border-t border-[var(--rule)] pt-3 text-[1.05rem] leading-7 italic">{writeup.conclusion}</p>
    </article>
  );
}
