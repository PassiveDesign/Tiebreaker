// Home counts what was imported, and the choice of theme stays.
import { expect, test } from "@playwright/test";

import { figures } from "./export";
import { heading, menu, state } from "./helpers";

test.use({ storageState: state });

test("the figures are those of the import", async ({ page }) => {
  await page.goto("/");
  await heading(page, "Home");
  await expect(page.getByRole("definition")).toHaveText(figures.map(String));
  await expect(page.getByText("Last played on")).toContainText("2026");
});

test("the chosen theme survives a reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await menu(page, "Settings").click();
  await page.getByLabel("Theme").selectOption("light");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "light");
  await page.reload();
  await heading(page, "Settings");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "light");
  await expect(page.locator("html")).toHaveAttribute("data-accent", "violet");
});
