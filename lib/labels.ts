/** Human-readable names for plan steps shown in chat, email, and notifications. */
export const STEP_LABELS: Record<string, string> = {
  "jenkins.build": "Deploy the service",
  "plan.hold": "Stop before deploying",
  "jenkins.set_tag": "Set the deploy tag in Jenkins",
  "jenkins.create_job": "Create the Jenkins job",
  "obs.verify_release": "Check the service after the deploy",
  "obs.service_health": "Read live service health",
  "logs.search": "Search recent error logs",
  "prom.query": "Query Prometheus metrics",
  "acr.list_tags": "List image tags in Azure Container Registry",
  "acr.get_digest": "Read the image digest",
  "acr.untag": "Remove old image tags",
  "vm.containers": "Change the named containers",
  "vm.inspect": "Read the container on the VM",
  "vm.clone": "Start a second container from that image",
  "vm.replay": "Start another consumer from the Jenkins command",
  "vm.check": "Check the release VM",
  "vm.read": "Read the release script on the VM",
  "vm.run_script": "Run the release script on the VM",
  "git.find_commits": "Find commits to cherry-pick",
  "git.cherry_pick": "Cherry-pick the commits",
  "git.push_release": "Push the release branch",
  "cost.query": "Query Azure cost",
  "report.render": "Render the cost report",
};

export function stepLabel(tool: string) {
  return STEP_LABELS[tool] || tool.replaceAll(".", " · ").replaceAll("_", " ");
}

const MACHINE_PHRASES: Record<string, string> = {
  "sprouts-test-app": "sprouts test app server",
  "sprouts-prod-app": "sprouts prod app server",
  "sprouts-test-db": "sprouts test db server",
  "sprouts-prod-db": "sprouts prod db server",
  "metantz-test-app": "metantz test app server",
};

/** The VM name as an operator would say it. */
export function machinePhrase(id: string) {
  if (MACHINE_PHRASES[id]) return MACHINE_PHRASES[id];
  const cleaned = (id || "").replaceAll("-", " ").trim();
  return cleaned || "selected server";
}

/** Plan chip. The running container is named only when that container is the source. */
export function consumerUseChip(machineId: string, usesContainer: boolean) {
  const where = machinePhrase(machineId);
  return usesContainer ? `Using ${where} and the running container` : `Using ${where}`;
}
