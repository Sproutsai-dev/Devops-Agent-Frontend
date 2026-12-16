"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { readJson } from "@/lib/api";
import { useStage } from "@/lib/stage-context";
import { displayServerName } from "@/lib/server-name";
import { formatIst } from "@/lib/time";
import { api } from "@/lib/core";

type Svc = { name: string; status: string; error_rate: number; tag: string; full_release: boolean };
type HealthBoard = { services?: Svc[]; source?: "prometheus" | "registry"; checked_at?: string; detail?: string };

const STATUS_COLOR: Record<string, string> = {
  healthy: "text-[#16A34A]",
  degraded: "text-[#D97706]",
  down: "text-[#E5484D]",
  unmonitored: "text-[#6B7280]",
};

export default function HealthPage() {
  const [services, setServices] = useState<Svc[]>([]);
  const [source, setSource] = useState<"prometheus" | "registry" | "">("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [checkedAt, setCheckedAt] = useState("");
  const [busy, setBusy] = useState("");
  const [focus, setFocus] = useState("");
  const router = useRouter();
  const { stage, servers, setStage } = useStage();

  async function load(instance: string) {
    const data = await readJson<HealthBoard>(`/api/v1/health/services?instance=${encodeURIComponent(instance)}`);
    // Keep the last board on a failed refresh so the page does not flash empty.
    if (!data) {
      setError(true);
      setLoading(false);
      return;
    }
    setServices(data.services || []);
    setSource(data.source || "registry");
    setCheckedAt(data.checked_at || "");
    setError(false);
    setLoading(false);
  }

  useEffect(() => {
    setFocus(new URLSearchParams(window.location.search).get("service") || "");
  }, []);

  useEffect(() => {
    // The board is the selected instance only. Wait until the menu has a name.
    if (!stage) return;
    setLoading(true);
    void load(stage);
    const timer = setInterval(() => void load(stage), 3 * 60 * 1000);
    return () => clearInterval(timer);
  }, [stage]);

  useEffect(() => {
    if (!focus || loading) return;
    document.getElementById(`service-${focus}`)?.scrollIntoView({ block: "center" });
  }, [focus, loading, services]);

  async function investigate(name: string) {
    const status = services.find((service) => service.name === name)?.status;
    const how = status === "degraded" || status === "down" ? status : "slow";
    setBusy(name);
    const res = await api("chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: `Why is ${name} ${how} since 3 pm?` }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.chat?.id) {
      toast.error(data.detail || "Could not start this check.");
      setBusy("");
      return;
    }
    toast.success(data.run?.state === "awaiting_approval" ? "Plan is waiting for approval." : "Started the check.");
    router.push(`/chats/${data.chat.id}`);
    setBusy("");
  }

  // The board shows the service cards and one highlighted clock. The longer explanation stays off this page.
  const checked = !loading && checkedAt ? formatIst(checkedAt) : "";

  return (
    <div className="flex-1 overflow-auto px-6 py-6">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Service health</h1>
        <label className="block text-xs font-medium text-[#6B7280]">
          Environment
          <span className="relative mt-1 block">
            <select
              aria-label="Environment"
              value={stage}
              disabled={!servers.length}
              onChange={(event) => setStage(event.target.value)}
              className="h-10 w-56 appearance-none rounded-lg border border-[#D0D5DD] bg-white pl-3 pr-9 text-sm font-semibold text-[#1F2430] shadow-sm outline-none focus:border-[#6D5EF6] focus:ring-2 focus:ring-[#6D5EF6]/20 disabled:bg-[#F4F6FA]"
            >
              {!servers.length && <option value="">No hosts</option>}
              {servers.map((option) => (
                <option key={option.toLowerCase()} value={option}>
                  {displayServerName(option)}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
          </span>
        </label>
      </div>
      {loading && <p className="mb-5 text-sm text-[#6B7280]">Loading service health…</p>}
      {checked && (
        <p className="mb-5 text-sm text-[#6B7280]">
          Last check <span className="rounded-md bg-[#F3F0FF] px-2 py-0.5 font-medium text-[#6D5EF6]">{checked}</span>
        </p>
      )}
      {loading && (
        <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-[#E3E7EE]" role="progressbar" aria-label="Loading service health">
          <div className="h-full w-1/3 rounded-full bg-[#6D5EF6]" style={{ animation: "ops-load 1.1s ease-in-out infinite" }} />
          <style>{`@keyframes ops-load { 0% { transform: translateX(-120%); } 100% { transform: translateX(380%); } }`}</style>
        </div>
      )}
      {!loading && error && services.length === 0 && (
        <p className="text-sm text-[#6B7280]">Service health could not be loaded. The check will try again.</p>
      )}
      {!loading && !error && services.length === 0 && (
        <p className="text-sm text-[#6B7280]">{stage ? `No services on ${displayServerName(stage)}.` : "Choose an instance."}</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {services.map((service) => (
          <article
            key={service.name}
            id={`service-${service.name}`}
            className={`rounded-2xl border bg-white p-4 dark:border-white/10 dark:bg-[#1C2230] ${
              focus === service.name ? "border-[#6D5EF6] ring-2 ring-[#6D5EF6]/30" : "border-[#E6E8EF]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{service.name}</h2>
              <span className={`text-xs font-medium ${STATUS_COLOR[service.status] || "text-[#6B7280]"}`}>{service.status}</span>
            </div>
            <Spark status={service.status} />
            <p className="mt-2 text-xs text-[#6B7280]">
              {service.status === "unmonitored"
                ? source === "prometheus"
                  ? "No container or job with this name in Prometheus"
                  : "Prometheus did not answer"
                : service.status === "down"
                  ? "Prometheus reports this target down"
                  : service.tag && service.tag !== "unmonitored"
                    ? service.tag
                    : service.full_release
                      ? "GOLD"
                      : "Excluded from GOLD"}
            </p>
            {service.status === "down" && (
              <button
                type="button"
                className="mt-3 rounded-lg bg-[#6D5EF6] px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
                disabled={busy === service.name}
                onClick={() => void investigate(service.name)}
              >
                {busy === service.name ? "Opening…" : "Investigate"}
              </button>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

/** Status shape only. Bar height follows the reading; it is not a second metric. */
function Spark({ status }: { status: string }) {
  const color = status === "down" ? "#E5484D" : status === "degraded" ? "#D97706" : status === "healthy" ? "#6D5EF6" : "#D1D5DB";
  const heights = status === "down" ? [8, 14, 6, 18, 4] : status === "degraded" ? [10, 16, 12, 8, 14] : [6, 10, 8, 12, 9];
  return (
    <div className="mt-3 flex h-6 items-end gap-1" aria-hidden>
      {heights.map((height, index) => (
        <span key={index} className="w-1.5 rounded-sm" style={{ height, background: color, opacity: 0.35 + index * 0.12 }} />
      ))}
    </div>
  );
}
