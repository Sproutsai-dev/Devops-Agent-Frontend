"use client";

import { remoteCommand } from "@/lib/report-text";

/** The running services as a list, with the command that produced them. */
export function ServiceReport({
  where,
  noun,
  names,
  command,
}: {
  where: string;
  noun: string;
  names: string[];
  command?: string;
}) {
  const shown = command ? remoteCommand(command) : "";
  return (
    <article className="border-t border-[var(--ink)] pt-4">
      {shown ? (
        <div className="mb-4 overflow-auto bg-[#1c1a16] px-3 py-2 font-mono text-xs leading-5 text-[#e9e1cc]">
          {shown.split("\n").map((line) => (
            <p key={line} className="text-[#d8c79a]">
              $ {line}
            </p>
          ))}
        </div>
      ) : null}
      <p className="text-xs font-medium text-[var(--signal)]">{where}</p>
      <h2 className="mt-1 text-base font-medium text-[var(--ink)]">
        {names.length} {noun} are running
      </h2>
      <ul className="mt-3 grid grid-cols-1 gap-x-8 sm:grid-cols-2">
        {names.map((name, index) => (
          <li key={`${name}-${index}`} className="border-b border-[var(--rule)] py-1.5 text-sm text-[var(--ink)]">
            {name}
          </li>
        ))}
      </ul>
    </article>
  );
}
