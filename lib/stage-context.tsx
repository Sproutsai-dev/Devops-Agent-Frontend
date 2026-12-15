"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { readJson } from "@/lib/api";
import { canonicalServerName } from "@/lib/server-name";

type StageValue = {
  stage: string;
  servers: string[];
  detail: string;
  setStage: (next: string) => void;
};

const StageContext = createContext<StageValue>({
  stage: "",
  servers: [],
  detail: "",
  setStage: () => undefined,
});

/** Environment names come from Grafana's server dropdown, not a fixed Production/Staging list. */
export function StageProvider({ children }: { children: ReactNode }) {
  const [stage, setStageState] = useState("");
  const [servers, setServers] = useState<string[]>([]);
  const [detail, setDetail] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const data = await readJson<{ servers?: string[]; detail?: string }>("/api/v1/grafana/servers");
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
      setDetail(data?.detail || (data ? "" : "Grafana server list could not be loaded."));
      setStageState((current) => {
        const saved = canonicalServerName(window.localStorage.getItem("ops-stage") || current);
        if (saved && next.includes(saved)) return saved;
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

  return <StageContext.Provider value={{ stage, servers, detail, setStage }}>{children}</StageContext.Provider>;
}

export function useStage() {
  return useContext(StageContext);
}
