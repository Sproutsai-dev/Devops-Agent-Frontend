"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { readJson } from "@/lib/api";
import { canonicalServerName } from "@/lib/server-name";

export type ServerEntry = { id: string; label: string; aliases: string[]; group: string; metrics: boolean };

type StageValue = {
  stage: string;
  servers: string[];
  /** Every server with its group, aliases and whether Prometheus scrapes it. */
  entries: ServerEntry[];
  detail: string;
  setStage: (next: string) => void;
};

const StageContext = createContext<StageValue>({
  stage: "",
  servers: [],
  entries: [],
  detail: "",
  setStage: () => undefined,
});

/** Environment names come from Grafana's server dropdown, not a fixed Production/Staging list. */
export function StageProvider({ children }: { children: ReactNode }) {
  const [stage, setStageState] = useState("");
  const [servers, setServers] = useState<string[]>([]);
  const [entries, setEntries] = useState<ServerEntry[]>([]);
  const [detail, setDetail] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const data = await readJson<{ servers?: string[]; detail?: string; entries?: ServerEntry[] }>("/api/v1/grafana/servers");
      if (cancelled) return;
      // One row per host. A saved sprouts-prod-vm selection stays on sprouts-prod.
      const seen = new Set<string>();
      const next = (data?.servers || []).flatMap((name) => {
        if (typeof name !== "string" || !name) return [];
        const canonical = canonicalServerName(name);
        const key = canonical.toLowerCase();
        if (seen.has(key)) return [];
        seen.add(key);
        return [canonical];
      });
      setServers(next);
      setEntries(Array.isArray(data?.entries) ? data.entries : next.map((id) => ({ id, label: id, aliases: [], group: "Servers", metrics: true })));
      setDetail(data?.detail || (data ? "" : "Grafana server list could not be loaded."));
      setStageState((current) => {
        const saved = window.localStorage.getItem("ops-stage") || current;
        if (saved && next.includes(saved)) return saved;
        const folded = canonicalServerName(saved);
        if (folded && next.includes(folded)) return folded;
        return next[0] || "";
      });
    }

    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  function setStage(next: string) {
    if (!servers.includes(next)) return;
    setStageState(next);
    window.localStorage.setItem("ops-stage", next);
  }

  return <StageContext.Provider value={{ stage, servers, entries, detail, setStage }}>{children}</StageContext.Provider>;
}

export function useStage() {
  return useContext(StageContext);
}
