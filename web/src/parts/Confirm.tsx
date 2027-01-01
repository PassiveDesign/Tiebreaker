import { useState } from "react";

import { messageOf } from "../api/client";
import { Dialog } from "./Dialog";
import { ErrorNote } from "./ErrorNote";

/** Ask before doing something, naming what goes with it. */
export function Confirm({
  title,
  message,
  action,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  action: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{message}</p>
      <ErrorNote message={error} />
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="danger"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            onConfirm().then(onClose, (failure: unknown) => {
              setError(messageOf(failure));
              setBusy(false);
            });
          }}
        >
          {action}
        </button>
      </div>
    </Dialog>
  );
}
