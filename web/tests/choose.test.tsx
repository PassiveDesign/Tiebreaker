// @vitest-environment jsdom
// A guest made without the server is chosen at once and waits in the queue.
import "fake-indexeddb/auto";

import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { closeCopy, database, saveAccount } from "../src/local/copy";
import { link } from "../src/local/link";
import { queued } from "../src/local/queue";
import { PersonChoice } from "../src/parts/Choose";
import { drawing, typeInto } from "./drawn";
import { records } from "./sample";

vi.mock("../src/session", () => ({ useSession: () => ({ user: { id: "u1" }, users: [] }) }));

const user = { id: "u1", username: "one", display_name: "One", is_admin: false, version: 1 };
let page: ReturnType<typeof drawing>;

beforeEach(() => {
  page = drawing();
});

afterEach(async () => {
  page.done();
  vi.unstubAllGlobals();
  link.reset();
  await closeCopy();
  indexedDB.deleteDatabase("tiebreaker");
});

describe("adding somebody offline", () => {
  it("chooses the new guest and keeps them to be uploaded", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("no network");
    });
    await saveAccount({ user, users: [user], version: "0.3.0" });
    link.set("offline");
    const chosen = vi.fn();
    const adding: boolean[] = [];
    await page.draw(
      createElement(PersonChoice, {
        records,
        reload: () => {},
        taken: [],
        onChoose: chosen,
        onAdding: (on: boolean) => adding.push(on),
      }),
    );
    const field = page.box.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => field.focus());
    await typeInto(field, "Guest");
    const add = [...page.box.querySelectorAll("button, [role=option]")].find((item) =>
      item.textContent?.includes("Add"),
    ) as HTMLElement;
    await act(async () => add.click());
    await vi.waitFor(() => expect(chosen).toHaveBeenCalled());
    const [entry] = await queued((await database())!);
    expect(chosen).toHaveBeenCalledWith(entry!.id, "Guest");
    expect(entry).toMatchObject({ type: "player", data: { name: "Guest" }, state: "waiting" });
    expect(adding).toEqual([true, false]);
  });
});
