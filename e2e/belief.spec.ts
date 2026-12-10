import { expect, test } from "@playwright/test";
import { fillKnownExampleHands, openApp, startAdvisor } from "./fixtures";

test("real browser ONNX runtime matches exported PyTorch log scores at multiple batch sizes", async ({ page }) => {
    await openApp(page);
    const differences = await page.evaluate(async () => {
        const url = new URL("onnx/ort.wasm.min.mjs", document.baseURI).href;
        const ort: typeof import("onnxruntime-web/wasm") = await import(url);
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.wasmPaths = new URL("onnx/", document.baseURI).href;
        const base = new URL("models/test-only/", document.baseURI);
        const parity = await (await fetch(new URL("parity.json", base))).json();
        const encoder = await ort.InferenceSession.create(new URL("encoder.onnx", base).href);
        const decoder = await ort.InferenceSession.create(new URL("decoder.onnx", base).href);
        const integer = (values: number[], dims: number[]) =>
            new ort.Tensor("int64", BigInt64Array.from(values, BigInt), dims);
        const errors = [];
        try {
            const context = (await encoder.run({
                state: new ort.Tensor("float32", Float32Array.from(parity.encoded.state), [1, 201]),
                auction: integer(parity.encoded.auction, [1, 319]), play: integer(parity.encoded.play, [1, 52]),
            })).context;
            if (context === undefined) throw new Error("Missing encoder context.");
            for (const size of [1, 2]) {
                const rows = parity.decoderRows.slice(0, size);
                const result = await decoder.run({
                    context: new ort.Tensor("float32", Float32Array.from(Array.from({ length: size },
                        () => Array.from(context.data, Number)).flat()), [size, 8]),
                    cards: integer(rows.flatMap((row: { cards: number[] }) => row.cards), [size, 26]),
                    previous: integer(rows.flatMap((row: { previous: number[] }) => row.previous), [size, 26]),
                    allowed: new ort.Tensor("bool", Uint8Array.from(rows.flatMap((row: { allowed: number[][] }) =>
                        row.allowed.flat())), [size, 26, 2]),
                    active: new ort.Tensor("float32", Float32Array.from(rows.flatMap((row: { active: number[] }) =>
                        row.active)), [size, 26]),
                    targets: integer(rows.flatMap((row: { targets: number[] }) => row.targets), [size, 26]),
                });
                if (result.log_weights === undefined) throw new Error("Missing decoder scores.");
                errors.push(...Array.from(result.log_weights.data, Number).map((value, index) =>
                    Math.abs(value - parity.logWeights[index])));
            }
        } finally {
            await encoder.release();
            await decoder.release();
        }
        return errors;
    });
    expect(differences).toHaveLength(3);
    expect(Math.max(...differences)).toBeLessThan(1e-4);
});

