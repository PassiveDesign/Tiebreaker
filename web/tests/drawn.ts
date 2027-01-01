// Draw a component into a page and wait for what it loads.
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export function drawing() {
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  return {
    box,
    async draw(element: ReactElement) {
      await act(async () => root.render(element));
    },
    done() {
      act(() => root.unmount());
      box.remove();
    },
  };
}
