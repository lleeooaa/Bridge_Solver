import { expect, test } from "@playwright/test";
import { enterFullDeal, openApp } from "./fixtures";

const strainLabelBySymbol: Readonly<Record<string, string>> = {
    "♣": "Clubs",
    "♦": "Diamonds",
    "♥": "Hearts",
    "♠": "Spades",
    NT: "No trump",
};

test("generates an explainable uncontested auction from a complete deal", async ({ page }) => {
    await openApp(page);
    await enterFullDeal(page);
    await expect(page.locator(".side-column .panel-kicker")).toHaveText([
        "STEP 02 · AUCTION",
        "STEP 03 · CONTRACT",
        "STEP 04 · SOLVE",
    ]);
    await page.locator("#auction-dealer").selectOption("North");
    await page.locator("#auction-vulnerability").selectOption("none");
    await page.getByRole("button", { name: "Generate auction", exact: true }).click();

    const result = page.locator(".auction-result");
    await expect(result).toContainText("Auction complete");
    await expect(result).toContainText("1♦");
    await expect(result).toContainText("Handbook");
    await expect(result).toContainText("Final contract applied to Step 03 · Contract.");

    const calls = await result.locator(".auction-call").allTextContents();
    const finalContractCall = [...calls].reverse().find((call) => /^[1-7]/.test(call));
    if (finalContractCall === undefined) throw new Error("Generated auction has no contract bid.");
    await expect(page.locator("#contract-level")).toHaveValue(finalContractCall[0] ?? "");

    const strainLabel = strainLabelBySymbol[finalContractCall.slice(1)];
    if (strainLabel === undefined) throw new Error(`Unknown contract strain in ${finalContractCall}.`);
    await expect(
        page.getByRole("group", { name: "Contract strain", exact: true })
            .getByRole("button", { name: strainLabel, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
});

test("applies the final contract when an auction contains a judgment call", async ({ page }) => {
    await openApp(page);
    await page.getByRole("button", { name: "Text entry", exact: true }).click();
    const hands = {
        North: "KQT63.T5.T.QJT87",
        East: "J982.843.K982.32",
        South: "A74.J972.AJ4.AK4",
        West: "5.AKQ6.Q7653.965",
    };
    for (const [seat, cards] of Object.entries(hands)) {
        await page.getByLabel(`${seat} hand, suits in SHDC order`).fill(cards);
    }

    await page.locator("#auction-dealer").selectOption("North");
    await page.locator("#auction-vulnerability").selectOption("none");
    await page.getByRole("button", { name: "Generate auction", exact: true }).click();

    const result = page.locator(".auction-result");
    await expect(result).toContainText("Auction complete");
    await expect(result.locator(".auction-call-item.judgment").first()).toBeVisible();
    await expect(result).toContainText("Final contract applied to Step 03 · Contract.");

    const calls = await result.locator(".auction-call").allTextContents();
    const finalContractCall = [...calls].reverse().find((call) => /^[1-7]/.test(call));
    if (finalContractCall === undefined) throw new Error("Generated auction has no contract bid.");
    await expect(page.locator("#contract-level")).toHaveValue(finalContractCall[0] ?? "");
});
