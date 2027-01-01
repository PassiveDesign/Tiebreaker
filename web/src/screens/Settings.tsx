import { useEffect, useState, type FormEvent } from "react";

import { api, ApiError, messageOf, type FieldError } from "../api/client";
import { errorFor, unplaced } from "../forms/errors";
import { Field } from "../forms/Field";
import { count } from "../lib/words";
import { run, useSync } from "../local/sync";
import { Backups } from "../parts/Backups";
import { Confirm } from "../parts/Confirm";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { NeedsConnection, ServerButton, ServerLink, useOnline } from "../parts/ServerButton";
import { when } from "../parts/SyncBanner";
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
        <ServerButton type="submit">Add person</ServerButton>
      </div>
    </form>
  );
}

/** What this phone holds, and what it still has to send. */
function ThisPhone() {
  const { syncedAt, waiting, refused, busy } = useSync();
  const [kept, setKept] = useState<boolean>();
  useEffect(() => {
    void navigator.storage?.persisted?.().then(setKept, () => {});
  }, [syncedAt]);

  return (
    <section className="block">
      <h2>This phone</h2>
      <dl className="facts-list">
        <dt>Copied</dt>
        <dd>{syncedAt ? when(syncedAt) : "Not yet"}</dd>
        <dt>Waiting to upload</dt>
        <dd>
          <Link to="/waiting">
            {waiting} waiting, {refused} not accepted
          </Link>
        </dd>
        <dt>Kept by the browser</dt>
        <dd>
          {kept ? "It promised to keep it" : "Not promised: the browser may clear it if space runs out"}
        </dd>
      </dl>
      <div>
        <button type="button" disabled={busy} onClick={() => void run()}>
          Sync now
        </button>
      </div>
    </section>
  );
}

export function Settings() {
  const { user, users, version, signOut } = useSession();
  const [theme, setTheme] = useState<Choice>(getChoice);
  const [problem, setProblem] = useState("");
  const online = useOnline();
  const status = useSync();
  const left = status.waiting + status.refused;
  const [asking, setAsking] = useState(false);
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
          <ServerLink to="/import">Import from BG Stats</ServerLink>
          <Link to="/records">Games, players and places</Link>
        </p>
      </section>
      <ThisPhone />
      {online ? <Backups /> : null}
      <section className="block">
        <h2>Export</h2>
        <p className="actions">
          <ServerLink to="/api/v1/export/everything.json" download>
            Everything, as JSON
          </ServerLink>
          <ServerLink to="/api/v1/export/plays.csv" download>
            Plays, as CSV
          </ServerLink>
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
      <NeedsConnection />
      <div>
        <ServerButton onClick={() => (left ? setAsking(true) : void leave())}>Sign out</ServerButton>
      </div>
      {asking ? (
        <Confirm
          title="Sign out?"
          message={`${count(left, "thing")} recorded here is not uploaded yet. It stays on this phone, and uploads when you sign in here again.`}
          action="Sign out"
          onConfirm={async () => {
            await signOut();
          }}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </div>
  );
}
