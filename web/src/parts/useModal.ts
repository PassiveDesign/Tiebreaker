// A dialog that is open while it is on the page, and gives the focus back when it goes.
import { useLayoutEffect, useRef } from "react";

// A button that waits for the server is disabled, and the browser takes the focus from it
// before the dialog it leads to is there. So the last control that had it is remembered.
let last: Element | null = null;
if (typeof document !== "undefined") {
  document.addEventListener("focusin", (event) => (last = event.target as Element));
}

// Where the focus goes instead, when what opened the dialog is about to be removed.
let instead: HTMLElement | null = null;

export function giveBackTo(target: HTMLElement | null): void {
  if (document.querySelector("dialog[open]")) instead = target;
}

export function useModal() {
  const ref = useRef<HTMLDialogElement>(null);
  // Closed while still on the page, so that the browser can return the focus itself.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    const opener = document.activeElement === document.body ? last : document.activeElement;
    instead = null;
    dialog.showModal();
    return () => {
      dialog.close();
      const target = instead;
      instead = null;
      if (target?.isConnected) target.focus({ preventScroll: true });
      else if (document.activeElement === document.body && opener instanceof HTMLElement) {
        if (opener.isConnected) opener.focus({ preventScroll: true });
      }
    };
  }, []);
  return ref;
}
