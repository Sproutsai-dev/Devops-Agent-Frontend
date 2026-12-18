"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SproutsBars } from "@/components/sprouts/bars";
import { api } from "@/lib/core";

export default function EmailApprovalPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const [state, setState] = useState<"loading" | "ready" | "done" | "error">("loading");
  const [detail, setDetail] = useState("");
  const [related, setRelated] = useState<Record<string, string>>({});

  useEffect(() => {
    api(`approvals/email/${params.token}`)
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) {
          setState("error");
          setDetail(data.detail || "This approval is not available.");
          return;
        }
        setRelated(data.related || {});
        setState(data.already ? "done" : "ready");
        setDetail(data.already ? "Already approved. The run is in progress or finished." : "");
      })
      .catch(() => setState("error"));
  }, [params.token]);

  async function decide(kind: "approve" | "reject") {
    const res = await api(`approvals/email/${params.token}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: kind }),
    });
    const data = await res.json();
    if (!res.ok) {
      setState("error");
      setDetail(data.detail || "Could not record this decision.");
      return;
    }
    setState("done");
    setDetail(kind === "approve" ? "Approved. The process has started." : "Rejected.");
    if (data.chat_id) setTimeout(() => router.push(`/chats/${data.chat_id}`), 1200);
  }

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-[3px] border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] p-6">
        <h1 className="mb-2 text-lg font-semibold">Approval</h1>
        {state === "loading" && <SproutsBars />}
        {related.workflow && (
          <dl className="mb-4 space-y-1 text-sm">
            <div>What: {related.workflow}</div>
            <div>Service: {related.service}</div>
            <div>Requested by: {related.requester}</div>
            {related.jobs && <div>Jobs: {related.jobs}</div>}
          </dl>
        )}
        {detail && <p className="mb-3 text-sm text-[var(--quiet)]">{detail}</p>}
        {state === "ready" && (
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => void decide("reject")}>
              Reject
            </Button>
            <Button className="bg-[var(--ink)]" onClick={() => void decide("approve")}>
              Approve and start
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
