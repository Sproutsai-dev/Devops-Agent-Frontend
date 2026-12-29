/** The call path to the backend: the JWT goes along, nothing else does, and the page never sees the token. Run: npm test */
import assert from "node:assert/strict";
import http from "node:http";

const JWT = "aaa.bbb.ccc";
let seen;
const backend = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  seen = { method: req.method, url: req.url, headers: req.headers, body };
  if (req.url === "/api/v1/login") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ operator: { name: "A" }, token: JWT, expires_in: 60 }));
  if (req.url === "/api/v1/oauth/github/start") return res.writeHead(302, { location: "https://github.com/login" }).end();
  if (req.url === "/api/v1/reports/a.pdf") return res.writeHead(200, { "content-type": "application/pdf", "content-disposition": "attachment" }).end("%PDF");
  if (req.url === "/api/v1/me") return res.writeHead(401, { "content-type": "application/json" }).end('{"detail":"Sign in required."}');
  res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
});
await new Promise((done) => backend.listen(0, "127.0.0.1", done));
process.env.OPS_AGENT_API_URL = `http://127.0.0.1:${backend.address().port}`;
const route = await import("../app/api/v1/[...path]/route.ts");
const call = (method, path, { headers = {}, body } = {}) => {
  seen = undefined;
  return route[method](new Request(`http://console.test/api/v1/${path}`, { method, headers, body }));
};
let n = 0;
const check = async (name, fn) => { await fn(); n += 1; console.log(`ok   ${name}`); };

await check("the cookie's JWT becomes the bearer token, and a browser cannot claim to be an internal caller", async () => {
  const res = await call("POST", "chats?x=1", { headers: { cookie: `a=b; ops-session=${JWT}`, "x-ops-token": "t", "x-ops-role": "admin", "content-type": "application/json", authorization: "Bearer other" }, body: '{"content":"hi"}' });
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(seen.url, "/api/v1/chats?x=1");
  assert.equal(seen.body, '{"content":"hi"}');
  assert.equal(seen.headers.authorization, `Bearer ${JWT}`);
  assert.deepEqual(Object.keys(seen.headers).filter((name) => name.startsWith("x-ops") || name === "cookie"), []);
});
await check("sign-in puts the token in an HttpOnly cookie and not in the answer; sign-out clears it", async () => {
  const res = await call("POST", "login", { headers: { origin: "https://devops.example" }, body: "{}" });
  assert.deepEqual(await res.json(), { operator: { name: "A" } });
  assert.equal(res.headers.get("set-cookie"), `ops-session=${JWT}; Path=/; HttpOnly; SameSite=Lax; Max-Age=60; Secure`);
  assert.match((await call("POST", "logout")).headers.get("set-cookie"), /^ops-session=; .*Max-Age=0$/);
});
await check("a caller with its own token keeps it, and a refusal of the backend stays a refusal", async () => {
  await call("POST", "edge/poll", { headers: { authorization: "Bearer agent" }, body: "{}" });
  assert.equal(seen.headers.authorization, "Bearer agent");
  const res = await call("GET", "me");
  assert.equal(res.status, 401);
  assert.equal(seen.headers.authorization, undefined);
});
await check("an encoded id arrives as it was sent", async () => {
  await call("GET", "runs/a%3Ab%20c");
  assert.equal(seen.url, "/api/v1/runs/a%3Ab%20c");
});
await check("redirects and files come through", async () => {
  const res = await call("GET", "oauth/github/start");
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "https://github.com/login");
  const pdf = await call("GET", "reports/a.pdf");
  assert.equal(pdf.headers.get("content-disposition"), "attachment");
  assert.equal(await pdf.text(), "%PDF");
});
await check("internal routes, odd paths and cross-site writes never reach the backend", async () => {
  for (const path of ["internal/data", "store/chats", "%69nternal/data", "chats/%2Fa", "chats/a%5Cb"]) assert.ok((await call("GET", path)).status >= 400);
  assert.equal((await call("POST", "chats", { headers: { "sec-fetch-site": "cross-site" }, body: "{}" })).status, 403);
  assert.equal(seen, undefined);
});
await check("a stopped backend is a 503", async () => {
  backend.closeAllConnections();
  await new Promise((done) => backend.close(done));
  assert.equal((await call("GET", "chats")).status, 503);
});
console.log(`${n} passed`);
