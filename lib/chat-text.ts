/** What a chat says, as text: the words shown for an answer, and the Markdown that Copy puts on the clipboard. */
import { investigationWriteup, isMachineDump, parseApiFinding, plainSignInReport, settledText, stripRichMarker, writeupFromStored } from "./report-text";

export type TextMessage = { role: "user" | "assistant"; content: string; payload: Record<string, unknown> | null };
export type TextRun = {
  run_id: string;
  workflow: string;
  state: string;
  prompt: string;
  report?: string;
  services?: string[];
  release?: { phase: string };
  plan?: { steps: { tool: string; tier: string; status?: string; summary?: string; command?: string; diagnosis?: unknown; args?: Record<string, string> }[] };
};

/** Older questions folded the file name into the sentence. The file card carries that name now. */
export function questionText(content: string) {
  return content.replace(/\n\nAttached: [\s\S]+$/, "").trim();
}

/** The answer's own words. A terminal question is answered by its report. */
export function replyText(message: TextMessage, run?: TextRun | null) {
  const ssh = run?.workflow === "ssh" || message.payload?.workflow === "ssh";
  if (!ssh || !run?.report) return message.content;
  const commandText = run.plan?.steps?.map((step) => step.command).filter(Boolean).join("\n") || "";
  const containerList = commandText.split("\n").some((line) => /^docker ps\b/.test(line.trim())) && !/\binspect\b/.test(commandText);
  // An inspect script mentions docker ps. That is not an empty container list.
  return !containerList && /^No (services|containers) are running on /.test(run.report)
    ? "The command finished. The full output is in the terminal."
    : plainSignInReport(run.report);
}

/** The same words as they stand on the page. Raw run records and log tables have a report below that says it better. */
export function shownAnswer(content: string, state: string): { text: string; plain: boolean } {
  const finding = parseApiFinding(content);
  if (finding) return { text: `The most repeated API is ${finding.top.method} ${finding.top.path}. The report below lists it with the others.`, plain: true };
  if (isMachineDump(content)) return { text: "I checked this request. The investigation report below explains each step in plain language.", plain: true };
  return { text: settledText(stripRichMarker(content), state), plain: false };
}

/** Whether a report stands below the answer: the run is over and it was not only a reply. */
export function hasReport(run: TextRun) {
  if (["awaiting_approval", "running", "aborting", "awaiting_review"].includes(run.state)) return false;
  return run.workflow !== "reply" && run.workflow !== "ssh" && Boolean(run.report);
}

/** A monitored release, and a failed Jenkins build, have a finished report. It is shown as written. */
export function reportAsWritten(run: TextRun) {
  return run.release?.phase === "done" || (run.state === "failed" && Boolean(run.plan?.steps.some((step) => step.diagnosis)));
}

function reportMarkdown(run: TextRun) {
  if (!hasReport(run)) return "";
  if (reportAsWritten(run)) return stripRichMarker(run.report || "");
  const service = run.services?.[0] || "the service";
  const writeup = run.plan?.steps?.length
    ? investigationWriteup({ service, prompt: run.prompt.split("\nAttached file:")[0], steps: run.plan.steps })
    : writeupFromStored(run.report || "", service, run.prompt);
  return writeup?.text || stripRichMarker(run.report || "");
}

/** Once a run is over, its answer is often the first line of the report, or all of it. Reading it twice helps nobody. */
export function repeatsReport(words: string, run?: TextRun | null) {
  return Boolean(words && run && reportMarkdown(run).startsWith(words));
}

/** One answer with its report, for the clipboard. */
export function answerMarkdown(message: TextMessage, run?: TextRun | null) {
  const said = replyText(message, run);
  const report = run ? reportMarkdown(run) : "";
  // The sentence that stands in for a raw record only points at the report. The report itself is copied.
  const shown = shownAnswer(said, String(run?.state || message.payload?.state || ""));
  const words = shown.plain ? (report ? "" : stripRichMarker(said)) : shown.text;
  return [repeatsReport(words, run) ? "" : words, report].filter(Boolean).join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The whole chat, for the clipboard. */
export function chatMarkdown(title: string, messages: TextMessage[], runs: Record<string, TextRun>) {
  const parts = messages.map((message) => {
    const text = message.role === "user" ? questionText(message.content) : answerMarkdown(message, runs[String(message.payload?.run_id || "")]);
    return text ? `**${message.role === "user" ? "You" : "SproutsAI"}:**\n\n${text}` : "";
  });
  return [`# ${title}`, ...parts.filter(Boolean)].join("\n\n");
}
