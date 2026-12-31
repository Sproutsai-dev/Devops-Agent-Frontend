"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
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
  /** The backend refused the session: the week is over, or it was signed out elsewhere. */
  signedOut: boolean;
  refresh: () => Promise<void>;
};

const Ctx = createContext<MeState>({ me: null, loading: true, error: null, signedOut: false, refresh: async () => {} });

export function MeProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const seen = useRef(false);

  const refresh = useCallback(async () => {
    // A later refresh must not hide the page. Only the first load waits.
    if (!seen.current) setLoading(true);
    try {
      const res = await api("me", { cache: "no-store" });
      setSignedOut(res.status === 401);
      if (res.status === 401) {
        window.localStorage.removeItem("ops-login");
        setMe(null);
        setError("Sign in required");
        return;
      }
      if (!res.ok) {
        setError("Could not load your session");
        return;
      }
      setMe(await res.json());
      seen.current = true;
      setError(null);
    } catch {
      setSignedOut(false);
      setError("Could not reach the operations API");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void refresh());
    // The session is checked once a minute, so an open page returns to the sign-in screen when the week is over. The chat page does not need this on every answer.
    const t = setInterval(() => void refresh(), 60_000);
    return () => clearInterval(t);
  }, [refresh]);

  return <Ctx.Provider value={{ me, loading, error, signedOut, refresh }}>{children}</Ctx.Provider>;
}

export function useMe() {
  return useContext(Ctx);
}
