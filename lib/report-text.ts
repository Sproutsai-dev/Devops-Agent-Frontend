export type ServiceList = { where: string; noun: string; names: string[] };

/** A container list, whether it was saved as a paragraph or as one name per line. */
export function parseRunningServices(text: string): ServiceList | null {
  const clean = text.trim();
  const lined = clean.match(/^(\d+) (services|containers) are running on (.+)\.\n([\s\S]+)$/);
  if (lined) {
    const names = lined[4].split("\n").map((name) => name.trim()).filter(Boolean);
    if (names.length) return { where: lined[3].replace(/^the /i, ""), noun: lined[2], names };
  }
  // Older answers put every name after a colon, sometimes after a sign-in sentence.
  const older = clean.match(/(\d+) (services|containers) are running: ([^.]+)/);
  if (!older) return null;
  const names = older[3].split(",").map((name) => name.trim()).filter(Boolean);
  if (!names.length) return null;
  const where = clean.match(/on the ([^.]+?)\./)?.[1] || clean.match(/\bon ([a-z0-9-]+)\b/)?.[1] || "the server";
  return { where, noun: older[2], names };
}

export type ApiHit = { method: string; path: string; count: number };

export type ApiFinding = { lead: string; top: ApiHit; others: ApiHit[]; note: string };

