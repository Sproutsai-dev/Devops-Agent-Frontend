"use client";

import { useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyText } from "@/lib/copy";
import { diffRows, highlight, type Token } from "@/lib/highlight";

const TONE: Record<Token["kind"], string> = {
  "": "",
  comment: "text-[#9a917b] italic",
  string: "text-[#b9cf9a]",
  keyword: "text-[#e3a985]",
  variable: "text-[#9cc4d8]",
  number: "text-[#d9b8dc]",
};
const LANG: Record<string, string> = { bash: "Bash", sh: "Bash", shell: "Shell", json: "JSON", python: "Python", py: "Python", yaml: "YAML", yml: "YAML", groovy: "Groovy", javascript: "JavaScript", js: "JavaScript", ts: "TypeScript", typescript: "TypeScript", sql: "SQL", text: "Text", nginx: "Nginx", dockerfile: "Dockerfile" };

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#bdb399] hover:text-[#f4edda]"
      onClick={() => {
        void copyText(text).then((done) => {
          if (!done) return;
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      {copied ? "Copied" : label}
    </button>
  );
}

function Frame({ title, note, copy, copyLabel, children }: { title: string; note?: React.ReactNode; copy: string; copyLabel?: string; children: React.ReactNode }) {
  return (
    <figure className="my-2 min-w-0 overflow-hidden rounded-[3px] bg-[#1c1a16] text-[#e9e1cc]">
      <figcaption className="flex items-center gap-3 border-b border-[#38342b] px-3 py-1.5 text-[11.5px]">
        <span className="min-w-0 truncate font-mono text-[#d8c79a]" title={title}>{title}</span>
        {note}
        <span className="ml-auto" />
        <CopyButton text={copy} label={copyLabel} />
      </figcaption>
      {children}
    </figure>
  );
}

/** Code in its own block: every character as it is, scrolled sideways instead of wrapped. */
export function CodeBlock({ text, lang = "", title = "" }: { text: string; lang?: string; title?: string }) {
  const tokens = useMemo(() => highlight(text, lang), [text, lang]);
  const name = LANG[lang.toLowerCase()] || lang;
  return (
    <Frame title={title || name || "Text"} note={title && name ? <span className="text-[#9a917b]">{name}</span> : null} copy={text}>
      <pre tabIndex={0} aria-label={title || name || "Code"} className="max-h-[32rem] overflow-auto px-3 py-2.5 font-mono text-[12.5px] leading-[1.6] whitespace-pre">
        <code>
          {tokens.map((token, index) => (token.kind ? <span key={index} className={TONE[token.kind]}>{token.text}</span> : token.text))}
        </code>
      </pre>
    </Frame>
  );
}

const ROW = { "+": "bg-[#26331f] text-[#d6e8bd]", "-": "bg-[#3d2320] text-[#f0c3b6]", " ": "text-[#cfc6b0]" };

/** The changed lines of a file, with the line numbers before and after. */
export function DiffBlock({ text, file = "" }: { text: string; file?: string }) {
  const rows = useMemo(() => diffRows(text), [text]);
  const added = rows.filter((row) => row.mark === "+").length;
  const removed = rows.filter((row) => row.mark === "-").length;
  const number = "w-10 shrink-0 pr-2 text-right text-[#8f866f] tabular-nums select-none";
  return (
    <Frame
      title={file || "Change"}
      note={
        <span className="shrink-0 tabular-nums">
          <span className="text-[#b9cf9a]">+{added}</span> <span className="text-[#eba898]">−{removed}</span>
        </span>
      }
      copy={rows.filter((row) => row.mark !== "@").map((row) => `${row.mark}${row.text}`).join("\n")}
      copyLabel="Copy diff"
    >
      <div tabIndex={0} role="group" aria-label={`Changes in ${file || "the file"}: ${added} lines added, ${removed} removed`} className="max-h-[36rem] overflow-auto py-1.5 font-mono text-[12px] leading-[1.6]">
        <div className="w-max min-w-full">
          {rows.map((row, index) =>
            row.mark === "@" ? (
              <div key={index} className={`bg-[#26231d] px-3 text-[11px] text-[#a89f88] ${index ? "mt-1.5" : ""}`}>{row.text.replace(/^@@ line (\d+) @@$/, "From line $1")}</div>
            ) : (
              <div key={index} className={`flex whitespace-pre ${ROW[row.mark]}`}>
                <span className={number}>{row.before ?? ""}</span>
                <span className={number}>{row.after ?? ""}</span>
                <span className="w-4 shrink-0 select-none">{row.mark}</span>
                <span className="pr-4">{row.text}</span>
              </div>
            ),
          )}
        </div>
      </div>
    </Frame>
  );
}
