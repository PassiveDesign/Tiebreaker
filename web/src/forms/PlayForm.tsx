// The whole play on one page, for correcting and for a past play.
import { useState, type FormEvent, type ReactNode } from "react";

import type { Records } from "../api/types";
import {
  everybody,
  forGame,
  forSheet,
  recorded,
  scoreOf,
  missing,
  newSeat,
  suggested,
  tick,
  ticked,
  type PlayDraft,
  type SeatDraft,
} from "../lib/playform";
import { parse } from "../lib/scores";
import { ExpansionChoice, GameChoice, PersonChoice, PlaceChoice } from "../parts/Choose";
import { ErrorNote } from "../parts/ErrorNote";
import { SheetChoice } from "../parts/SheetChoice";
import { SheetScoring } from "../parts/SheetScoring";
import { Field } from "./Field";

export function PlayForm({
  draft,
  onChange,
  records,
  reload,
  fresh,
  busy,
  offline = false,
  problem,
  action,
  onSave,
  children,
}: {
  draft: PlayDraft;
  onChange: (next: PlayDraft) => void;
  records: Records;
  reload: () => void;
  /** A play being recorded, not corrected. */
  fresh: boolean;
  busy: boolean;
  /** Saving needs the server, and it is not there. */
  offline?: boolean;
  problem: string;
  action: string;
  onSave: () => void;
  children?: ReactNode;
}) {
  const [said, setSaid] = useState("");
  const game = records.games.find((item) => item.id === draft.game_id);
  const rule = game ?? {};
  const winners = ticked(draft, rule);
  const found = suggested(draft, rule);
  const set = (more: Partial<PlayDraft>) => onChange({ ...draft, ...more });
  const setSeat = (key: string, more: Partial<SeatDraft>) =>
    set({ seats: draft.seats.map((seat) => (seat.key === key ? { ...seat, ...more } : seat)) });

  function submit(event: FormEvent) {
    event.preventDefault();
    const short = missing(draft, game, fresh);
    setSaid(short);
    if (!short) onSave();
  }

  const text = (label: string, value: string, change: (value: string) => void, type = "text") => (
    <Field label={label}>
      {(props) => (
        <input {...props} type={type} value={value} onChange={(e) => change(e.target.value)} />
      )}
    </Field>
  );
  const box = (label: string, checked: boolean, change: (checked: boolean) => void) => (
    <label className="check-row">
      <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  );

  return (
    <form className="block" onSubmit={submit} noValidate>
      <GameChoice
        records={records}
        reload={reload}
        value={draft.game_id}
        onChoose={(chosen) => {
          const next = forGame(draft, chosen.id);
          // Ticks for a competitive game become the one result, which the person then sees.
          const becomesShared = !fresh && chosen.cooperative && !game?.cooperative;
          onChange(becomesShared ? everybody(next, winners.some(Boolean)) : next);
        }}
      />
      {fresh ? (
        <SheetChoice
          game={draft.game_id}
          value={draft.sheet}
          prefer={draft.prefer_sheet}
          onChange={(sheet) => onChange(forSheet(draft, sheet))}
        />
      ) : null}
      {text("Day", draft.played_on, (played_on) => set({ played_on }), "date")}
      <ExpansionChoice
        records={records}
        reload={reload}
        game={draft.game_id}
        value={draft.expansions}
        onChange={(expansions) => set({ expansions })}
      />
      <PlaceChoice
        records={records}
        reload={reload}
        value={draft.place_id}
        onChoose={(place_id) => set({ place_id })}
      />
      <fieldset className="block">
        <legend>People</legend>
        {draft.seats.map((seat, position) => {
          const total = parse(scoreOf(draft, seat)).total;
          const differs = recorded(draft, seat);
          return (
            <div key={seat.key} className="seat" role="group" aria-label={seat.name}>
              <div className="seat-head">
                <b>{seat.name}</b>
                <button
                  type="button"
                  onClick={() => set({ seats: draft.seats.filter((s) => s.key !== seat.key) })}
                >
                  Remove {seat.name}
                </button>
              </div>
              {draft.sheet ? (
                <output aria-label={`Total of ${seat.name}`}>Total {total ?? "–"}</output>
              ) : (
                <>
                  {text(`Score of ${seat.name}`, seat.score, (score) =>
                    setSeat(seat.key, { score }),
                  )}
                  {total !== null && String(total) !== seat.score.trim() ? (
                    <span className="muted">Total {total}</span>
                  ) : null}
                </>
              )}
              {differs ? <span className="muted">{differs}</span> : null}
              {game?.cooperative ? null : (
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={winners[position]}
                    onChange={(e) => onChange(tick(draft, rule, position, e.target.checked))}
                  />
                  {seat.name} won
                </label>
              )}
              <details>
                <summary>More about {seat.name}</summary>
                <div className="pair">
                  {text(`Team of ${seat.name}`, seat.team, (team) => setSeat(seat.key, { team }))}
                  {text(`Role of ${seat.name}`, seat.role, (role) => setSeat(seat.key, { role }))}
                </div>
                {box("Started", seat.start_player, (start_player) =>
                  setSeat(seat.key, { start_player }),
                )}
                {box("New to the game", seat.new_to_game, (new_to_game) =>
                  setSeat(seat.key, { new_to_game }),
                )}
              </details>
            </div>
          );
        })}
        <PersonChoice
          records={records}
          reload={reload}
          taken={draft.seats.map((seat) => seat.player_id)}
          onChoose={(id, name) => set({ seats: [...draft.seats, newSeat(id, name)] })}
        />
      </fieldset>
      <SheetScoring draft={draft} games={records.games} onChange={onChange} />
      {game?.cooperative ? (
        <fieldset className="block">
          <legend>Result</legend>
          {[true, false].map((won) => (
            <label key={String(won)} className="check-row">
              <input
                type="radio"
                name="together"
                checked={draft.chosen && draft.together === won}
                onChange={() => onChange(everybody(draft, won))}
              />
              {won ? "Everybody won" : "Everybody lost"}
            </label>
          ))}
        </fieldset>
      ) : found ? (
        <p className="muted">
          By the scores: {found.map((position) => draft.seats[position]!.name).join(", ")}
        </p>
      ) : null}
      {text("Why that winner? (optional)", draft.winner_note, (winner_note) =>
        set({ winner_note }),
      )}
      {text("Minutes taken", draft.duration, (duration) => set({ duration }))}
      <Field label="Notes">
        {(props) => (
          <textarea
            {...props}
            rows={3}
            value={draft.comments}
            onChange={(e) => set({ comments: e.target.value })}
          />
        )}
      </Field>
      {fresh ? null : box("Ignored: it counts nowhere", draft.ignored, (ignored) => set({ ignored }))}
      <ErrorNote message={said || problem} />
      <div className="actions">
        <button
          type="submit"
          className="primary"
          disabled={busy || offline}
          title={offline ? "Needs a connection" : undefined}
        >
          {action}
        </button>
        {children}
      </div>
    </form>
  );
}
