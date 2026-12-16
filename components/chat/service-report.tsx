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
    <article className="rounded-2xl border border-[#E8ECF4] bg-white p-5 shadow-[0_8px_30px_rgba(109,94,246,0.06)]">
      {shown ? (
        <div className="mb-4 overflow-auto rounded-lg bg-[#0F172A] px-3 py-2 font-mono text-xs leading-5 text-[#E5E7EB]">
          {shown.split("\n").map((line) => (
            <p key={line} className="text-[#93C5FD]">
              $ {line}
            </p>
          ))}
        </div>
      ) : null}
      <p className="text-xs font-medium text-[#6D5EF6]">{where}</p>
      <h2 className="mt-1 text-base font-medium text-[#1F2937]">
        {names.length} {noun} are running
      </h2>
      <ul className="mt-3 grid grid-cols-1 gap-x-8 sm:grid-cols-2">
        {names.map((name, index) => (
          <li key={`${name}-${index}`} className="border-b border-[#F3F4F6] py-1.5 text-sm text-[#1F2937]">
            {name}
          </li>
        ))}
      </ul>
    </article>
  );
}
