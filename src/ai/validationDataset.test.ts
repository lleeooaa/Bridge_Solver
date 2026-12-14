import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
    createEmptyHands, DIRECTIONS, RANKS, SUITS,
    type Contract, type Direction, type Hands, type PlayedCard, type Rank, type Suit,
} from "../bridge";
import { buildPlayState, getLegalCards } from "../play";
import exampleDeals from "./exampleDeals.json";
import {
    getRemainingValidationHand, getValidationDealId, indexValidationDeals, pickRandomExampleDeal,
    pickRandomIndexedValidationDeal, pickRandomValidationDeal, readValidationDeal, readValidationRecord,
} from "./validationDataset";

const contract: Contract = { level: 1, strain: "no-trump", declarer: "West", doubling: "undoubled" };

const createHands = (differentDeal = false): Hands => {
    const hands = createEmptyHands();
    for (let card = 0; card < 52; card += 1) {
        const seat = DIRECTIONS[Math.floor(card / 13)];
        const suit = SUITS[Math.floor(card / 13)];
        const rank = RANKS[card % 13];
        if (seat === undefined || suit === undefined || rank === undefined) {
            throw new Error("Could not create a test deal.");
        }
        hands[seat][suit].push(rank);
    }
    if (differentDeal) {
        const northSpade = hands.North.spades.pop();
        const eastHeart = hands.East.hearts.pop();
        if (northSpade === undefined || eastHeart === undefined) throw new Error("Could not vary the test deal.");
        hands.North.hearts.push(eastHeart);
        hands.East.spades.push(northSpade);
    }
    return hands;
};

const cardId = (suit: Suit, rank: Rank): number =>
    SUITS.indexOf(suit) * 13 + RANKS.indexOf(rank);

const createRecord = (
    hands: Hands,
    variation: number,
    options: { readonly contract?: Contract; readonly dealer?: Direction; readonly auction?: readonly string[] } = {},
): Record<string, unknown> => {
    const recordContract = options.contract ?? contract;
    const input = { hands, contract: recordContract };
    const plays: PlayedCard[] = [];
    let state = buildPlayState(input, plays);
    while (!state.isComplete) {
        const legalCards = getLegalCards(state);
        const card = legalCards[(plays.length + variation) % legalCards.length];
        if (card === undefined) throw new Error("Could not finish a test play.");
        plays.push({ player: state.playerToMove, card });
        state = buildPlayState(input, plays);
    }

    const serializedHands: Record<string, number[]> = {};
    for (const seat of DIRECTIONS) {
        serializedHands[seat] = SUITS.flatMap((suit) =>
            hands[seat][suit].map((rank) => cardId(suit, rank))).sort((left, right) => left - right);
    }
    return {
        schema: "bridge-human-play/v2",
        hands: serializedHands,
        dealer: options.dealer ?? "West",
        vulnerability: "none",
        auction: options.auction ?? ["1NT", "P", "P", "P"],
        plays: plays.map((play) => ({ player: play.player, card: cardId(play.card.suit, play.card.rank) })),
        claim: null,
        metadata: { variation },
    };
};

