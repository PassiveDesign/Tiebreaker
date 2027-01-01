// Changing or deleting what exists needs the server. The controls stay where they are.
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { useLink } from "../local/link";
import { Link } from "../router";

export const NEEDS = "Needs a connection";

export function useOnline(): boolean {
  return useLink().state === "online";
}

export function ServerButton({ disabled, title, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const online = useOnline();
  return (
    <button
      type="button"
      {...rest}
      disabled={!online || disabled}
      title={online ? title : NEEDS}
    />
  );
}

/** A link to what only the server can do: without it, a button that cannot be pressed. */
export function ServerLink({
  to,
  download,
  children,
}: {
  to: string;
  download?: boolean;
  children: ReactNode;
}) {
  if (!useOnline()) {
    return (
      <button type="button" disabled title={NEEDS}>
        {children}
      </button>
    );
  }
  return download ? (
    <a href={to} download>
      {children}
    </a>
  ) : (
    <Link to={to}>{children}</Link>
  );
}

/** One line for a group of such controls. */
export function NeedsConnection() {
  return useOnline() ? null : <p className="muted">{NEEDS}</p>;
}
