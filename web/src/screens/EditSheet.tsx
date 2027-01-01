// Build a score sheet, or change one. Plays already scored keep the version they used.
import { useRef, useState, type FormEvent } from "react";

import { api, ApiError, messageOf } from "../api/client";
import { useLoad } from "../api/load";
import type { Layout, Records, Sheet, SheetRow, SheetSection } from "../api/types";
import { Field } from "../forms/Field";
import { newId } from "../lib/id";
import { moved, newLayout, newRow, newSection, unfit } from "../lib/sheetedit";
import { EmptyPage } from "../parts/EmptyPage";
import { ErrorNote } from "../parts/ErrorNote";
import { Heading } from "../parts/Heading";
import { NeedsConnection, ServerButton } from "../parts/ServerButton";
import { asDraft } from "../parts/SheetChoice";
import { LineEditor } from "../parts/SheetLineEditor";
import { Link, navigate, useRoute } from "../router";

/** Rows and sections carry a key here, so that a moved card stays the same card. */
function useKeys() {
  const keys = useRef(new WeakMap<object, number>());
  const next = useRef(0);
  return {
    of(item: object): number {
      let key = keys.current.get(item);
      if (key === undefined) keys.current.set(item, (key = next.current++));
      return key;
    },
    keep(before: object, after: object): void {
      keys.current.set(after, this.of(before));
    },
  };
}

