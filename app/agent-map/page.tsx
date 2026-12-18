"use client";

import { useEffect, useMemo, useState } from "react";
import { Background, Controls, MarkerType, Position, ReactFlow, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { api } from "@/lib/core";

type Connector = { id: string; name: string; status: string };

const HEALTHY = "#dcfce7";
const DOWN = "#fecaca";
const UNKNOWN = "#F4F6FA";

export default function AgentMapPage() {
  const [connectors, setConnectors] = useState<Connector[]>([]);

  useEffect(() => {
    api("connectors")
      .then((r) => (r.ok ? r.json() : { connectors: [] }))
      .then((d) => setConnectors(d.connectors || []));
  }, []);

  const { nodes, edges } = useMemo(() => {
    const byId = Object.fromEntries(connectors.map((c) => [c.id, c]));
    const color = (id: string, offlineDefault = UNKNOWN) => {
      const status = byId[id]?.status;
      if (status === "ok") return HEALTHY;
      if (status === "offline") return DOWN;
      if (status === "disconnected") return UNKNOWN;
      return offlineDefault;
    };
    const label = (id: string, title: string) => {
      const status = byId[id]?.status;
      return status ? `${title} · ${status}` : title;
    };
    const ns: Node[] = [
      node("ui", 40, 120, "Web UI", "#fff"),
      node("router", 280, 120, "Router", "#F3F0FF"),
      node("rel", 520, 40, "Release agent", "#fff"),
      node("ops", 520, 200, "Operations agent", "#fff"),
      node("policy", 760, 120, "Policy · classifier", "#FEF3C7"),
      node("jenkins", 1020, 0, label("jenkins", "Jenkins"), color("jenkins")),
      node("acr", 1020, 90, label("azure", "ACR / Azure"), color("azure")),
      node("vm", 1020, 180, label("vm", "VMs SSH"), color("vm")),
      node("obs", 1020, 270, label("prometheus", "Prom / Grafana"), color("prometheus")),
      node("edge", 1020, 360, label("edge", "Sub-agent"), color("edge", DOWN)),
      {
        ...node("store", 40, 280, "Run store", "#F4F6FA"),
        sourcePosition: Position.Right,
        targetPosition: Position.Top,
      },
    ];
    const es: Edge[] = [
      "ui|router",
      "router|rel",
      "router|ops",
      "rel|policy",
      "ops|policy",
      "policy|jenkins",
      "policy|acr",
      "policy|vm",
      "policy|obs",
      "policy|edge",
      "ui|store",
    ].map((pair, i) => {
      const [source, target] = pair.split("|");
      return {
        id: `e${i}`,
        source,
        target,
        type: "smoothstep",
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
      };
    });
    return { nodes: ns, edges: es };
  }, [connectors]);

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] px-6 py-3">
        <h1 className="text-lg font-semibold">Agent map</h1>
        <p className="text-xs text-[var(--quiet)]">Live architecture. Green = last probe succeeded. Grey = not connected. Red = unreachable.</p>
      </header>
      <div className="flex-1">
        <ReactFlow nodes={nodes} edges={edges} fitView minZoom={0.4} nodesConnectable={false}>
          <Background />
          <Controls />
        </ReactFlow>
      </div>
    </div>
  );
}

function node(id: string, x: number, y: number, label: string, bg: string): Node {
  return {
    id,
    position: { x, y },
    data: { label },
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    style: { background: bg, border: "1px solid #E3E7EE", borderRadius: 12, padding: 10, fontSize: 12, width: 180 },
  };
}
