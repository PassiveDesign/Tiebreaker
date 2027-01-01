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


/** Type into a field the way React notices it. */
export async function typeInto(
  field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): Promise<void> {
  const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!;
  await act(async () => {
    own.set!.call(field, value);
    field.dispatchEvent(
      new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }),
    );
  });
}
