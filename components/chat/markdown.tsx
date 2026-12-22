import { Fragment, type ReactNode } from "react";
import { CodeBlock, DiffBlock } from "@/components/chat/code-block";

/*
 * One renderer for every written answer. It understands the markdown Claude writes
 * (headings, tables, numbered and bulleted lists, quotes, code, bold, italics, links)
 * and builds React elements only: no raw HTML is ever injected, so a reply cannot run script.
 */

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " " };

/** Text that was escaped once on its way here reads as plain characters again. Decoded once, never twice. */
export function decodeEntities(text: string) {
  return text.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, (m) => ENTITIES[m] || m);
}

// ------------------------------------------------------------------ inline

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*|__[^_\n]+?__)|(\[[^\]\n]+\]\((?:https?:\/\/|\/)[^)\s]+\))|(\*[^*\s][^*\n]*?\*|(?<![\w])_[^_\s][^_\n]*?_(?![\w]))/g;

export function inline(text: string, key = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(<Fragment key={`${key}t${n++}`}>{text.slice(last, at)}</Fragment>);
    const [whole, code, strong, link, em] = m;
    if (code) {
      out.push(
        <code key={`${key}c${n++}`} className="rounded-sm bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] px-1 py-px font-mono text-[0.86em] text-[var(--ink)]">
          {code.slice(1, -1)}
        </code>,
      );
    } else if (strong) {
      out.push(
        <strong key={`${key}b${n++}`} className="font-semibold text-[var(--ink)]">
          {inline(strong.slice(2, -2), `${key}b${n}`)}
        </strong>,
      );
    } else if (link) {
      const lm = link.match(/^\[([^\]]+)\]\(([^)]+)\)$/)!;
      out.push(
        <a key={`${key}a${n++}`} href={lm[2]} target={lm[2].startsWith("/") ? undefined : "_blank"} rel="noreferrer" className="ink-link">
          {lm[1]}
        </a>,
      );
    } else if (em) {
      out.push(<em key={`${key}e${n++}`}>{inline(em.slice(1, -1), `${key}e${n}`)}</em>);
    } else {
      out.push(<Fragment key={`${key}t${n++}`}>{whole}</Fragment>);
    }
    last = at + whole.length;
  }
  if (last < text.length) out.push(<Fragment key={`${key}t${n++}`}>{text.slice(last)}</Fragment>);
  return out;
}

// ------------------------------------------------------------------ blocks

type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; text: string }
  | { t: "list"; ordered: boolean; start: number; items: string[][] }
  | { t: "quote"; lines: string[] }
  | { t: "code"; lang: string; text: string }
  | { t: "table"; head: string[]; rows: string[][]; align: ("left" | "right" | "center")[] }
  | { t: "rule" };

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));
const isDivider = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const LIST = /^(\s*)([-*+•]|\d+[.)])\s+(.*)$/;

const FENCE = /^(\s*)(`{3,})([^`\s]*)[^`]*$/;
/** A block ends with at least as many backticks as it started with. */
const fenceEnd = (open: RegExpMatchArray) => new RegExp(`^\\s*\`{${open[2].length},}\\s*$`);

export function parseBlocks(source: string): Block[] {
  // A text that was escaped as a whole has no plain < or > left. Only then the code in it is decoded too; otherwise an
  // &amp; in a script is part of the script and stays.
  const escaped = /&(?:lt|gt|quot|#39);/.test(source) && !/[<>]/.test(source);
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  // Every line outside a code block is decoded, once.
  let closing: RegExp | null = null;
  for (let k = 0; k < lines.length; k++) {
    const open: RegExpMatchArray | null = closing ? null : lines[k].match(FENCE);
    if (open) closing = fenceEnd(open);
    else if (!closing) lines[k] = decodeEntities(lines[k]);
    else if (closing.test(lines[k])) closing = null;
  }
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const fence = lines[i].match(FENCE);
    if (fence) {
      const body: string[] = [];
      const end = fenceEnd(fence);
      // Code inside a list item is indented as a whole. That indent is not part of it.
      const indent = new RegExp(`^\\s{0,${fence[1].length}}`);
      i++;
      while (i < lines.length && !end.test(lines[i])) body.push(lines[i++].replace(indent, ""));
      i++;
      const text = body.join("\n");
      blocks.push({ t: "code", lang: fence[3], text: escaped ? decodeEntities(text) : text });
      continue;
    }
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = line.match(/^\s*(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      blocks.push({ t: "h", level: heading[1].length, text: heading[2] });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ t: "rule" });
      i++;
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && isDivider(lines[i + 1])) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? "center" : /-+:$/.test(c) ? "right" : "left")) as ("left" | "right" | "center")[];
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      blocks.push({ t: "table", head, rows, align });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quoted.push(lines[i++].replace(/^\s*>\s?/, ""));
      blocks.push({ t: "quote", lines: quoted });
      continue;
    }
    const first = line.match(LIST);
    if (first) {
      const ordered = /\d/.test(first[2]);
      const start = ordered ? parseInt(first[2], 10) || 1 : 1;
      const base = first[1].length;
      const items: string[][] = [];
      while (i < lines.length) {
        const m = lines[i].match(LIST);
        if (m && m[1].length <= base + 1 && /\d/.test(m[2]) === ordered) {
          items.push([m[3]]);
          i++;
        } else if (items.length && lines[i].trim() && !FENCE.test(lines[i]) && (/^\s{2,}/.test(lines[i]) || (m && m[1].length > base + 1))) {
          items[items.length - 1].push(lines[i].trim());
          i++;
        } else break;
      }
      blocks.push({ t: "list", ordered, start, items });
      continue;
    }
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !LIST.test(lines[i]) && !/^\s*(#{1,6}\s|>|```|\|)/.test(lines[i]) && !(lines[i + 1] && isDivider(lines[i + 1]))) para.push(lines[i++].trim());
    blocks.push({ t: "p", text: para.join(" ") });
  }
  return blocks;
}

