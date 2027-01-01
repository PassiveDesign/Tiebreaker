// @vitest-environment jsdom
// Without the server the controls stay where they are, disabled, and say why.
import { createElement } from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../src/api/client";
import { link } from "../src/local/link";
import { EditPlay } from "../src/screens/EditPlay";
import { PlayPage } from "../src/screens/PlayPage";
import { Records } from "../src/screens/Records";
import { drawing, typeInto } from "./drawn";
import { records, reply } from "./sample";

vi.mock("../src/session", () => {
  const me = { id: "u1", username: "one", display_name: "One", is_admin: false };
  return { useSession: () => ({ user: me, users: [me], version: "0.3.0" }) };
});

let page: ReturnType<typeof drawing>;

beforeEach(() => {
  page = drawing();
  vi.spyOn(api, "get").mockImplementation(async (path: string) =>
    path === "/records" ? (records as never) : (reply as never),
  );
});

afterEach(() => {
  page.done();
  vi.restoreAllMocks();
  link.reset();
});

const button = (words: string) =>
  [...page.box.querySelectorAll("button")].find((found) => found.textContent?.startsWith(words));

describe("without the server", () => {
  it("disables correcting, ignoring and deleting", async () => {
    link.set("offline");
    await page.draw(createElement(PlayPage, { id: "x" }));
    for (const words of ["Correct", "Ignore", "Delete"]) {
      expect(button(words)?.disabled, words).toBe(true);
    }
    expect(page.box.textContent).toContain("Needs a connection");
  });

  it("disables renaming and joining", async () => {
    link.set("offline");
    await page.draw(createElement(Records));
    expect(button("Rename")!.disabled).toBe(true);
    expect(button("Join")!.disabled).toBe(true);
  });

  it("keeps what was typed in a correction", async () => {
    await page.draw(createElement(EditPlay, { id: "x" }));
    const notes = page.box.querySelector("textarea")!;
    await typeInto(notes, "Typed before the line went");
    await act(async () => link.set("offline"));
    expect(page.box.querySelector("textarea")!.value).toBe("Typed before the line went");
    expect(button("Save")!.disabled).toBe(true);
    expect(page.box.textContent).toContain("Needs a connection");
  });
});
