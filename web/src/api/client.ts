// The one way to the server: the CSRF header, and every failure as an ApiError.

export interface FieldError {
  field: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly errors: FieldError[] = [],
    /** What else the server said, such as both sides of a stale change. */
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const HEADER = "X-Tiebreaker-CSRF";

let csrf = "";
let signedOut = () => {};

export function setCsrf(token: string): void {
  csrf = token;
}

export function onSignedOut(handler: () => void): void {
  signedOut = handler;
}

const writers: (() => void)[] = [];

/** Told after every write that the server took. */
export function onWrite(handler: () => void): void {
  writers.push(handler);
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function errorFrom(status: number, body: unknown, retryAfter: string | null): ApiError {
  const detail = isObject(body) ? body.detail : undefined;
  if (status === 429) {
    const seconds = Number(retryAfter) || 0;
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    const wait = minutes === 1 ? "a minute" : `${minutes} minutes`;
    return new ApiError(status, "too_many_attempts", `Too many attempts. Wait ${wait}.`);
  }
  if (Array.isArray(detail)) {
    // The framework's own shape: a list of problems with where each one is.
    const errors = detail.filter(isObject).map((item) => ({
      field: Array.isArray(item.loc) ? item.loc.slice(1).join(".") : "",
      message: String(item.msg ?? "Not valid"),
    }));
    return new ApiError(status, "invalid", "Some of that is not valid", errors);
  }
  if (isObject(detail) && typeof detail.code === "string") {
    const { code, message, ...extra } = detail;
    return new ApiError(status, code as string, String(message ?? "That did not work"), [], extra);
  }
  if (status === 413) return new ApiError(status, "too_large", "That is too big to send");
  return new ApiError(status, "server_error", `The server could not do that (${status})`);
}

const noAnswer = () =>
  new ApiError(0, "offline", "Could not reach Tiebreaker. Check your connection.");

async function send<T>(
  method: string,
  path: string,
  json?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  // Signing in has no session yet: any value will do there.
  if (method !== "GET") headers[HEADER] = csrf || "1";
  if (json !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers,
      body: json === undefined ? undefined : JSON.stringify(json),
      credentials: "same-origin",
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw noAnswer();
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    const error = errorFrom(response.status, body, response.headers.get("Retry-After"));
    if (response.status === 401 && error.code === "not_signed_in") signedOut();
    throw error;
  }
  if (method !== "GET") for (const told of writers) told();
  if (response.status === 204) return undefined as T;
  try {
    return (await response.json()) as T;
  } catch {
    // A hotel's sign-in page answers 200 with something that is not ours.
    throw noAnswer();
  }
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => send<T>("GET", path, undefined, signal),
  post: <T>(path: string, json: unknown = {}) => send<T>("POST", path, json),
  put: <T>(path: string, json: unknown) => send<T>("PUT", path, json),
  patch: <T>(path: string, json: unknown) => send<T>("PATCH", path, json),
  remove: (path: string) => send<void>("DELETE", path),
};

/** A sentence for anything that was thrown. */
export function messageOf(error: unknown): string {
  return error instanceof ApiError ? error.message : "Something went wrong. Try again.";
}
