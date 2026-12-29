"use client";

import type { AwsInventory } from "@/lib/types";

import { createElement, useEffect, useMemo, useState } from "react";
import { Cpu, Database, Laptop, Search, Server } from "lucide-react";
import { api } from "@/lib/core";
import {
  EmptyState,
  INK,
  MOTION,
  MUTED,
  PageHeader,
  PageShell,
  Pill,
  SectionHeading,
  Segmented,
  Skeleton,
  StatRow,
  StatTile,
  relativeTime,
} from "@/components/ui/page-kit";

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
  types?: { type: string; items: Resource[] }[];
  /** The server's login cannot read the whole subscription, so an empty list may only be a hidden one. */
  partial?: boolean;
};
type Machine = {
  name: string;
  os: string;
  online: boolean;
  self: boolean;
  ip?: string;
  lastSeen?: string;
  dns?: string;
};
type KeyState = "on_disk" | "missing" | "not_needed" | "not_mapped";
type FleetMachine = {
  id: string;
  sources: ("azure" | "tailscale" | "config")[];
  configured: boolean;
  product: string;
  env: string;
  role: string;
  tags: string[];
  pem: string;
  keyState: KeyState;
  azure?: {
    name: string;
    group: string;
    size: string;
    power: string;
    privateIp: string;
    publicIp: string;
    location: string;
    os: string;
  };
  tailnet?: {
    name: string;
    dns: string;
    ip: string;
    os: string;
    online: boolean;
    lastSeen: string;
  };
  alsoOnTailnet?: {
    name: string;
    dns: string;
    ip: string;
    os: string;
    online: boolean;
    lastSeen: string;
  }[];
};
type TailState =
  | "running"
  | "stopped"
  | "needs_login"
  | "starting"
  | "not_installed"
  | "error";

const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

function roleIcon(role: string, tags: string[]) {
  const all = `${role} ${tags.join(" ")}`;
  if (role === "device") return Laptop;
  if (/db|database|mongo/i.test(all)) return Database;
  if (/dgx|spark|gpu/i.test(all)) return Cpu;
  if (/elastic|search|windows/i.test(all)) return Search;
  return Server;
}
function roleLabel(role: string, tags: string[]) {
  const all = `${role} ${tags.join(" ")}`;
  if (/db|database/i.test(all)) return "db";
  if (/dgx|spark|gpu/i.test(all)) return "gpu";
  if (/elastic|windows/i.test(all)) return "elastic";
  return role || "server";
}

