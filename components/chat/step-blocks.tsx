"use client";

import { ApiFindingView } from "@/components/chat/api-finding";
import { CodeBlock, DiffBlock } from "@/components/chat/code-block";
import { Markdown, looksLikeMarkdown } from "@/components/chat/markdown";
import { FormattedSummary } from "@/components/chat/rich-report";
import type { ReportBlock } from "@/lib/report-blocks";
import { parseApiFinding } from "@/lib/report-text";

/** What one step found or did. Code and changed files keep every character and get their own block. */
export function StepBlocks({ blocks }: { blocks: ReportBlock[] }) {
  return (
    <div className="min-w-0 space-y-2">
      {blocks.map((block, index) => {
        if (block.t === "diff") return <DiffBlock key={index} text={block.text} file={block.file} />;
        if (block.t === "code") return <CodeBlock key={index} text={block.text} lang={block.lang} title={block.title} />;
        if (block.t === "facts")
          return (
            <dl key={index} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 text-[13px]">
              {block.rows.map(([name, value]) => (
                <div key={name} className="contents">
                  <dt className="text-[var(--quiet)]">{name}</dt>
                  <dd className="font-mono text-[12.5px] break-all">{value}</dd>
                </div>
              ))}
            </dl>
          );
        const finding = parseApiFinding(block.text);
        if (finding) return <ApiFindingView key={index} finding={finding} />;
        return looksLikeMarkdown(block.text) ? <Markdown key={index} text={block.text} /> : <FormattedSummary key={index} text={block.text} />;
      })}
    </div>
  );
}
