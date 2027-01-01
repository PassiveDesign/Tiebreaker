// The one way to the server: the CSRF header, and every failure as an ApiError.
import { link } from "../local/link";
import { guard, lost } from "../local/reach";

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

const writers = new Set<() => void>();

/** Told after every write that the server took. Returns how to stop. */
export function onWrite(handler: () => void): () => void {
  writers.add(handler);
  return () => writers.delete(handler);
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

/** The server is there, and this one request still had no answer. */
const tooSlow = () => new ApiError(0, "no_answer", "Tiebreaker did not answer in time. Try again");

export interface Options {
  json?: unknown;
  signal?: AbortSignal;
  /** Milliseconds to wait for the answer. */
  wait?: number;
  /** Do not tell of the write. */
  quiet?: boolean;
  /** False: no answer says nothing about the connection. */
  judge?: false;
}

/** A proxy's own page is not this server answering. */
const ours = (body: unknown) =>
  isObject(body) && isObject(body.detail) && typeof body.detail.code === "string";

async function exchange<T>(
  method: string,
  path: string,
  options: Options,
  signal: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  // Signing in has no session yet: any value will do there.
  if (method !== "GET") headers[HEADER] = csrf || "1";
  if (options.json !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`/api/v1${path}`, {
    method,
    headers,
    body: options.json === undefined ? undefined : JSON.stringify(options.json),
    credentials: "same-origin",
    signal,
  });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    if ([502, 503, 504].includes(response.status) && !ours(body)) throw noAnswer();
    const error = errorFrom(response.status, body, response.headers.get("Retry-After"));
    if (response.status === 401 && error.code === "not_signed_in") signedOut();
    throw error;
  }
  if (method !== "GET" && !options.quiet) for (const told of writers) told();
  if (response.status === 204) return undefined as T;
  try {
    return (await response.json()) as T;
  } catch {
    // A hotel's sign-in page answers 200 with something that is not ours.
    throw noAnswer();
  }
}

async function send<T>(method: string, path: string, options: Options = {}): Promise<T> {
  const limit = new AbortController();
  const stop = () => limit.abort();
  if (options.signal?.aborted) stop();
  else options.signal?.addEventListener("abort", stop);
  const timer = options.wait === undefined ? undefined : setTimeout(stop, options.wait);
  const unwatch = options.judge === false ? () => {} : guard(stop);
  try {
    return await exchange<T>(method, path, options, limit.signal);
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (error instanceof ApiError && error.status !== 0) throw error;
    if (options.judge === false) throw noAnswer();
    throw (await lost()) ? noAnswer() : tooSlow();
  } finally {
    unwatch();
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", stop);
  }
}

/** The copy on this phone, as far as reading goes. */
export interface Local {
  /** Whether this path can be answered from a copy. */
  handles(path: string): boolean;
  /** Whether there is a complete copy. */
  ready(): Promise<boolean>;
  /** The answer, or undefined when only the server can give one. */
  read(path: string): Promise<unknown>;
  /** Whether something waiting to upload changes this answer. */
  waits(path: string): Promise<boolean>;
}

let local: Local | null = null;

export function setLocal(copy: Local | null): void {
  local = copy;
}

/** How long to wait for a page the phone could answer itself. */
const PATIENCE = 5000;

const NO_COPY = "This phone has no copy yet. Connect once and wait for Up to date";

/**
 * The server's answer; the phone's when the server is out of reach or the session has ended.
 * The phone goes first only where something waiting to upload changes the answer.
 */
async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  const copy = local;
  if (!copy) return send<T>("GET", path, { signal });
  if (link.get().state === "online") {
    if ((await copy.waits(path)) && (await copy.ready())) {
      try {
        const found = await copy.read(path);
        if (found !== undefined) return found as T;
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
    }
    try {
      const wait = copy.handles(path) ? PATIENCE : undefined;
      return await send<T>("GET", path, { signal, wait });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 0) {
        // The phone answers this one, whether or not the server has gone.
        if (!copy.handles(path) || !(await copy.ready())) {
          if (link.get().state === "offline" && !(await copy.ready())) {
            throw new ApiError(0, "offline", NO_COPY);
          }
          throw error;
        }
      } else if (!(error.status === 401 && link.get().state !== "online")) {
        throw error;
      }
    }
  }
  const found = await copy.read(path);
  if (found === undefined) {
    const none = link.get().state === "offline" && !(await copy.ready());
    throw new ApiError(0, "offline", none ? NO_COPY : "Needs a connection");
  }
  return found as T;
}

export const api = {
  /** Always the server. */
  fetch: <T>(path: string, options: Options = {}) => send<T>("GET", path, options),
  get: <T>(path: string, signal?: AbortSignal) => read<T>(path, signal),
  post: <T>(path: string, json: unknown = {}, options: Options = {}) =>
    send<T>("POST", path, { ...options, json }),
  put: <T>(path: string, json: unknown) => send<T>("PUT", path, { json }),
  patch: <T>(path: string, json: unknown) => send<T>("PATCH", path, { json }),
  remove: (path: string) => send<void>("DELETE", path),
};

/** A sentence for anything that was thrown. */
export function messageOf(error: unknown): string {
  return error instanceof ApiError ? error.message : "Something went wrong. Try again.";
}
