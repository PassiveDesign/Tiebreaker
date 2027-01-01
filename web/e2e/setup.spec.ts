// A new server: the first account, Home with nothing on it, and a second person.
import { expect, test } from "@playwright/test";

import { check } from "./axe";
import { heading, menu, passphrase, signIn, url } from "./helpers";

test.use({ baseURL: url("fresh") });

test("the first account, then a second person", async ({ page, browserName }) => {
  await page.goto("/");
  await heading(page, "Create the first account");
  if (browserName === "chromium") expect(await check(page, "setup")).toEqual([]);
  await page.getByLabel("Setup code").fill(process.env.E2E_FRESH_CODE!);
  await page.getByLabel("Username", { exact: true }).fill("first");
  await page.getByLabel("Display name", { exact: true }).fill("First");
  await page.getByLabel("Password", { exact: true }).fill(passphrase());
  await page.getByRole("button", { name: "Create account" }).click();

  await heading(page, "Home");
  await expect(page.getByText("No plays yet.")).toBeVisible();
  await expect(page.getByRole("definition")).toHaveText(["0", "0", "0", "0"]);

  await menu(page, "Settings").click();
  await page.getByLabel("Their username").fill("second");
  await page.getByLabel("Their display name").fill("Second");
  await page.getByLabel("Their password").fill(passphrase());
  await page.getByRole("button", { name: "Add person" }).click();
  await expect(page.getByText("Second can now sign in")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();

  await heading(page, "Sign in");
  await signIn(page, "second", passphrase());
  await heading(page, "Settings");
  await expect(page.getByText("second (you)")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();

  await heading(page, "Sign in");
  await signIn(page, "second", "not the right password");
  await expect(page.getByRole("alert")).toHaveText("The username or password is not right");
});
