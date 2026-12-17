"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PanelLeftClose, PanelLeftOpen, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SproutsBars } from "@/components/sprouts/bars";
import { api } from "@/lib/core";

type Chat = { id: string; title: string };

const STORAGE_KEY = "ops-recents-collapsed";

export function Recents({ activeId }: { activeId?: string }) {
  const router = useRouter();
  const [chats, setChats] = useState<Chat[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const [busy, setBusy] = useState("");
  const [pending, setPending] = useState<Chat | null>(null);

  useEffect(() => {
    // localStorage exists only in the browser, so the saved state is read after mount.
    queueMicrotask(() => setCollapsed(window.localStorage.getItem(STORAGE_KEY) === "1"));
  }, []);

  useEffect(() => {
    api("chats")
      .then((r) => r.json())
      .then((d) => setChats(d.chats || []))
      .catch(() => setChats([]));
  }, [activeId]);

  async function removeChat() {
    const chat = pending;
    if (!chat || busy) return;
    // Close the question first so the sidebar loader is what stays on screen.
    setBusy(chat.id);
    setPending(null);
    const res = await api(`chats/${chat.id}`, { method: "DELETE" });
    setBusy("");
    if (!res.ok) return;
    setChats((current) => current.filter((item) => item.id !== chat.id));
    if (chat.id === activeId) router.push("/");
  }

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
  }

  if (collapsed) {
    return (
      <aside className="hidden w-12 shrink-0 flex-col items-center border-r border-[#E3E7EE] bg-white py-3 md:flex">
        <button
          type="button"
          onClick={toggle}
          className="rounded-lg p-2 text-[#6B7280] hover:bg-[#F4F6FA]"
          aria-label="Show chats"
          title="Show chats"
        >
          <PanelLeftOpen className="h-4 w-4" />
        </button>
      </aside>
    );
  }

  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-[#E3E7EE] bg-white md:flex">
      <div className="flex items-center justify-between px-3 py-3 text-sm">
        <span className="font-medium">Recents</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggle}
            className="rounded-lg p-1 text-[#6B7280] hover:bg-[#F4F6FA]"
            aria-label="Hide chats"
            title="Hide chats"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
          <Link href="/" className="rounded-lg p-1 text-[#6D5EF6] hover:bg-[#F3F0FF]" aria-label="New chat" title="New chat">
            <Plus className="h-4 w-4" />
          </Link>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-3">
        {chats.length === 0 && <p className="px-3 text-xs text-[#6B7280]">Your chats show up here. An admin sees every chat.</p>}
        <div className="relative" aria-busy={Boolean(busy)}>
          <div className={busy ? "pointer-events-none" : ""}>
            {chats.map((c) => (
              <div
                key={c.id}
                className={`mb-0.5 flex items-center gap-1 rounded-lg pr-1 ${
                  c.id === activeId ? "bg-[#F3F0FF] text-[#6D5EF6]" : "hover:bg-[#F4F6FA]"
                }`}
              >
                <Link href={`/chats/${c.id}`} className="min-w-0 flex-1 truncate px-3 py-2 text-sm">
                  {c.title}
                </Link>
                <button
                  type="button"
                  className="shrink-0 rounded-lg p-1 text-[#E5484D] hover:bg-red-50 disabled:opacity-40"
                  aria-label={`Delete ${c.title}`}
                  title="Delete"
                  disabled={Boolean(busy)}
                  onClick={() => setPending(c)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
          {busy && (
            // One loader, centered on the chat list. The row icons stay as they are.
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/80">
              <SproutsBars />
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={Boolean(pending)}
        title="Delete this chat?"
        description={pending ? `Delete the chat “${pending.title}”?` : ""}
        busy={Boolean(busy)}
        onCancel={() => setPending(null)}
        onConfirm={() => void removeChat()}
      />
    </aside>
  );
}
