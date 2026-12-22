import { isPublicHandle } from "../shared/public-handles.js";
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

// Solo para presentación. No utilizar este dato para resolver propietarios.
export function catalogLogin(value: unknown): string {
  return typeof value === "string" && REGISTRATION_USERNAME.test(value) ? value : "";
}

export function publicProvider(login: string, name: unknown, handle: unknown, enabled: boolean) {
  const fallback = "Proveedor de ViaNova";
  const display = publicDisplayName(name, fallback);
  const clean = display.normalize("NFKC").toLowerCase();
  const privateName = clean.includes("@") || (enabled && login && clean.includes(login.normalize("NFKC").toLowerCase()));
  return {
    legacy: enabled ? "" : catalogLogin(login),
    handle: enabled && isPublicHandle(handle) ? handle : null,
    name: privateName ? fallback : display,
  };
}
