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
  const summary = step.summary || "";
  return step.status === "failed" || /not connected|not configured|rejected|failed/i.test(summary);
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
  if (/jenkins/i.test(text) && /not connected|token/i.test(text)) {
    return "Jenkins is not connected, so the job could not be read.";
  }
  if (/github is not connected/i.test(text)) {
    return "GitHub is not connected, so the repository could not be read.";
  }
  if (/azure is not connected|acr is not connected|azure subscription is not configured/i.test(text)) {
    return "Azure is not connected, so cost and resource health could not be read.";
  }
  if (/grafana metrics are not connected/i.test(text)) {
    return "Grafana metrics are not connected, so that chart could not be read.";
  }
  if (/vm host|vm connector|ssh timed out|stays unmonitored/i.test(text)) {
    return "The VM host or key is not configured, so the console could not sign in and check whether the process is running.";
  }
  return text;
}

function explain(step: ReportStep, service: string): { title: string; detail: string } {
  const name = service || "the service";
  const summary = step.summary || "";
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
      title: `Read recent errors from ${name}`,
      detail: down
        ? `This step searches Grafana for error lines from ${name}, which is where a slowdown usually shows up as timeouts or exceptions. ${why} We cannot see what changed around the time you asked about.`
        : `Grafana returned log lines for ${name}. ${summary} Those lines are the errors operators would read first.`,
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
      title: `Confirm the new ${name} release is healthy`,
      detail: down
        ? `After a deploy we re-check that ${name} is still up. ${why}`
        : `The release check for ${name} completed. ${summary}`,
    };
  }
  if (step.tool === "jenkins.build" || step.tool === "jenkins.set_tag" || step.tool === "jenkins.create_job") {
    return {
      title: `Use Jenkins for ${name}`,
      detail: down ? `Jenkins was supposed to run this job. ${why}` : summary || `Jenkins completed this job for ${name}.`,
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
      title: `Read Azure resource health for the subscription`,
      detail: down
        ? `This step asks Azure whether resources in the configured subscription are available. ${why}`
        : `Azure answered. ${summary}`,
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
  const steps = input.steps.map((step) => explain(step, service));
  const failedCount = input.steps.filter(failed).length;
  const question = input.prompt?.trim();
  const lead = question
    ? `You asked: “${question}”. Here is what was checked, in order, and what each check actually found.`
    : `Here is what was checked for ${service}, in order, and what each check actually found.`;

  let conclusion: string;
  if (!input.steps.length) {
    conclusion = `No checks were recorded for ${service}, so there is nothing to conclude yet.`;
  } else if (failedCount === input.steps.length) {
    conclusion = `None of the ${input.steps.length} checks could run. This does not mean ${service} is slow or down. It means the console could not reach the systems that would show health, logs, or request rate. Connect those systems in Settings, then ask the same question again. The next report will include the live readings instead of a missing connection.`;
  } else if (failedCount > 0) {
    conclusion = `${input.steps.length - failedCount} of ${input.steps.length} checks returned data, and ${failedCount} could not run. Use the readings above for what we know, and treat the failed checks as gaps, not as proof that ${service} is failing.`;
  } else {
    conclusion = `All ${input.steps.length} checks completed. The findings above are the evidence for ${service}. Nothing in this report was filled in beyond what those checks returned.`;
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
