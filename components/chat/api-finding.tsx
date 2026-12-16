import type { ApiFinding, ApiHit } from "@/lib/report-text";

/** One endpoint, with the method and the path in separate boxes. */
function EndpointBox({ hit, emphasis }: { hit: ApiHit; emphasis?: boolean }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 ${emphasis ? "border-[#C4B5FD] bg-[#F5F3FF]" : "border-[#E3E7EE] bg-[#F8FAFC]"}`}>
      <span className={`rounded-md px-2 py-1 font-mono text-xs font-semibold ${emphasis ? "bg-[#6D5EF6] text-white" : "bg-[#E5E7EB] text-[#1F2937]"}`}>
        {hit.method}
      </span>
      <span className="rounded-md border border-[#DDD6FE] bg-white px-3 py-1.5 font-mono text-sm text-[#1F2937]">{hit.path}</span>
      <span className="text-xs font-semibold text-[#4C1D95]">{hit.count} {hit.count === 1 ? "time" : "times"}</span>
    </div>
  );
}

/** The APIs found in a log answer, with the most repeated one called out. */
export function ApiFindingView({ finding }: { finding: ApiFinding }) {
  return (
    <div className="mt-2 space-y-3">
      <p className="leading-6 text-[#4B5563]">{finding.lead}</p>
      <div>
        <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-[#6D5EF6]">Most repeated</p>
        <EndpointBox hit={finding.top} emphasis />
      </div>
      {finding.others.length > 0 && (
        <div>
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-[#6B7280]">Also in these logs</p>
          <div className="space-y-2">
            {finding.others.map((hit) => (
              <EndpointBox key={`${hit.method} ${hit.path}`} hit={hit} />
            ))}
          </div>
        </div>
      )}
      {finding.note ? <p className="leading-6 text-[#4B5563]">{finding.note}</p> : null}
    </div>
  );
}
