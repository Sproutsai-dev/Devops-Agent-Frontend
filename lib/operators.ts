import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { sql } from "./db";
import type { Principal, Role } from "./engine/runtime";
import { signSessionJwt, verifySessionJwt } from "./jwt";

export type Operator = {
  id: string;
  email: string;
  name: string;
  username: string;
  role: Role;
  passwordSet: boolean;
  created_at?: string;
};

/** Sample admin for this console. Shown on the sign-in page. The password is stored only as a hash. */
export const SAMPLE_ADMIN = {
  username: "admin",
  password: "sprouts-admin",
  email: "admin@sproutsai.dev",
  name: "Sprouts Admin",
};

/** Same shape as sproutsai-backend core.generateHash: bcrypt with cost 10. The plain password is never stored. */
function hashPassword(password: string) {
  return bcrypt.hashSync(password, 10);
}

function verifyScrypt(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const next = scryptSync(password, salt, 64);
  const prev = Buffer.from(hash, "hex");
  if (next.length !== prev.length) return false;
  return timingSafeEqual(next, prev);
}

/** Same check as sproutsai-backend core.isValidPassword. Older scrypt rows still match until the next sign-in. */
export function verifyPassword(password: string, stored: string) {
  if (stored.startsWith("$2")) return bcrypt.compareSync(password, stored);
  return verifyScrypt(password, stored);
}

function row(r: Record<string, unknown>): Operator {
  return {
    id: String(r.id),
    email: String(r.email),
    name: String(r.name),
    username: String(r.username || ""),
    role: r.role === "admin" ? "admin" : "member",
    passwordSet: Boolean(r.password_hash),
    created_at: r.created_at ? String(r.created_at) : undefined,
  };
}

/** Match the signed-in Cursor viewer to the operator directory (email wins). */
export async function resolveOperator(viewer: Principal): Promise<Principal> {
  const email = viewer.email.trim().toLowerCase();
  const existing = email
    ? await sql("select * from ops_operators where lower(email) = $1", [email]).catch(() => [])
    : [];
  // Same person, updated local identity: keep their role and refresh the directory email.
  if (!existing[0] && viewer.userId) {
    const byId = await sql("select * from ops_operators where id = $1", [viewer.userId]).catch(() => []);
    if (byId[0]) {
      if (email && String(byId[0].email).toLowerCase() !== email) {
        await sql("update ops_operators set email=$2, name=$3, updated_at=now() where id=$1", [
          viewer.userId,
          email,
          viewer.name || byId[0].name,
        ]).catch(() => undefined);
        byId[0].email = email;
        byId[0].name = viewer.name || byId[0].name;
      }
      const op = row(byId[0]);
      return { ...viewer, userId: op.id, role: op.role, name: op.name, email: op.email };
    }
  }
  // Listed operators keep the role an admin assigned. Identity cannot override it.
  if (existing[0]) {
    const op = row(existing[0]);
    return { ...viewer, userId: op.id, role: op.role, name: op.name, email: op.email };
  }
  // Empty directory: the first signed-in person becomes admin so someone can staff it.
  // Anyone who arrives later is inserted as member until an admin promotes them.
  const count = await sql<{ n: number }>("select count(*)::int as n from ops_operators").catch(() => [{ n: 0 }]);
  const role: Role = (count[0]?.n || 0) === 0 ? "admin" : "member";
  const id = viewer.userId || `op-${randomBytes(6).toString("hex")}`;
  const inserted = await sql(
    "insert into ops_operators (id, email, name, role) values ($1,$2,$3,$4) on conflict (email) do nothing returning id, role, email, name",
    [id, email || `${id}@local`, viewer.name || "Operator", role],
  ).catch(() => []);
  if (inserted[0]) {
    const op = row(inserted[0]);
    return { ...viewer, userId: op.id, role: op.role, name: op.name, email: op.email };
  }
  // Race: another request inserted this email first. Re-read the directory row.
  const again = email
    ? await sql("select * from ops_operators where lower(email) = $1", [email]).catch(() => [])
    : [];
  if (again[0]) {
    const op = row(again[0]);
    return { ...viewer, userId: op.id, role: op.role, name: op.name, email: op.email };
  }
  return { ...viewer, userId: id, role: "member", email: email || viewer.email };
}

