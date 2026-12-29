"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PanelLeftClose, PanelLeftOpen, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SproutsBars } from "@/components/sprouts/bars";
import { api } from "@/lib/core";
import { selectProject, type ProjectFilter } from "@/lib/project-filter";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { KindIcon, MOTION, dayBucket, kindOf } from "@/components/ui/page-kit";

type Chat = { id: string; title: string; project_id?: string; updated_at?: string; created_at?: string };

const STORAGE_KEY = "ops-recents-collapsed";

export function Recents({ activeId, filter }: { activeId?: string; filter: ProjectFilter }) {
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
      <aside className="hidden w-12 shrink-0 flex-col items-center border-r border-[var(--rule)] py-3 md:flex">
        <button
          type="button"
          onClick={toggle}
          className="p-2 text-[var(--quiet)] hover:text-[var(--ink)]"
          aria-label="Show chats"
          title="Show chats"
        >
          <PanelLeftOpen className="h-4 w-4" />
        </button>
      </aside>
    );
  }

  const shown = filter.id ? chats.filter((c) => c.project_id === filter.id) : chats;
  const options = [{ value: "", label: "All projects" }, ...filter.projects.map((project) => ({ value: project.id, label: project.name }))];
  const groups = (["Today", "Yesterday", "Earlier"] as const)
    .map((label) => ({ label, items: shown.filter((c) => dayBucket(c.updated_at || c.created_at) === label) }))
    .filter((group) => group.items.length);

  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-[var(--rule)] md:flex">
      <div className="flex items-baseline justify-between px-4 pt-6 pb-2">
        <span className="display text-xl">Recent</span>
        <button
          type="button"
          onClick={toggle}
          className={`${MOTION} p-1.5 text-[var(--quiet)] hover:text-[var(--ink)]`}
          aria-label="Hide chats"
          title="Hide chats"
        >
          <PanelLeftClose className="h-4 w-4" />
        </button>
      </div>
      <div className="px-3 pb-3">
        {filter.projects.length ? (
          <Select items={options} value={filter.id} onValueChange={(value) => selectProject(value || "")}>
            <SelectTrigger aria-label="Show chats of" className="mb-3 w-full rounded-[3px] border-[var(--rule)] px-2 hover:border-[var(--ink)]">
              <SelectValue className="min-w-0 truncate" />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} align="start" className="max-h-80 rounded-[3px]">
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value} title={option.label}>
                  <span className="max-w-48 truncate">{option.label}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        <Link
          href="/"
          className={`${MOTION} flex items-center gap-2 border-y border-[var(--ink)] py-2 text-sm font-medium hover:text-[var(--signal)]`}
          aria-label="New chat"
          title="New chat"
        >
          <Plus className="h-4 w-4" strokeWidth={1.6} /> A new question
        </Link>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-3">
        {shown.length === 0 && (
          <div className="mx-2 mt-4 border-l-2 border-[var(--ink)] px-3 py-2">
            <p className="display text-sm italic text-[var(--quiet)]">
              {filter.id ? "No chats in this project yet. Ask a question to start one." : "Your chats show up here. An admin sees every chat."}
            </p>
          </div>
        )}
        <div className="relative" aria-busy={Boolean(busy)}>
          <div className={busy ? "pointer-events-none" : ""}>
            {groups.map((group) => (
              <div key={group.label} className="mb-2">
                <p className="smallcaps px-3 pt-3 pb-1">{group.label}</p>
                {group.items.map((c) => {
                  const active = c.id === activeId;
                  return (
                    <div
                      key={c.id}
                      className={`${MOTION} group relative flex items-center gap-2 py-0.5 pr-1 pl-3 ${
                        active ? "font-semibold text-[var(--ink)]" : "text-[var(--quiet)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {active ? <span className="absolute top-2 bottom-2 left-0 w-px bg-[var(--ink)]" /> : null}
                      <KindIcon kind={kindOf(undefined, c.title)} size="sm" />
                      <Link href={`/chats/${c.id}`} className="min-w-0 flex-1 truncate py-1.5 text-sm" title={c.title}>
                        {c.title}
                      </Link>
                      <button
                        type="button"
                        className={`${MOTION} shrink-0 rounded-lg p-1 text-[var(--bad)] opacity-0 group-hover:opacity-100 focus:opacity-100 disabled:opacity-40`}
                        aria-label={`Delete ${c.title}`}
                        title="Delete"
                        disabled={Boolean(busy)}
                        onClick={() => setPending(c)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {busy && (
            // One loader, centered on the chat list. The row icons stay as they are.
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--paper)]/80">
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
