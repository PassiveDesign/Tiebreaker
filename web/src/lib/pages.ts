// A long list fetched a page at a time, and only the pages being looked at.
import { onWrite } from "../api/client";
import { link } from "../local/link";

export interface PageReply<Item> {
  items: Item[];
  total: number;
}

export type Fetch<Item> = (
  offset: number,
  limit: number,
  signal: AbortSignal,
) => Promise<PageReply<Item>>;

export const PAGE_SIZE = 100;
const AT_ONCE = 2;
const KEPT = 20;

export class Pages<Item> {
  total: number | null = null;
  error: unknown = null;
  version = 0; // changes whenever there is something new to draw
  private loaded = new Map<number, Item[]>(); // oldest first
  private active = new Map<number, AbortController>();
  private wanted: number[] = [];
  private listeners = new Set<() => void>();

  constructor(private readonly fetch: Fetch<Item>) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.cancel();
    };
  };

  get(index: number): Item | undefined {
    return this.loaded.get(Math.floor(index / PAGE_SIZE))?.[index % PAGE_SIZE];
  }

  get held(): number {
    return this.loaded.size;
  }

  /** Say which rows are in view. */
  want(first: number, last: number): void {
    const end = this.total === null ? last : Math.min(last, this.total - 1);
    const wanted: number[] = [];
    for (let page = Math.floor(first / PAGE_SIZE); page <= Math.floor(end / PAGE_SIZE); page++) {
      wanted.push(page);
    }
    this.wanted = wanted;
    for (const [page, abort] of this.active) {
      if (!wanted.includes(page)) {
        abort.abort();
        this.active.delete(page);
      }
    }
    for (const page of wanted) {
      const items = this.loaded.get(page);
      if (items) {
        this.loaded.delete(page);
        this.loaded.set(page, items);
      }
    }
    this.pump();
  }

  retry(): void {
    this.error = null;
    this.changed();
    this.pump();
  }

  /** Forget everything, for after a write. */
  reset(): void {
    this.cancel();
    this.loaded.clear();
    this.total = null;
    this.error = null;
    this.changed();
  }

  private cancel(): void {
    for (const abort of this.active.values()) abort.abort();
    this.active.clear();
  }

  private pump(): void {
    if (this.error) return;
    for (const page of this.wanted) {
      if (this.active.size >= AT_ONCE) return;
      if (this.loaded.has(page) || this.active.has(page)) continue;
      const abort = new AbortController();
      this.active.set(page, abort);
      this.fetch(page * PAGE_SIZE, PAGE_SIZE, abort.signal).then(
        (reply) => {
          // A reply nobody is waiting for any more is dropped.
          if (abort.signal.aborted) return;
          this.active.delete(page);
          this.total = reply.total;
          this.loaded.set(page, reply.items);
          this.trim();
          this.changed();
          this.pump();
        },
        (error: unknown) => {
          if (abort.signal.aborted) return;
          this.active.delete(page);
          this.error = error;
          this.changed();
        },
      );
    }
  }

  private trim(): void {
    for (const page of this.loaded.keys()) {
      if (this.loaded.size <= KEPT) return;
      if (!this.wanted.includes(page)) this.loaded.delete(page);
    }
  }

  private changed(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }
}

let kept: { key: string; pages: Pages<unknown> } | null = null;

/** Drop what was fetched: it may no longer be so. */
export function forgetPages(): void {
  kept?.pages.reset();
  kept = null;
}

onWrite(forgetPages);

// The connection or what the phone holds changed.
let seen = link.get().version;
link.subscribe(() => {
  if (link.get().version === seen) return;
  seen = link.get().version;
  forgetPages();
});

/** The pages for one query. With `reuse`, those already fetched for it, for going back. */
export function pagesFor<Item>(key: string, fetch: Fetch<Item>, reuse: boolean): Pages<Item> {
  if (reuse && kept?.key === key) return kept.pages as Pages<Item>;
  const pages = new Pages(fetch);
  kept = { key, pages: pages as Pages<unknown> };
  return pages;
}
