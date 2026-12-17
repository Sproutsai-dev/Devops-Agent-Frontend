"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/core";

type Project = { id: string; name: string; owner_id: string };
type Chat = { id: string; title: string; project_id: string; report: string | null };

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState("");
  const [pending, setPending] = useState<{ kind: "chat" | "project"; id: string; title: string; extra: string } | null>(null);

  async function load() {
    const [p, c] = await Promise.all([api("projects"), api("chats")]);
    if (p.ok) setProjects((await p.json()).projects || []);
    if (c.ok) setChats((await c.json()).chats || []);
  }

  useEffect(() => {
    // Loaded after the first paint; the state updates come from the response, not from the effect body.
    queueMicrotask(() => void load());
  }, []);

  async function create() {
    const next = window.prompt("Project name");
    if (!next?.trim()) return;
    await api("projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: next.trim() }),
    });
    await load();
  }

  async function saveName(project: Project) {
    const next = draft.trim();
    if (!next || next === project.name) {
      setEditing(null);
      return;
    }
    setBusy(project.id);
    await api(`projects/${project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: next }),
    });
    setEditing(null);
    setBusy("");
    await load();
  }

  async function confirmDelete() {
    if (!pending || busy) return;
    const target = pending;
    // The dialog closes so the chat row can show the loader until the delete returns.
    setBusy(target.id);
    setPending(null);
    const path = target.kind === "project" ? `projects/${target.id}` : `chats/${target.id}`;
    await api(path, { method: "DELETE" });
    setBusy("");
    await load();
  }

  // The query is a regular expression, so one pattern can match similar chats in every project.
  // A pattern the browser cannot compile is treated as the typed words.
  const needle = query.trim();
  let pattern: RegExp | null = null;
  if (needle) {
    try {
      pattern = new RegExp(needle, "i");
    } catch {
      pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    }
  }
  function matches(text: string) {
    return !pattern || pattern.test(text);
  }
  const shown = projects.filter((project) => {
    if (!pattern) return true;
    if (matches(project.name)) return true;
    return chats.some((chat) => chat.project_id === project.id && matches(chat.title));
  });

  return (
    <div className="flex-1 overflow-auto p-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Projects</h1>
          <p className="text-sm text-[#6B7280]">Rename a project, or delete it together with its chats.</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search projects and chats"
              title="A regular expression. slow|cadvisor matches either word in any project."
              className="w-64 pl-8"
              aria-label="Search projects and chats"
            />
          </div>
          <Button type="button" className="bg-[#6D5EF6]" onClick={() => void create()}>
            Create project
          </Button>
        </div>
      </div>
      {projects.length === 0 && (
        <p className="mb-4 text-sm text-[#6B7280]">No projects yet. Create one for a release stream or an investigation.</p>
      )}
      {projects.length > 0 && shown.length === 0 && (
        <p className="mb-4 text-sm text-[#6B7280]">No project or chat matches.</p>
      )}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((p) => {
          const owned = chats.filter((c) => c.project_id === p.id);
          const matched = pattern ? owned.filter((c) => matches(c.title)) : owned;
          // A chat search lists every match. An idle page keeps the short preview.
          const list = pattern && matched.length ? matched : owned;
          const opened = open === p.id || Boolean(pattern && matched.length);
          const visible = opened ? list : list.slice(0, 2);
          return (
            <article key={p.id} className="rounded-2xl border border-[#E3E7EE] bg-white p-4">
              <div className="mb-2 flex items-start justify-between gap-2">
                {editing === p.id ? (
                  <form
                    className="flex flex-1 gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void saveName(p);
                    }}
                  >
                    <Input value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus aria-label="Project name" />
                    <Button type="submit" size="sm" className="bg-[#6D5EF6]" disabled={busy === p.id}>
                      Save
                    </Button>
                  </form>
                ) : (
                  <h2 className="font-medium">{p.name}</h2>
                )}
                <div className="flex shrink-0 items-center gap-1">
                  {editing !== p.id && (
                    <button
                      type="button"
                      className="rounded-lg p-1 text-[#6D5EF6] hover:bg-[#F3F0FF]"
                      aria-label={`Edit ${p.name}`}
                      title="Edit"
                      onClick={() => {
                        setEditing(p.id);
                        setDraft(p.name);
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  )}
                  <Link
                    href={`/?project=${p.id}`}
                    className="rounded-lg p-1 text-[#6D5EF6] hover:bg-[#F3F0FF]"
                    aria-label={`New chat in ${p.name}`}
                    title="New chat"
                  >
                    <Plus className="h-4 w-4" />
                  </Link>
                  <button
                    type="button"
                    className="rounded-lg p-1 text-[#E5484D] hover:bg-red-50 disabled:opacity-40"
                    aria-label={`Delete ${p.name}`}
                    title="Delete"
                    disabled={busy === p.id}
                    onClick={() =>
                      setPending({
                        kind: "project",
                        id: p.id,
                        title: p.name,
                        extra: list.length ? ` This also deletes its ${list.length} chat${list.length === 1 ? "" : "s"}.` : "",
                      })
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <button type="button" className="text-xs text-[#6B7280]" onClick={() => setOpen(opened ? null : p.id)}>
                {`${list.length} chat${list.length === 1 ? "" : "s"}`}
              </button>
              {visible.map((c) => (
                <div key={c.id} className="mt-2 flex items-center justify-between gap-2">
                  <Link href={`/chats/${c.id}`} className="min-w-0 truncate text-sm hover:text-[#6D5EF6]">
                    {c.title}
                    {c.report ? " · report saved" : ""}
                  </Link>
                  <button
                    type="button"
                    className="shrink-0 rounded-lg p-1 text-[#E5484D] hover:bg-red-50 disabled:opacity-40"
                    aria-label={`Delete ${c.title}`}
                    title="Delete"
                    disabled={Boolean(busy)}
                    onClick={() => setPending({ kind: "chat", id: c.id, title: c.title, extra: "" })}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {!opened && list.length > 2 && (
                <button type="button" className="mt-2 text-sm text-[#6D5EF6]" onClick={() => setOpen(p.id)}>
                  …
                </button>
              )}
            </article>
          );
        })}
      </div>
      <ConfirmDialog
        open={Boolean(pending)}
        title={pending?.kind === "project" ? "Delete this project?" : "Delete this chat?"}
        description={
          pending?.kind === "project"
            ? `Delete “${pending.title}”?${pending.extra}`
            : pending
              ? `Delete the chat “${pending.title}”?`
              : ""
        }
        busy={Boolean(busy)}
        onCancel={() => setPending(null)}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
