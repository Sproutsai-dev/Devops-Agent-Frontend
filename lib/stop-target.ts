/** What the round button of the chat box stops right now. Null: nothing is being worked on, so it sends. */
export type StopTarget =
  | { kind: "turn"; id: string }
  /** `asks`: the plan changes something, and stopping it undoes that, so the person is asked first. */
  | { kind: "run"; id: string; asks: boolean }
  /** Something is under way that cannot be stopped (any more), for example an abort that is undoing its changes. */
  | { kind: "wait" };

export type StoppableRun = { run_id: string; state: string; plan?: { steps: { tier: string }[] } };

export function stopTarget({ turnId, run, sending }: { turnId?: string; run?: StoppableRun | null; sending?: boolean }): StopTarget | null {
  // A new question is worked on before the run of the one before it.
  if (turnId) return { kind: "turn", id: turnId };
  if (sending) return { kind: "wait" };
  if (run?.state === "running") return { kind: "run", id: run.run_id, asks: Boolean(run.plan?.steps.some((step) => step.tier !== "T0")) };
  if (run?.state === "aborting") return { kind: "wait" };
  return null;
}
