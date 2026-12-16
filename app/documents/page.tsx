"use client";

import { useEffect, useState } from "react";
import { Folder, FileCode } from "lucide-react";
import { api } from "@/lib/core";

type FolderInfo = { id: string; title: string; files: string[] };

export default function DocumentsPage() {
  const [folders, setFolders] = useState<FolderInfo[]>([]);
  const [open, setOpen] = useState<string | null>("console");
  const [file, setFile] = useState<{ folder: string; name: string; body: string } | null>(null);

  useEffect(() => {
    api("documents")
      .then((r) => r.json())
      .then((d) => setFolders(d.folders || []));
  }, []);

  async function openFile(folder: string, name: string) {
    const res = await api(`documents/${folder}/${name}`);
    if (!res.ok) return;
    const data = await res.json();
    setFile({ folder, name, body: data.content });
  }

  return (
    <div className="flex h-full min-h-0">
      <aside className="w-64 shrink-0 overflow-auto border-r border-[#E3E7EE] bg-white p-3">
        <h1 className="mb-3 px-2 text-sm font-semibold">Documents</h1>
        {folders.map((f) => (
          <div key={f.id} className="mb-2">
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-[#F4F6FA]"
              onClick={() => setOpen(open === f.id ? null : f.id)}
            >
              <Folder className="h-4 w-4 text-[#6D5EF6]" />
              {f.title}
            </button>
            {open === f.id &&
              f.files.map((name) => (
                <button
                  key={name}
                  type="button"
                  className="flex w-full items-center gap-2 rounded-lg py-1 pr-2 pl-8 text-left text-xs hover:bg-[#F3F0FF]"
                  onClick={() => void openFile(f.id, name)}
                >
                  <FileCode className="h-3.5 w-3.5" />
                  {name}
                </button>
              ))}
          </div>
        ))}
      </aside>
      <pre className="flex-1 overflow-auto p-6 font-mono text-xs whitespace-pre-wrap">
        {file ? file.body : "Open a file from Console code or Agent code."}
      </pre>
    </div>
  );
}
