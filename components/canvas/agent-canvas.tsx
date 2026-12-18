"use client";

import { useMemo } from "react";
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  MarkerType,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

type Step = { id: number; tool: string; tier: string; job?: string; status?: string };

export function AgentCanvas({ workflow, steps }: { workflow: string; steps: Step[] }) {
  const { nodes, edges } = useMemo(() => {
    const ops = workflow.includes("cost") || workflow.includes("investigate") || workflow.includes("acr");
    const ns: Node[] = [
      { id: "router", position: { x: 40, y: 40 }, data: { label: `Router · ${workflow.replaceAll("_", " ")}` }, style: card("#F3F0FF") },
      { id: "agent", position: { x: 40, y: 140 }, data: { label: ops ? "Operations agent" : "Release agent" }, style: card("#fff") },
      { id: "policy", position: { x: 40, y: 240 }, data: { label: "Policy · T0–T3 in code" }, style: card("#FEF3C7") },
    ];
    const es: Edge[] = [
      arrow("e-r", "router", "agent"),
      arrow("e-p", "agent", "policy"),
    ];
    steps.forEach((step, i) => {
      const id = `s${step.id}`;
      ns.push({
        id,
        position: { x: 280, y: 40 + i * 90 },
        data: { label: `${step.tool}\n${step.tier}${step.status ? " · " + step.status : ""}` },
        style: card(step.status === "succeeded" ? "#dcfce7" : "#fff"),
      });
      es.push(arrow(`e-${id}`, i === 0 ? "policy" : `s${steps[i - 1].id}`, id));
    });
    ns.push({
      id: "conn",
      position: { x: 520, y: 140 },
      data: { label: "Connectors\nJenkins · ACR · VM · Prom" },
      style: card("#F4F6FA"),
    });
    if (steps.length) es.push(arrow("e-c", `s${steps[steps.length - 1].id}`, "conn"));
    return { nodes: ns, edges: es };
  }, [steps, workflow]);

  return (
    <div className="h-[min(520px,70vh)] rounded-[3px] border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)]">
      <ReactFlow nodes={nodes} edges={edges} fitView>
        <Background />
        <MiniMap />
        <Controls />
      </ReactFlow>
    </div>
  );
}

function arrow(id: string, source: string, target: string): Edge {
  return {
    id,
    source,
    target,
    type: "smoothstep",
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
  };
}

function card(bg: string) {
  return {
    background: bg,
    border: "1px solid #E3E7EE",
    borderRadius: 12,
    padding: 8,
    fontSize: 12,
    whiteSpace: "pre-wrap" as const,
    width: 200,
  };
}
