// The figures of a game, a person and a pair, worked out by hand from export.ts, and filtered.
import { expect, test, type Page } from "@playwright/test";

import { heading, state } from "./helpers";

test.use({ storageState: state });

const fact = (page: Page, name: string) =>
  page.locator("dt", { hasText: name }).locator("xpath=following-sibling::dd[1]");
const row = (page: Page, name: string) =>
  page.getByRole("row").filter({ has: page.getByRole("rowheader", { name, exact: true }) });

// Five plays in March 2026. Player One is in all of them and wins each with 15 against 9.
// Plays 1, 3 and 5 are against Player Two and at Place Two; 2 and 4 against Player Three at
// Place One. Their games are 1, 2, 3, 1 and 2.
test("a game, a person and a pair", async ({ page }) => {
  await page.goto("/statistics");
  await heading(page, "Statistics");
  await expect(page.getByRole("status").filter({ hasText: "play" })).toHaveText("5 plays");
  await expect(row(page, "Player One")).toContainText("100 % (5 of 5)");
  await expect(row(page, "Player Two")).toContainText("0 % (0 of 3)");

  await page.getByRole("link", { name: "Example Game 1" }).click();
  await heading(page, "Example Game 1");
  await expect(fact(page, "Times played")).toHaveText("2");
  await expect(fact(page, "Best score")).toHaveText("15");
  await expect(fact(page, "Average score")).toHaveText("12.0");
  await page.getByLabel("Place").selectOption({ label: "Place Two" });
  await expect(fact(page, "Times played")).toHaveText("1");
  await page.getByLabel("Year").selectOption("2026");
  await expect(fact(page, "Times played")).toHaveText("1");
  await page.getByText("How this is counted").click();
  await expect(page.getByText("Shared wins count for each winner.")).toBeVisible();

  // The filters go along.
  await row(page, "Player One").getByRole("link").click();
  await heading(page, "Player One");
  await expect(fact(page, "Win rate")).toHaveText("100 % (3 of 3)");
  await page.getByLabel("Place").selectOption({ label: "Place One" });
  await expect(fact(page, "Plays")).toHaveText("2");

  await page.getByRole("link", { name: "All statistics" }).click();
  await page.getByRole("link", { name: "Head-to-head" }).click();
  await heading(page, "Head-to-head");
  await page.getByLabel("First person").selectOption({ label: "Player One" });
  await page.getByLabel("Second person").selectOption({ label: "Player Two" });
  await expect(fact(page, "Won by Player One")).toHaveText("0");
  await page.getByLabel("Place").selectOption({ label: "Place Two" });
  await expect(fact(page, "Won by Player One")).toHaveText("3");
  await expect(fact(page, "Won by Player Two")).toHaveText("0");
});
