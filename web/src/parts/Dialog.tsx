import { useId, type ReactNode } from "react";

import { useModal } from "./useModal";

/** A modal dialog, open for as long as it is on the page. Escape calls `onClose`. */
export function Dialog({
  title,
  onClose,
  className,
  children,
}: {
  title: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const ref = useModal();
  const heading = useId();
  return (
    <dialog
      ref={ref}
      className={className}
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="dialog-head">
        <h2 id={heading}>{title}</h2>
      </div>
      {children}
    </dialog>
  );
}
