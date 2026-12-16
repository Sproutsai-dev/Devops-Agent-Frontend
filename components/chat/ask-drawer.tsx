"use client";

import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PromptBox } from "@/components/chat/prompt-box";
import type { PromptTemplate } from "@/lib/engine/runtime";
import { useMe } from "@/lib/me-context";
import { api } from "@/lib/core";

export function AskDrawer({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const { me } = useMe();

  useEffect(() => {
    if (!open) return;
    api("prompts")
      .then((r) => r.json())
      .then((d) => {
        const list = (d.prompts || []) as PromptTemplate[];
        setPrompts(list.filter((p) => p.enabled && (me?.user.role === "admin" || !p.adminOnly)));
      });
  }, [open, me?.user.role]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>What do you want to do?</SheetTitle>
        </SheetHeader>
        <div className="mt-4">
          <PromptBox prompts={prompts} onRan={() => onOpenChange(false)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
