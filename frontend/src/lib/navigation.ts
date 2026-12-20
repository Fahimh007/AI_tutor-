/**
 * Extracts a safe internal redirect path from a router location state (`{ from: Location }`).
 * Only same-origin absolute paths are accepted; protocol-relative and auth routes are rejected.
 */
export function redirectFromState(state: unknown): string | null {
  if (!state || typeof state !== "object") return null;
  const from = (state as { from?: unknown }).from;
  if (!from || typeof from !== "object") return null;
  const pathname = (from as { pathname?: unknown }).pathname;
  const search = (from as { search?: unknown }).search;
  if (typeof pathname !== "string" || !pathname.startsWith("/") || pathname.startsWith("//")) return null;
  if (pathname === "/login" || pathname === "/register") return null;
  if (pathname.includes("\\")) return null;
  return `${pathname}${typeof search === "string" && search.startsWith("?") ? search : ""}`;
}
