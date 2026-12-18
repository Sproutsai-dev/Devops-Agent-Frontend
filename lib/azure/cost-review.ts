/**
 * Azure cost review: joins the inventory, VM sizes, actual cost per resource, Azure retail prices,
 * and host CPU and memory over a window (90 days by default) from Grafana or Prometheus.
 * Every recommendation names the evidence it came from. Nothing here changes Azure.
 */
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { azureArmToken, envOrVault, queryGrafanaSeries, queryPrometheus } from "../connectors/live";
import { renderPdf, type PdfBlock } from "../pdf-report";

const execFileAsync = promisify(execFile);
const AZ_BINS = ["az", "/opt/homebrew/bin/az", "/usr/local/bin/az"];
const HOURS_PER_MONTH = 730;

type Vm = {
  name: string;
  group: string;
  size: string;
  power: string;
  location: string;
  privateIps: string;
  publicIps: string;
  os: string;
};
type Disk = { name: string; group: string; sku: string; sizeGb: number; state: string; location: string };
type PublicIp = { name: string; group: string; sku: string; ip: string; attached: string | null };
type StorageAccount = { name: string; group: string; sku: string; kind: string; tier: string };
type Usage = {
  instance: string;
  host: string;
  cpuAvg?: number;
  cpuP95?: number;
  cpuMax?: number;
  memAvg?: number;
  memP95?: number;
  memMax?: number;
  cpus?: number;
  memGb?: number;
  days?: number;
};
type CostRow = { resourceId: string; service: string; pricing: string; cost: number };
type Finding = { area: string; target: string; action: string; evidence: string; monthly: number | null };

async function az(args: string[], timeout = 45000): Promise<string> {
  for (const bin of AZ_BINS) {
    try {
      const { stdout } = await execFileAsync(bin, args, { timeout, maxBuffer: 32 * 1024 * 1024 });
      return stdout;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
      return "";
    }
  }
  return "";
}

