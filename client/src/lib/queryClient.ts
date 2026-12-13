import { QueryClient, QueryFunction } from "@tanstack/react-query";
import { Capacitor } from '@capacitor/core';
import { authHeaders } from './secureStorage';

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

// Web deployments (including Cloudflare Workers) are always same-origin. Only
// native/Capacitor builds need an absolute backend URL, and that URL can be
// supplied at build time with VITE_NATIVE_API_BASE.
const FALLBACK_NATIVE_API_BASE = "https://vianova.pages.dev";
const configuredNativeApiBase = String(import.meta.env.VITE_NATIVE_API_BASE || "")
  .trim()
  .replace(/\/+$/, "");

export const getBaseUrl = () => {
  // An embedded browser is still the website: its cookies belong to its origin.
  // Only the Capacitor bridge identifies an actual installed native app.
  const isApp = typeof window !== 'undefined' && Capacitor.isNativePlatform();
  if (isApp) {
    return configuredNativeApiBase || FALLBACK_NATIVE_API_BASE;
  }
  return "";
};

export const apiBase = getBaseUrl();

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
  signal?: AbortSignal,
): Promise<Response> {
  const finalUrl = url.startsWith("http") ? url : `${getBaseUrl()}${url}`;
  const res = await fetch(finalUrl, {
    method,
    signal,
    headers: await authHeaders(data !== undefined ? { "Content-Type": "application/json" } : {}),
    body: data !== undefined ? JSON.stringify(data) : undefined,
    credentials: "include",
  });

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey, signal }) => {
    const url = queryKey.join("/") as string;
    const finalUrl = url.startsWith("http") ? url : `${getBaseUrl()}${url}`;
    const res = await fetch(finalUrl, {
      signal,
      credentials: "include",
      headers: await authHeaders(),
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: true,
      // Los datos de servidor no son infinitamente frescos: 30s evita mostrar
      // reservas, stock o notificaciones obsoletos tras volver a la pestaña.
      staleTime: 30_000,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
