import { useId, type ReactNode } from "react";

/** A label, a control, a hint and an error. */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: (props: {
    id: string;
    "aria-describedby": string | undefined;
    "aria-invalid": boolean | undefined;
  }) => ReactNode;
}) {
  const id = useId();
  const note = error || hint ? `${id}-note` : undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": note, "aria-invalid": error ? true : undefined })}
      {error ? (
        <small id={note} className="field-error">
          {error}
        </small>
      ) : hint ? (
        <small id={note}>{hint}</small>
      ) : null}
    </div>
  );
}
