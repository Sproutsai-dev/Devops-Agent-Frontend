"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/core";

type Resource = { name: string; group: string; location: string };
type Inventory = {
  connected: boolean;
  detail: string;
  subscription: string;
  groups: string[];
  vaults: Resource[];
  registries: Resource[];
  storage: Resource[];
  machines: Resource[];
  other: number;
};
type Machine = { name: string; os: string; online: boolean; self: boolean };
type Tagged = { id: string; pem: string; product: string; env: string; role: string; tags: string[]; pemPresent?: boolean };

export default function FleetPage() {
  const [azure, setAzure] = useState<Inventory | null>(null);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [tagged, setTagged] = useState<Tagged[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    void api("azure/resources").then((r) => r.json()).then(setAzure).catch(() => setAzure(null));
    void api("fleet")
      .then((r) => r.json())
      .then((data) => {
        setMachines(data.machines || []);
        setTagged(data.tagged || []);
      })
      .catch(() => setMachines([]));
  }, []);

  async function ping(name: string) {
    setBusy(name);
    setNote("");
    const res = await api("fleet/task", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, action: "ping" }),
    });
    const data = await res.json().catch(() => ({}));
    setNote(`${name}: ${data.detail || "No answer."}${data.output ? ` ${data.output}` : ""}`);
    setBusy("");
  }

  return (
    <div className="flex-1 overflow-auto px-6 py-6">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Fleet</h1>
      <p className="mb-5 max-w-3xl text-sm text-[#6B7280]">
        Machines are reached through Tailscale, and a write is not sent until an admin approves it.
      </p>

      <section className="mb-6 rounded-2xl border border-[#E6E8EF] bg-white p-4">
        <h2 className="text-sm font-semibold">Azure {azure?.subscription ? `· ${azure.subscription}` : ""}</h2>
        <p className="mt-1 text-sm text-[#6B7280]">{azure?.detail || "Checking Azure…"}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Count label="Key vaults" items={azure?.vaults || []} />
          <Count label="Registries" items={azure?.registries || []} />
          <Count label="Storage" items={azure?.storage || []} />
          <Count label="Virtual machines" items={azure?.machines || []} />
        </div>
      </section>

      <section className="mb-6 rounded-2xl border border-[#E6E8EF] bg-white p-4">
        <h2 className="text-sm font-semibold">PEM tags</h2>
        <p className="mt-1 text-sm text-[#6B7280]">A question is matched to these tags, then SSH uses that PEM.</p>
        <div className="mt-3 space-y-2">
          {tagged.map((machine) => (
            <div key={machine.id} className="rounded-xl border border-[#E6E8EF] px-3 py-2">
              <div className="text-sm font-medium">{machine.id}</div>
              <div className="text-xs text-[#6B7280]">
                {machine.pem} · {machine.pemPresent ? "key on disk" : "key missing"} · {machine.tags.join(", ")}
              </div>
            </div>
          ))}
          {!tagged.length && <p className="text-sm text-[#6B7280]">No tagged machines loaded.</p>}
        </div>
      </section>

      <section className="rounded-2xl border border-[#E6E8EF] bg-white p-4">
        <h2 className="text-sm font-semibold">Tailscale</h2>
        <div className="mt-3 space-y-2">
          {machines.filter((machine) => !machine.self).map((machine) => (
            <div key={`${machine.name}-${machine.os}`} className="flex items-center justify-between gap-3 rounded-xl border border-[#E6E8EF] px-3 py-2">
              <div>
                <div className="text-sm font-medium">{machine.name}</div>
                <div className="text-xs text-[#6B7280]">{machine.os || "unknown"} · {machine.online ? "online" : "offline"}</div>
              </div>
              {machine.online && (
                <button
                  type="button"
                  className="rounded-lg bg-[#6D5EF6] px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
                  disabled={busy === machine.name}
                  onClick={() => void ping(machine.name)}
                >
                  {busy === machine.name ? "Checking…" : "Check"}
                </button>
              )}
            </div>
          ))}
        </div>
        {note && <p className="mt-3 text-sm text-[#6B7280]">{note}</p>}
      </section>
    </div>
  );
}

function Count({ label, items }: { label: string; items: Resource[] }) {
  return (
    <div className="rounded-xl bg-[#F6F7FB] p-3">
      <div className="text-xs text-[#6B7280]">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{items.length}</div>
      <div className="mt-1 text-xs text-[#6B7280]">{items.map((item) => item.name).join(", ") || "None visible"}</div>
    </div>
  );
}
