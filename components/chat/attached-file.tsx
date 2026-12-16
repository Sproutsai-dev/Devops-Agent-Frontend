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
        className="inline-flex max-w-full items-center gap-2 rounded-xl border border-[#E3E7EE] bg-white px-3 py-2 text-left text-sm text-[#1F2937] shadow-[0_4px_16px_rgba(31,36,48,0.05)]"
      >
        <Paperclip className="h-4 w-4 shrink-0 text-[#6D5EF6]" />
        <span className="min-w-0 truncate">{file.name}</span>
      </button>
      {open && typeof document !== "undefined"
        ? createPortal(
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4" role="presentation" onClick={() => setOpen(false)}>
              <div
                role="dialog"
                aria-modal="true"
                aria-label={file.name}
                className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-xl bg-white text-sm text-[#1F2937] shadow-[0_16px_50px_rgba(31,36,48,0.18)] ring-1 ring-[#E3E7EE]"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-3 border-b border-[#E3E7EE] px-4 py-3">
                  <p className="min-w-0 truncate font-medium">{file.name}</p>
                  <button type="button" aria-label="Close file" onClick={() => setOpen(false)} className="text-[#6B7280]">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap px-4 py-3 text-xs leading-5 text-[#374151]">{file.text}</pre>
                <div className="flex justify-end border-t border-[#E3E7EE] bg-[#F7F8FB] px-4 py-3">
                  <button type="button" onClick={() => downloadFile(file)} className="rounded-lg bg-[#6D5EF6] px-3 py-1.5 text-sm text-white">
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
