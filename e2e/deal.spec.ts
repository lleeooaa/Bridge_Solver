import { expect, test } from "@playwright/test";
import { openApp } from "./fixtures";

test("shows each hand's cards in descending rank order", async ({ page }) => {
    await openApp(page);

    const spadeCards = page.locator(".suit-grid .suit-card").first().locator(".rank-button");
    await expect(spadeCards).toHaveText([
        "A", "K", "Q", "J", "T", "9", "8", "7", "6", "5", "4", "3", "2",
    ]);

    await page.getByRole("button", { name: /3 of Spades/ }).click();
    await page.getByRole("button", { name: /Ace of Spades/ }).click();
    await page.getByRole("button", { name: /King of Spades/ }).click();

    const northHand = page.locator(".hand-summary-card").first();
    await expect(northHand.locator(".summary-suit-row .summary-ranks").first()).toHaveText("AK3");

    await page.getByRole("button", { name: "Text entry", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "North hand, suits in SHDC order" }))
        .toHaveValue("AK3.-.-.-");
});