function Editing({
  records,
  game,
  opened,
  first,
}: {
  records: Records;
  game: string;
  /** The sheet being changed, or null for a new one. */
  opened: Sheet | null;
  first: { name: string; layout: Layout };
}) {
  const [id] = useState(newId);
  const [base, setBase] = useState(opened);
  const [name, setName] = useState(first.name);
  const [layout, setLayout] = useState(first.layout);
  const [problem, setProblem] = useState("");
  const [theirs, setTheirs] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<ReadonlySet<object>>(new Set());
  const keys = useKeys();
  const expansions = records.games.filter(
    (item) => (item.is_expansion || item.as_expansion > 0) && item.id !== game,
  );

  const sections = (next: SheetSection[]) => setLayout({ ...layout, sections: next });
  const change = (at: number, section: SheetSection) => {
    keys.keep(layout.sections[at]!, section);
    sections(layout.sections.map((found, index) => (index === at ? section : found)));
  };

  async function save(event: FormEvent) {
    event.preventDefault();
    const short = unfit(name, layout);
    setProblem(short);
    if (short) return;
    setBusy(true);
    setTheirs(null);
    try {
      if (base) {
        await api.patch(`/sheets/${base.id}`, { version: base.version, name, layout });
      } else await api.post("/sheets", { id, game_id: game, name, layout });
      navigate(`/games/${game}/sheets`, { replace: true });
    } catch (error) {
      setBusy(false);
      if (error instanceof ApiError && error.code === "stale_version") {
        setTheirs(error.extra.current as Sheet);
      } else setProblem(messageOf(error));
    }
  }

  function loadTheirs(sheet: Sheet) {
    setBase(sheet);
    setName(sheet.name);
    setLayout(asDraft(sheet).layout);
    setTheirs(null);
  }

  const box = (label: string, checked: boolean, set: (checked: boolean) => void) => (
    <label className="check-row">
      <input type="checkbox" checked={checked} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );

  function lines(section: SheetSection, at: number) {
    const rows = (next: SheetRow[]) => change(at, { ...section, rows: next });
    return section.rows.map((row, index) => (
      <LineEditor
        key={keys.of(row)}
        row={row}
        name={`Line ${index + 1}`}
        open={added.has(row) || (!base && !row.label)}
        expansions={expansions}
        onChange={(next) => {
          keys.keep(row, next);
          if (added.has(row)) setAdded(new Set([...added, next]));
          rows(section.rows.map((found, i) => (i === index ? next : found)));
        }}
        onUp={() => rows(moved(section.rows, index, -1))}
        onDown={() => rows(moved(section.rows, index, 1))}
        onCopy={() => {
          const copy = structuredClone(row);
          rows(section.rows.flatMap((found, i) => (i === index ? [found, copy] : [found])));
        }}
        onRemove={() => rows(section.rows.filter((_, i) => i !== index))}
      />
    ));
  }

  return (
    <form className="block sheet-editor" onSubmit={(event) => void save(event)} noValidate>
      {base ? <p className="muted">Plays already scored keep the sheet as it was.</p> : null}
      <Field label="Name of the sheet">
        {(props) => (
          <input {...props} maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        )}
      </Field>
      {layout.sections.map((section, at) => {
        const round = section.kind === "round";
        const title = `${round ? "Round" : "Group"} ${at + 1}`;
        return (
          <fieldset key={keys.of(section)} className="block">
            <legend>{title}</legend>
            <Field label={`Name of ${title.toLowerCase()}`}>
              {(props) => (
                <input
                  {...props}
                  maxLength={500}
                  value={section.label}
                  onChange={(e) => change(at, { ...section, label: e.target.value })}
                />
              )}
            </Field>
            {box("Show a subtotal", section.has_subtotal, (has_subtotal) =>
              change(at, { ...section, has_subtotal }),
            )}
            {box("Hide its name", section.hide_label, (hide_label) =>
              change(at, { ...section, hide_label }),
            )}
            {round ? (
              <Field label="At most how many rounds">
                {(props) => (
                  <input
                    {...props}
                    type="number"
                    min="0"
                    inputMode="numeric"
                    value={section.max_repeat ?? ""}
                    onChange={(e) => {
                      const max_repeat = e.target.value === "" ? null : Number(e.target.value);
                      change(at, { ...section, max_repeat });
                    }}
                  />
                )}
              </Field>
            ) : null}
            {lines(section, at)}
            <div className="actions">
              <button
                type="button"
                onClick={() => {
                  const row = newRow();
                  setAdded(new Set([...added, row]));
                  change(at, { ...section, rows: [...section.rows, row] });
                }}
              >
                Add a line to {title.toLowerCase()}
              </button>
              <button
                type="button"
                aria-label={`Move ${title} up`}
                onClick={() => sections(moved(layout.sections, at, -1))}
              >
                Up
              </button>
              <button
                type="button"
                aria-label={`Move ${title} down`}
                onClick={() => sections(moved(layout.sections, at, 1))}
              >
                Down
              </button>
              <button
                type="button"
                aria-label={`Remove ${title}`}
                onClick={() => sections(layout.sections.filter((_, i) => i !== at))}
              >
                Remove
              </button>
            </div>
          </fieldset>
        );
      })}
      <div className="actions">
        <button type="button" onClick={() => sections([...layout.sections, newSection("group")])}>
          Add a group
        </button>
        <button type="button" onClick={() => sections([...layout.sections, newSection("round")])}>
          Add a round
        </button>
      </div>
      {theirs ? (
        <div className="check-row" role="alert">
          <span>Somebody changed it first.</span>
          <button type="button" onClick={() => loadTheirs(theirs)}>
            Load theirs
          </button>
        </div>
      ) : null}
      <ErrorNote message={problem} />
      <NeedsConnection />
      <div className="actions">
        <ServerButton type="submit" className="primary" disabled={busy}>
          Save the sheet
        </ServerButton>
        <Link to={`/games/${game}/sheets`}>Cancel</Link>
      </div>
    </form>
  );
}

export function EditSheet({ id }: { id: string | null }) {
  const { query } = useRoute();
  const from = query.get("from");
  const source = id ?? from;
  const sheet = useLoad<{ sheet?: Sheet }>(source ? `/sheets/${source}` : "/overview");
  const records = useLoad<Records>("/records");
  const title = id ? "Change a sheet" : "A new sheet";
  const failed = (source ? sheet.error : undefined) ?? records.error;
  if (failed) {
    return (
      <EmptyPage title={title}>
        <p>{failed.message}</p>
        <Link to="/records">Go to the games</Link>
      </EmptyPage>
    );
  }
  const found = source ? sheet.data?.sheet : undefined;
  const ready = records.data && (!source || found);
  const game = (id ? found?.game_id : query.get("game")) ?? "";
  return (
    <div className="page">
      <Heading>{title}</Heading>
      {ready ? (
        <Editing
          records={records.data!}
          game={game}
          opened={id ? found! : null}
          first={
            found
              ? { name: found.name, layout: asDraft(found).layout }
              : { name: "", layout: newLayout() }
          }
        />
      ) : (
        <p>Loading…</p>
      )}
    </div>
  );
}
