import type { ApiFinding, ApiHit } from "@/lib/report-text";

/** One endpoint, with the method and the path in separate boxes. */
function EndpointBox({ hit, emphasis }: { hit: ApiHit; emphasis?: boolean }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 rounded-[3px] border px-3 py-2 ${emphasis ? "border-[var(--rule)] bg-[color-mix(in_srgb,var(--ink)_4%,transparent)]" : "border-[var(--rule)] bg-[#F8FAFC]"}`}>
      <span className={`rounded-md px-2 py-1 font-mono text-xs font-semibold ${emphasis ? "bg-[var(--ink)] text-white" : "bg-[#E5E7EB] text-[var(--ink)]"}`}>
        {hit.method}
      </span>
      <span className="rounded-md border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] px-3 py-1.5 font-mono text-sm text-[var(--ink)]">{hit.path}</span>
      <span className="text-xs font-semibold text-[var(--signal)]">{hit.count} {hit.count === 1 ? "time" : "times"}</span>
    </div>
  );
}

/** The APIs found in a log answer, with the most repeated one called out. */
export function ApiFindingView({ finding }: { finding: ApiFinding }) {
  return (
    <div className="mt-2 space-y-3">
      <p className="leading-6 text-[var(--quiet)]">{finding.lead}</p>
      <div>
        <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-[var(--signal)]">Most repeated</p>
        <EndpointBox hit={finding.top} emphasis />
      </div>
      {finding.others.length > 0 && (
        <div>
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-[var(--quiet)]">Also in these logs</p>
          <div className="space-y-2">
            {finding.others.map((hit) => (
              <EndpointBox key={`${hit.method} ${hit.path}`} hit={hit} />
            ))}
          </div>
        </div>
      )}
      {finding.note ? <p className="leading-6 text-[var(--quiet)]">{finding.note}</p> : null}
    </div>
  );
}
