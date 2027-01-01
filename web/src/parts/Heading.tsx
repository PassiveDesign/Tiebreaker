// The one heading of a page: it names the browser's tab, and takes the focus after a move.
import { useEffect, useLayoutEffect, useRef } from "react";

import { passFocus, takeFocus } from "../router";
import { useToastPlace } from "./Toast";

export function Heading({ children }: { children: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const message = useToastPlace();
  useEffect(() => {
    document.title = `${children} · Tiebreaker`;
  }, [children]);
  useLayoutEffect(() => {
    const own = heading.current;
    if (takeFocus()) own?.focus({ preventScroll: true });
    // Replaced while it has the focus, as "Loading…" is: the next heading takes it.
    return () => {
      if (document.activeElement === own) passFocus();
    };
  }, []);
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        {children}
      </h1>
      {/* Right after the heading, so that Tab from there reaches Undo first. */}
      <div className="toast-place" ref={message} />
    </>
  );
}
