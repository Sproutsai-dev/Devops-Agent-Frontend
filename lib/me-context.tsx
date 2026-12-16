"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/core";

export type Me = {
  user: { id: string; role: "admin" | "member"; name: string; email: string };
  capabilities: Record<string, boolean>;
  kill_switch: boolean;
  live_writes?: boolean;
  llm_mode?: "hosted" | "api_key";
  vault?: boolean;
  mongo?: boolean;
  sample_data: boolean;
  pending_approvals?: number;
};

type MeState = {
  me: Me | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
};

const Ctx = createContext<MeState>({ me: null, loading: true, error: null, refresh: async () => {} });

export function MeProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    // The shell keeps the dashboard hidden until this request finishes.
    setLoading(true);
    try {
      const res = await api("me", { cache: "no-store" });
      if (res.status === 401) {
        setMe(null);
        setError("Sign in required");
        return;
      }
      if (!res.ok) {
        setError("Could not load your session");
        return;
      }
      setMe(await res.json());
      setError(null);
    } catch {
      setError("Could not reach the operations API");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 8000);
    return () => clearInterval(t);
  }, [refresh]);

  return <Ctx.Provider value={{ me, loading, error, refresh }}>{children}</Ctx.Provider>;
}

export function useMe() {
  return useContext(Ctx);
}
