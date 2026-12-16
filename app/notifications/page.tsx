"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/core";

type Note = { id: string; title: string; summary?: string; body: string; read?: boolean; ts?: number };

export default function NotificationsPage() {
  const [items, setItems] = useState<Note[]>([]);
  const [busy, setBusy] = useState(false);
  const unread = items.some((note) => !note.read);

  useEffect(() => {
    void api("notifications")
      .then((res) => res.json())
      .then((data) => setItems(data.notifications || []))
      .catch(() => setItems([]));
  }, []);

  async function markAll() {
    if (busy || !items.some((note) => !note.read)) return;
    setBusy(true);
    // Show them read at once. If the save fails, reload so a still-unread row comes back.
    const previous = items;
    setItems(previous.map((note) => ({ ...note, read: true })));
    try {
      const res = await api("notifications/read-all", { method: "POST" });
      if (!res.ok) throw new Error("save failed");
      window.dispatchEvent(new Event("ops-notifications"));
    } catch {
      setItems(previous);
    } finally {
      setBusy(false);
    }
  }

  async function markOne(id: string) {
    if (busy) return;
    const previous = items;
    setItems(previous.map((note) => (note.id === id ? { ...note, read: true } : note)));
    try {
      const res = await api(`notifications/${id}/read`, { method: "POST" });
      if (!res.ok) throw new Error("save failed");
      window.dispatchEvent(new Event("ops-notifications"));
    } catch {
      setItems(previous);
    }
  }

  return (
    <div className="flex-1 overflow-auto px-6 py-6">
      <div className="max-w-2xl">
        <div className="mb-1 flex items-center justify-between gap-8 pr-4">
          <h1 className="text-2xl font-semibold tracking-tight">Notifications</h1>
          {items.length > 0 && (
            <button
              type="button"
              className="shrink-0 rounded-lg border border-[#5B4EE0] bg-[#6D5EF6] px-3 py-1.5 text-xs font-semibold text-white shadow-sm disabled:border-[#C4B5FD] disabled:bg-[#DDD6FE] disabled:text-[#4C1D95]"
              disabled={busy || !unread}
              onClick={() => void markAll()}
            >
              Mark all as read
            </button>
          )}
        </div>
        <p className="mb-4 text-sm text-[#6B7280]">Read and unread alerts. The bell only shows the ones you have not marked read.</p>
        {items.length === 0 && <p className="text-sm text-[#6B7280]">No notifications yet.</p>}
        {items.length > 0 && (
          <div className="space-y-2">
            {items.map((note) => (
              <div key={note.id} className="flex items-center gap-3 rounded-2xl border border-[#E6E8EF] bg-white px-4 py-3">
                <Link href={`/notifications/${note.id}`} className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{note.title}</div>
                  <div className="mt-1 line-clamp-2 text-xs text-[#6B7280]">{note.summary || note.body}</div>
                </Link>
                <button
                  type="button"
                  className="shrink-0 rounded-lg border border-[#6B7280] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F2430] shadow-sm disabled:border-[#9CA3AF] disabled:bg-[#F3F4F6] disabled:text-[#374151]"
                  disabled={Boolean(note.read)}
                  onClick={() => void markOne(note.id)}
                >
                  {note.read ? "Read" : "Mark as read"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
