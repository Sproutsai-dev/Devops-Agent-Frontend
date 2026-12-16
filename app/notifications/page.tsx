"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/core";

type Note = { id: string; title: string; summary?: string; body: string; read?: boolean; ts?: number };

export default function NotificationsPage() {
  const [items, setItems] = useState<Note[]>([]);

  useEffect(() => {
    void api("notifications")
      .then((res) => res.json())
      .then((data) => setItems(data.notifications || []))
      .catch(() => setItems([]));
  }, []);

  return (
    <div className="flex-1 overflow-auto px-6 py-6">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Notifications</h1>
      <p className="mb-4 text-sm text-[#6B7280]">Read and unread alerts. The bell only shows the ones you have not marked read.</p>
      {items.length === 0 && <p className="text-sm text-[#6B7280]">No notifications yet.</p>}
      <div className="max-w-2xl space-y-2">
        {items.map((note) => (
          <Link key={note.id} href={`/notifications/${note.id}`} className="block rounded-2xl border border-[#E6E8EF] bg-white px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="text-sm font-medium">{note.title}</div>
              <span className="text-[11px] text-[#9CA3AF]">{note.read ? "Read" : "Unread"}</span>
            </div>
            <div className="mt-1 line-clamp-2 text-xs text-[#6B7280]">{note.summary || note.body}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
