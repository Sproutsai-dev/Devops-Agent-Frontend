"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Paperclip, X } from "lucide-react";

export type StoredFile = { name: string; text: string };

/** The file saved on a user message. Older messages stored only a name, and those cannot be opened. */
export function storedFile(payload: Record<string, unknown> | null): StoredFile | null {
  const file = payload?.file;
  if (!file || typeof file !== "object") return null;
  const record = file as { name?: unknown; text?: unknown };
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const text = typeof record.text === "string" ? record.text : "";
  if (!name || !text) return null;
  return { name, text };
}

/** Save the stored text as a download with the original file name. */
function downloadFile(file: StoredFile) {
  const blob = new Blob([file.text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  URL.revokeObjectURL(url);
}

/** The file that arrived with a question. Opening it shows the stored text in the chat. */
export function AttachedFile({ file }: { file: StoredFile }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex max-w-full items-center gap-2 rounded-[3px] border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] px-3 py-2 text-left text-sm text-[var(--ink)] "
      >
        <Paperclip className="h-4 w-4 shrink-0 text-[var(--signal)]" />
        <span className="min-w-0 truncate">{file.name}</span>
      </button>
      {open && typeof document !== "undefined"
        ? createPortal(
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4" role="presentation" onClick={() => setOpen(false)}>
              <div
                role="dialog"
                aria-modal="true"
                aria-label={file.name}
                className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-[3px] bg-[color-mix(in_srgb,var(--paper)_55%,white)] text-sm text-[var(--ink)]  ring-1 ring-[var(--rule)]"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-3 border-b border-[var(--rule)] px-4 py-3">
                  <p className="min-w-0 truncate font-medium">{file.name}</p>
                  <button type="button" aria-label="Close file" onClick={() => setOpen(false)} className="text-[var(--quiet)]">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap px-4 py-3 text-xs leading-5 text-[var(--ink)]">{file.text}</pre>
                <div className="flex justify-end border-t border-[var(--rule)] bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] px-4 py-3">
                  <button type="button" onClick={() => downloadFile(file)} className="rounded-lg bg-[var(--ink)] px-3 py-1.5 text-sm text-white">
                    Download
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
