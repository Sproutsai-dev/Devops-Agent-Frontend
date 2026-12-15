"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";

type Chat = { id: string; title: string };

const STORAGE_KEY = "ops-recents-collapsed";

export function Recents({ activeId }: { activeId?: string }) {
  const [chats, setChats] = useState<Chat[]>([]);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    setCollapsed(window.localStorage.getItem(STORAGE_KEY) === "1");
  }, []);

  useEffect(() => {
    fetch("/api/v1/chats")
      .then((r) => r.json())
      .then((d) => setChats(d.chats || []))
      .catch(() => setChats([]));
  }, [activeId]);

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
      <div className="flex-1 overflow-auto px-2 pb-3">
        {chats.length === 0 && <p className="px-3 text-xs text-[#6B7280]">Your chats show up here. An admin sees every chat.</p>}
        {chats.map((c) => (
          <Link
            key={c.id}
            href={`/chats/${c.id}`}
            className={`mb-0.5 block truncate rounded-lg px-3 py-2 text-sm ${
              c.id === activeId ? "bg-[#F3F0FF] text-[#6D5EF6]" : "hover:bg-[#F4F6FA]"
            }`}
          >
            {c.title}
          </Link>
        ))}
      </div>
    </aside>
  );
}
