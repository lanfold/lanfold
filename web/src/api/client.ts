import type { ApiError } from "./types.ts";

export class ApiFailure extends Error {
  readonly status: number;
  readonly body: ApiError | null;
  constructor(status: number, body: ApiError | null) {
    super(body?.code ?? `http_${status}`);
    this.status = status;
    this.body = body;
  }
}

function isApiError(v: unknown): v is ApiError {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as ApiError).code === "string" &&
    typeof (v as ApiError).message_key === "string"
  );
}

// The CSRF token comes with the session (login or session restore) and is kept in memory only.
let csrfToken: string | null = null;
export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

// Called when any request other than the session endpoints comes back 401 (expired/logged out).
let onUnauthenticated: (() => void) | null = null;
export function setUnauthenticatedHandler(fn: (() => void) | null): void {
  onUnauthenticated = fn;
}

type Path = `/${string}`;

async function request<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: Path, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (method !== "GET") {
    if (body !== undefined) headers["content-type"] = "application/json";
    // Login is the only state-changing call made before a token exists.
    if (csrfToken) headers["x-csrf-token"] = csrfToken;
  }
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers,
    credentials: "same-origin",
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    let parsed: unknown = null;
    try {
      parsed = await res.json();
    } catch {
      // non-JSON error page (proxy, crash): fall through with null
    }
    if (res.status === 401 && !path.startsWith("/session")) onUnauthenticated?.();
    throw new ApiFailure(res.status, isApiError(parsed) ? parsed : null);
  }
  return (await res.json()) as T;
}

/** Paths are fixed template strings, never user input. */
export const getJson = <T>(path: Path, signal?: AbortSignal) => request<T>("GET", path, undefined, signal);
export const postJson = <T>(path: Path, body?: unknown) => request<T>("POST", path, body ?? {});
export const putJson = <T>(path: Path, body?: unknown) => request<T>("PUT", path, body ?? {});
export const deleteJson = <T>(path: Path) => request<T>("DELETE", path);
