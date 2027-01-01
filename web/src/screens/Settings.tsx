import { useState, type FormEvent } from "react";

import { api, ApiError, messageOf, type FieldError } from "../api/client";
import { errorFor, unplaced } from "../forms/errors";
import { Field } from "../forms/Field";
import { Backups } from "../parts/Backups";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { Link } from "../router";
import { useSession } from "../session";
import { getChoice, setChoice, type Choice } from "../theme";

const FIELDS = ["username", "display_name", "password"];
const NOBODY = { username: "", display_name: "", password: "" };

function AddPerson() {
  const { refresh } = useSession();
  const [added, setAdded] = useState("");
  const [form, setForm] = useState(NOBODY);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [problem, setProblem] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setErrors([]);
    setProblem("");
    setAdded("");
    try {
      await api.post("/users", form);
      setForm(NOBODY);
      setAdded(`${form.display_name} can now sign in`);
      await refresh();
    } catch (error) {
      if (error instanceof ApiError && error.errors.length) {
        setErrors(error.errors);
        setProblem(unplaced(error.errors, FIELDS));
      } else setProblem(messageOf(error));
    }
  }

  const input = (name: keyof typeof form, label: string, type: string, hint?: string) => (
    <Field label={label} hint={hint} error={errorFor(errors, name)}>
      {(props) => (
        <input
          {...props}
          type={type}
          autoComplete={type === "password" ? "new-password" : "off"}
          value={form[name]}
          onChange={(event) => setForm({ ...form, [name]: event.target.value })}
        />
      )}
    </Field>
  );

  return (
    <form className="block" onSubmit={submit} noValidate>
      <h3>Add a person</h3>
      <div className="pair">
        {input("username", "Their username", "text")}
        {input("display_name", "Their display name", "text")}
        {input("password", "Their password", "password", "15 characters or more")}
      </div>
      <ErrorNote message={problem} />
      <p role="status">{added}</p>
      <div>
        <button type="submit">Add person</button>
      </div>
    </form>
  );
}

export function Settings() {
  const { user, users, version, signOut } = useSession();
  const [theme, setTheme] = useState<Choice>(getChoice);
  const [problem, setProblem] = useState("");
  const leave = () => signOut().catch((error: unknown) => setProblem(messageOf(error)));

  return (
    <div className="page">
      <Heading>Settings</Heading>
      <Field label="Theme">
        {(props) => (
          <select
            {...props}
            value={theme}
            onChange={(event) => {
              const choice = event.target.value as Choice;
              setTheme(choice);
              setChoice(choice);
            }}
          >
            <option value="system">Follow the device</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        )}
      </Field>
      <section className="block">
        <h2>People</h2>
        <ul className="list">
          {users.map((person) => (
            <li key={person.id} className="check-row">
              <b>{person.display_name}</b>
              <span className="muted">
                {person.username}
                {person.id === user.id ? " (you)" : ""}
              </span>
            </li>
          ))}
        </ul>
        {user.is_admin ? <AddPerson /> : null}
      </section>
      <section className="block">
        <h2>Your plays</h2>
        <p className="actions">
          <Link to="/import">Import from BG Stats</Link>
          <Link to="/records">Games, players and places</Link>
        </p>
      </section>
      <Backups />
      <section className="block">
        <h2>Export</h2>
        <p className="actions">
          <a href="/api/v1/export/everything.json" download>
            Everything, as JSON
          </a>
          <a href="/api/v1/export/plays.csv" download>
            Plays, as CSV
          </a>
        </p>
      </section>
      <section className="block">
        <h2>About</h2>
        <dl className="facts-list">
          <dt>Version</dt>
          <dd>{version}</dd>
        </dl>
        <p>
          <a href="/third-party.txt" target="_blank" rel="noopener noreferrer">
            Licences
          </a>
        </p>
      </section>
      <ErrorNote message={problem} />
      <div>
        <button type="button" onClick={() => void leave()}>
          Sign out
        </button>
      </div>
    </div>
  );
}
