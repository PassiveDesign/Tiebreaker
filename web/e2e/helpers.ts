import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type APIResponse, type Page } from "@playwright/test";

export type Server = "main" | "fresh" | "work" | "many";

// Sessions are kept outside the checkout, so that they are never uploaded.
export const folder = join(tmpdir(), "tiebreaker-e2e");
export const state = join(folder, "first.json");
export const workFirst = join(folder, "work-first.json");
export const workSecond = join(folder, "work-second.json");

export const url = (server: Server) => process.env[`E2E_${server.toUpperCase()}_URL`]!;

export const passphrase = () => process.env.E2E_PASSPHRASE!;

/** A link of the menu, at the top or at the bottom, whichever the width shows. */
export const menu = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name, exact: true });

export const heading = (page: Page, name: string) =>
  expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();

export async function signIn(page: Page, username: string, password: string): Promise<void> {
  await page.getByLabel("Username", { exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function reply(response: APIResponse, what: string): Promise<any> {
  if (!response.ok()) throw new Error(`${what} answered ${response.status()}`);
  return response.status() === 204 ? undefined : response.json();
}

/** The server as the signed-in page reaches it, for making records and checking them. */
export function serverOf(page: Pick<Page, "request">) {
  const path = (rest: string) => `${url("work")}/api/v1${rest}`;
  const send = async (method: string, rest: string, data?: unknown) => {
    const session = await reply(await page.request.get(path("/session")), "the session");
    return reply(
      await page.request.fetch(path(rest), {
        method,
        data: data as object,
        headers: { "X-Tiebreaker-CSRF": session.csrf_token },
      }),
      `${method} ${rest}`,
    );
  };
  const get = async (rest: string) => reply(await page.request.get(path(rest)), rest);
  return {
    get,
    post: (rest: string, data: unknown = {}) => send("POST", rest, data),
    put: (rest: string, data: unknown) => send("PUT", rest, data),
    remove: (rest: string) => send("DELETE", rest),
    game: (name: string, rules: object = {}) => send("POST", "/games", { name, ...rules }),
    player: (name: string) => send("POST", "/players", { name }),
    place: (name: string) => send("POST", "/places", { name }),
    /** A play of one game: each seat is a player's id and a score. */
    play: async (game: string, seats: [string, string][], day = "2026-03-01") =>
      (
        await send("POST", "/plays", {
          game_id: game,
          played_on: day,
          players: seats.map(([player_id, score_text]) => ({ player_id, score_text })),
        })
      ).play,
    /** The plays of one game, as the history lists them. */
    plays: async (game: string) => (await get(`/history?game_id=${game}`)).items,
  };
}

/** A name no other test, and no other browser, has used. */
export const unique = (name: string) =>
  `${name} ${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
