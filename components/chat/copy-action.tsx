"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { copyText } from "@/lib/copy";

/** Copy on the page's paper. The text is made at the click, so a long chat is not turned into Markdown on every render. */
export function CopyAction({ text, label = "Copy", title, className = "" }: { text: () => string; label?: string; title: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      className={`inline-flex shrink-0 items-center gap-1.5 text-xs text-[var(--quiet)] hover:text-[var(--ink)] ${className}`}
      onClick={() => {
        void copyText(text()).then((done) => {
          if (!done) return void toast.error("The browser did not allow copying.");
          setCopied(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-[var(--ok)]" /> : <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />}
      <span aria-live="polite">{copied ? "Copied" : label}</span>
    </button>
  );
}