test("learned advisor loads the bundled mixed-system model and explicitly switches back to uniform", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
        Object.defineProperty(navigator, "userAgent", {
            value: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.0.0 Mobile/15E148 Safari/604.1",
        });
    });
    await openApp(page);
    await expect(page.locator(".advisor-disclaimer")).toContainText("bundled mixed-system auction-and-play model");
    await page.getByRole("tab", { name: "Single-dummy advisor", exact: true }).click();
    await fillKnownExampleHands(page);
    await page.getByRole("button", { name: "Start advisor", exact: true }).click();
    await page.getByRole("button", { name: "Record KD played by North", exact: true }).click();
    await page.locator("#advisor-samples").fill("1");
    await page.locator("#advisor-samples").press("Enter");
    await page.locator("#advisor-belief-model").selectOption("learned");
    await expect(page.locator("#advisor-model-url")).toHaveCount(0);
    await expect(page.locator(".advisor-analysis [role=status]")).toContainText("Analysis complete.");
    await expect(page.locator(".advisor-analysis")).toContainText("model-guided draws (equal weights)");
    await expect(page.locator(".advisor-analysis")).toContainText("Effective sample size: 1.0 / 1.");
    await expect(page.locator(".advisor-analysis")).toContainText("Model: human-pilot-best-v2-4 v1.0.0.");
    await expect(page.locator(".advisor-analysis")).toContainText("Research pilot:");
    await expect(page.locator(".advisor-results:not(.advisor-card-probabilities) tbody tr")).toHaveCount(2);
    const splitDetails = page.locator(".advisor-split-diagnostics");
    await expect(splitDetails.locator("summary")).toHaveText("Explore DDS estimates by suit split");
    await expect(splitDetails).not.toHaveAttribute("open", "");
    await splitDetails.locator("summary").click();
    await expect(splitDetails).toHaveAttribute("open", "");
    const suitSelect = splitDetails.locator("#advisor-split-suit");
    await expect(suitSelect.locator("option")).toHaveCount(4);
    await expect(suitSelect).toHaveValue("spades");
    const cardProbabilities = splitDetails.locator(".advisor-card-probabilities");
    await expect(cardProbabilities.locator("thead th")).toHaveCount(14);
    await expect(cardProbabilities.locator("tbody tr")).toHaveCount(4);
    await expect(cardProbabilities.locator("tbody tr td")).toHaveCount(52);
    await expect(cardProbabilities.locator(".advisor-card-probability-estimate")).toHaveCount(25);
    await expect(cardProbabilities.locator(".advisor-card-probability-known")).toHaveCount(27);
    await expect(cardProbabilities.locator("caption")).toContainText("remaining unseen card");
    await expect(splitDetails.locator(".advisor-card-probability-legend"))
        .toHaveAttribute("aria-label", /50 percent.*100 percent/);
    await expect(cardProbabilities.locator(".advisor-card-probability-estimate").first())
        .toHaveAttribute("style", /background-color/);
    await expect(splitDetails.locator(".advisor-split-results")).toHaveCount(0);
    await suitSelect.selectOption("hearts");
    await expect(splitDetails.getByRole("list", { name: "Hearts split distribution" })).toBeVisible();
    await page.locator("#advisor-samples").fill("1001");
    await page.locator("#advisor-samples").press("Enter");
    await expect(page.locator("#advisor-samples-error")).toContainText("between 1 and 1000");
    await page.locator("#advisor-samples").fill("300");
    await page.locator("#advisor-samples").press("Enter");
    await expect(page.locator(".advisor-analysis [role=status]")).toContainText("300/300");
    await expect(page.locator(".advisor-analysis [role=status]")).toContainText("Analysis complete.");
    await expect(splitDetails).toHaveAttribute("open", "");
    await expect(page.locator(".advisor-analysis")).toContainText("Effective sample size: 300.0 / 300.");
    await splitDetails.locator("summary").click();
    await expect(splitDetails).not.toHaveAttribute("open", "");
    await page.locator("#advisor-belief-model").selectOption("uniform");
    await expect(page.locator(".advisor-analysis [role=status]")).toContainText("Analysis complete.");
    await expect(splitDetails).not.toHaveAttribute("open", "");
    await expect(page.locator(".advisor-analysis")).toContainText("uniform hard constraints");
    expect(errors).toEqual([]);
});

test("browser model-guided sampler uses an optional step decoder when present", async ({ page }) => {
    await page.context().route("**/models/belief/manifest.json", (route) =>
        route.fulfill({ path: "e2e/fixtures/belief/manifest.json", contentType: "application/json" }));
    await page.context().route("**/models/belief/*.onnx", async (route) => {
        const name = new URL(route.request().url()).pathname.split("/").pop();
        if (name !== "encoder.onnx" && name !== "decoder.onnx" && name !== "stepDecoder.onnx") {
            await route.abort();
            return;
        }
        await route.fulfill({
            path: `e2e/fixtures/belief/${name}`,
            contentType: "application/octet-stream",
        });
    });
    await openApp(page);
    await startAdvisor(page);
    await page.locator("#advisor-belief-model").selectOption("learned");
    await expect(page.locator(".advisor-analysis [role=status]")).toContainText("Analysis complete.");
    await expect(page.locator(".advisor-analysis")).toContainText("Sampling: model-guided draws (equal weights)");
    await expect(page.locator(".advisor-analysis")).toContainText("Effective sample size: 200.0 / 200.");
    await expect(page.locator(".advisor-analysis")).toContainText("TEST FIXTURE");
    await page.locator("#advisor-samples").fill("1000");
    await page.locator("#advisor-samples").press("Enter");
    await expect(page.locator(".advisor-analysis [role=status]")).toContainText("1000/1000", { timeout: 60_000 });
    await expect(page.locator(".advisor-analysis [role=status]")).toContainText("Analysis complete.");
    await expect(page.locator(".advisor-analysis")).toContainText("Effective sample size: 1000.0 / 1000.");
});
