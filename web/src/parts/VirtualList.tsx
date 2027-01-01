import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import type { Pages } from "../lib/pages";

export const ROW_HEIGHT = 72;

/** A list in the scrolling view that holds only the rows near what is on screen. */
export function VirtualList<Item>({
  pages,
  label,
  children,
}: {
  pages: Pages<Item>;
  label: string;
  children: (item: Item) => ReactNode;
}) {
  useSyncExternalStore(pages.subscribe, () => pages.version);
  const list = useRef<HTMLUListElement>(null);
  const [margin, setMargin] = useState(0);
  const count = pages.total ?? 0;
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => document.querySelector("main"),
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    scrollMargin: margin,
    useFlushSync: false,
  });
  // How far down the view the list starts, under the search and filters.
  useLayoutEffect(() => setMargin(list.current?.offsetTop ?? 0));
  const rows = virtualizer.getVirtualItems();
  useEffect(() => pages.want(rows[0]?.index ?? 0, rows.at(-1)?.index ?? 0));

  return (
    <ul
      ref={list}
      className="list virtual"
      aria-label={label}
      style={{ height: virtualizer.getTotalSize() }}
    >
      {rows.map((row) => {
        const item = pages.get(row.index);
        return (
          <li
            key={row.index}
            aria-posinset={row.index + 1}
            aria-setsize={count}
            style={{ transform: `translateY(${row.start - margin}px)` }}
          >
            {item === undefined ? (
              <span className="row-link placeholder">
                <span className="row-text">
                  <span className="bar" />
                  <span className="bar" />
                </span>
              </span>
            ) : (
              children(item)
            )}
          </li>
        );
      })}
    </ul>
  );
}
