"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api } from "@/lib/core";

type Note = { id: string; title: string; summary?: string; body: string; href?: string; read?: boolean };

export default function NotificationDetailPage() {
  const params = useParams<{ id: string }>();
  const [note, setNote] = useState<Note | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    void api("notifications")
      .then((res) => res.json())
      .then((data) => {
        const found = (data.notifications || []).find((item: Note) => item.id === params.id);
        if (!found) setMissing(true);
        else setNote(found);
      })
      .catch(() => setMissing(true));
  }, [params.id]);

  async function mark() {
    if (!note) return;
    await api(`notifications/${note.id}/read`, { method: "POST" });
    setNote({ ...note, read: true });
  }

  return (
    <div className="flex flex-1 flex-col overflow-auto bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] px-6 py-8">
      <div className="mx-auto w-full max-w-3xl rounded-[3px] border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] p-6">
        {missing && <p className="text-sm text-[var(--quiet)]">This notification is no longer here.</p>}
        {note && (
          <>
            <p className="text-xs text-[var(--quiet)]">{note.read ? "Read" : "Unread"}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{note.title}</h1>
            <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-[var(--ink)]">{note.body}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              {note.href && (
                <Link href={note.href} className="rounded-lg bg-[var(--ink)] px-3 py-2 text-sm font-medium text-white">
                  Open the related page
                </Link>
              )}
              {!note.read && (
                <button type="button" className="rounded-lg border border-[var(--rule)] px-3 py-2 text-sm" onClick={() => void mark()}>
                  Mark as read
                </button>
              )}
              <Link href="/notifications" className="rounded-lg px-3 py-2 text-sm text-[var(--quiet)]">
                All notifications
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
