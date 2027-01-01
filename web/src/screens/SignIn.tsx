import { useState, type FormEvent } from "react";

import { api, messageOf } from "../api/client";
import type { User } from "../api/types";
import { Field } from "../forms/Field";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import type { Gate } from "../session";

export function SignIn({ gate }: { gate: Gate }) {
  const [username, setUsername] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      const body = { username, password: passphrase };
      await gate.signedIn(await api.post<{ user: User; csrf_token: string }>("/session", body));
    } catch (error) {
      // Too many attempts says how long to wait.
      setProblem(messageOf(error));
      setBusy(false);
    }
  }

  return (
    <form className="page sign-in" onSubmit={submit} noValidate>
      <Heading>Sign in</Heading>
      <Field label="Username">
        {(props) => (
          <input
            {...props}
            autoComplete="username"
            autoCapitalize="none"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        )}
      </Field>
      <Field label="Password">
        {(props) => (
          <input
            {...props}
            type="password"
            autoComplete="current-password"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
          />
        )}
      </Field>
      {gate.waiting ? <p>{gate.waiting} waiting to upload goes first.</p> : null}
      <ErrorNote message={problem} />
      <button type="submit" className="primary" disabled={busy}>
        Sign in
      </button>
      {gate.keepBrowsing ? (
        <button type="button" onClick={gate.keepBrowsing}>
          Not now
        </button>
      ) : null}
    </form>
  );
}
