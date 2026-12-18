"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";

/** The delete confirmation shown on the dashboard and on Projects. Cancel leaves the row in place. */
export function ConfirmDialog({
  open,
  title,
  description,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onCancel]);

  if (!open || typeof document === "undefined") return null;

  // Render on the page root so the buttons stay inside the app and receive clicks.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4" role="presentation" onClick={() => { if (!busy) onCancel(); }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-delete-title"
        className="w-full max-w-sm rounded-[3px] bg-[color-mix(in_srgb,var(--paper)_55%,white)] text-sm text-[var(--ink)]  ring-1 ring-[var(--rule)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="p-4">
          <h2 id="confirm-delete-title" className="text-base font-medium">
            {title}
          </h2>
          <p className="mt-2 text-sm text-[var(--quiet)]">{description}</p>
        </div>
        <div className="flex justify-end gap-2 border-t border-[var(--rule)] bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] px-4 py-3">
          <button
            type="button"
            className="inline-flex h-8 items-center justify-center rounded-lg border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] px-3 text-sm font-medium disabled:opacity-50"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="button"
            className="inline-flex h-8 items-center justify-center rounded-lg bg-[#E5484D] px-3 text-sm font-medium text-white disabled:opacity-50"
            onClick={onConfirm}
            disabled={busy}
          >
            Delete
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
