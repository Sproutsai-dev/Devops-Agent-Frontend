"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/core";

export type LiveSuggestion = { kind: "slow" | "errors"; service: string; host: string; prompt: string };

let cached: LiveSuggestion[] | null = null;

/** Example questions built from the services running now. Empty until Prometheus answers; never a fixed service. */
export function useLiveSuggestions() {
  const [items, setItems] = useState<LiveSuggestion[]>(cached || []);
  useEffect(() => {
    if (cached) return;
    let alive = true;
    api("suggestions")
      .then((res) => (res.ok ? res.json() : { suggestions: [] }))
      .then((data: { suggestions?: LiveSuggestion[] }) => {
        cached = data.suggestions || [];
        if (alive) setItems(cached);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return items;
}
