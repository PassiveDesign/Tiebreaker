import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";

export type Server = "main" | "fresh";

// Sessions are kept outside the checkout, so that they are never uploaded.
export const folder = join(tmpdir(), "tiebreaker-e2e");
export const state = join(folder, "first.json");

export const url = (server: Server) => process.env[`E2E_${server.toUpperCase()}_URL`]!;

export const passphrase = () => process.env.E2E_PASSPHRASE!;

/** A link of the menu, at the top or at the bottom, whichever the width shows. */
export const menu = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name, exact: true });

export const heading = (page: Page, name: string) =>
  expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

export async function signIn(page: Page, username: string, password: string): Promise<void> {
  await page.getByLabel("Username", { exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
