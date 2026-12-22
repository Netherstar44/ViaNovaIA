import { useEffect, useState } from "react";
import { isPublicHandle, publicProfilePath } from "../../../shared/public-handles.js";

export type SharedProfile = { handle: string; displayName: string };

export function profileTarget(segment: string, viewer?: string) {
  let value: string;
  try {
    value = decodeURIComponent(segment);
  } catch {
    return { kind: "missing" } as const;
  }
  if (!value || /[\/\\\u0000-\u001f]/.test(value)) return { kind: "missing" } as const;
  if (value.startsWith("@")) {
    const handle = value.slice(1);
    return isPublicHandle(handle) ? { kind: "alias", handle } as const : { kind: "missing" } as const;
  }
  // No enviar el login al directorio para resolver enlaces históricos.
  return value === viewer ? { kind: "own" } as const : { kind: "legacy", username: value } as const;
}

async function readDirectory(path: string, signal: AbortSignal) {
  // El wrapper de main.tsx añade el origen y las credenciales del cliente nativo.
  const response = await fetch(`/api/public/${path}`, {
    signal, credentials: "include", cache: "no-store", referrerPolicy: "no-referrer", redirect: "error",
  });
  return response.ok ? response.json() : null;
}

export async function readOwnPath(signal: AbortSignal): Promise<string | null> {
  const entry = await readDirectory("me/handle", signal);
  return publicProfilePath(entry?.handle);
}

export async function readSharedProfile(handle: string, signal: AbortSignal): Promise<SharedProfile | null> {
  if (!isPublicHandle(handle)) return null;
  const { profile } = await readDirectory(`profiles/${handle}`, signal) ?? {};
  if (profile?.handle !== handle || typeof profile.displayName !== "string") return null;
  const displayName = profile.displayName.trim();
  if (!displayName || displayName.length > 120 || displayName.normalize("NFKC").includes("@")) return null;
  return { handle, displayName };
}

// RoleGate y ProfileRoute vuelven a montar la vista al cambiar la cuenta.
export function useOwnProfilePath() {
  const [path, setPath] = useState<string | null>();
  useEffect(() => {
    const controller = new AbortController();
    readOwnPath(controller.signal).catch(() => null).then(value => {
      if (!controller.signal.aborted) setPath(value);
    });
    return () => controller.abort();
  }, []);
  return path;
}