/** Create the sample admin once. A later password change is left alone. */
export async function ensureSampleAdmin() {
  await sql("alter table ops_operators add column if not exists username text").catch(() => undefined);
  await sql(
    "create table if not exists ops_sessions (token text primary key, operator_id text not null, created_at timestamptz not null default now())",
  ).catch(() => undefined);
  const found = await sql("select id from ops_operators where lower(coalesce(username, '')) = $1", [SAMPLE_ADMIN.username]).catch(() => []);
  if (found[0]) return;
  await upsertOperator({
    email: SAMPLE_ADMIN.email,
    name: SAMPLE_ADMIN.name,
    username: SAMPLE_ADMIN.username,
    role: "admin",
    password: SAMPLE_ADMIN.password,
  });
}

export async function listOperators(): Promise<Operator[]> {
  await ensureSampleAdmin();
  const rows = await sql("select id, email, name, username, role, password_hash, created_at from ops_operators order by name");
  return rows.map(row);
}

export async function upsertOperator(input: { id?: string; email: string; name: string; username?: string; role: Role; password?: string }) {
  const email = input.email.trim().toLowerCase();
  const username = input.username?.trim().toLowerCase() || "";
  const id = input.id || `op-${randomBytes(6).toString("hex")}`;
  const plain = input.password?.trim() || "";
  if (plain && plain.length < 8) throw new Error("Password must be at least 8 characters");
  // Store the bcrypt hash only. The request password is not written to the row.
  const passwordHash = plain ? hashPassword(plain) : null;
  const existing = await sql("select id, password_hash, username from ops_operators where id = $1 or lower(email) = $2", [id, email]);
  const nextUsername = username || String(existing[0]?.username || "");
  if (nextUsername) {
    const clash = await sql("select id from ops_operators where lower(username) = $1 and id <> $2", [
      nextUsername,
      existing[0]?.id || id,
    ]);
    if (clash[0]) throw new Error("That username is already used");
  }
  if (existing[0]) {
    const keepHash = passwordHash || existing[0].password_hash;
    await sql(
      "update ops_operators set email=$2, name=$3, role=$4, password_hash=$5, username=$6, updated_at=now() where id=$1",
      [existing[0].id, email, input.name.trim(), input.role, keepHash, nextUsername],
    );
    const saved = row((await sql("select * from ops_operators where id=$1", [existing[0].id]))[0]);
    const { storeUpsert } = await import("./core.js");
    await storeUpsert("users", saved.id, saved).catch(() => undefined);
    return saved;
  }
  await sql("insert into ops_operators (id, email, name, role, password_hash, username) values ($1,$2,$3,$4,$5,$6)", [
    id,
    email,
    input.name.trim(),
    input.role,
    passwordHash,
    nextUsername,
  ]);
  const saved = row((await sql("select * from ops_operators where id=$1", [id]))[0]);
  const { storeUpsert } = await import("./core.js");
  await storeUpsert("users", saved.id, saved).catch(() => undefined);
  return saved;
}

export async function deleteOperator(id: string) {
  await sql("delete from ops_operators where id=$1", [id]);
}

export async function setPassword(id: string, password: string) {
  if (!password.trim() || password.length < 8) throw new Error("password must be at least 8 characters");
  await sql("update ops_operators set password_hash=$2, updated_at=now() where id=$1", [id, hashPassword(password)]);
}

/** Check the username and password, then open a browser session. The password is never returned. */
export async function openSession(username: string, password: string) {
  await ensureSampleAdmin();
  const name = username.trim().toLowerCase();
  if (!name || !password) return null;
  const rows = await sql("select * from ops_operators where lower(coalesce(username, '')) = $1", [name]);
  const record = rows[0];
  const stored = String(record?.password_hash || "");
  if (!stored || !verifyPassword(password, stored)) return null;
  // A matching older hash is replaced with bcrypt so later sign-ins use the product hash.
  if (!stored.startsWith("$2")) {
    await sql("update ops_operators set password_hash=$2, updated_at=now() where id=$1", [record.id, hashPassword(password)]);
  }
  // The cookie carries a JWT. The database stores only the id inside it, so logout can revoke it.
  const operator = row(record);
  const jti = randomBytes(24).toString("hex");
  const token = signSessionJwt({
    sub: operator.id,
    role: operator.role,
    name: operator.name,
    email: operator.email,
    jti,
  });
  await sql("insert into ops_sessions (token, operator_id) values ($1,$2)", [jti, record.id]);
  return { token, operator };
}

