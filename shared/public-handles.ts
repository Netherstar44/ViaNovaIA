/** Opaque server-issued aliases only. Never build a profile URL from a login. */
export function isPublicHandle(value: unknown): value is string {
  return typeof value === "string" && /^vn_[0-9a-f]{32}$/.test(value);
}

export function publicProfilePath(handle: unknown): string | null {
  return isPublicHandle(handle) ? `/u/@${handle}` : null;
}
