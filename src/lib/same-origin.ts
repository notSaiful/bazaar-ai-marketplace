/** Browser-initiated state changes must come from this site. A request carrying an Origin that is not our own host is refused (CSRF); requests without one (curl, tests) pass and still need their own credentials. */
export function sameOrigin(req: Request): boolean {
  const o = req.headers.get("origin");
  if (!o) return true;
  try { return new URL(o).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host")); } catch { return false; }
}
