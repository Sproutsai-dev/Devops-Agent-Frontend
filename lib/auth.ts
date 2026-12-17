import { requireIdentity } from "../cursor/identity";
import type { Principal } from "./engine/runtime";

const NO_STORE = { "cache-control": "private, no-store" };

/**
 * Resolve the signed-in Cursor viewer for an API route.
 * Unverified, missing, or expired identity fails closed with 401.
 * API keys are not operators of this console.
 */
export async function principalFrom(request: Request): Promise<Principal | Response> {
  // A username and password session wins over the local simulated viewer.
  try {
    const { operatorFromSession, readSessionCookie } = await import("./operators");
    const signedIn = await operatorFromSession(readSessionCookie(request));
    if (signedIn) {
      return {
        userId: signedIn.id,
        role: signedIn.role,
        name: signedIn.name,
        email: signedIn.email,
        // The deployment decides the stage. Signing in with a password is not a preview.
        stage: process.env.OPS_STAGE === "preview" ? "preview" : "production",
      };
    }
  } catch {
    // A missing session table falls through to the existing identity check.
  }

  const identity = await requireIdentity(request);
  if (identity instanceof Response) {
    return identity;
  }

  // Keys are admitted by the gate but must not inherit admin or member capabilities.
  if (identity.kind !== "person") {
    return Response.json({ detail: "unauthorized" }, { status: 403, headers: NO_STORE });
  }

  // Identity never grants admin. The operator directory (and the first empty-directory
  // bootstrap) is the only place a viewer becomes admin. Private-app invitees have no
  // teamRole, so treating "not member" as admin would make every teammate an admin.
  const base: Principal = {
    userId: identity.sub,
    role: "member",
    name: identity.name || identity.email || "Operator",
    email: identity.email || "",
    stage: identity.stage,
  };
  try {
    const { resolveOperator } = await import("./operators");
    return await resolveOperator(base);
  } catch {
    return base;
  }
}

/** True when principalFrom returned a signed-in operator rather than an HTTP error. */
export function isPrincipal(value: Principal | Response): value is Principal {
  return !(value instanceof Response);
}

/**
 * Refuse state-changing requests that a browser tagged as cross-site.
 * Missing Sec-Fetch-Site is allowed so non-browser clients still work;
 * never compare Origin to Host (proxies rewrite Host).
 */
export function refuseCrossSite(request: Request): Response | null {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") return null;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return Response.json({ detail: "cross-site write refused" }, { status: 403, headers: NO_STORE });
  }
  return null;
}
