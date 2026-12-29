/**
 * The only way from this app to the backend. The page calls same-origin /api/v1; the call goes on with the signed-in
 * person's JWT as a bearer token. This app has no password, token or service address of its own: the backend signs and
 * checks the JWT, and it decides what a person may see and do.
 */
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";

const COOKIE = "ops-session";
const NO_STORE = { "cache-control": "private, no-store" };
/** What the backend needs to know about the caller. x-ops-* headers of a browser are never passed on. */
const PASS_ON = ["accept", "content-type", "origin", "sec-fetch-site", "user-agent", "x-forwarded-for", "x-forwarded-proto", "x-real-ip"];
const PASS_BACK = ["content-type", "content-disposition", "location", "retry-after"];

const refuse = (detail: string, status: number) => Response.json({ detail }, { status, headers: NO_STORE });

function sessionToken(request: Request) {
  const part = (request.headers.get("cookie") || "").split(";").map((item) => item.trim()).find((item) => item.startsWith(`${COOKIE}=`));
  const token = part ? part.slice(COOKIE.length + 1) : "";
  // A JWT: three base64url parts. Anything else is not sent anywhere.
  return /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) ? token : "";
}

/** The page's scripts cannot read the cookie. Over HTTPS it is sent over HTTPS only; plain http (this machine, the tailnet) keeps working. */
function sessionCookie(request: Request, token: string, seconds: number) {
  const secure = (request.headers.get("origin") || "").startsWith("https://") || (request.headers.get("x-forwarded-proto") || "").split(",")[0].trim() === "https";
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? "; Secure" : ""}`;
}

/** node:http instead of fetch: fetch gives up after five minutes, and a chat answer can take longer. */
function send(target: URL, method: string, headers: Record<string, string>, body: Buffer) {
  return new Promise<http.IncomingMessage>((done, fail) => {
    const call = (target.protocol === "https:" ? https : http).request(target, { method, headers: { ...headers, ...(body.length ? { "content-length": String(body.length) } : {}) } }, done);
    call.on("error", fail);
    call.end(body);
  });
}

/** The parts after /api/v1/, decoded, or null when one of them could point somewhere else. */
function segments(pathname: string) {
  try {
    const parts = pathname.slice("/api/v1/".length).split("/").map(decodeURIComponent);
    return parts.length <= 16 && parts.every((part) => part && part !== "." && part !== ".." && !/[/\\\0]/.test(part)) ? parts : null;
  } catch {
    return null;
  }
}

async function handle(request: Request) {
  const reads = request.method === "GET" || request.method === "HEAD";
  const site = request.headers.get("sec-fetch-site");
  if (!reads && site && site !== "same-origin" && site !== "none") return refuse("cross-site write refused", 403);

  const { pathname, search } = new URL(request.url);
  const path = segments(pathname);
  if (!path) return refuse("invalid path", 400);
  // For the backend's own processes only.
  if (path[0] === "internal" || path[0] === "store") return refuse("not found", 404);

  const base = (process.env.OPS_AGENT_API_URL || "http://127.0.0.1:8847").replace(/\/$/, "");
  const headers: Record<string, string> = {};
  for (const name of PASS_ON) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }
  // A person's session. Without one, the caller's own token: a sub-agent that still reports to this address.
  const token = sessionToken(request);
  const authorization = token ? `Bearer ${token}` : request.headers.get("authorization");
  if (authorization) headers.authorization = authorization;

  let answer: http.IncomingMessage;
  try {
    const body = reads ? Buffer.alloc(0) : Buffer.from(await request.arrayBuffer());
    answer = await send(new URL(`${base}/api/v1/${path.map(encodeURIComponent).join("/")}${search}`), request.method, headers, body);
  } catch {
    return refuse("The backend is not answering. Try again in a moment.", 503);
  }
  const status = answer.statusCode || 502;

  if (request.method === "POST" && path.length === 1 && (path[0] === "login" || path[0] === "logout")) {
    const data = (await new Response(Readable.toWeb(answer) as ReadableStream).json().catch(() => ({}))) as { token?: string; expires_in?: number };
    const { token: signedIn, expires_in: seconds, ...rest } = data;
    const cookie = path[0] === "logout" ? sessionCookie(request, "", 0) : signedIn ? sessionCookie(request, signedIn, seconds || 0) : "";
    // The token goes into the cookie only. The page never sees it.
    return Response.json(rest, { status, headers: { ...NO_STORE, ...(cookie ? { "set-cookie": cookie } : {}) } });
  }

  const back = new Headers(NO_STORE);
  for (const name of PASS_BACK) {
    const value = answer.headers[name];
    if (typeof value === "string") back.set(name, value);
  }
  if (status === 204 || status === 304 || request.method === "HEAD") {
    answer.resume();
    return new Response(null, { status, headers: back });
  }
  return new Response(Readable.toWeb(answer) as ReadableStream, { status, headers: back });
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