/** The structured line a tool appends for the chat card, and the bare PDF link line. Neither is for reading. */
export function stripRichMarker(text: string) {
  return text
    .replace(/<!--report:[a-z_]+ [\s\S]*?-->/g, "")
    .replace(/^PDF report: \S+[ \t]*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Drop markdown marks so a report reads as sentences. */
export function stripReportMarkup(text: string) {
  return stripRichMarker(text)
    .replace(/\*\*/g, "")
    .replace(/`/g, "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^\|?\s*:?-{3,}:?\s*\|?/gm, "")
    .replace(/\|/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function templatePath(path: string) {
  return path.replace(/\/[a-f0-9]{12,}/gi, "/{id}");
}

function remember(hits: ApiHit[], hit: ApiHit) {
  const key = `${hit.method} ${hit.path}`;
  const existing = hits.find((item) => `${item.method} ${item.path}` === key);
  if (!existing) hits.push(hit);
  else if (hit.count > existing.count) existing.count = hit.count;
}

/** Endpoints named in a log answer, whether Claude used a list or markdown. */
export function parseApiFinding(text: string): ApiFinding | null {
  const raw = text.replace(/\r/g, "");
  if (!/\/[a-z0-9_./{}-]{3,}/i.test(raw)) return null;
  const hits: ApiHit[] = [];
  // A later answer uses plain lines: Most: GET /path and GET /path | 2
  const most = raw.match(/^Most:\s*(GET|POST|PUT|PATCH|DELETE)\s+(\/\S+)/im);
  const mostCount = raw.match(/^Count:\s*(\d+)/im);
  if (most) remember(hits, { method: most[1].toUpperCase(), path: templatePath(most[2]), count: Number(mostCount?.[1] || 1) });
  const listed = /^(GET|POST|PUT|PATCH|DELETE)\s+(\/\S+)\s+\|\s+(\d+)\s*$/gim;
  let listedHit: RegExpExecArray | null;
  while ((listedHit = listed.exec(raw))) {
    remember(hits, { method: listedHit[1].toUpperCase(), path: templatePath(listedHit[2]), count: Number(listedHit[3]) });
  }
  // An older answer put the same endpoints in a markdown table.
  const row = /\|\s*`?(\/[a-zA-Z0-9_{}./-]+)`?(?:\s*\((GET|POST|PUT|PATCH|DELETE)\))?\s*\|[^|\n]*?(\d+)/gi;
  let tableHit: RegExpExecArray | null;
  while ((tableHit = row.exec(raw))) {
    remember(hits, { method: (tableHit[2] || "GET").toUpperCase(), path: templatePath(tableHit[1]), count: Number(tableHit[3]) });
  }
  if (!hits.length) {
    const named = raw.match(/`(\/[a-zA-Z0-9_{}./-]+)`\s*[—-]\s*`(GET|POST|PUT|PATCH|DELETE)`/i);
    const times = raw.match(/(\d+)\s+times/i);
    if (named) remember(hits, { method: named[2].toUpperCase(), path: templatePath(named[1]), count: Number(times?.[1] || 1) });
  }
  if (!hits.length) return null;
  hits.sort((a, b) => b.count - a.count);
  const [top, ...others] = hits;
  const lines = raw.match(/(\d+)\s+log lines/i)?.[1] || raw.match(/^Lines:\s*(\d+)/im)?.[1];
  const noteBody = raw.split(/\*\*Note:\*\*|^Note:/im)[1] || raw.match(/^Note:\s*([\s\S]+)/im)?.[1] || "";
  return {
    lead: lines ? `From ${lines} recent log lines, this API appears most often.` : "This API appears most often in the logs that were read.",
    top,
    others,
    note: stripReportMarkup(noteBody),
  };
}

/** The remote command, without the ssh prefix the trace adds. */
export function remoteCommand(command: string) {
  const lines = command.split("\n").map((line) => line.trim()).filter(Boolean);
  const remote = lines.length > 1 ? lines.slice(1).join("\n") : lines[0] || "";
  return remote.replace(/^ssh [^:]+:\s*/, "");
}

/** Older sign-in reports used labels. Show the same outcome as a sentence. */
export function plainSignInReport(text: string) {
  const clean = text.trim();
  if (!clean.startsWith("Request:")) return clean;
  const result = clean.match(/^Result: (.*)$/m)?.[1] || "";
  if (/rejected|authentication|not accepted/i.test(result)) {
    return "I reached the server, but the saved sign-in key does not match the key on the server, so I could not run the command. Nothing on the server was changed.";
  }
  if (/Successfully connected|Signed in/i.test(clean)) return "I signed in. The session is ready. What should I run?";
  return "That sign-in did not finish.";
}

/** Turn a finished run into a plain-English investigation the operator can read. */

export type ReportStep = {
  tool: string;
  status?: string;
  summary?: string;
};

export type Writeup = {
  lead: string;
  steps: { title: string; detail: string }[];
  conclusion: string;
  text: string;
};

function failed(step: ReportStep) {
  // A finished deploy can mention an earlier stop in its notes. The step status is the result.
  if (step.status === "succeeded") return false;
  if (step.status === "failed") return true;
  const summary = step.summary || "";
  return /not connected|not configured|rejected|failed/i.test(summary);
}

function gap(summary: string) {
  const text = summary || "The check did not finish.";
  if (/prometheus is not connected/i.test(text)) {
    return "Prometheus is not connected to this console, so no live numbers came back.";
  }
  if (/grafana logs are not connected/i.test(text)) {
    return "Grafana logs are not connected, so no error lines came back.";
  }
  if (/grafana/i.test(text) && /not connected|rejected/i.test(text)) {
    return "Grafana is not connected, so that reading could not be taken.";
  }
  if (/jenkins did not accept|jenkins did not start|staging pipeline was not found/i.test(text)) {
    return text;
  }
  if (/jenkins/i.test(text) && /\b(401|403)\b/.test(text)) {
    return "Jenkins did not accept the console sign-in, so the deploy was not started.";
  }
  if (/jenkins/i.test(text) && /\b404\b/.test(text)) {
    return "That staging pipeline was not found, so nothing was deployed.";
  }
  if (/jenkins/i.test(text) && /not connected|token/i.test(text)) {
    return "Jenkins is not connected, so the deploy could not be started.";
  }
  if (/github is not connected/i.test(text)) {
    return "GitHub is not connected, so the repository could not be read.";
  }
  if (/acr is not connected/i.test(text)) {
    return "Azure Container Registry is not connected, so image tags could not be listed.";
  }
  if (/azure is not connected|azure subscription is not configured/i.test(text)) {
    return "Azure is not connected, so that Azure check could not be read.";
  }
  if (/grafana metrics are not connected/i.test(text)) {
    return "Grafana metrics are not connected, so that chart could not be read.";
  }
  if (/loki has no logs|grafana logs did not accept|grafana has no chart|grafana did not accept/i.test(text)) {
    return text;
  }
  if (/loki/i.test(text) && /\b404\b/.test(text)) {
    return "Loki has no logs for that service, so no error lines came back.";
  }
  if (/grafana/i.test(text) && /\b404\b/.test(text)) {
    return "Grafana has no chart for that service.";
  }
  if (/key file|ssh user|no address is set|signed in to/i.test(text)) {
    return text;
  }
  if (/vm host|vm connector|ssh timed out|stays unmonitored/i.test(text)) {
    return "The VM key is in the creds folder, but no address is set for that machine, so the console could not sign in.";
  }
  return text;
}

function explain(step: ReportStep, service: string): { title: string; detail: string } {
  const name = service || "the service";
  const summary = stripRichMarker(step.summary || "");
  const down = failed(step);
  const why = gap(summary);

  if (step.tool === "obs.service_health") {
    return {
      title: `Check whether ${name} is up right now`,
      detail: down
        ? `This step calls the health endpoint for ${name}. ${why} Without it we cannot tell if the service is down, degraded, or simply slow.`
        : `${summary} That reading comes from the health endpoint, not from a saved report.`,
    };
  }
  if (step.tool === "logs.search") {
    return {
      title: `Read the logs for ${name}`,
      detail: down ? `The log read for ${name} did not finish. ${why}` : summary || `No log lines came back for ${name}.`,
    };
  }
  if (step.tool === "prom.query") {
    return {
      title: `Look at request rate and errors for ${name}`,
      detail: down
        ? `This step asks Prometheus how many requests ${name} is handling and how many are failing. ${why} A slowdown would show up here as a drop in successful requests or a rise in errors, and we do not have that chart.`
        : `Prometheus returned the request series for ${name}. ${summary}`,
    };
  }
  if (step.tool === "obs.verify_release") {
    return {
      title: `Check whether ${name} is up after the deploy`,
      detail: down
        ? `We could not confirm that ${name} came back healthy. ${why}`
        : `Reading after the pipeline completed. ${summary}`,
    };
  }
  if (step.tool === "release.branch") {
    return {
      title: "Read the patch release branch",
      detail: summary || why,
    };
  }
  if (step.tool === "jenkins.query") {
    return {
      title: "Read the Jenkins console",
      detail: summary || why,
    };
  }
  if (step.tool === "jenkins.build" || step.tool === "jenkins.set_tag" || step.tool === "jenkins.create_job") {
    const job = summary.match(/[A-Za-z0-9_.-]*(?:Deploy|Build)/)?.[0] || "";
    return {
      title: job ? `Deploy ${name} with ${job}` : `Deploy ${name}`,
      detail: summary || (down ? why : "The pipeline finished successfully."),
    };
  }
  if (step.tool === "plan.hold") {
    return {
      title: (summary || `We could not continue for ${name}`).split(".")[0],
      detail: summary || why,
    };
  }
  if (step.tool.startsWith("git.")) {
    return {
      title: `Work with the ${name} repository`,
      detail: down ? why : summary || `The Git step for ${name} completed.`,
    };
  }
  if (step.tool === "grafana.query") {
    return {
      title: `Read Grafana metrics for ${name}`,
      detail: down
        ? `This step asks Grafana for the same request rate Prometheus would chart. ${why}`
        : `Grafana answered for ${name}. ${summary}`,
    };
  }
  if (step.tool === "azure.health") {
    return {
      title: `List Azure resources and their health`,
      detail: down
        ? `This step lists the resources in the configured subscription and asks Azure whether they are available. ${why}`
        : `Azure answered. ${summary}`,
    };
  }
  if (step.tool === "vm.ssh") {
    return {
      title: "Sign in to the machine you named",
      detail: summary || why,
    };
  }
  if (step.tool === "vm.containers") {
    const action = /restart/i.test(summary) ? "Restart" : /start/i.test(summary) ? "Start" : "Stop";
    return {
      title: `${action} the containers you named`,
      detail: summary || why,
    };
  }
  if (step.tool === "vm.status") {
    return {
      title: `Sign in to the VM and see if ${name} is running`,
      detail: down
        ? `This step opens SSH and runs systemctl, docker ps, and the last journal lines for ${name}. ${why}`
        : `The VM answered for ${name}. ${summary}`,
    };
  }
  if (step.tool.startsWith("vm.")) {
    return {
      title: `Check the release machine for ${name}`,
      detail: down ? why : summary || `The release machine check for ${name} completed.`,
    };
  }
  if (step.tool === "azure.cost_review") {
    return {
      title: "Review Azure cost, VM usage and savings",
      detail: down ? `This step reads the Azure inventory, cost and host metrics. ${why}` : summary,
    };
  }
  if (step.tool === "cost.query" || step.tool === "report.render") {
    return {
      title: step.tool === "cost.query" ? "Read this month's Azure cost" : "Write the cost report",
      detail: down ? why : summary || "The cost step completed.",
    };
  }
  return {
    title: step.tool.replaceAll(".", " ").replaceAll("_", " "),
    detail: down ? why : summary || "This step completed.",
  };
}

export function investigationWriteup(input: {
  service: string;
  prompt?: string;
  steps: ReportStep[];
}): Writeup {
  const service = input.service || "the service";
  // Skipped steps never ran. They stay off the report so a failed deploy is not followed by a health claim.
  const recorded = input.steps.filter((step) => step.status && step.status !== "skipped");
  const steps = recorded.map((step) => explain(step, service));
  const failedCount = recorded.filter(failed).length;
  const deployFailed = recorded.find((step) => (step.tool === "jenkins.build" || step.tool === "plan.hold") && failed(step));
  const question = input.prompt?.trim();
  const lead = question
    ? `You asked: “${question}”.`
    : `Here is what happened for ${service}.`;

  let conclusion: string;
  if (deployFailed?.tool === "plan.hold") {
    conclusion = deployFailed.summary || `We could not deploy ${service}. Nothing was queued.`;
  } else if (deployFailed) {
    conclusion = "The deploy did not finish.";
  } else if (recorded.some((step) => step.tool === "release.branch" && !failed(step))) {
    conclusion = recorded.find((step) => step.tool === "release.branch")?.summary || "The patch release branch was read. Nothing was built.";
  } else if (recorded.some((step) => step.tool === "jenkins.build" && step.status === "succeeded")) {
    const summary = recorded.find((step) => step.tool === "jenkins.build")?.summary || "";
    conclusion = /would trigger|shadow/i.test(summary) ? summary : "The deploy finished successfully.";
  } else if (recorded.some((step) => step.tool === "jenkins.query")) {
    conclusion = "The Jenkins console was read. No new build was started.";
  } else if (recorded.some((step) => step.tool === "vm.ssh")) {
    conclusion = recorded.find((step) => step.tool === "vm.ssh")?.summary || "The sign-in finished.";
  } else if (recorded.some((step) => step.tool === "vm.containers" && !failed(step))) {
    const summary = recorded.find((step) => step.tool === "vm.containers")?.summary || "";
    conclusion = /^would\b/i.test(summary) ? summary : "The containers you named were changed. Nothing else was checked.";
  } else if (recorded.some((step) => step.tool === "vm.containers")) {
    conclusion = "Not every container you named was changed.";
  } else if (!recorded.length) {
    conclusion = `No checks were recorded for ${service}, so there is nothing to conclude yet.`;
  } else if (failedCount === recorded.length) {
    conclusion = `None of the ${recorded.length} checks could run. This does not mean ${service} is slow or down. It means the console could not reach the systems that would show health, logs, or request rate. Connect those systems in Settings, then ask the same question again. The next report will include the live readings instead of a missing connection.`;
  } else if (failedCount > 0) {
    conclusion = `${recorded.length - failedCount} of ${recorded.length} checks returned data, and ${failedCount} could not run. Use the readings above for what we know, and treat the failed checks as gaps, not as proof that ${service} is failing.`;
  } else {
    conclusion = `All ${recorded.length} checks completed. The findings above are the evidence for ${service}. Nothing in this report was filled in beyond what those checks returned.`;
  }

  const text = [
    lead,
    "",
    ...steps.map((step, index) => `${index + 1}. ${step.title}\n${step.detail}`),
    "",
    conclusion,
  ].join("\n");

  return { lead, steps, conclusion, text };
}

/** Older reports were stored as "Run R-0001" plus "- tool: summary" lines. */
export function writeupFromStored(report: string, service: string, prompt?: string): Writeup | null {
  const steps: ReportStep[] = [];
  for (const line of report.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("- ")) continue;
    const body = trimmed.slice(2);
    const splitAt = body.indexOf(": ");
    if (splitAt <= 0) continue;
    const tool = body.slice(0, splitAt);
    const summary = body.slice(splitAt + 2);
    steps.push({
      tool,
      summary,
      status: /not connected|not configured|failed|rejected/i.test(summary) ? "failed" : "succeeded",
    });
  }
  if (!steps.length) return null;
  // The old first line is "Run R-0001  investigate  sptsbackend".
  let named = service;
  const first = report.split("\n")[0] || "";
  if (first.startsWith("Run ")) {
    const parts = first.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 4) named = parts.slice(3).join(" ");
  }
  return investigationWriteup({ service: named, prompt, steps });
}

export function isMachineDump(content: string) {
  return content.startsWith("Run ") && content.includes("Steps");
}
