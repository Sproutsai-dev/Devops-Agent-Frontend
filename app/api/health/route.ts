/** Container health check. It does not read secrets or start a run. */
export function GET() {
  return Response.json({ ok: true });
}
