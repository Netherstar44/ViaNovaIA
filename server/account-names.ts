import { randomBytes } from "node:crypto";

const REGISTRATION_USERNAME = /^[a-zA-Z0-9_.-]{3,40}$/;

/** Only used for new registrations. Old usernames and email login stay valid. */
export function registrationUsername(raw: string): string | null {
  const username = raw.trim();
  return REGISTRATION_USERNAME.test(username) ? username : null;
}

export function publicDisplayName(raw: unknown, neutralFallback: string): string {
  const name = typeof raw === "string" ? raw.replace(/[\r\n\u0000]/g, " ").trim() : "";
  return name && !name.includes("@") ? name.slice(0, 120) : neutralFallback;
}

/** Do not derive the username from the provider's e-mail or display name. */
export async function availableGoogleUsername(
  isTaken: (username: string) => Promise<unknown>,
): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = `user_${randomBytes(12).toString("hex")}`;
    if (!(await isTaken(candidate))) return candidate;
  }
  return null;
}
