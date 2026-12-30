"use client";

import { useState } from "react";
import { Badge, CARD, Header, Kpi, MUTED, PdfDownload, SECTION, SectionTitle } from "@/components/chat/rich-report";
import { SEVERITY_NAMES, SOURCE_NAMES, fixOffer, shownFindings, type SecurityAudit, type SecurityFinding, type Severity } from "@/lib/security-audit";

const TONE: Record<Severity, string> = { critical: "text-[var(--bad)]", high: "text-[var(--bad)]", medium: "text-[var(--warn)]", low: "text-[var(--ink)]", info: "text-[var(--quiet)]" };

function FindingRow({ finding, isNew, onAsk }: { finding: SecurityFinding; isNew: boolean; onAsk?: (prompt: string) => void }) {
  const [open, setOpen] = useState(finding.severity === "critical");
  const [asked, setAsked] = useState(false);
  const offer = onAsk ? fixOffer(finding) : null;
  return (
    <li className="border-b border-[var(--rule)] py-2.5">
      <button type="button" className="flex w-full items-start gap-2 text-left hover:text-[var(--signal)]" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span aria-hidden className={`mt-1 text-xs transition-transform ${open ? "rotate-90" : ""} ${MUTED}`}>▶</span>
        <span className="min-w-0 flex-1">
          <span className="font-medium break-words">{finding.title}</span>
          <span className={`mt-0.5 flex flex-wrap gap-x-3 text-xs ${MUTED}`}>
            <span className="font-mono">{finding.id}</span>
            <span>{SOURCE_NAMES[finding.source]}</span>
            <span>{finding.area}</span>
            {isNew ? <span className="text-[var(--signal)]">New since the last audit</span> : null}
            {finding.sure ? null : <span>Check first, it may be harmless</span>}
          </span>
        </span>
      </button>
      {open ? (
        <div className="mt-2 space-y-2 pl-5 leading-6">
          <p className="break-words">{finding.evidence}</p>
          <p className={MUTED}>{finding.risk}</p>
          <div>
            <p className="font-medium">Solution</p>
            <ol className="list-decimal space-y-0.5 pl-5 marker:text-[var(--quiet)]">
              {finding.solution.map((line, index) => (
                <li key={index} className="break-words">{line}</li>
              ))}
            </ol>
          </div>
          {finding.commands?.length ? <pre className="border-l border-[var(--rule)] py-1 pl-3 font-mono text-xs leading-5 break-words whitespace-pre-wrap">{finding.commands.join("\n")}</pre> : null}
          {finding.effect ? <p className="break-words"><span className="font-medium">What the fix changes: </span>{finding.effect}</p> : null}
          {offer ? (
            <button
              type="button"
              disabled={asked}
              className="rounded-[3px] border border-[var(--ink)] px-3 py-1 text-sm hover:bg-[var(--ink)] hover:text-[var(--paper)] disabled:opacity-50"
              onClick={() => {
                setAsked(true);
                onAsk?.(offer.prompt);
              }}
            >
              {asked ? "Asked below" : offer.label}
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** What the security audit found, the worst first, each with its solution. A fix is planned in this chat and waits for an approval. */
export function SecurityAuditCard({ data, onAsk }: { data: SecurityAudit; onAsk?: (prompt: string) => void }) {
  const [source, setSource] = useState("");
  const problems = data.counts.critical + data.counts.high + data.counts.medium + data.counts.low;
  const sources = [...new Set(data.findings.map((item) => item.source))];
  const fresh = new Set(data.before?.new || []);
  return (
    <article className={CARD}>
      <Header
        eyebrow="Security audit"
        title={problems ? `${problems} problem${problems === 1 ? "" : "s"} found in ${data.about}` : `No problems found in ${data.about}`}
        subtitle={`${data.at.slice(0, 16).replace("T", " ")} UTC. The audit only reads, so nothing was changed.`}
        action={data.pdf ? <PdfDownload path={data.pdf} /> : undefined}
      />
      <div className="grid grid-cols-2 gap-y-4 border-t border-[var(--rule)] py-4 sm:grid-cols-4 sm:divide-x sm:divide-[var(--rule)] [&>*]:sm:pl-4 [&>*:first-child]:sm:pl-0">
        {(["critical", "high", "medium", "low"] as Severity[]).map((level) => (
          <Kpi key={level} label={SEVERITY_NAMES[level]} value={String(data.counts[level])} />
        ))}
      </div>
      {data.before ? (
        <p className={`pb-4 text-[13px] ${MUTED}`}>
          Since the audit of {data.before.at}: {data.before.new.length} new, {data.before.gone} no longer there.
        </p>
      ) : null}
      {sources.length > 1 ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-[var(--rule)] py-3 text-[13px]" role="group" aria-label="Show findings from">
          {["", ...sources].map((item) => (
            <button key={item || "all"} type="button" aria-pressed={source === item} className={source === item ? "font-semibold underline underline-offset-4" : `${MUTED} hover:text-[var(--signal)]`} onClick={() => setSource(item)}>
              {item ? SOURCE_NAMES[item as SecurityFinding["source"]] : "All"}
            </button>
          ))}
        </div>
      ) : null}
      {shownFindings(data.findings, source).map(({ severity, rows }) => (
        <section key={severity} className={SECTION}>
          <SectionTitle right={<Badge className={TONE[severity]}>{rows.length}</Badge>}>
            <span className={TONE[severity]}>{SEVERITY_NAMES[severity]}</span>
          </SectionTitle>
          <ul>
            {rows.map((item) => (
              <FindingRow key={item.id} finding={item} isNew={fresh.has(item.id)} onAsk={onAsk} />
            ))}
          </ul>
        </section>
      ))}
      {data.more ? <p className={`py-3 text-[13px] ${MUTED}`}>{data.more} more findings are in the PDF.</p> : null}
      {data.missing.length ? (
        <section className={SECTION}>
          <SectionTitle>Not checked</SectionTitle>
          <ul className="list-disc space-y-1 pl-5 text-[13px]">
            {data.missing.map((line, index) => (
              <li key={index} className="break-words">{line}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className={SECTION}>
        <SectionTitle>Checked</SectionTitle>
        <p className={`text-[13px] leading-6 ${MUTED}`}>{data.checked.join("; ")}.</p>
      </section>
    </article>
  );
}
