/** Values an operator sets once. A patch release uses the branch saved here. */

export type StandardValue = { name: string; value: string };

/** Which image a single-service release deploys. gold_at_approval: the digest GOLD points to when the plan is approved. */
export type ImagePolicy = "gold_at_approval" | "latest" | "named";

export type Standards = {
  patchBranch: string;
  extras: StandardValue[];
  imagePolicy: ImagePolicy;
  /** A production change needs a second admin when more than one admin exists. */
  secondAdminForProd: boolean;
};

const EMPTY: Standards = { patchBranch: "", extras: [], imagePolicy: "gold_at_approval", secondAdminForProd: false };

let current: Standards = { ...EMPTY };

/** The branch a patch release is allowed to use. Empty until Settings has one. */
export function patchReleaseBranch() {
  return current.patchBranch;
}

export function getStandards(): Standards {
  return {
    patchBranch: current.patchBranch,
    extras: current.extras.map((item) => ({ ...item })),
    imagePolicy: current.imagePolicy || "gold_at_approval",
    secondAdminForProd: Boolean(current.secondAdminForProd),
  };
}

export function imagePolicy(): ImagePolicy {
  return current.imagePolicy || "gold_at_approval";
}

export function secondAdminForProd() {
  return Boolean(current.secondAdminForProd) || /^(1|on|true)$/i.test(process.env.REQUIRE_SECOND_ADMIN_FOR_PROD || "");
}

function cleanBranch(value: string) {
  const text = value.trim();
  if (!text) return "";
  if (!/^[A-Za-z0-9._/-]{1,120}$/.test(text)) return null;
  return text;
}

/** Keep a short list of named values. A bad patch branch is rejected instead of stored. */
export function applyStandards(input: { patchBranch?: unknown; extras?: unknown; imagePolicy?: unknown; secondAdminForProd?: unknown }): { standards: Standards } | { error: string } {
  const branch = cleanBranch(String(input.patchBranch ?? ""));
  if (branch === null) {
    return { error: "The patch release branch can use letters, numbers, dots, slashes, and hyphens." };
  }
  const extras: StandardValue[] = [];
  const rows = Array.isArray(input.extras) ? input.extras : [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const name = String((row as { name?: unknown }).name || "").trim().slice(0, 40);
    const value = String((row as { value?: unknown }).value || "").trim().slice(0, 200);
    if (!name || !value) continue;
    if (!/^[A-Za-z0-9 ._-]+$/.test(name)) continue;
    if (extras.some((item) => item.name.toLowerCase() === name.toLowerCase())) continue;
    extras.push({ name, value });
    if (extras.length >= 12) break;
  }
  const policy = String(input.imagePolicy ?? current.imagePolicy ?? "gold_at_approval");
  if (!["gold_at_approval", "latest", "named"].includes(policy)) return { error: "The image policy must be gold_at_approval, latest or named." };
  const second = input.secondAdminForProd === undefined ? Boolean(current.secondAdminForProd) : Boolean(input.secondAdminForProd);
  current = { patchBranch: branch, extras, imagePolicy: policy as ImagePolicy, secondAdminForProd: second };
  return { standards: getStandards() };
}
