import { randomBytes } from "node:crypto";
import { sql } from "./db";
import { adminEmails, operatorEmails } from "./operators";
import { getVaultSecret } from "./secrets/vault";
import { renderEmail } from "./templates";

export type MailRelated = {
  run_id: string;
  workflow: string;
  service: string;
  requester: string;
  jobs: string[];
  plan_hash: string;
  prompt: string;
};

async function mintToken(runId: string, planHash: string) {
  const token = randomBytes(24).toString("hex");
  await sql("insert into ops_approval_tokens (token, run_id, plan_hash) values ($1,$2,$3)", [token, runId, planHash]);
  return token;
}

export async function peekApprovalToken(token: string) {
  const rows = await sql<{ token: string; run_id: string; plan_hash: string; used_at: string | null }>(
    "select token, run_id, plan_hash, used_at from ops_approval_tokens where token=$1",
    [token],
  );
  return rows[0] || null;
}

/** Claim the token once. A second claim (email or console) is refused. */
export async function consumeApprovalToken(token: string) {
  const existing = await peekApprovalToken(token);
  if (!existing) return null;
  if (existing.used_at) return { ...existing, already: true as const };
  const claimed = await sql<{ token: string }>(
    "update ops_approval_tokens set used_at=now() where token=$1 and used_at is null returning token",
    [token],
  );
  if (!claimed[0]) return { ...existing, already: true as const };
  return { ...existing, already: false as const };
}

export async function markRunTokensUsed(runId: string) {
  await sql("update ops_approval_tokens set used_at=now() where run_id=$1 and used_at is null", [runId]);
}

function relatedBlock(related: MailRelated) {
  return [
    `What: ${related.workflow.replaceAll("_", " ")}`,
    `Service: ${related.service}`,
    `Requested by: ${related.requester}`,
    related.jobs.length ? `Jobs: ${related.jobs.join(", ")}` : "",
    `Prompt: ${related.prompt.slice(0, 400)}`,
    `Plan: ${related.plan_hash.slice(0, 18)}…`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Amazon SES. The user and password come only from Key Vault. Values are never logged. */
async function sesMail() {
  const host = (await getVaultSecret("SMTP_HOST")) || "email-smtp.us-east-1.amazonaws.com";
  const port = Number((await getVaultSecret("SMTP_PORT")) || 587);
  const user = (await getVaultSecret("SMTP_USER")) || "";
  const pass = (await getVaultSecret("SMTP_PASSWORD")) || "";
  const from = (await getVaultSecret("SMTP_FROM")) || "no-reply@sproutsai.com";
  return { host, port, user, pass, from };
}

async function sendSes(to: string, subject: string, text: string) {
  const mail = await sesMail();
  if (!mail.user || !mail.pass || !mail.from) throw new Error("Amazon SES is not configured");
  const nodemailer = await import("nodemailer");
  const transport = nodemailer.createTransport({
    host: mail.host,
    port: mail.port,
    secure: mail.port === 465,
    auth: { user: mail.user, pass: mail.pass },
  });
  await transport.sendMail({ from: mail.from, to, subject, text });
}

async function deliver(recipients: string[], subject: string, body: string, relatedId: string) {
  for (const to of recipients) {
    const id = `mail-${randomBytes(6).toString("hex")}`;
    let status = "queued";
    try {
      await sendSes(to, subject, body);
      status = "sent";
    } catch {
      status = "failed";
    }
    await sql(
      "insert into ops_emails (id, to_email, subject, body, related_run_id, status) values ($1,$2,$3,$4,$5,$6)",
      [id, to, subject, body, relatedId, status],
    );
  }
}

/** Queue an admin approval email. Only admin addresses receive it. */
export async function notifyAdminsOfApproval(origin: string, related: MailRelated) {
  const token = await mintToken(related.run_id, related.plan_hash);
  const link = `${origin.replace(/\/$/, "")}/approvals/${token}`;
  const rendered = renderEmail("approval", {
    workflow: related.workflow.replaceAll("_", " "),
    service: related.service,
    related: relatedBlock(related),
    link,
  });
  const subject = rendered.subject;
  const body = rendered.body;
  const recipients = await adminEmails();
  await deliver(recipients, subject, body, related.run_id);
  return { token, link };
}

/** User create/update requests also email admins with related payload. */
export async function notifyAdminsOfUserChange(
  origin: string,
  related: { request_id: string; email: string; name: string; role: string; requester: string },
) {
  const rendered = renderEmail("user_change", {
    email: related.email,
    name: related.name,
    role: related.role,
    requester: related.requester,
    console: origin ? `Console: ${origin.replace(/\/$/, "")}/inbox` : "",
  });
  const subject = rendered.subject;
  const body = rendered.body;
  await deliver(await adminEmails(), subject, body, related.request_id);
}

/** Mail every operator when sources drop. This is not an approval. */
export async function notifyAdminsOfSources(down: { name: string; status: string; detail: string }[], total: number) {
  const rendered = renderEmail("sources", {
    count: String(down.length),
    total: String(total),
    lines: down.map((source) => `${source.name}: ${source.status}. ${source.detail}`).join("\n"),
  });
  const subject = rendered.subject;
  const body = rendered.body;
  await deliver(await operatorEmails(), subject, body, "sources");
}

/** Mail every operator when a measured service is down. Unmonitored is not an incident. */
export async function notifyAdminsOfUnhealthy(service: string, status: string) {
  const rendered = renderEmail("health", { service, status });
  const subject = rendered.subject;
  const body = rendered.body;
  await deliver(await operatorEmails(), subject, body, `health-${service}`);
}

export async function listEmails() {
  return sql("select id, to_email, subject, body, related_run_id, status, created_at from ops_emails order by created_at desc limit 50");
}
