import { expect, test } from "@playwright/test";
import { enterFullDeal, openApp } from "./fixtures";

test("copies a full board and auction context into the single-dummy advisor", async ({ page }) => {
    await openApp(page);
    await enterFullDeal(page);
    await page.locator("#auction-dealer").selectOption("North");
    await page.locator("#auction-vulnerability").selectOption("east-west");
    await page.getByRole("button", { name: "Generate auction", exact: true }).click();

    const result = page.locator(".auction-result");
    await expect(result).toContainText("Auction complete");
    const auction = await result.locator(".auction-call").evaluateAll((calls) =>
        calls.map((call) => {
            const label = call.getAttribute("aria-label") ?? "";
            return label.replace(/^(North|East|South|West)\s+/, "");
        }).join(" "),
    );
    const auctionContext = await result.locator(".auction-call").evaluateAll((calls) =>
        calls.map((call) => {
            const label = call.getAttribute("aria-label") ?? "";
            const [player, ...bid] = label.split(" ");
            return `${player}: ${bid.join(" ")}`;
        }).join(" | "),
    );
    const declarer = await page.locator(".declarer-button[aria-pressed='true']")
        .locator("span").nth(1).innerText();

    const copyButton = page.getByRole("button", { name: "Copy board to Single-dummy advisor", exact: true });
    await expect(page.locator(".solve-panel").getByRole("button", {
        name: "Copy board to Single-dummy advisor", exact: true,
    })).toBeVisible();
    await expect(copyButton).toHaveClass(/solve-button/);
    await expect(page.locator(".auction-panel").getByRole("button", {
        name: "Copy board to Single-dummy advisor", exact: true,
    })).toHaveCount(0);
    await copyButton.click();
    await expect(page.getByRole("tab", { name: "Single-dummy advisor", exact: true }))
        .toHaveAttribute("aria-selected", "true");

    const copiedBoard = page.locator(".advisor-copied-board");
    await expect(copiedBoard).toBeVisible();
    await expect(copiedBoard.locator(".advisor-copied-auction")).toContainText(auction);
    await expect(copiedBoard).toContainText("North dealer");
    await expect(copiedBoard).toContainText("East / West");
    await expect(copiedBoard).toContainText(`Declarer ${declarer}`);
    const contract = (await copiedBoard.locator(".advisor-copied-contract").innerText()).trim();

    await page.locator("#advisor-copied-opening-lead").selectOption({ index: 1 });
    await page.getByRole("button", { name: "Load copied board", exact: true }).click();
    const advisorPlay = page.locator(".advisor-play");
    await expect(advisorPlay).toBeVisible();
    await expect(advisorPlay.locator(".play-heading h2")).toHaveText(contract);
    await expect(advisorPlay.locator(".advisor-visible-hands .play-hand")).toHaveCount(2);
    const partners: Readonly<Record<string, string>> = {
        North: "South", East: "West", South: "North", West: "East",
    };
    const dummy = partners[declarer];
    if (dummy === undefined) throw new Error(`Unknown declarer ${declarer}.`);
    const visibleHands = await advisorPlay.locator(".advisor-visible-hands .play-hand")
        .evaluateAll((hands) => hands.map((hand) => hand.getAttribute("aria-label")));
    expect(visibleHands).toEqual([`${declarer} Declarer hand`, `${dummy} Dummy hand`]);

    const context = advisorPlay.locator("details.advisor-context");
    await context.locator("summary").click();
    await expect(context).toContainText("Dealer: North");
    await expect(context).toContainText("Vulnerability: East / West");
    await expect(context).toContainText(auctionContext);

    const revealDefenders = page.locator("#advisor-reveal-remaining-defender-cards");
    await expect(revealDefenders).toBeEnabled();
    await expect(revealDefenders).not.toBeChecked();
    await expect(page.locator(".advisor-validation-hand")).toHaveCount(0);
    await page.getByText("Show actual remaining defender cards", { exact: true }).click();
    await expect(revealDefenders).toBeChecked();
    await expect(page.getByRole("region", { name: "Actual remaining defender cards" })).toBeVisible();
    await expect(page.locator(".advisor-validation-hand")).toHaveCount(2);
});
