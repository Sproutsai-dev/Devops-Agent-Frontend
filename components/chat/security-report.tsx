"use client";

import { useState } from "react";
import { Badge, CARD, Header, Kpi, MUTED, PdfDownload, SECTION, SectionTitle } from "@/components/chat/rich-report";
import { SEVERITY_NAMES, SEVERITY_WHEN, SOURCE_NAMES, WHO_FIXES, coverageLine, fixOffer, shownEntries, shownFindings, type AuditEntry, type Covered, type Route, type SecurityAudit, type SecurityFinding, type Severity } from "@/lib/security-audit";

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

/** One kind of problem in plain words. Its places open the exact finding, with the evidence and the Fix button. */
function EntryRow({ entry, findings, fresh, onAsk }: { entry: AuditEntry; findings: Map<string, SecurityFinding>; fresh: Set<string>; onAsk?: (prompt: string) => void }) {
  const [open, setOpen] = useState(entry.severity === "critical");
  const [details, setDetails] = useState(false);
  const places = entry.places;
  const known = places.flatMap((place) => findings.get(place.id) || []);
  const facts = [["What is wrong", entry.means], ["What to do", entry.todo], ["Side effects", entry.care], ["Who can fix it", WHO_FIXES[entry.who]]].filter(([, text]) => text);
  return (
    <li className="border-b border-[var(--rule)] py-2.5">
      <button type="button" className="flex w-full items-start gap-2 text-left hover:text-[var(--signal)]" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span aria-hidden className={`mt-1 text-xs transition-transform ${open ? "rotate-90" : ""} ${MUTED}`}>▶</span>
        <span className="min-w-0 flex-1">
          <span className="font-medium break-words">{entry.title}</span>
          <span className={`mt-0.5 flex flex-wrap gap-x-3 text-xs ${MUTED}`}>
            <span>{places.length === 1 ? places[0].name : `${places.length} places`}</span>
            {places.some((place) => fresh.has(place.id)) ? <span className="text-[var(--signal)]">New since the last audit</span> : null}
            {places.every((place) => !place.sure) ? <span>Check first, it may be harmless</span> : null}
          </span>
        </span>
      </button>
      {open ? (
        <div className="mt-2 space-y-2 pl-5 leading-6">
          <dl className="space-y-1.5">
            {facts.map(([name, text]) => (
              <div key={name} className="sm:flex sm:gap-3">
                <dt className={`shrink-0 text-[13px] sm:w-28 ${MUTED}`}>{name}</dt>
                <dd className="min-w-0 break-words">{text}</dd>
              </div>
            ))}
            <div className="sm:flex sm:gap-3">
              <dt className={`shrink-0 text-[13px] sm:w-28 ${MUTED}`}>Where</dt>
              <dd className="min-w-0 flex-1">
                <ul>
                  {places.map((place) => (
                    <li key={place.id} className="flex flex-wrap justify-between gap-x-3">
                      <span className="min-w-0 break-words">{[place.name, place.detail].filter(Boolean).join(": ")}</span>
                      <span className={`text-xs ${MUTED}`}>Ticket {place.id}</span>
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          </dl>
          {known.length ? (
            <button type="button" aria-expanded={details} className="text-[13px] underline underline-offset-4 hover:text-[var(--signal)]" onClick={() => setDetails(!details)}>
              {details ? "Hide the technical details" : entry.severity === "info" ? "Show the technical details" : "Fix it, or see the technical details"}
            </button>
          ) : null}
          {details ? (
            <ul className="border-l border-[var(--rule)] pl-3">
              {known.map((item) => (
                <FindingRow key={item.id} finding={item} isNew={fresh.has(item.id)} onAsk={onAsk} />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

const STATE: Record<Covered["state"], string> = { checked: "text-[var(--ink)]", partly: "text-[var(--warn)]", "not checked": "text-[var(--bad)]" };
const CELL = "border-b border-[var(--rule)] py-1.5 pr-3 text-left align-top";

/** Every part of the estate the audit knows of, and how far it got there. The gaps come first. */
function Coverage({ rows }: { rows: Covered[] }) {
  const gaps = rows.filter((row) => row.state !== "checked");
  const [all, setAll] = useState(!gaps.length);
  return (
    <section className={SECTION}>
      <SectionTitle>Coverage</SectionTitle>
      <p className="pb-2 text-[13px]">{coverageLine(rows)}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-[13px]">
          <thead className={MUTED}>
            <tr>
              <th className={`${CELL} font-normal`}>What</th>
              <th className={`${CELL} font-normal`}>Items</th>
              <th className={`${CELL} font-normal`}>State</th>
            </tr>
          </thead>
          <tbody>
            {(all ? rows : gaps).map((row, index) => (
              <tr key={index}>
                <td className={CELL}>
                  <span className="font-medium">{row.part}</span>
                  <span className={`block text-xs ${MUTED}`}>{[SOURCE_NAMES[row.source], row.note].filter(Boolean).join(". ")}</span>
                </td>
                <td className={`${CELL} tabular-nums`}>{row.count}</td>
                <td className={`${CELL} whitespace-nowrap ${STATE[row.state]}`}>{row.state}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {gaps.length && gaps.length < rows.length ? (
        <button type="button" className="pt-2 text-[13px] underline underline-offset-4 hover:text-[var(--signal)]" onClick={() => setAll(!all)}>
          {all ? "Show only the gaps" : `Show all ${rows.length} parts`}
        </button>
      ) : null}
    </section>
  );
}

function Traffic({ rows, count }: { rows: Route[]; count: number }) {
  const [open, setOpen] = useState(false);
  return (
    <section className={SECTION}>
      <SectionTitle right={<Badge className={MUTED}>{count}</Badge>}>Who talks to whom</SectionTitle>
      <button type="button" aria-expanded={open} className="text-[13px] underline underline-offset-4 hover:text-[var(--signal)]" onClick={() => setOpen(!open)}>
        {open ? "Hide the connections" : "Show the connections between machines, storage and databases"}
      </button>
      {open ? (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[560px] text-[13px]">
            <thead className={MUTED}>
              <tr>
                {["From", "To", "What", "Way", "Encryption"].map((name) => (
                  <th key={name} className={`${CELL} font-normal`}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  <td className={CELL}>{row.from}</td>
                  <td className={CELL}>{row.to}</td>
                  <td className={CELL}>{row.what} <span className={MUTED}>{row.port}</span></td>
                  <td className={`${CELL} ${row.path === "internet" ? "text-[var(--bad)]" : ""}`}>{row.path}</td>
                  <td className={`${CELL} ${row.crypt === "plain" ? "text-[var(--warn)]" : ""}`}>{row.crypt}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {count > rows.length ? <p className={`pt-2 text-[13px] ${MUTED}`}>{count - rows.length} more are in the PDF.</p> : null}
        </div>
      ) : null}
    </section>
  );
}

/** What the security audit found, the worst first, each with its solution. A fix is planned in this chat and waits for an approval. */
export function SecurityAuditCard({ data, onAsk }: { data: SecurityAudit; onAsk?: (prompt: string) => void }) {
  const [source, setSource] = useState("");
  const problems = data.counts.critical + data.counts.high + data.counts.medium + data.counts.low;
  const sources = [...new Set(data.findings.map((item) => item.source))];
  const fresh = new Set(data.before?.new || []);
  const byId = new Map(data.findings.map((item) => [item.id, item]));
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
          <Kpi key={level} label={`${SEVERITY_NAMES[level]}: ${SEVERITY_WHEN[level].toLowerCase()}`} value={String(data.counts[level])} />
        ))}
      </div>
      {data.entries?.length ? (
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 text-[13px] leading-6">
          <p className="min-w-0 flex-1 basis-72">
            A ticket number such as {data.entries[0].places[0]?.id} is only the name of one problem in one place. It does not say how serious it is.
            {data.technical ? " The second PDF has the commands for your technical team." : null}
          </p>
          {data.technical ? <PdfDownload path={data.technical} compact label="Technical PDF, with commands" /> : null}
        </div>
      ) : null}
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
      {data.entries?.length ? shownEntries(data.entries, data.findings, source).map(({ severity, rows }) => (
        <section key={severity} className={SECTION}>
          <SectionTitle right={<Badge className={TONE[severity]}>{rows.reduce((sum, entry) => sum + entry.places.length, 0)}</Badge>}>
            <span className={TONE[severity]}>{severity === "info" ? SEVERITY_NAMES[severity] : `${SEVERITY_NAMES[severity]}: ${SEVERITY_WHEN[severity].toLowerCase()}`}</span>
          </SectionTitle>
          <ul>
            {rows.map((entry) => (
              <EntryRow key={`${entry.severity} ${entry.title}`} entry={entry} findings={byId} fresh={fresh} onAsk={onAsk} />
            ))}
          </ul>
        </section>
      )) : shownFindings(data.findings, source).map(({ severity, rows }) => (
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
      {data.coverage?.length ? <Coverage rows={data.coverage} /> : null}
      {data.routes?.length ? <Traffic rows={data.routes} count={data.routeCount || data.routes.length} /> : null}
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
