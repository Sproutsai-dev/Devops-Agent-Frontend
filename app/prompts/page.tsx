"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { useMe } from "@/lib/me-context";
import type { PromptTemplate } from "@/lib/engine/runtime";
import { api } from "@/lib/core";

export default function PromptsPage() {
  const { me } = useMe();
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [agent, setAgent] = useState<"release" | "operations">("operations");
  const [adminOnly, setAdminOnly] = useState(false);

  async function load() {
    const res = await api("prompts");
    const data = await res.json();
    setPrompts(data.prompts || []);
  }

  useEffect(() => {
    // Loaded after the first paint; the state updates come from the response, not from the effect body.
    queueMicrotask(() => void load());
  }, []);

  if (me && me.user.role !== "admin") {
    return <div className="p-6 text-sm text-[var(--quiet)]">Prompt library is admin-only. Members still see enabled chips on Home.</div>;
  }

  async function save() {
    await api("prompts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, prompt, agent, adminOnly, enabled: true }),
    });
    setTitle("");
    setPrompt("");
    await load();
  }

  async function toggle(id: string, enabled: boolean) {
    await api(`prompts/${id}/enabled`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    await load();
  }

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6">
      <h1 className="mb-1 text-lg font-semibold">Prompt library</h1>
      <p className="mb-4 max-w-2xl text-sm text-[var(--quiet)]">
        Admins control which chips appear on Home and in the Ask drawer. Members only see prompts that are enabled and not marked admin-only.
      </p>
      <section className="mb-6 rounded-[3px] border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] p-4">
        <h2 className="mb-3 text-sm font-semibold">Add a prompt</h2>
        <div className="grid gap-2 md:grid-cols-2">
          <Input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <select className="rounded-lg border border-[var(--rule)] px-2 text-sm" value={agent} onChange={(e) => setAgent(e.target.value as "release" | "operations")}>
            <option value="release">Release agent</option>
            <option value="operations">Operations agent</option>
          </select>
        </div>
        <Textarea className="mt-2" placeholder="Exact instruction the agent will receive" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={adminOnly} onChange={(e) => setAdminOnly(e.target.checked)} />
          Admin-only (production, cost, Azure)
        </label>
        <Button className="mt-3 bg-[var(--ink)]" disabled={!title.trim() || !prompt.trim()} onClick={() => void save()}>
          Save prompt
        </Button>
      </section>
      <ul className="space-y-2">
        {prompts.map((p) => (
          <li key={p.id} className="flex items-start justify-between gap-3 rounded-[3px] border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] p-4">
            <div>
              <div className="text-sm font-medium">{p.title}</div>
              <div className="text-xs text-[var(--quiet)]">
                {p.agent} · {p.adminOnly ? "admin only" : "everyone"}
              </div>
              <p className="mt-1 text-sm">{p.prompt}</p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span>{p.enabled ? "On" : "Off"}</span>
              <Switch checked={p.enabled} onCheckedChange={(v) => void toggle(p.id, v)} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