async function azJson<T>(args: string[], timeout = 45000): Promise<T[]> {
  const out = await az([...args, "-o", "json"], timeout);
  try {
    const parsed = JSON.parse(out || "[]");
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

const norm = (value: string) => value.toLowerCase().replace(/:\d+$/, "").replace(/[^a-z0-9]/g, "");

// ---------------------------------------------------------------- metrics

type Series = { data?: { result?: { metric: Record<string, string>; value?: [number, string] }[] } };

async function promQuery(expr: string): Promise<{ rows: { instance: string; value: number; metric: Record<string, string> }[]; source: string }> {
  const attempts: [string, () => Promise<Series>][] = [
    ["Grafana", () => queryGrafanaSeries(expr, 60000)],
    ["Prometheus", () => queryPrometheus(expr, 60000)],
  ];
  let lastError = "";
  for (const [source, run] of attempts) {
    try {
      const body = await run();
      const rows = (body.data?.result || [])
        .map((row) => ({ instance: row.metric.instance || "", value: Number(row.value?.[1]), metric: row.metric }))
        .filter((row) => row.instance && Number.isFinite(row.value));
      return { rows, source };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastError || "No metrics source answered");
}

async function hostUsage(days: number): Promise<{ usage: Usage[]; source: string; note: string }> {
  const cpu = `(100 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)`;
  const mem = `((1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)) * 100)`;
  const win = `[${days}d:1h]`;
  const queries: Record<string, string> = {
    cpuAvg: `avg_over_time(${cpu}${win})`,
    cpuP95: `quantile_over_time(0.95, ${cpu}${win})`,
    cpuMax: `max_over_time(${cpu}${win})`,
    memAvg: `avg by (instance) (avg_over_time(${mem}${win}))`,
    memP95: `max by (instance) (quantile_over_time(0.95, ${mem}${win}))`,
    memMax: `max by (instance) (max_over_time(${mem}${win}))`,
    cpus: `count by (instance) (node_cpu_seconds_total{mode="idle"})`,
    memGb: `max by (instance) (node_memory_MemTotal_bytes) / 1073741824`,
    days: `max by (instance) ((time() - min_over_time(timestamp(node_memory_MemTotal_bytes)${win})) / 86400)`,
  };
  const byInstance = new Map<string, Usage>();
  let source = "";
  const errors: string[] = [];
  await Promise.all(
    Object.entries(queries).map(async ([key, expr]) => {
      try {
        const result = await promQuery(expr);
        source = source || result.source;
        for (const row of result.rows) {
          const item = byInstance.get(row.instance) || { instance: row.instance, host: row.instance.replace(/:\d+$/, "") };
          (item as Record<string, unknown>)[key] = row.value;
          byInstance.set(row.instance, item);
        }
      } catch (err) {
        errors.push(`${key}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }),
  );
  // Host names behind IP:port instances.
  try {
    const names = await promQuery(`max by (instance, nodename) (node_uname_info)`);
    for (const row of names.rows) {
      const item = byInstance.get(row.instance);
      // node-exporter in a container reports the container id (e.g. 1db24821e85b) as nodename; keep the instance label then.
      const nodename = row.metric.nodename || "";
      if (item && nodename && !/^[0-9a-f]{12,64}$/i.test(nodename)) item.host = nodename;
    }
  } catch {
    // The instance label is used as the host name.
  }
  const note = errors.length === Object.keys(queries).length ? `Metrics could not be read: ${errors[0]}` : "";
  return { usage: [...byInstance.values()], source, note };
}

// Words that name the kind of machine rather than which one: "Sprouts-Prod-App-Server" and the
// Prometheus instance "sprouts-prod-vm" both reduce to {sprouts, prod}.
const FILLER = new Set(["vm", "app", "server", "srv", "host", "node", "machine", "instance", "azure"]);
const coreTokens = (value: string) =>
  value
    .toLowerCase()
    .replace(/:\d+$/, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t && !FILLER.has(t));
const sameTokens = (a: string[], b: string[]) => a.length > 0 && a.length === b.length && a.every((t) => b.includes(t));

/** Pairs each VM with at most one metrics instance, and each instance with at most one VM. */
function matchUsage(vms: Vm[], usage: Usage[]): Map<string, Usage> {
  const out = new Map<string, Usage>();
  const taken = new Set<string>();
  const ipsOf = (vm: Vm) => `${vm.privateIps},${vm.publicIps}`.split(/[,\s]+/).filter(Boolean);
  // Private IPs repeat across separate VNets (two VMs here are both 172.16.0.4), so an IP only counts when one VM has it.
  const ipCount = new Map<string, number>();
  for (const vm of vms) for (const ip of ipsOf(vm)) ipCount.set(ip, (ipCount.get(ip) || 0) + 1);
  const rules: ((vm: Vm, u: Usage) => boolean)[] = [
    (vm, u) => ipsOf(vm).some((ip) => ipCount.get(ip) === 1 && ip === u.instance.replace(/:\d+$/, "")),
    (vm, u) => norm(u.host) === norm(vm.name) || norm(u.instance) === norm(vm.name),
    (vm, u) => sameTokens(coreTokens(vm.name), coreTokens(u.instance)) || sameTokens(coreTokens(vm.name), coreTokens(u.host)),
  ];
  for (const rule of rules) {
    for (const vm of vms) {
      if (out.has(vm.name)) continue;
      const hits = usage.filter((u) => !taken.has(u.instance) && rule(vm, u));
      if (hits.length === 1) {
        out.set(vm.name, hits[0]);
        taken.add(hits[0].instance);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- prices and cost

type PriceItem = { armSkuName: string; productName: string; skuName: string; unitPrice: number; unitOfMeasure: string; type: string; reservationTerm?: string; currencyCode: string };
const priceCache = new Map<string, { payg: number | null; ri1y: number | null }>();

async function vmPrice(size: string, region: string, windows: boolean, currency: string) {
  const key = `${size}|${region}|${windows}|${currency}`;
  const hit = priceCache.get(key);
  if (hit) return hit;
  const filter = `serviceName eq 'Virtual Machines' and armRegionName eq '${region}' and armSkuName eq '${size}'`;
  const url = `https://prices.azure.com/api/retail/prices?currencyCode='${encodeURIComponent(currency)}'&$filter=${encodeURIComponent(filter)}`;
  let items: PriceItem[] = [];
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (res.ok) items = ((await res.json()) as { Items?: PriceItem[] }).Items || [];
  } catch {
    items = [];
  }
  const fits = (item: PriceItem) =>
    !/spot|low priority/i.test(`${item.skuName} ${item.productName}`) && /windows/i.test(item.productName) === windows && /hour/i.test(item.unitOfMeasure);
  const payg = items.find((item) => item.type === "Consumption" && fits(item));
  const ri = items.find((item) => item.type === "Reservation" && item.reservationTerm === "1 Year" && !/spot/i.test(item.skuName));
  const value = { payg: payg ? payg.unitPrice : null, ri1y: ri ? ri.unitPrice : null };
  priceCache.set(key, value);
  return value;
}

/** One size down in the same family: Standard_D4s_v3 -> Standard_D2s_v3. */
function smallerSize(size: string) {
  const match = size.match(/^(Standard_[A-Za-z]+)(\d+)(.*)$/);
  if (!match) return "";
  const count = Number(match[2]);
  if (count <= 1) return "";
  const next = count >= 4 ? count / 2 : count - 1;
  if (!Number.isInteger(next)) return "";
  return `${match[1]}${next}${match[3]}`;
}

async function costByResource(days: number): Promise<{ rows: CostRow[]; currency: string; note: string }> {
  const to = new Date();
  const from = new Date(to.getTime() - days * 86400_000);
  const body = {
    // Amortized: reservation purchases are spread onto the VMs that use them, so a reserved VM shows its real cost.
    type: "AmortizedCost",
    timeframe: "Custom",
    timePeriod: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) },
    dataset: {
      granularity: "None",
      aggregation: { totalCost: { name: "Cost", function: "Sum" } },
      grouping: [
        { type: "Dimension", name: "ResourceId" },
        { type: "Dimension", name: "ServiceName" },
        { type: "Dimension", name: "PricingModel" },
      ],
    },
  };
  type Answer = { properties?: { columns?: { name: string }[]; rows?: unknown[][]; nextLink?: string } };
  const parse = (data: Answer) => {
    const cols = (data.properties?.columns || []).map((c) => c.name.toLowerCase());
    const at = (name: string) => cols.indexOf(name);
    const rows: CostRow[] = [];
    let currency = "";
    for (const row of data.properties?.rows || []) {
      const cost = Number(row[at("cost")] ?? row[at("pretaxcost")]);
      if (!Number.isFinite(cost)) continue;
      rows.push({
        resourceId: String(row[at("resourceid")] || "").toLowerCase(),
        service: String(row[at("servicename")] || ""),
        pricing: String(row[at("pricingmodel")] || ""),
        cost,
      });
      currency = currency || String(row[at("currency")] || "");
    }
    return { rows, currency };
  };
  // The service principal first, then the signed-in Azure account (it usually sees the whole subscription).
  const sub = (await envOrVault("AZURE_SUBSCRIPTION_ID")) || (await az(["account", "show", "--query", "id", "-o", "tsv"])).trim();
  if (!sub) return { rows: [], currency: "", note: "No Azure subscription id is configured." };
  const url = `https://management.azure.com/subscriptions/${sub}/providers/Microsoft.CostManagement/query?api-version=2023-03-01`;
  const token = await azureArmToken().catch(() => null);
  let throttled = false;
  // Cost Management allows only a few queries a minute per scope and answers 429 past that; wait and retry.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((done) => setTimeout(done, attempt * 20000));
    throttled = false;
    if (token) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(30000),
        });
        if (res.ok) {
          const parsed = parse((await res.json()) as Answer);
          if (parsed.rows.length) return { ...parsed, note: "" };
        } else if (res.status === 429) {
          throttled = true;
        }
      } catch {
        // Fall through to the signed-in account.
      }
    }
    try {
      const { stdout } = await execFileAsync(AZ_BINS[0], ["rest", "--method", "post", "--url", url, "--body", JSON.stringify(body), "-o", "json"], {
        timeout: 60000,
        maxBuffer: 32 * 1024 * 1024,
      });
      const parsed = parse(JSON.parse(stdout) as Answer);
      if (parsed.rows.length) return { ...parsed, note: "" };
    } catch (err) {
      const text = `${(err as { stderr?: string }).stderr || ""} ${err instanceof Error ? err.message : ""}`;
      if (/429|too many requests/i.test(text)) throttled = true;
    }
    if (!throttled) break;
  }
  return {
    rows: [],
    currency: "",
    note: throttled
      ? "Azure Cost Management is throttling queries right now (429 Too Many Requests); ask again in a few minutes."
      : "Azure Cost Management did not return cost rows (the identity may need the Cost Management Reader role).",
  };
}

