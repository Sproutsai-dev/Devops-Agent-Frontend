"use client";

import { useEffect, useState } from "react";

/** Shown while Claude is still writing the plan. The plan replaces this once it arrives. */
export function ProcessingCard() {
  return (
    <div className="ops-processing" role="status" aria-live="polite">
      <div className="ops-processing-orb" aria-hidden="true">
        <span />
        <span />
      </div>
      <div>
        <strong>Processing</strong>
        <div className="ops-processing-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      </div>
    </div>
  );
}

export type MonitorView = {
  phase: string;
  seconds: number;
  ends_at: number;
  note: string;
  rolling?: string;
  live?: { service: string; container: string; state: "watching" | "ok" | "failing" | "unknown"; note: string }[];
};

const MARK: Record<string, { text: string; cls: string }> = {
  watching: { text: "watching", cls: "text-[var(--quiet)]" },
  ok: { text: "stable", cls: "text-[var(--ok)]" },
  failing: { text: "crashing", cls: "text-[var(--bad)]" },
  unknown: { text: "not readable", cls: "text-[var(--warn)]" },
};

/** Shown for the two minutes after a deploy, while the containers are watched and a crashing service is rolled back. */
export function MonitoringCard({ release }: { release: MonitorView }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  // In a release of several services, the first ones are watched while the others are still being deployed.
  const deploying = release.phase === "deploying";
  const watching = deploying || release.phase === "monitoring";
  const left = watching ? Math.max(0, Math.round((release.ends_at - now) / 1000)) : 0;
  const live = release.live || [];
  return (
    <div className="ops-processing" role="status" aria-live="polite">
      <div className="ops-processing-orb" aria-hidden="true">
        <span />
        <span />
      </div>
      <div className="min-w-0">
        <strong>{watching ? "Monitoring…" : "Rolling back…"}</strong>
        {/* The countdown is not announced each second; the title already says what is going on. */}
        <p className="mt-0.5 text-xs text-[var(--quiet)] tabular-nums" aria-live="off">
          {deploying ? "The other services are still being deployed. " : null}
          {watching
            ? left > 0
              ? `${live.length ? `${live.length} container${live.length === 1 ? "" : "s"}, ` : ""}${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left`
              : "Waiting for the last containers to settle"
            : "The other services have been checked. The report follows once the rollback is done."}
        </p>
        {release.rolling ? <p className="mt-1 text-xs text-[var(--warn)]">{release.rolling}</p> : null}
        {live.length > 0 && (
          <ul className="mt-2 max-h-48 space-y-0.5 overflow-auto text-xs">
            {live.map((item) => (
              <li key={`${item.service}-${item.container}`}>
                <span className="font-mono">{item.container}</span> <span className={MARK[item.state]?.cls}>{MARK[item.state]?.text}</span>
                {item.note ? <span className="text-[var(--quiet)]">: {item.note}</span> : null}
              </li>
            ))}
          </ul>
        )}
        <div className="ops-processing-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      </div>
    </div>
  );
}