const datasetFiles = (records: readonly Record<string, unknown>[], checksum?: string): File[] => {
    const shardName = "validation-000000.jsonl";
    const contents = `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
    const shard = new File([contents], shardName, { type: "application/x-ndjson" });
    const sha256 = checksum ?? createHash("sha256").update(contents).digest("hex");
    const manifest = {
        schema: "bridge-human-play-dataset/v2",
        splits: { validation: { shards: [{ file: shardName, sha256 }] } },
    };
    return [new File([JSON.stringify(manifest)], "manifest.json"), shard];
};

describe("local validation dataset picker", () => {
    it("validates and randomly selects one of ten bundled complete bridge records", async () => {
        expect(exampleDeals.records).toHaveLength(10);
        const selections = await Promise.all(exampleDeals.records.map((record) => readValidationRecord(record, 10)));
        expect(new Set(selections.map(({ sample }) => sample.dealId)).size).toBe(10);
        for (const { sample } of selections) {
            expect(sample.auction.length).toBeGreaterThan(0);
            expect(sample.openingLead.player).toBeDefined();
            expect(sample.eligibleDeals).toBe(10);
        }

        const picked = await pickRandomExampleDeal(exampleDeals.records, { random: () => 0.99 });
        expect(picked.sample.dealId).toBe(selections[9]?.sample.dealId);
        expect(picked.sample.eligibleDeals).toBe(10);
    });

    it("reconstructs remaining validation cards from consistent defender plays", async () => {
        const record = exampleDeals.records[0];
        if (record === undefined) throw new Error("Missing bundled validation record.");
        const selection = await readValidationRecord(record, exampleDeals.records.length);
        const openingLead = selection.sample.openingLead;
        const remainingHand = getRemainingValidationHand(selection.fullInformation, openingLead.player, [openingLead]);
        if (remainingHand === null) throw new Error("The recorded opening lead must be held by its leader.");
        expect(remainingHand[openingLead.card.suit]).not.toContain(openingLead.card.rank);
        expect(SUITS.reduce((total, suit) => total + remainingHand[suit].length, 0)).toBe(12);

        const impossibleCard = SUITS.flatMap((suit) =>
            RANKS.filter((rank) => !selection.fullInformation.hands[openingLead.player][suit].includes(rank))
                .map((rank) => ({ suit, rank })),
        )[0];
        if (impossibleCard === undefined) throw new Error("Could not find a card outside the opening leader's hand.");
        expect(getRemainingValidationHand(selection.fullInformation, openingLead.player, [
            { player: openingLead.player, card: impossibleCard },
        ])).toBeNull();
    });

    it("verifies and samples complete deals uniformly by unique deal, preserving only public advisor inputs", async () => {
        const records = [
            createRecord(createHands(), 0),
            createRecord(createHands(), 1),
            createRecord(createHands(true), 0),
        ];
        const randomValues = [0, 0.99, 0.99];
        const selection = await pickRandomValidationDeal(datasetFiles(records), {
            random: () => randomValues.shift() ?? 0.99,
        });

        const { sample } = selection;
        expect(sample.eligibleDeals).toBe(2);
        expect(sample.contract).toEqual(contract);
        expect(sample.context.dealer).toBe("West");
        expect(sample.context.vulnerability).toBe("none");
        expect(sample.auction).toEqual(["1NT", "P", "P", "P"]);
        expect(sample.openingLead.player).toBe("North");
        expect(sample).not.toHaveProperty("hands");
        expect(sample).not.toHaveProperty("plays");
        expect(selection.fullInformation.hands).toHaveProperty("North");
        expect(selection.fullInformation).not.toHaveProperty("recordedPlays");
    });

    it("indexes distinct validation boards in deterministic order and loads a selected record", async () => {
        const records = [
            createRecord(createHands(true), 0),
            createRecord(createHands(), 0),
            createRecord(createHands(), 1),
        ];
        const index = await indexValidationDeals(datasetFiles(records));
        const sortedDealIds = index.options.map(({ dealId }) => dealId).sort();
        expect(index.options.map(({ dealId }) => dealId)).toEqual(sortedDealIds);
        expect(new Set(index.options.map(({ dealId }) => dealId)).size).toBe(2);
        expect(index.eligibleDeals).toBe(2);

        const option = index.options[0];
        if (option === undefined) throw new Error("Missing indexed validation deal.");
        const selection = await readValidationDeal(index, option.recordId);
        expect(selection.sample.dealId).toBe(option.dealId);
        expect(selection.sample.contract).toEqual(option.contract);
        expect(selection.sample.auction).toEqual(option.auction);
        expect(selection.sample.openingLead).toEqual(option.openingLead);
        expect(selection.sample.eligibleDeals).toBe(2);
        expect(await getValidationDealId(selection.fullInformation.hands)).toBe(option.dealId);
    });

    it("keeps alternate auctions for the same deal selectable and weights random picks by unique deal", async () => {
        const alternateContract: Contract = {
            level: 2, strain: "spades", declarer: "East", doubling: "undoubled",
        };
        const targetAuction = ["1NT", "2D", "X", "2S", "P", "P", "P"];
        const targetRecord = createRecord(createHands(), 0, {
            contract: alternateContract,
            dealer: "South",
            auction: targetAuction,
        });
        const index = await indexValidationDeals(datasetFiles([
            createRecord(createHands(), 0),
            targetRecord,
            createRecord(createHands(true), 0),
        ]));

        expect(index.options).toHaveLength(3);
        expect(index.eligibleDeals).toBe(2);
        expect(new Set(index.options.map(({ dealId }) => dealId)).size).toBe(2);
        const targetOption = index.options.find(({ contract: indexedContract }) =>
            indexedContract.level === 2 && indexedContract.strain === "spades");
        if (targetOption === undefined) throw new Error("Missing the alternate-auction validation board.");
        expect(targetOption.auction).toEqual(targetAuction);
        expect(targetOption.dealer).toBe("South");
        expect(targetOption.openingLead.player).toBe("South");

        const selection = await readValidationDeal(index, targetOption.recordId);
        expect(selection.sample.contract).toEqual(alternateContract);
        expect(selection.sample.auction).toEqual(targetAuction);
        expect(selection.sample.openingLead.player).toBe("South");
        expect(selection.sample.eligibleDeals).toBe(2);

        const randomValues = [0, 0.99];
        const randomSelection = await pickRandomIndexedValidationDeal(index, {
            random: () => randomValues.shift() ?? 0.99,
        });
        expect(randomSelection.recordId).toBe(targetOption.recordId);
        expect(randomSelection.sample.eligibleDeals).toBe(2);
        const otherDealOption = index.options.find(({ dealId }) => dealId !== targetOption.dealId);
        if (otherDealOption === undefined) throw new Error("Missing the second unique validation deal.");
        const evenlyWeightedSelection = await pickRandomIndexedValidationDeal(index, { random: () => 0.5 });
        expect(evenlyWeightedSelection.recordId).toBe(otherDealOption.recordId);
    });

    it("rejects a changed or incomplete validation shard instead of sampling it", async () => {
        const files = datasetFiles([createRecord(createHands(), 0)], "0".repeat(64));
        await expect(pickRandomValidationDeal(files)).rejects.toThrow(/checksum mismatch/i);
    });
});