// ---------------------------------------------------------------- inventory

const DISK_QUERY = "[].{name:name,group:resourceGroup,sku:sku.name,sizeGb:diskSizeGB,state:diskState,location:location}";

/** Some Azure CLI versions (2.82) refuse `az disk list` without a resource group, so list per group then. */
async function listDisks(group?: string): Promise<Disk[]> {
  if (group) return azJson<Disk>(["disk", "list", "--resource-group", group, "--query", DISK_QUERY]);
  const all = await azJson<Disk>(["disk", "list", "--query", DISK_QUERY]);
  if (all.length) return all;
  const groups = await azJson<string>(["group", "list", "--query", "[].name"]);
  const perGroup = await Promise.all(groups.map((g) => azJson<Disk>(["disk", "list", "--resource-group", g, "--query", DISK_QUERY])));
  return perGroup.flat();
}

// ---------------------------------------------------------------- review

const money = (value: number | null | undefined, currency: string) =>
  value == null || !Number.isFinite(value) ? "n/a" : `${currency} ${value.toLocaleString("en-US", { maximumFractionDigits: value < 100 ? 2 : 0 })}`;
const pct = (value?: number) => (value == null || !Number.isFinite(value) ? "n/a" : `${value.toFixed(1)}%`);

export async function azureCostReview(opts: { days?: number; group?: string; runId?: string; pdf?: boolean } = {}) {
  const days = Math.max(1, Math.min(365, Math.round(opts.days || 90)));
  const groupArgs = opts.group ? ["--resource-group", opts.group] : [];
  const [vms, disks, ips, storage, resources, metrics, costs] = await Promise.all([
    azJson<Vm>([
      "vm", "list", "-d", ...groupArgs, "--query",
      "[].{name:name,group:resourceGroup,size:hardwareProfile.vmSize,power:powerState,location:location,privateIps:privateIps,publicIps:publicIps,os:storageProfile.osDisk.osType}",
    ], 60000),
    listDisks(opts.group),
    azJson<PublicIp>(["network", "public-ip", "list", ...groupArgs, "--query", "[].{name:name,group:resourceGroup,sku:sku.name,ip:ipAddress,attached:ipConfiguration.id}"]),
    azJson<StorageAccount>(["storage", "account", "list", ...groupArgs, "--query", "[].{name:name,group:resourceGroup,sku:sku.name,kind:kind,tier:accessTier}"]),
    azJson<{ type: string }>(["resource", "list", ...groupArgs, "--query", "[].{type:type}"]),
    hostUsage(days).catch((err) => ({ usage: [] as Usage[], source: "", note: err instanceof Error ? err.message : String(err) })),
    costByResource(days),
  ]);
  if (!vms.length && !resources.length) {
    return {
      ok: false,
      summary: "The Azure CLI on this machine returned no resources, so there is nothing to review. Sign in with `az login` on the machine that runs the console and ask again.",
    };
  }
  const currency = costs.currency || "USD";
  const costOf = (needle: string) =>
    costs.rows.filter((row) => row.resourceId.endsWith(`/${needle.toLowerCase()}`)).reduce((sum, row) => sum + row.cost, 0);
  const totalCost = costs.rows.reduce((sum, row) => sum + row.cost, 0);
  const monthly = (windowCost: number) => (windowCost * 30) / days;

  const findings: Finding[] = [];
  const vmRows: string[][] = [["VM", "Group", "Size", "State", "CPU avg", "CPU p95", "Mem avg", "Mem p95", "Days", `Cost/mo (${currency})`]];
  const unmatched: string[] = [];
  const matched = matchUsage(vms, metrics.usage);
  const reservedVm = (name: string) =>
    costs.rows.some((row) => row.resourceId.endsWith(`/${name.toLowerCase()}`) && /reservation|savingsplan/i.test(row.pricing));

  for (const vm of vms) {
    const use = matched.get(vm.name);
    const reserved = reservedVm(vm.name);
    const windows = /windows/i.test(vm.os || "");
    const price = vm.size && vm.location ? await vmPrice(vm.size, vm.location, windows, currency) : { payg: null, ri1y: null };
    const actual = costOf(vm.name);
    const monthlyCompute = actual ? monthly(actual) : price.payg != null ? price.payg * HOURS_PER_MONTH : null;
    vmRows.push([
      vm.name, vm.group, vm.size, (vm.power || "").replace(/^VM /, ""),
      pct(use?.cpuAvg), pct(use?.cpuP95), pct(use?.memAvg), pct(use?.memP95),
      use?.days != null ? String(Math.round(use.days)) : "-",
      monthlyCompute != null ? monthlyCompute.toFixed(0) : "n/a",
    ]);
    const power = (vm.power || "").toLowerCase();
    if (power.includes("stopped") && !power.includes("deallocated")) {
      findings.push({
        area: "Compute", target: vm.name, action: "Deallocate it (Stop in the portal, or az vm deallocate). A stopped VM that is not deallocated is still billed for compute.",
        evidence: `Power state is "${vm.power}".`, monthly: price.payg != null ? price.payg * HOURS_PER_MONTH : null,
      });
      continue;
    }
    if (power.includes("deallocated")) {
      findings.push({
        area: "Compute", target: vm.name, action: "Delete it, or snapshot and delete its disks, if it is no longer needed. Its disks and IP are still billed.",
        evidence: `Deallocated. ${actual ? `It still cost ${money(monthly(actual), currency)} a month over the window.` : ""}`.trim(), monthly: actual ? monthly(actual) : null,
      });
      continue;
    }
    if (!use) {
      unmatched.push(vm.name);
      continue;
    }
    const covered = (use.days ?? 0) >= Math.min(7, days);
    if (covered && (use.cpuP95 ?? 100) < 35 && (use.memP95 ?? 100) < 45) {
      const next = smallerSize(vm.size);
      const nextPrice = next ? await vmPrice(next, vm.location, windows, currency) : { payg: null, ri1y: null };
      // A reserved VM saves the difference between the two reservations, once the reservation is exchanged or renewed.
      const saving = reserved
        ? price.ri1y != null && nextPrice.ri1y != null ? (price.ri1y - nextPrice.ri1y) / 12 : null
        : price.payg != null && nextPrice.payg != null ? (price.payg - nextPrice.payg) * HOURS_PER_MONTH : null;
      const resize = next && (nextPrice.payg != null || nextPrice.ri1y != null) ? `Resize ${vm.size} to ${next}.` : `Move to a smaller size than ${vm.size}.`;
      findings.push({
        area: "Rightsize", target: vm.name,
        action: reserved ? `${resize} It runs on a reservation: exchange the reservation for ${next || "the smaller size"} (Azure allows exchanges) or switch at renewal.` : resize,
        evidence: `Over ${Math.round(use.days ?? days)} days CPU p95 was ${pct(use.cpuP95)} (max ${pct(use.cpuMax)}) and memory p95 ${pct(use.memP95)} (max ${pct(use.memMax)}). Half the size keeps p95 under about ${Math.min(99, (use.cpuP95 ?? 0) * 2).toFixed(0)}% CPU and ${Math.min(99, (use.memP95 ?? 0) * 2).toFixed(0)}% memory.`,
        monthly: saving != null && saving > 0 ? saving : null,
      });
    } else if ((use.cpuP95 ?? 0) > 85 || (use.memP95 ?? 0) > 90) {
      findings.push({
        area: "Capacity", target: vm.name, action: "Keep the size, or size up. This VM is busy; do not downsize it.",
        evidence: `CPU p95 ${pct(use.cpuP95)}, memory p95 ${pct(use.memP95)} over ${Math.round(use.days ?? days)} days.`, monthly: null,
      });
    }
    // Always-on VMs: a 1-year reservation on the size it keeps.
    if (covered && !reserved && price.payg != null && price.ri1y != null) {
      const saving = price.payg * HOURS_PER_MONTH - price.ri1y / 12;
      if (saving > 0) {
        // Without cost rows there is no way to tell a reserved VM from a pay-as-you-go one, so the saving is not counted.
        const known = costs.rows.length > 0;
        findings.push({
          area: "Reservation", target: vm.name,
          action: known
            ? `Buy a 1-year reserved instance for ${vm.size} (or a savings plan) if it stays on 24/7.`
            : `If ${vm.size} is not already covered by a reservation or savings plan, buy a 1-year one when it stays on 24/7 (cost data did not come back, so this was not checked).`,
          evidence: `Pay-as-you-go ${money(price.payg * HOURS_PER_MONTH, currency)}/mo vs reserved ${money(price.ri1y / 12, currency)}/mo at Azure retail prices for ${vm.location}.`,
          monthly: known ? saving : null,
        });
      }
    }
  }

  for (const disk of disks.filter((d) => /unattached/i.test(d.state || ""))) {
    const cost = costOf(disk.name);
    findings.push({
      area: "Storage", target: disk.name, action: "Snapshot it if needed, then delete the unattached disk.",
      evidence: `${disk.sku} ${disk.sizeGb} GB, attached to nothing.`, monthly: cost ? monthly(cost) : null,
    });
  }
  for (const ip of ips.filter((p) => !p.attached)) {
    const cost = costOf(ip.name);
    findings.push({
      area: "Network", target: ip.name, action: "Release the unused public IP.", evidence: `${ip.sku || "Basic"} IP ${ip.ip || ""} is not attached to anything.`.replace(/\s+/g, " "),
      monthly: cost ? monthly(cost) : null,
    });
  }
  for (const account of storage) {
    const cost = costOf(account.name);
    // Accounts that cost under 1 a month are not worth a lifecycle rule.
    if (/backup|tfstate|archive|bucket/i.test(account.name) && (account.tier || "Hot") === "Hot" && monthly(cost) >= 1) {
      findings.push({
        area: "Storage", target: account.name,
        action: "Add a lifecycle rule that moves blobs older than 30 days to Cool and older than 180 days to Archive.",
        evidence: `${account.sku} ${account.kind}, access tier ${account.tier || "Hot"}; the name says it holds backups or rarely read data.${cost ? ` It cost ${money(monthly(cost), currency)} a month.` : ""}`,
        monthly: cost ? monthly(cost) * 0.4 : null,
      });
    } else if (/GRS|RAGRS|GZRS/i.test(account.sku || "") && !/prod/i.test(account.name)) {
      findings.push({
        area: "Storage", target: account.name, action: "Use LRS instead of geo-redundant storage for non-production data.",
        evidence: `${account.sku} replication on a non-production account.${cost ? ` It cost ${money(monthly(cost), currency)} a month.` : ""}`,
        monthly: cost ? monthly(cost) * 0.45 : null,
      });
    }
  }
  findings.sort((a, b) => (b.monthly ?? -1) - (a.monthly ?? -1));
  const totalSaving = findings.reduce((sum, f) => sum + (f.monthly ?? 0), 0);

  // Cost by service.
  const byService = new Map<string, number>();
  for (const row of costs.rows) byService.set(row.service || "Other", (byService.get(row.service || "Other") || 0) + row.cost);
  const services = [...byService.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
  const types = new Map<string, number>();
  for (const r of resources) types.set(r.type.replace(/^Microsoft\./i, ""), (types.get(r.type.replace(/^Microsoft\./i, "")) || 0) + 1);

  // ---------------------------------------------------------------- text
  const lines: string[] = [];
  lines.push(`Azure cost review for the last ${days} days: ${resources.length} resources, ${vms.length} VMs.`);
  lines.push(
    costs.rows.length
      ? `Cost over the window (amortized, reservations spread over the VMs that use them): ${money(totalCost, currency)} (about ${money(monthly(totalCost), currency)} a month).`
      : `Actual cost: not available. ${costs.note}`,
  );
  lines.push(
    findings.length
      ? `Estimated savings: about ${money(totalSaving, currency)} a month from ${findings.length} recommendations${costs.rows.length && totalCost ? ` (${((totalSaving / monthly(totalCost)) * 100).toFixed(0)}% of the monthly bill)` : ""}.`
      : "No savings were found from the data that came back.",
  );
  const metricDays = Math.max(0, ...[...matched.values()].map((u) => u.days ?? 0));
  lines.push(
    metrics.source
      ? `CPU and memory came from ${metrics.source} (node exporter), hourly samples${metricDays && metricDays < days * 0.9 ? `; it only holds about ${Math.round(metricDays)} days of host metrics, so sizing uses those days, not the full ${days}` : ""}.`
      : `CPU and memory: ${metrics.note || "no host metrics came back."}`,
  );
  if (services.length) {
    lines.push("", "Cost by service (window):");
    for (const [name, cost] of services) lines.push(`- ${name}: ${money(cost, currency)}`);
  }
  lines.push("", "VM usage:");
  for (const row of vmRows.slice(1)) lines.push(`- ${row[0]} (${row[2]}, ${row[3]}): CPU avg ${row[4]} p95 ${row[5]}, memory avg ${row[6]} p95 ${row[7]}, ${row[8]} days of data, ~${currency} ${row[9]}/mo`);
  if (unmatched.length) lines.push(`- No Grafana host metrics matched: ${unmatched.join(", ")}. These were not sized.`);
  const pairs = vms.filter((vm) => matched.has(vm.name)).map((vm) => `${vm.name} = ${matched.get(vm.name)!.instance}`);
  if (pairs.length) lines.push(`- Grafana instances matched to VMs: ${pairs.join("; ")}.`);
  const reservedNames = vms.filter((vm) => reservedVm(vm.name)).map((vm) => vm.name);
  if (reservedNames.length) lines.push(`- Already on a reservation (cost shown amortized): ${reservedNames.join(", ")}.`);
  lines.push("", "Recommendations (largest saving first):");
  findings.forEach((f, i) => lines.push(`${i + 1}. [${f.area}] ${f.target}: ${f.action} ${f.evidence} Saving: ${f.monthly != null ? `${money(f.monthly, currency)}/mo` : "not priced"}.`));
  lines.push("", "Estimates use Azure retail list prices and the actual cost per resource; discounts on your agreement can change the figures. Nothing was changed in Azure.");

  // ---------------------------------------------------------------- pdf
  let pdfPath = "";
  if (opts.pdf !== false) {
    const blocks: PdfBlock[] = [
      { kind: "title", text: "Azure cost review and savings plan" },
      { kind: "text", text: `Window: last ${days} days, to ${new Date().toISOString().slice(0, 10)}. Scope: ${opts.group ? `resource group ${opts.group}` : "the whole subscription"}.` },
      { kind: "heading", text: "Summary" },
      ...lines.slice(0, 4).map((text) => ({ kind: "bullet", text }) as PdfBlock),
      { kind: "heading", text: "Recommendations" },
      findings.length
        ? { kind: "table", rows: [["#", "Area", "Resource", `Saving/mo (${currency})`], ...findings.map((f, i) => [String(i + 1), f.area, f.target, f.monthly != null ? f.monthly.toFixed(0) : "n/a"])] }
        : { kind: "text", text: "No recommendations." },
      ...findings.map((f, i) => ({ kind: "bullet", text: `${i + 1}. ${f.target}: ${f.action} Evidence: ${f.evidence}` }) as PdfBlock),
      { kind: "heading", text: metricDays && metricDays < days * 0.9 ? `VM usage (${Math.round(metricDays)} days of Grafana data)` : `VM usage over ${days} days` },
      // The group column is left out so VM names and sizes fit the page width.
      { kind: "table", rows: vmRows.map((row, i) => [row[0], ...row.slice(2, 9), i ? row[9] : `${currency}/mo`]) },
      ...(unmatched.length ? [{ kind: "text", text: `No host metrics matched: ${unmatched.join(", ")}.` } as PdfBlock] : []),
      { kind: "heading", text: "Cost by service" },
      services.length ? { kind: "table", rows: [["Service", `Cost (${currency})`], ...services.map(([n, c]) => [n, c.toFixed(2)])] } : { kind: "text", text: costs.note || "No cost rows." },
      { kind: "heading", text: "Resources by type" },
      { kind: "table", rows: [["Type", "Count"], ...[...types.entries()].sort((a, b) => b[1] - a[1]).map(([t, c]) => [t, String(c)])] },
      { kind: "heading", text: "Method" },
      { kind: "text", text: "Inventory, VM sizes, disks, public IPs and storage accounts come from the Azure account signed in on the console machine. Cost is Azure Cost Management actual cost grouped by resource. Prices are Azure retail list prices for the VM's region. CPU and memory are node-exporter series sampled hourly; p95 is the 95th percentile over the window. A VM is a rightsizing candidate when CPU p95 is under 35% and memory p95 under 45%, so half the size stays under about 70% and 90%." },
      { kind: "text", text: "Nothing in Azure was changed by this report." },
    ];
    const dir = process.env.REPORTS_DIR || join(process.cwd(), ".data", "reports");
    mkdirSync(dir, { recursive: true });
    const file = `azure-cost-review-${new Date().toISOString().slice(0, 10)}-${(opts.runId || Date.now().toString(36)).replace(/[^a-zA-Z0-9_-]/g, "")}.pdf`;
    writeFileSync(join(dir, file), renderPdf(blocks, "Azure cost review"));
    pdfPath = `/api/v1/reports/${file}`;
    lines.push("", `PDF report: ${pdfPath}`);
  }
  // The chat renders a card from this. It is the last line so plain readers can drop it.
  const round = (value: number | null | undefined, digits = 1) => (value == null || !Number.isFinite(value) ? null : Number(value.toFixed(digits)));
  const monthlyCost = costs.rows.length ? monthly(totalCost) : null;
  const rich = {
    days,
    metricDays: metricDays ? Math.round(metricDays) : null,
    resources: resources.length,
    vms: vms.length,
    currency,
    windowCost: costs.rows.length ? round(totalCost, 2) : null,
    monthlyCost: round(monthlyCost, 2),
    totalSaving: round(totalSaving, 2),
    savingPct: monthlyCost ? round((totalSaving / monthlyCost) * 100, 1) : null,
    pdf: pdfPath,
    services: services.map(([name, cost]) => ({ name, cost: round(cost, 2) })),
    vmRows: vms.map((vm) => {
      const use = matched.get(vm.name);
      const actual = costOf(vm.name);
      return {
        name: vm.name,
        size: vm.size,
        state: (vm.power || "").replace(/^VM /, ""),
        cpuAvg: round(use?.cpuAvg), cpuP95: round(use?.cpuP95), cpuMax: round(use?.cpuMax),
        memAvg: round(use?.memAvg), memP95: round(use?.memP95),
        days: use?.days != null ? Math.round(use.days) : null,
        monthly: actual ? round(monthly(actual), 2) : null,
        reserved: reservedVm(vm.name),
        grafanaHost: use ? use.host || use.instance : null,
      };
    }),
    findings: findings.map((f) => ({ ...f, monthly: round(f.monthly, 2) })),
    notes: [
      ...(costs.rows.length ? [] : [costs.note]),
      ...(metrics.source ? [] : [`CPU and memory: ${metrics.note || "no host metrics came back."}`]),
      ...(unmatched.length ? [`No Grafana host metrics matched: ${unmatched.join(", ")}. These were not sized.`] : []),
      "Estimates use Azure retail list prices and the actual cost per resource; discounts on your agreement can change the figures. Nothing was changed in Azure.",
    ].filter(Boolean),
  };
  lines.push(`<!--report:cost_review ${JSON.stringify(rich).replace(/--/g, "\\u002d\\u002d")}-->`);
  return { ok: true, summary: lines.join("\n"), pdf: pdfPath, findings, totalSaving, currency };
}