export default function FleetPage() {
  const [azure, setAzure] = useState<Inventory | null>(null);
  const [azureLoaded, setAzureLoaded] = useState(false);
  const [aws, setAws] = useState<AwsInventory | null>(null);
  const [awsLoaded, setAwsLoaded] = useState(false);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [fleet, setFleet] = useState<FleetMachine[]>([]);
  const [fleetNote, setFleetNote] = useState("");
  const [tail, setTail] = useState<{
    ok: boolean;
    state?: TailState;
    detail: string;
  } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [filter, setFilter] = useState<
    "all" | "servers" | "devices" | "prod" | "test" | "missing" | "new"
  >("all");
  const [peerFilter, setPeerFilter] = useState<"online" | "all">("online");

  useEffect(() => {
    void api("aws/resources")
      .then((r) => r.json())
      .then(setAws)
      .catch(() => setAws(null))
      .finally(() => setAwsLoaded(true));
    void api("azure/resources")
      .then((r) => r.json())
      .then(setAzure)
      .catch(() => setAzure(null))
      .finally(() => setAzureLoaded(true));
    void api("fleet")
      .then((r) => r.json())
      .then((data) => {
        setMachines(data.machines || []);
        setFleet(data.inventory?.machines || []);
        setFleetNote(
          data.inventory?.azure && !data.inventory.azure.ok
            ? data.inventory.azure.detail
            : "",
        );
        setTail({
          ok: Boolean(data.ok),
          state: data.state,
          detail: data.detail || "",
        });
      })
      .catch(() => {
        setMachines([]);
        setTail({
          ok: false,
          state: "error",
          detail: "The fleet route did not answer.",
        });
      });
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
    setNote(
      `${name}: ${data.detail || "No answer."}${data.output ? ` ${data.output}` : ""}`,
    );
    setBusy("");
  }

  const peers = useMemo(() => machines.filter((m) => !m.self), [machines]);
  const online = peers.filter((m) => m.online).length;
  const running = tail?.state === "running" || (tail?.ok && !tail.state);
  const missing = fleet.filter((m) => m.keyState === "missing");
  const discovered = fleet.filter((m) => !m.configured);
  const isDevice = (m: FleetMachine) => m.role === "device";
  const shownFleet = fleet.filter((m) =>
    filter === "servers"
      ? !isDevice(m)
      : filter === "devices"
        ? isDevice(m)
        : filter === "prod"
      ? /prod/i.test(m.env)
      : filter === "test"
        ? /test|stag/i.test(m.env)
        : filter === "missing"
          ? m.keyState === "missing"
          : filter === "new"
            ? !m.configured
            : true,
  );
  const shownPeers =
    peerFilter === "online" && running ? peers.filter((p) => p.online) : peers;

  // A list that could not be read is not an empty one: no count is shown for it.
  const azureUnread = azureLoaded && !azure?.connected;
  const azureHidden = (items?: Resource[]) =>
    azureUnread || Boolean(azure?.partial && !items?.length);
  const [active, setActive] = useState("");
  const vmsRunning = fleet.filter((m) =>
    /running/i.test(m.azure?.power || ""),
  ).length;

  return (
    <PageShell
      wide
      header={
        <PageHeader
          wide
          kicker="Infrastructure"
          title="The fleet"
          subtitle="Every machine the console can reach: Azure VMs, AWS resources in every region, the servers on the tailnet, and the keys SSH uses. Nothing is changed on a machine until an admin approves it."
        >
          <StatRow>
            <StatTile
              label="Azure VMs"
              value={
                azureHidden(azure?.machines)
                  ? "–"
                  : (azure?.machines?.length ?? 0)
              }
              hint={
                azureHidden(azure?.machines)
                  ? "no permission to read"
                  : `${vmsRunning} running${azure?.subscription ? ` · ${azure.subscription}` : ""}`
              }
              loading={!azureLoaded}
            />
            <StatTile
              label="Machines"
              value={fleet.length}
              hint={
                discovered.length
                  ? `${discovered.length} found but not configured`
                  : "all configured"
              }
              loading={!tail}
            />
            <StatTile
              label="Tailscale"
              value={running ? `${online}/${peers.length}` : tail ? "Off" : ""}
              tone={running ? "green" : "rose"}
              hint={
                running
                  ? "peers online"
                  : tail?.state === "stopped"
                    ? "stopped on this Mac"
                    : tail?.state === "needs_login"
                      ? "signed out"
                      : "not reachable"
              }
              loading={!tail}
            />
            <StatTile
              label="Missing keys"
              value={missing.length}
              tone={missing.length ? "amber" : "green"}
              hint={
                missing.length
                  ? "PEM not in the creds folder"
                  : "every keyed machine has its PEM"
              }
              loading={!tail}
            />
          </StatRow>
        </PageHeader>
      }
    >
      {/* The rack and the register: the same machines, drawn and listed. Hovering one lights the other. */}
      <section className="mb-14 grid grid-cols-1 gap-12 [&>*]:min-w-0">
        <div>
          <p className="smallcaps mb-3">The rack</p>
          <Rack
            machines={fleet}
            running={Boolean(running)}
            active={active}
            onActive={setActive}
            loading={!tail}
          />
          <p className={`mt-4 max-w-2xl text-[13px] leading-6 ${MUTED}`}>
            One slab per machine, grouped by where it lives. The lamp is its
            state: green running or online, amber not reporting, grey switched
            off or unknown.
          </p>
        </div>
        <div className="min-w-0">
          <SectionHeading
            title="Register"
            count={shownFleet.length}
            hint={
              fleetNote ||
              "Live from Azure and Tailscale, with tags and keys from config."
            }
            right={
              <Segmented
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: "All", count: fleet.length },
                  {
                    value: "servers",
                    label: "Servers",
                    count: fleet.filter((m) => !isDevice(m)).length,
                  },
                  {
                    value: "devices",
                    label: "Devices",
                    count: fleet.filter(isDevice).length,
                  },
                  {
                    value: "prod",
                    label: "Prod",
                    count: fleet.filter((m) => /prod/i.test(m.env)).length,
                  },
                  {
                    value: "test",
                    label: "Test",
                    count: fleet.filter((m) => /test|stag/i.test(m.env)).length,
                  },
                  {
                    value: "missing",
                    label: "Missing key",
                    count: missing.length,
                  },
                  ...(discovered.length
                    ? [
                        {
                          value: "new" as const,
                          label: "New",
                          count: discovered.length,
                        },
                      ]
                    : []),
                ]}
              />
            }
          />
          {!tail ? (
            <div className="space-y-3">
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-11/12" />
              <Skeleton className="h-5 w-10/12" />
            </div>
          ) : shownFleet.length === 0 ? (
            <EmptyState
              title={
                filter === "missing"
                  ? "Every keyed machine has its PEM."
                  : "No machines in this view."
              }
              body={
                filter === "missing"
                  ? "Machines reached over Tailscale need no key, so they never show here."
                  : "Pick another filter. Azure VMs and tailnet servers appear here on their own."
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[44rem] text-left text-[14px]">
                <thead>
                  <tr className="smallcaps">
                    <th className="py-2 pr-4 font-semibold">Machine</th>
                    <th className="py-2 pr-4 font-semibold">Kind</th>
                    <th className="py-2 pr-4 font-semibold">Where</th>
                    <th className="py-2 pr-4 font-semibold">Key</th>
                    <th className="py-2 text-right font-semibold">State</th>
                  </tr>
                </thead>
                <tbody className="reveal">
                  {shownFleet.map((machine, index) => (
                    <RegisterRow
                      key={machine.id}
                      index={index}
                      machine={machine}
                      running={Boolean(running)}
                      active={active === machine.id}
                      onActive={setActive}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Azure resources, set as a short index rather than tiles. */}
      <section className="mb-14">
        <SectionHeading
          title={
            azure?.subscription && /azure/i.test(azure.subscription)
              ? azure.subscription
              : `Azure${azure?.subscription ? `, ${azure.subscription}` : ""}`
          }
          hint={
            azure?.detail ||
            (azureLoaded ? "Azure did not answer." : "Checking Azure…")
          }
          right={
            azure?.groups?.length ? (
              <span className={`text-[13px] ${MUTED}`}>
                {azure.groups.length} resource groups
              </span>
            ) : null
          }
        />
        <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2 xl:grid-cols-4">
          <ResourceIndex
            label="Key vaults"
            items={azure?.vaults || []}
            loading={!azureLoaded}
            unread={azureHidden(azure?.vaults)}
          />
          <ResourceIndex
            label="Registries"
            items={azure?.registries || []}
            loading={!azureLoaded}
            unread={azureHidden(azure?.registries)}
          />
          <ResourceIndex
            label="Storage"
            items={azure?.storage || []}
            loading={!azureLoaded}
            unread={azureHidden(azure?.storage)}
          />
          <ResourceIndex
            label="Virtual machines"
            items={azure?.machines || []}
            loading={!azureLoaded}
            unread={azureHidden(azure?.machines)}
          />
          {(azure?.types || []).map(({ type, items }) => (
            <ResourceIndex
              key={type}
              label={azureLabel(type)}
              items={items}
              loading={!azureLoaded}
            />
          ))}
        </div>
      </section>

      {/* AWS: global services once, regional ones in every enabled region. Each item carries its region. */}
      <section className="mb-14">
        <SectionHeading
          title="AWS"
          hint={
            !awsLoaded
              ? "Checking AWS…"
              : aws?.connected
                ? `Every enabled region (${aws.regions?.length || 0})${aws.scanned_at ? `, read ${aws.scanned_at.slice(0, 16).replace("T", " ")} UTC` : ""}.${aws.denied?.length ? ` Not allowed to read: ${aws.denied.join(", ")}.` : ""}`
                : aws?.error || "AWS is not connected. Settings, Integrations, AWS shows how to connect it."
          }
        />
        {aws?.connected || !awsLoaded ? (
          <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2 xl:grid-cols-4">
            <ResourceIndex label="EC2 instances" items={(aws?.instances || []).map((i) => ({ name: `${i.name || i.id} (${i.state || "?"})`, group: i.region, location: i.region }))} loading={!awsLoaded} />
            <ResourceIndex label="S3 buckets" items={(aws?.buckets || []).map((name) => ({ name, group: aws?.bucket_regions?.[name] || "s3", location: aws?.bucket_regions?.[name] || "" }))} loading={!awsLoaded} />
            <ResourceIndex label="Route 53 zones" items={(aws?.zone_list || []).map((z) => ({ name: String(z.name || ""), group: String(z.id || ""), location: "global" }))} loading={!awsLoaded} />
            <ResourceIndex label="SES identities" items={(aws?.ses_list || []).map((i) => ({ name: String(i.name || ""), group: i.region, location: i.region }))} loading={!awsLoaded} />
            {Object.entries(aws?.other || {}).map(([call, list]) => (
              <ResourceIndex key={call} label={AWS_LABEL[call] || call} items={list.map((i) => ({ name: String(i.name || i.id || ""), group: i.region, location: i.region }))} loading={!awsLoaded} />
            ))}
          </div>
        ) : null}
      </section>

      {/* Tailscale */}
      <section>
        <SectionHeading
          title="Tailscale network"
          count={peers.length || undefined}
          hint={
            running
              ? tail?.detail
              : tail
                ? "Last known peers, from this Mac's Tailscale client."
                : "Reading the tailnet…"
          }
          right={
            running && peers.length ? (
              <Segmented
                value={peerFilter}
                onChange={setPeerFilter}
                options={[
                  { value: "online", label: "Online", count: online },
                  { value: "all", label: "All", count: peers.length },
                ]}
              />
            ) : null
          }
        />
        {tail && !running ? (
          <div className="mb-6 max-w-3xl border-l-2 border-[var(--bad)] py-1 pl-5">
            <p className={`display text-lg ${INK}`}>
              {tail.state === "stopped"
                ? "Tailscale is stopped on this Mac."
                : tail.state === "needs_login"
                  ? "Tailscale is signed out."
                  : tail.state === "not_installed"
                    ? "The Tailscale CLI was not found."
                    : tail.state === "starting"
                      ? "Tailscale is starting."
                      : "Tailscale did not answer."}
            </p>
            <p className={`mt-1 text-[14px] leading-7 ${MUTED}`}>
              {tail.detail.split(/`([^`]+)`/).map((part, i) =>
                i % 2 ? (
                  <code
                    key={i}
                    className="font-mono text-[12.5px] text-[var(--ink)]"
                  >
                    {part}
                  </code>
                ) : (
                  part
                ),
              )}
            </p>
          </div>
        ) : null}
        {!tail ? (
          <div className="space-y-3">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : shownPeers.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-[14px]">
              <thead>
                <tr className="smallcaps">
                  <th className="py-2 pr-4 font-semibold">Peer</th>
                  <th className="py-2 pr-4 font-semibold">Address</th>
                  <th className="py-2 pr-4 font-semibold">System</th>
                  <th className="py-2 pr-4 font-semibold">State</th>
                  <th className="py-2 text-right font-semibold" />
                </tr>
              </thead>
              <tbody>
                {shownPeers.map((machine) => (
                  <tr
                    key={`${machine.name}-${machine.os}-${machine.dns}`}
                    className={`${MOTION} border-t border-[var(--rule)] hover:bg-[color-mix(in_srgb,var(--ink)_3%,transparent)]`}
                  >
                    <td className="py-2.5 pr-4">
                      <div className={`font-medium ${INK}`}>{machine.name}</div>
                      {machine.dns &&
                      norm(machine.dns.split(".")[0]) !== norm(machine.name) ? (
                        <div className={`text-xs ${MUTED}`}>
                          {machine.dns.split(".")[0]}
                        </div>
                      ) : null}
                    </td>
                    <td
                      className={`py-2.5 pr-4 font-mono text-[12.5px] ${MUTED}`}
                    >
                      {machine.ip || "—"}
                    </td>
                    <td
                      className={`py-2.5 pr-4 text-[13px] capitalize ${MUTED}`}
                    >
                      {machine.os || "unknown"}
                    </td>
                    <td className="py-2.5 pr-4">
                      <div className="flex items-baseline gap-2">
                        <Pill
                          tone={
                            machine.online ? "ok" : running ? "bad" : "muted"
                          }
                          dot
                        >
                          {machine.online
                            ? "online"
                            : running
                              ? "offline"
                              : "unknown"}
                        </Pill>
                        {!machine.online && machine.lastSeen ? (
                          <span className={`text-xs ${MUTED}`}>
                            seen {relativeTime(machine.lastSeen)}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="py-2.5 text-right">
                      {machine.online ? (
                        <button
                          type="button"
                          className="ink-link text-[13px] font-medium disabled:opacity-50"
                          disabled={busy === machine.name}
                          onClick={() => void ping(machine.name)}
                        >
                          {busy === machine.name ? "Checking…" : "Check →"}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No machines on the tailnet."
            body="When this Mac is connected to Tailscale, every peer appears here with its address and state."
          />
        )}
        {note ? (
          <p className="mt-4 border-l-2 border-[var(--signal)] pl-4 text-[14px]">
            {note}
          </p>
        ) : null}
      </section>
    </PageShell>
  );
}

function ResourceIndex({
  label,
  items,
  loading,
  unread = false,
}: {
  label: string;
  items: Resource[];
  loading: boolean;
  unread?: boolean;
}) {
  const [all, setAll] = useState(false);
  const limit = 6;
  const shown = all ? items : items.slice(0, limit);
  return (
    <div className="border-t border-[var(--ink)] pt-3">
      <div className="flex items-baseline justify-between">
        <p className={`text-[14px] font-semibold ${INK}`}>{label}</p>
        {loading ? (
          <Skeleton className="h-6 w-8" />
        ) : (
          <span className="figure text-3xl leading-none">
            {unread ? "–" : items.length}
          </span>
        )}
      </div>
      <ul className={`mt-3 space-y-1 text-[13px] ${MUTED}`}>
        {loading ? (
          <li>
            <Skeleton className="h-3.5 w-24" />
          </li>
        ) : items.length === 0 ? (
          <li className="italic">
            {unread ? "No permission to read" : "None visible"}
          </li>
        ) : (
          shown.map((item) => (
            <li
              key={`${item.group}-${item.name}`}
              className="truncate font-mono text-[12.5px]"
              title={`${item.name} · ${item.group}${item.location ? ` · ${item.location}` : ""}`}
            >
              {item.name}
            </li>
          ))
        )}
      </ul>
      {!loading && items.length > limit ? (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="ink-link mt-2 text-[12.5px] font-medium"
        >
          {all ? "Show fewer" : `and ${items.length - limit} more`}
        </button>
      ) : null}
    </div>
  );
}

const AWS_LABEL: Record<string, string> = {
  "rds.describe_db_instances": "RDS databases",
  "lambda.list_functions": "Lambda functions",
  "elbv2.describe_load_balancers": "Load balancers",
  "eks.list_clusters": "EKS clusters",
  "ecs.list_clusters": "ECS clusters",
  "cloudfront.list_distributions": "CloudFront",
  "dynamodb.list_tables": "DynamoDB tables",
  "sqs.list_queues": "SQS queues",
  "sns.list_topics": "SNS topics",
  "elasticache.describe_cache_clusters": "ElastiCache",
};

const AZURE_LABEL: Record<string, string> = {
  "microsoft.compute/disks": "Disks",
  "microsoft.compute/snapshots": "Disk snapshots",
  "microsoft.compute/images": "VM images",
  "microsoft.compute/sshpublickeys": "SSH keys",
  "microsoft.compute/virtualmachines/extensions": "VM extensions",
  "microsoft.compute/virtualmachinescalesets": "VM scale sets",
  "microsoft.network/virtualnetworks": "Virtual networks",
  "microsoft.network/networkinterfaces": "Network interfaces",
  "microsoft.network/networksecuritygroups": "Network security groups",
  "microsoft.network/publicipaddresses": "Public IP addresses",
  "microsoft.network/loadbalancers": "Load balancers",
  "microsoft.network/applicationgateways": "Application gateways",
  "microsoft.network/dnszones": "DNS zones",
  "microsoft.network/privatednszones": "Private DNS zones",
  "microsoft.network/networkwatchers": "Network watchers",
  "microsoft.containerservice/managedclusters": "Kubernetes clusters",
  "microsoft.app/containerapps": "Container apps",
  "microsoft.web/sites": "Web and function apps",
  "microsoft.web/serverfarms": "App Service plans",
  "microsoft.servicebus/namespaces": "Service Bus",
  "microsoft.eventhub/namespaces": "Event Hubs",
  "microsoft.documentdb/databaseaccounts": "Cosmos DB",
  "microsoft.documentdb/mongoclusters": "Cosmos DB for MongoDB",
  "microsoft.dbforpostgresql/flexibleservers": "PostgreSQL servers",
  "microsoft.dbformysql/flexibleservers": "MySQL servers",
  "microsoft.sql/servers": "SQL servers",
  "microsoft.sql/servers/databases": "SQL databases",
  "microsoft.cache/redis": "Redis caches",
  "microsoft.cognitiveservices/accounts": "Azure AI services",
  "microsoft.search/searchservices": "AI Search",
  "microsoft.machinelearningservices/workspaces": "Machine learning workspaces",
  "microsoft.operationalinsights/workspaces": "Log Analytics workspaces",
  "microsoft.insights/components": "Application Insights",
  "microsoft.insights/actiongroups": "Alert action groups",
  "microsoft.insights/metricalerts": "Metric alerts",
  "microsoft.managedidentity/userassignedidentities": "Managed identities",
  "microsoft.recoveryservices/vaults": "Recovery vaults",
};

/** A type without a label is shown by Azure's own name, without the "microsoft." in front. */
function azureLabel(type: string) {
  return AZURE_LABEL[type] || type.replace(/^microsoft\./, "");
}

type Lamp = "ok" | "warn" | "off";
function lampOf(machine: FleetMachine, running: boolean): Lamp {
  if (machine.azure) return /running/i.test(machine.azure.power) ? "ok" : "off";
  if (machine.tailnet)
    return running ? (machine.tailnet.online ? "ok" : "warn") : "off";
  return "off";
}
const LAMP_COLOR: Record<Lamp, string> = {
  ok: "#3f9b6b",
  warn: "#d08a1c",
  off: "#9a9384",
};
const SLAB_COLOR: Record<string, string> = {
  prod: "#e6dcc7",
  test: "#dfe2d6",
  other: "#e9e4da",
};

function rackGroup(machine: FleetMachine) {
  if (machine.azure) return "Azure";
  if (machine.role === "device") return "Devices";
  if (/dgx|spark|gpu/i.test(`${machine.role} ${machine.id}`)) return "GPU";
  if (/elastic|windows|es-node/i.test(`${machine.role} ${machine.id}`))
    return "Elastic";
  return "Tailnet";
}

/** A rack in CSS 3D: one upright cabinet per group, each machine a front-facing unit that slides out when hovered or when its row is. */
function Rack({
  machines,
  running,
  active,
  onActive,
  loading,
}: {
  machines: FleetMachine[];
  running: boolean;
  active: string;
  onActive: (id: string) => void;
  loading: boolean;
}) {
  const groups = ["Azure", "GPU", "Elastic", "Tailnet", "Devices"]
    .map((name) => ({
      name,
      items: machines.filter((m) => rackGroup(m) === name),
    }))
    .filter((g) => g.items.length);
  if (loading) return <Skeleton className="h-72 w-full" />;
  if (!machines.length)
    return <p className={`text-[14px] italic ${MUTED}`}>No machines yet.</p>;
  // Every cabinet gets the same number of slots so they stand on one baseline at one height.
  const slots = Math.max(...groups.map((g) => g.items.length)) + 1;
  return (
    <div className="flex justify-center overflow-hidden border-y border-[var(--rule)] px-4 pt-8 pb-12">
      <div
        className="grid grid-cols-1 items-end gap-x-14 gap-y-12 sm:grid-cols-2 xl:flex xl:gap-14"
        aria-label="Rack of machines"
      >
        {groups.map((group) => (
          <div key={group.name} className="w-[13.5rem]">
            <p className="smallcaps mb-4 flex items-baseline justify-between !text-[var(--ink)]">
              {group.name}
              <span className="figure text-[13px] tracking-normal text-[var(--quiet)] normal-case">
                {group.items.length}{" "}
                {group.items.length === 1 ? "machine" : "machines"}
              </span>
            </p>
            <div className="cabinet-stage">
              <div className="cabinet">
                <div className="cabinet-body">
                  <span className="cabinet-side" aria-hidden />
                  {group.items.map((machine) => {
                    const lamp = lampOf(machine, running);
                    const env = /prod/i.test(machine.env)
                      ? "prod"
                      : /test|stag/i.test(machine.env)
                        ? "test"
                        : "other";
                    return (
                      <button
                        key={machine.id}
                        type="button"
                        className="unit text-left"
                        data-active={active === machine.id}
                        style={{ ["--slab" as string]: SLAB_COLOR[env] }}
                        onMouseEnter={() => onActive(machine.id)}
                        onMouseLeave={() => onActive("")}
                        onFocus={() => onActive(machine.id)}
                        onBlur={() => onActive("")}
                        title={`${machine.id} · ${machine.env || "no env"} · ${lamp === "ok" ? "running" : lamp === "warn" ? "not reporting" : "off or unknown"}`}
                        aria-label={`${machine.id}, ${lamp === "ok" ? "running" : lamp === "warn" ? "not reporting" : "off or unknown"}`}
                      >
                        <span className="unit-face">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${lamp === "ok" ? "led" : ""}`}
                            style={{
                              background: LAMP_COLOR[lamp],
                              boxShadow:
                                lamp === "off"
                                  ? "none"
                                  : `0 0 6px ${LAMP_COLOR[lamp]}`,
                            }}
                          />
                          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#2a2720]">
                            {machine.id}
                          </span>
                          <span className="flex shrink-0 gap-[2px]" aria-hidden>
                            {[0, 1, 2].map((i) => (
                              <span
                                key={i}
                                className="h-3 w-[2px] bg-[#1c1a16]/25"
                              />
                            ))}
                          </span>
                        </span>
                        <span className="unit-side" aria-hidden />
                      </button>
                    );
                  })}
                  {Array.from({ length: slots - group.items.length }).map(
                    (_, i) => (
                      <span
                        key={`blank-${i}`}
                        className="unit-blank"
                        aria-hidden
                      />
                    ),
                  )}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function RegisterRow({
  machine,
  running,
  active,
  onActive,
  index,
}: {
  machine: FleetMachine;
  running: boolean;
  active: boolean;
  onActive: (id: string) => void;
  index: number;
}) {
  const vm = machine.azure;
  const net = machine.tailnet;
  const lamp = lampOf(machine, running);
  return (
    <tr
      style={{ ["--i" as string]: index }}
      onMouseEnter={() => onActive(machine.id)}
      onMouseLeave={() => onActive("")}
      className={`${MOTION} border-t border-[var(--rule)] align-top ${active ? "bg-[color-mix(in_srgb,var(--ink)_4%,transparent)]" : ""}`}
    >
      <td className="py-3 pr-4">
        <div className="flex items-center gap-2">
          {createElement(roleIcon(machine.role, machine.tags), {
            className: "h-3.5 w-3.5 text-[var(--quiet)]",
            strokeWidth: 1.5,
          })}
          <span className={`font-medium ${INK}`}>{machine.id}</span>
        </div>
        {net?.name && norm(net.name) !== norm(machine.id) ? (
          <div className={`mt-0.5 pl-5.5 font-mono text-[11.5px] ${MUTED}`}>
            {net.name}
          </div>
        ) : null}
        {!machine.configured ? (
          <div className="mt-0.5 pl-5.5 text-[11.5px] text-[var(--signal)] italic">
            found, not in config
          </div>
        ) : null}
      </td>
      <td className={`py-3 pr-4 text-[13px] ${MUTED}`}>
        <span
          className={
            /prod/i.test(machine.env) ? "font-semibold text-[var(--ink)]" : ""
          }
        >
          {machine.env || "—"}
        </span>
        <span> · {roleLabel(machine.role, machine.tags)}</span>
        {machine.product ? <span> · {machine.product}</span> : null}
      </td>
      <td className={`py-3 pr-4 text-[13px] ${MUTED}`}>
        {vm ? (
          <div title={`${vm.group} · ${vm.location}`}>
            Azure {vm.size.replace(/^Standard_/, "")}{" "}
            <span className="font-mono text-[12px]">{vm.privateIp}</span>
          </div>
        ) : null}
        {net ? (
          <div>
            Tailnet <span className="font-mono text-[12px]">{net.ip}</span>
            {!running && net.lastSeen ? (
              <span> · seen {relativeTime(net.lastSeen)}</span>
            ) : null}
          </div>
        ) : null}
        {(machine.alsoOnTailnet || []).map((node) => (
          <div key={node.ip} title={`${node.name} · same box`}>
            {node.name} <span className="font-mono text-[12px]">{node.ip}</span>
            {running ? <span> · {node.online ? "online" : "offline"}</span> : null}
          </div>
        ))}
        {!vm && !net ? <span>config only</span> : null}
      </td>
      <td className="py-3 pr-4">
        <KeyPill machine={machine} />
        {machine.pem ? (
          <div
            className={`mt-0.5 max-w-[12rem] truncate font-mono text-[11.5px] ${MUTED}`}
            title={machine.pem}
          >
            {machine.pem}
          </div>
        ) : null}
      </td>
      <td className="py-3 text-right">
        <Pill
          tone={lamp === "ok" ? "ok" : lamp === "warn" ? "warn" : "muted"}
          dot
          title={
            !vm && net && !running
              ? "Tailscale is not connected on this Mac, so this machine's live state cannot be read. Connect Tailscale and reload."
              : undefined
          }
        >
          {vm
            ? vm.power || "unknown"
            : net
              ? running
                ? net.online
                  ? "online"
                  : "offline"
                : "Tailscale off here"
              : "unknown"}
        </Pill>
      </td>
    </tr>
  );
}

function KeyPill({ machine }: { machine: FleetMachine }) {
  if (machine.keyState === "on_disk")
    return (
      <Pill tone="ok" dot>
        on disk
      </Pill>
    );
  if (machine.keyState === "missing")
    return (
      <Pill tone="warn" dot>
        missing
      </Pill>
    );
  if (machine.keyState === "not_needed")
    return <Pill tone="muted">none · Tailscale SSH</Pill>;
  return <Pill tone="muted">not mapped</Pill>;
}