// A short comma list of names (services, jobs) reads better as chips than as one long line.
function chipList(text: string): string[] | null {
  const parts = text.trim().replace(/\.$/, "").split(/,\s*/).map((s) => s.replace(/^`|`$/g, "").trim());
  if (parts.length < 6) return null;
  return parts.every((p) => /^[\w./@:-]{2,60}$/.test(p)) ? parts : null;
}

const CALLOUT = /^\s*\**\s*(key points?|note|important|warning|heads up|in short|tl;?dr|summary|bottom line)\s*:?\s*\**\s*:?/i;

function renderItem(lines: string[], key: string): ReactNode {
  const [head, ...rest] = lines;
  if (!rest.length) return inline(head, key);
  const nested = rest.every((l) => LIST.test(l));
  return (
    <>
      {inline(head, key)}
      {nested ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-5 marker:text-[var(--quiet)]">
          {rest.map((l, i) => (
            <li key={i}>{inline(l.replace(LIST, "$3"), `${key}n${i}`)}</li>
          ))}
        </ul>
      ) : (
        <span className="mt-0.5 block text-[var(--ink)]/75">{inline(rest.join(" "), `${key}r`)}</span>
      )}
    </>
  );
}

function renderBlock(block: Block, i: number, sourcesFrom: number): ReactNode {
  const key = `b${i}`;
  switch (block.t) {
    case "h": {
      if (block.level <= 2) return <h2 key={key} className="display mt-3 text-[1.4rem] leading-tight text-[var(--ink)] first:mt-0">{inline(block.text, key)}</h2>;
      if (block.level === 3)
        return (
          <h3 key={key} className="mt-6 border-b border-[var(--rule)] pb-1 text-[1.02rem] font-semibold text-[var(--ink)]">
            {inline(block.text, key)}
          </h3>
        );
      return <h4 key={key} className="smallcaps mt-4 !text-[var(--ink)]">{inline(block.text, key)}</h4>;
    }
    case "p": {
      if (i >= sourcesFrom) return null;
      // "Label: a, b, c, …" — try each ": " so a colon inside the label (`full_release: true`) does not cut it short.
      let chips: string[] | null = null;
      let label = "";
      for (let at = block.text.indexOf(": "); at >= 0 && at < 140; at = block.text.indexOf(": ", at + 1)) {
        chips = chipList(block.text.slice(at + 2));
        if (chips) {
          label = block.text.slice(0, at);
          break;
        }
      }
      if (chips)
        return (
          <div key={key}>
            {label ? <p className="smallcaps mb-1.5 !text-[var(--ink)]">{inline(label, key)}</p> : null}
            <Chips names={chips} />
          </div>
        );
      if (CALLOUT.test(block.text)) return <Callout key={key} text={block.text} />;
      return (
        <p key={key} className="leading-7">
          {inline(block.text, key)}
        </p>
      );
    }
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      if (block.ordered)
        return (
          <ol key={key} start={block.start} className="my-1 space-y-2 [counter-reset:step]">
            {block.items.map((item, n) => (
              <li key={n} className="grid grid-cols-[1.75rem_1fr] gap-x-2 leading-7">
                <span className="mt-[3px] flex h-6 w-6 items-center justify-center rounded-full border border-[var(--ink)] text-[11px] font-semibold tabular-nums">
                  {block.start + n}
                </span>
                <div className="min-w-0">{renderItem(item, `${key}i${n}`)}</div>
              </li>
            ))}
          </ol>
        );
      return (
        <Tag key={key} className="my-1 list-disc space-y-1 pl-5 leading-7 marker:text-[var(--quiet)]">
          {block.items.map((item, n) => (
            <li key={n}>{renderItem(item, `${key}i${n}`)}</li>
          ))}
        </Tag>
      );
    }
    case "quote": {
      const joined = block.lines.join(" ").trim();
      const chips = chipList(joined);
      if (chips) return <Chips key={key} names={chips} />;
      return <Callout key={key} text={block.lines.join("\n")} />;
    }
    case "code":
      return block.lang === "diff" && /^@@ line \d+ @@$/m.test(block.text) ? <DiffBlock key={key} text={block.text} /> : <CodeBlock key={key} text={block.text} lang={block.lang} />;
    case "table":
      return (
        <div key={key} className="my-1 overflow-x-auto">
          <table className="w-full border-collapse text-[13.5px] leading-6">
            <thead>
              <tr className="border-b-2 border-[var(--ink)]">
                {block.head.map((h, c) => (
                  <th key={c} style={{ textAlign: block.align[c] || "left" }} className="px-2 py-1.5 text-[11px] font-semibold tracking-[0.08em] text-[var(--quiet)] uppercase first:pl-0">
                    {inline(h, `${key}h${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r} className="border-b border-[var(--rule)] align-top">
                  {block.head.map((_, c) => (
                    <td key={c} style={{ textAlign: block.align[c] || "left" }} className={`px-2 py-2 first:pl-0 ${c === 0 ? "font-medium whitespace-nowrap text-[var(--ink)]" : ""}`}>
                      {inline(row[c] || "", `${key}r${r}c${c}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "rule":
      return <hr key={key} className="my-3 border-[var(--rule)]" />;
  }
}

function Chips({ names }: { names: string[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {names.map((name) => (
        <span key={name} className="border border-[var(--rule)] px-1.5 py-0.5 font-mono text-[11.5px] text-[var(--ink)]">
          {name}
        </span>
      ))}
    </div>
  );
}

function Callout({ text }: { text: string }) {
  const m = text.match(CALLOUT);
  const label = m ? m[1] : "";
  const body = m ? text.slice(m[0].length).trim() : text;
  const lines = body.split("\n").filter((l) => l.trim());
  const bullets = lines.length > 1 && lines.every((l) => LIST.test(l));
  return (
    <aside className="my-1 border-l-[3px] border-[var(--signal)] bg-[color-mix(in_srgb,var(--signal)_6%,transparent)] px-4 py-2.5">
      {label ? <p className="smallcaps mb-1 !text-[var(--signal)]">{label}</p> : null}
      {bullets ? (
        <ul className="list-disc space-y-0.5 pl-5 leading-7">
          {lines.map((l, n) => (
            <li key={n}>{inline(l.replace(LIST, "$3"), `q${n}`)}</li>
          ))}
        </ul>
      ) : (
        <p className="leading-7">{inline(lines.join(" "), "q")}</p>
      )}
    </aside>
  );
}

/** Where the trailing "Sources" part starts, so it folds away instead of closing the answer. */
function sourcesStart(blocks: Block[]) {
  for (let i = blocks.length - 1; i >= Math.max(0, blocks.length - 3); i--) {
    const b = blocks[i];
    const text = b.t === "h" ? b.text : b.t === "p" ? b.text : "";
    if (/^\W*(sources?|references?)\b/i.test(text)) return i;
  }
  return blocks.length;
}

export function Markdown({ text, className = "" }: { text: string; className?: string }) {
  const blocks = parseBlocks(text);
  const from = sourcesStart(blocks);
  const sources = blocks.slice(from);
  const sourceText = sources
    .map((b) => (b.t === "p" || b.t === "h" ? b.text : b.t === "list" ? b.items.map((i) => i.join(" ")).join("; ") : ""))
    .join(" ")
    .replace(/^\W*(sources?|references?)\W*/i, "");
  return (
    <div className={`space-y-3 text-[15px] text-[var(--ink)]/90 ${className}`}>
      {blocks.slice(0, from).map((b, i) => renderBlock(b, i, from))}
      {sources.length ? (
        <details className="border-t border-[var(--rule)] pt-2 text-[12.5px] text-[var(--quiet)]">
          <summary className="cursor-pointer select-none">Sources</summary>
          <p className="mt-1 leading-6">{inline(sourceText.replace(/^\*|\*$/g, ""), "src")}</p>
        </details>
      ) : null}
    </div>
  );
}

/** True when a reply carries real markdown structure worth rendering as a document. */
export function looksLikeMarkdown(text: string) {
  return /(^|\n)\s*(#{1,6}\s|\|.*\|\s*\n\s*\|?\s*:?-{2,}|```|>\s|\d+[.)]\s|[-*]\s)|\*\*[^*]+\*\*|`[^`]+`/.test(text);
}
