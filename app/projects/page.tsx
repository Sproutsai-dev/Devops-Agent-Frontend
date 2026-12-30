"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FolderPlus, MoreHorizontal, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { NewProjectDialog } from "@/components/new-project-dialog";
import { api } from "@/lib/core";
import {
  EmptyState,
  KindIcon,
  MOTION,
  MUTED,
  PageHeader,
  PageShell,
  PrimaryButton,
  Skeleton,
  StatePill,
  StatRow,
  StatTile,
  kindOf,
  relativeTime,
} from "@/components/ui/page-kit";

type Project = { id: string; name: string; owner_id: string; created_at?: string; updated_at?: string };
type Chat = { id: string; title: string; project_id: string; report: string | null; run_id?: string | null; created_at?: string; updated_at?: string };
type RunRow = { run_id: string; workflow: string; state: string; chat_id?: string };

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState("");
  const [pending, setPending] = useState<{ kind: "chat" | "project"; id: string; title: string; extra: string } | null>(null);
  const [runs, setRuns] = useState<Record<string, RunRow>>({});
  const [menu, setMenu] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [creating, setCreating] = useState(false);

  async function load() {
    const [p, c, r] = await Promise.all([api("projects"), api("chats"), api("runs").catch(() => null)]);
    if (p.ok) setProjects((await p.json()).projects || []);
    if (c.ok) setChats((await c.json()).chats || []);
    if (r?.ok) {
      const rows = ((await r.json()).runs || []) as RunRow[];
      setRuns(Object.fromEntries(rows.map((row) => [row.run_id, { run_id: row.run_id, workflow: row.workflow, state: row.state, chat_id: row.chat_id }])));
    }
    setLoaded(true);
  }

  useEffect(() => {
    // Loaded after the first paint; the state updates come from the response, not from the effect body.
    queueMicrotask(() => void load());
  }, []);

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

  const lastActivity = (projectChats: Chat[], project: Project) =>
    projectChats.map((c) => c.updated_at || c.created_at || "").sort().pop() || project.updated_at || project.created_at || "";
  const runList = Object.values(runs);
  const busyRuns = runList.filter((run) => run.state === "awaiting_approval" || run.state === "running").length;
  const latestChat = [...chats].sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))[0];

  return (
    <PageShell header={
      <PageHeader
        kicker="The index"
        title="Projects"
        subtitle="Every release stream and investigation, with its conversations filed underneath. Open one to pick up where you left off."
        actions={
          <>
            <label className="flex items-center gap-2 rounded-[3px] border border-field px-2.5 py-1.5 focus-within:border-[var(--ink)]">
              <Search className="h-3.5 w-3.5 text-[var(--quiet)]" strokeWidth={1.6} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find a project or chat"
                title="A regular expression. slow|cadvisor matches either word in any project."
                className="w-56 bg-transparent text-[14px] outline-none placeholder:italic placeholder:text-[var(--quiet)]"
                aria-label="Search projects and chats"
              />
            </label>
            <PrimaryButton onClick={() => setCreating(true)}>
              <FolderPlus className="h-4 w-4" strokeWidth={1.6} /> New project
            </PrimaryButton>
          </>
        }
      >
        <StatRow>
          <StatTile label="Projects" value={projects.length} hint="streams & investigations" loading={!loaded} />
          <StatTile label="Conversations" value={chats.length} hint={latestChat ? `last ${relativeTime(latestChat.updated_at)}` : "none yet"} loading={!loaded} />
          <StatTile label="Runs recorded" value={runList.length} tone="green" hint={`${runList.filter((r) => r.state === "succeeded").length} succeeded`} loading={!loaded} />
          <StatTile label="In flight" value={busyRuns} tone="amber" hint="running or awaiting approval" href="/inbox" loading={!loaded} />
        </StatRow>
      </PageHeader>
    }>
      <div className="grid items-start gap-14 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0">
          {!loaded ? (
            <div className="space-y-4">
              <Skeleton className="h-7 w-1/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
            </div>
          ) : projects.length === 0 ? (
            <EmptyState
              title="No projects yet."
              body="Create one for a release stream or an investigation. Its chats and reports stay together."
              action={
                <PrimaryButton onClick={() => setCreating(true)}>
                  <Plus className="h-4 w-4" /> Create the first project
                </PrimaryButton>
              }
            />
          ) : shown.length === 0 ? (
            <EmptyState
              title="Nothing matches."
              body={`No project or chat matches “${needle}”.`}
              action={
                <button type="button" className="ink-link text-sm font-medium" onClick={() => setQuery("")}>
                  Clear the search
                </button>
              }
            />
          ) : null}

          <div className="reveal space-y-12">
            {shown.map((p, index) => {
              const owned = [...chats.filter((c) => c.project_id === p.id)].sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
              const matched = pattern ? owned.filter((c) => matches(c.title)) : owned;
              // A chat search lists every match. An idle page keeps the short preview.
              const list = pattern && matched.length ? matched : owned;
              const opened = open === p.id || Boolean(pattern && matched.length);
              const visible = opened ? list : list.slice(0, 5);
              const when = lastActivity(owned, p);
              return (
                <section key={p.id} style={{ ["--i" as string]: index }} className="grid gap-x-6 sm:grid-cols-[3.5rem_minmax(0,1fr)]">
                  <span className="figure text-[2.4rem] leading-none text-[var(--quiet)]">{String(index + 1).padStart(2, "0")}</span>
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-3 border-b border-[var(--ink)] pb-2">
                      {editing === p.id ? (
                        <form
                          className="flex flex-1 items-baseline gap-3"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void saveName(p);
                          }}
                        >
                          <input value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus aria-label="Project name" className="display min-w-0 flex-1 rounded-[3px] border border-field bg-transparent px-2 py-0.5 text-2xl outline-none focus:border-[var(--ink)]" />
                          <button type="submit" className="ink-link text-sm font-medium" disabled={busy === p.id}>
                            Save
                          </button>
                          <button type="button" className="ink-link text-sm text-[var(--quiet)]" onClick={() => setEditing(null)}>
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <h2 className="display min-w-0 flex-1 truncate text-[1.75rem] leading-tight font-[440]">{p.name}</h2>
                      )}
                      <span className={`hidden text-[13px] sm:inline ${MUTED}`}>
                        {`${list.length} conversation${list.length === 1 ? "" : "s"}`}
                        {when ? ` · ${relativeTime(when)}` : ""}
                      </span>
                      <div className="relative shrink-0">
                        <button
                          type="button"
                          className={`${MOTION} p-1 text-[var(--quiet)] hover:text-[var(--ink)]`}
                          aria-label={`Actions for ${p.name}`}
                          aria-expanded={menu === p.id}
                          onClick={() => setMenu(menu === p.id ? null : p.id)}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                        {menu === p.id ? (
                          <div className="paper absolute right-0 z-20 mt-1 w-44 border border-[var(--ink)] py-1 text-sm " onMouseLeave={() => setMenu(null)}>
                            <button
                              type="button"
                              className="flex w-full items-center gap-2 px-3 py-2 text-left hover:text-[var(--signal)]"
                              onClick={() => {
                                setMenu(null);
                                setEditing(p.id);
                                setDraft(p.name);
                              }}
                            >
                              <Pencil className="h-3.5 w-3.5" strokeWidth={1.6} /> Rename
                            </button>
                            <button
                              type="button"
                              disabled={busy === p.id}
                              className="flex w-full items-center gap-2 border-t border-[var(--rule)] px-3 py-2 text-left text-[var(--bad)] disabled:opacity-40"
                              onClick={() => {
                                setMenu(null);
                                setPending({
                                  kind: "project",
                                  id: p.id,
                                  title: p.name,
                                  extra: list.length ? ` This also deletes its ${list.length} chat${list.length === 1 ? "" : "s"}.` : "",
                                });
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} /> Delete project
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {/* The table of contents: title, dotted leader, state and date. */}
                    <ol className="mt-1">
                      {visible.length === 0 ? <li className={`py-3 text-[14px] italic ${MUTED}`}>Nothing filed here yet.</li> : null}
                      {visible.map((c) => {
                        const run = c.run_id ? runs[c.run_id] : undefined;
                        return (
                          <li key={c.id} className="group flex items-baseline gap-3 border-b border-[var(--rule)] py-2.5">
                            <KindIcon kind={kindOf(run?.workflow, c.title)} size="sm" />
                            <Link href={`/chats/${c.id}`} className="min-w-0 truncate text-[15px] text-[var(--ink)] group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4" title={c.title}>
                              {c.title}
                            </Link>
                            <span className="min-w-6 flex-1 translate-y-[-3px] border-b border-dotted border-[var(--rule)]" aria-hidden />
                            {run ? <StatePill state={run.state} /> : c.report ? <StatePill state="done" /> : null}
                            <span className={`figure w-20 shrink-0 text-right text-[13.5px] ${MUTED}`}>{relativeTime(c.updated_at || c.created_at)}</span>
                            <button
                              type="button"
                              className={`${MOTION} shrink-0 self-center p-0.5 text-[var(--bad)] opacity-0 group-hover:opacity-100 focus:opacity-100 disabled:opacity-40`}
                              aria-label={`Delete ${c.title}`}
                              title="Delete"
                              disabled={Boolean(busy)}
                              onClick={() => setPending({ kind: "chat", id: c.id, title: c.title, extra: "" })}
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                    <div className="mt-3 flex gap-5 text-[13px]">
                      <Link href={`/?project=${p.id}`} className="ink-link font-medium" aria-label={`New chat in ${p.name}`}>
                        + New conversation
                      </Link>
                      {!opened && list.length > 5 && (
                        <button type="button" className={`ink-link ${MUTED} hover:text-[var(--ink)]`} onClick={() => setOpen(p.id)}>
                          All {list.length}
                        </button>
                      )}
                      {opened && !pattern && list.length > 5 && (
                        <button type="button" className={`ink-link ${MUTED} hover:text-[var(--ink)]`} onClick={() => setOpen(null)}>
                          Fewer
                        </button>
                      )}
                    </div>
                  </div>
                </section>
              );
            })}
          </div>
        </div>
        <aside className="space-y-10 lg:sticky lg:top-6">
          <div>
            <div className="mb-2 flex items-baseline justify-between border-b border-[var(--ink)] pb-1.5">
              <p className="smallcaps !text-[var(--ink)]">Lately</p>
              <Link href="/" className="ink-link text-xs font-medium">
                Ask something
              </Link>
            </div>
            {!loaded ? (
              <div className="space-y-3">
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="h-3.5 w-4/5" />
              </div>
            ) : chats.length === 0 ? (
              <p className={`text-sm italic ${MUTED}`}>No conversations yet.</p>
            ) : (
              <ol>
                {[...chats]
                  .sort((x, y) => (y.updated_at || "").localeCompare(x.updated_at || ""))
                  .slice(0, 6)
                  .map((c) => {
                    const run = c.run_id ? runs[c.run_id] : undefined;
                    return (
                      <li key={c.id} className="border-b border-[var(--rule)] py-2.5 last:border-0">
                        <Link href={`/chats/${c.id}`} className="block text-[13.5px] leading-5 hover:text-[var(--signal)]">
                          <span className="line-clamp-2">{c.title}</span>
                          <span className={`mt-1 flex items-baseline gap-2 text-xs ${MUTED}`}>
                            {relativeTime(c.updated_at || c.created_at)}
                            {run ? <StatePill state={run.state} /> : null}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
              </ol>
            )}
          </div>
          <p className={`border-l-2 border-[var(--ink)] pl-4 text-[13px] leading-6 ${MUTED}`}>
            <span className="display text-base italic text-[var(--ink)]">A note on search.</span> It takes a regular expression: <code className="font-mono text-[12px] text-[var(--ink)]">deploy|cost</code> finds either word in every project.
          </p>
        </aside>
      </div>
      <NewProjectDialog open={creating} onClose={() => setCreating(false)} onCreated={() => void load()} />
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
    </PageShell>
  );
}
