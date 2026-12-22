"use client";

import { useSyncExternalStore } from "react";
import { api } from "@/lib/core";

/** The message that is being answered right now in this tab. Pages follow it live by its id. */
export type ActiveTurn = { id: string; chatId: string; text: string };

let active: ActiveTurn | null = null;
const listeners = new Set<() => void>();
const set = (next: ActiveTurn | null) => {
  active = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useActiveTurn() {
  return useSyncExternalStore(subscribe, () => active, () => null);
}

const newId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `turn-${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
};

/** Send a message (or the pick on a choice card). The page can show what is done for it until the answer comes back. */
export async function sendTurn(path: string, body: Record<string, unknown>, about: { chatId?: string; text?: string } = {}): Promise<Response> {
  const turn: ActiveTurn = { id: newId(), chatId: about.chatId || "", text: about.text || "" };
  set(turn);
  try {
    return await api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, turn: turn.id }) });
  } finally {
    // A second message may have been sent meanwhile. It stays the active one.
    if (active?.id === turn.id) set(null);
  }
}
