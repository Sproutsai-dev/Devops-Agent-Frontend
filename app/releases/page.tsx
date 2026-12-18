"use client";

import { RunsList } from "@/components/runs/runs-list";

export default function ReleasesPage() {
  return (
    <div className="flex h-full min-h-0">
      <RunsList />
      <main className="hidden flex-1 items-center justify-center p-6 text-sm text-[var(--quiet)] md:flex">
        Select a run to open the conversation, canvas, steps and report.
      </main>
    </div>
  );
}
