import { useState, type FormEvent } from "react";

import { api, ApiError, messageOf, type FieldError } from "../api/client";
import type { User } from "../api/types";
import { errorFor, unplaced } from "../forms/errors";
import { Field } from "../forms/Field";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import type { Gate } from "../session";

const FIELDS = ["code", "username", "display_name", "password"];

/** The first account, made with the code from the server's log. */
export function Setup({ gate }: { gate: Gate }) {
  const [form, setForm] = useState({ code: "", username: "", display_name: "", password: "" });
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    setErrors([]);
    try {
      await gate.signedIn(await api.post<{ user: User; csrf_token: string }>("/setup", form));
    } catch (error) {
      if (error instanceof ApiError && error.errors.length) {
        setErrors(error.errors);
        setProblem(unplaced(error.errors, FIELDS));
      } else setProblem(messageOf(error));
      setBusy(false);
    }
  }

  const input = (
    name: keyof typeof form,
    label: string,
    type: string,
    autoComplete: string,
    hint?: string,
  ) => (
    <Field label={label} hint={hint} error={errorFor(errors, name)}>
      {(props) => (
        <input
          {...props}
          type={type}
          autoComplete={autoComplete}
          value={form[name]}
          onChange={(event) => setForm({ ...form, [name]: event.target.value })}
        />
      )}
    </Field>
  );

  return (
    <form className="page sign-in" onSubmit={submit} noValidate>
      <Heading>Create the first account</Heading>
      {input(
        "code",
        "Setup code",
        "text",
        "off",
        "Printed in the container's log when it first started",
      )}
      {input("username", "Username", "text", "username", "Letters, digits, dots and dashes")}
      {input("display_name", "Display name", "text", "name")}
      {input("password", "Password", "password", "new-password", "15 characters or more")}
      <ErrorNote message={problem} />
      <button type="submit" className="primary" disabled={busy}>
        Create account
      </button>
    </form>
  );
}
