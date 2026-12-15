/** Human-readable names for plan steps shown in chat, email, and notifications. */
export const STEP_LABELS: Record<string, string> = {
  "jenkins.build": "Build the service in Jenkins",
  "jenkins.set_tag": "Set the deploy tag in Jenkins",
  "jenkins.create_job": "Create the Jenkins job",
  "obs.verify_release": "Check that the new release is healthy",
  "obs.service_health": "Read live service health",
  "logs.search": "Search recent error logs",
  "prom.query": "Query Prometheus metrics",
  "acr.list_tags": "List image tags in Azure Container Registry",
  "acr.get_digest": "Read the image digest",
  "acr.untag": "Remove old image tags",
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