export async function operatorFromSession(token: string) {
  if (!token) return null;
  // Expired or altered tokens stop here. A valid token still needs its session row.
  const claims = verifySessionJwt(token);
  if (!claims) return null;
  const rows = await sql(
    "select o.* from ops_sessions s join ops_operators o on o.id = s.operator_id where s.token = $1 and o.id = $2",
    [claims.jti, claims.sub],
  ).catch(() => []);
  return rows[0] ? row(rows[0]) : null;
}

export async function closeSession(token: string) {
  if (!token) return;
  const claims = verifySessionJwt(token);
  const sessionId = claims?.jti || token;
  await sql("delete from ops_sessions where token = $1", [sessionId]).catch(() => undefined);
}

export function readSessionCookie(request: Request) {
  const raw = request.headers.get("cookie") || "";
  const part = raw.split(";").map((item) => item.trim()).find((item) => item.startsWith("ops-session="));
  if (!part) return "";
  try {
    return decodeURIComponent(part.slice("ops-session=".length));
  } catch {
    return "";
  }
}

export type OperatorRequest = {
  id: string;
  email: string;
  name: string;
  role: Role;
  requested_by: string;
  status: string;
  created_at?: string;
};

export async function requestOperatorChange(input: {
  email: string;
  name: string;
  role: Role;
  requested_by: string;
}): Promise<OperatorRequest> {
  const id = `req-${randomBytes(6).toString("hex")}`;
  await sql(
    "insert into ops_operator_requests (id, email, name, role, requested_by, status) values ($1,$2,$3,$4,$5,'pending')",
    [id, input.email.trim().toLowerCase(), input.name.trim(), input.role, input.requested_by],
  );
  return {
    id,
    email: input.email.trim().toLowerCase(),
    name: input.name.trim(),
    role: input.role,
    requested_by: input.requested_by,
    status: "pending",
  };
}

export async function listOperatorRequests() {
  return sql<OperatorRequest>(
    "select id, email, name, role, requested_by, status, created_at from ops_operator_requests order by created_at desc",
  );
}

/** One-shot: a pending request can be approved or rejected only once. */
export async function decideOperatorRequest(id: string, decision: "approved" | "rejected", adminId: string) {
  const rows = await sql("select * from ops_operator_requests where id=$1", [id]);
  const req = rows[0];
  if (!req) throw new Error("missing request");
  if (req.status !== "pending") throw new Error("already decided");
  const claimed = await sql(
    "update ops_operator_requests set status=$2, decided_by=$3 where id=$1 and status='pending' returning id",
    [id, decision, adminId],
  );
  if (!claimed[0]) throw new Error("already decided");
  if (decision === "approved") {
    await upsertOperator({
      email: String(req.email),
      name: String(req.name),
      role: req.role === "admin" ? "admin" : "member",
    });
  }
  return { ...req, status: decision, decided_by: adminId };
}

export async function adminEmails(): Promise<string[]> {
  const rows = await sql<{ email: string }>("select email from ops_operators where role = 'admin'");
  const extra = process.env.ADMIN_NOTIFY_EMAIL?.trim();
  const set = new Set(rows.map((r) => r.email.toLowerCase()));
  if (extra) set.add(extra.toLowerCase());
  return [...set];
}

/** Every operator. Service-down mail uses this list. Approvals do not. */
export async function operatorEmails(): Promise<string[]> {
  const rows = await sql<{ email: string }>("select email from ops_operators");
  const set = new Set(rows.map((r) => r.email.toLowerCase()).filter(Boolean));
  if (!set.size) return adminEmails();
  return [...set];
}
