import { describe, expect, it } from "vitest";
import {
    createEmptyHands,
    DIRECTIONS,
    parseHandNotation,
    RANKS,
    SUITS,
    type Hand,
} from "./bridge";
import {
    advanceAuctionState,
    createAuctionState,
    generateAuction,
    getAuctionContract,
    suggestNextCall,
    suggestOpeningCall,
    type PublicAuctionCall,
} from "./auction";

const hand = (notation: string): Hand => {
    const parsed = parseHandNotation(notation);
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.hand;
};

const replayAuction = (calls: readonly PublicAuctionCall[]) => {
    let state = createAuctionState(calls[0]?.player ?? "North");
    for (const entry of calls) {
        const transition = advanceAuctionState(state, entry);
        if (transition.kind === "invalid") throw new Error(transition.message);
        state = transition.state;
    }
    return state;
};

const deal = (): ReturnType<typeof createEmptyHands> => {
    const hands = createEmptyHands();
    const notations = {
        North: "9.JT986.KQ82.A54",
        East: "Q7652.32.JT.KT63",
        South: "KT843.K74.A7.J98",
        West: "AJ.AQ5.96543.Q72",
    };

    for (const seat of DIRECTIONS) {
        hands[seat] = hand(notations[seat]);
    }

    return hands;
};

const createSeededDeal = (seed: number): ReturnType<typeof createEmptyHands> => {
    let state = seed >>> 0;
    const random = (): number => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0x100000000;
    };
    const cards = SUITS.flatMap((suit) => RANKS.map((rank) => ({ suit, rank })));
    for (let index = cards.length - 1; index > 0; index -= 1) {
        const swapIndex = Math.floor(random() * (index + 1));
        const current = cards[index];
        const swap = cards[swapIndex];
        if (current !== undefined && swap !== undefined) {
            cards[index] = swap;
            cards[swapIndex] = current;
        }
    }

    const hands = createEmptyHands();
    cards.forEach(({ suit, rank }, index) => {
        const seat = DIRECTIONS[Math.floor(index / 13)];
        if (seat !== undefined) hands[seat][suit].push(rank);
    });
    return hands;
};

const samePartnership = (left: (typeof DIRECTIONS)[number], right: (typeof DIRECTIONS)[number]): boolean =>
    DIRECTIONS.indexOf(left) % 2 === DIRECTIONS.indexOf(right) % 2;

const contractOrder = (call: string): number | null => {
    const match = /^([1-7])(C|D|H|S|NT)$/.exec(call);
    if (match === null) return null;
    const level = Number(match[1]);
    const strain = match[2];
    const strainOrder = ["C", "D", "H", "S", "NT"].indexOf(strain ?? "");
    return strainOrder < 0 ? null : (level - 1) * 5 + strainOrder;
};

const isAuctionCallLegal = (
    player: (typeof DIRECTIONS)[number],
    call: string,
    history: readonly { readonly player: (typeof DIRECTIONS)[number]; readonly call: string }[],
): boolean => {
    if (call === "P") return true;
    const lastAction = [...history].reverse().find((entry) => entry.call !== "P");
    const lastBid = [...history].reverse().find((entry) => contractOrder(entry.call) !== null);
    if (call === "X") {
        return lastBid !== undefined &&
            lastAction?.call !== "X" &&
            lastAction?.call !== "XX" &&
            !samePartnership(player, lastBid.player);
    }
    if (call === "XX") {
        return lastAction?.call === "X" &&
            lastBid !== undefined &&
            !samePartnership(player, lastAction.player) &&
            samePartnership(player, lastBid.player);
    }
    const proposedOrder = contractOrder(call);
    const lastOrder = lastBid === undefined ? null : contractOrder(lastBid.call);
    return proposedOrder !== null &&
        (lastOrder === null || proposedOrder > lastOrder);
};

describe("2/1 auction opening rules", () => {
    it("opens a balanced 15-17 hand 1NT, including a five-card major", () => {
        expect(suggestOpeningCall(hand("AKQ32.KJ2.A43.54"))).toMatchObject({
            kind: "call",
            call: "1NT",
            basis: "handbook",
        });
    });

    it("applies the direct balanced NT ranges before strong 2C", () => {
        expect(suggestOpeningCall(hand("AKQJ.KQJ.AKQ.543"))).toMatchObject({
            kind: "call",
            call: "3NT",
        });
        expect(suggestOpeningCall(hand("AKQ2.KJ3.AQ2.KJ3"))).toMatchObject({
            kind: "call",
            call: "2C",
        });
    });

    it("uses 2C for unbalanced 22+ HCP without relying on the winner-count trigger", () => {
        expect(suggestOpeningCall(hand("AKQJ2.AKQ3.A.542"))).toMatchObject({
            kind: "call",
            call: "2C",
        });
    });

    it("prefers the longest eligible suit while honoring the handbook's ties", () => {
        expect(suggestOpeningCall(hand("AKQJ2.AKQJ2.32.4"))).toMatchObject({
            kind: "call",
            call: "1S",
        });
        expect(suggestOpeningCall(hand("32.AKQ54.KQJ987.-"))).toMatchObject({
            kind: "call",
            call: "1H",
        });
        expect(suggestOpeningCall(hand("AKQ2.KQ3.A43.J43"))).toMatchObject({
            kind: "call",
            call: "1C",
        });
        expect(suggestOpeningCall(hand("KQ32.3.KQ32.KQ32"))).toMatchObject({
            kind: "call",
            call: "1D",
        });
    });

    it("uses suit order and marked suit quality to break equal-length major ties", () => {
        expect(suggestOpeningCall(hand("KQ9876.KQ9876.A.-"))).toMatchObject({
            kind: "call",
            call: "1S",
        });
        expect(suggestOpeningCall(hand("KQ9876.AKQJT9.A.-"))).toMatchObject({
            kind: "call",
            call: "1H",
            basis: "inferred",
        });
        expect(suggestOpeningCall(hand("J9876.AKQ32.A.32"))).toMatchObject({
            kind: "call",
            call: "1S",
            basis: "handbook",
        });
    });

    it("uses the approved five-card-major fallback when a balanced minor is unavailable", () => {
        expect(suggestOpeningCall(hand("AKQ32.KQ2.A43.54"))).toMatchObject({
            kind: "call",
            call: "1S",
        });
    });

    it("opens weak twos with exactly six cards and three-level preempts with exactly seven", () => {
        expect(suggestOpeningCall(hand("AKQ987.2.32.4567"))).toMatchObject({
            kind: "call",
            call: "2S",
        });
        expect(suggestOpeningCall(hand("AKQ9876.2.32.345"))).toMatchObject({
            kind: "call",
            call: "3S",
        });
    });

    it("uses the higher-ranking suit for equal-length weak-two choices", () => {
        expect(suggestOpeningCall(hand("KQ9876.KQ9876.-.2"))).toMatchObject({
            kind: "call",
            call: "2S",
        });
    });
});

describe("LW handbook response alignment", () => {
    it("responds 1D over 1C with four diamonds and accepts 1D-2C with four clubs", () => {
        expect(suggestNextCall(hand("K32.Q32.AJ32.543"), "South", [
            { player: "North", call: "1C" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "1D" });

        expect(suggestNextCall(hand("K32.Q32.J32.AK43"), "South", [
            { player: "North", call: "1D" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2C" });
    });

    it("uses the sequence-specific 1D opener rebids", () => {
        const openerHand = hand("J43.32.KQ32.AK32");

        expect(suggestNextCall(openerHand, "North", [
            { player: "North", call: "1D" },
            { player: "East", call: "P" },
            { player: "South", call: "1H" },
            { player: "West", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2C", basis: "handbook" });

        expect(suggestNextCall(openerHand, "North", [
            { player: "North", call: "1D" },
            { player: "East", call: "P" },
            { player: "South", call: "1NT" },
            { player: "West", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2C", basis: "handbook" });

        expect(suggestNextCall(hand("AK72.KQ3.A8765.4"), "North", [
            { player: "North", call: "1D" },
            { player: "East", call: "P" },
            { player: "South", call: "2C" },
            { player: "West", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2D", basis: "handbook" });
    });

    it("uses the documented Bergen ranges and weak jump shift after 1H", () => {
        expect(suggestNextCall(hand("Q32.K432.J32.K32"), "South", [
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "3D" });

        expect(suggestNextCall(hand("Q32.Q432.A32.A32"), "South", [
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "3C" });

        expect(suggestNextCall(hand("KQ9876.32.432.32"), "South", [
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2S" });

        expect(suggestNextCall(hand("KQ.KJ432.A32.432"), "North", [
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
            { player: "South", call: "2S" },
            { player: "West", call: "P" },
        ])).toMatchObject({ kind: "call", call: "P" });
    });

    it("bids 1S directly over 1H with four or more spades", () => {
        expect(suggestNextCall(hand("KQ987.32.A432.32"), "South", [
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "1S", basis: "handbook" });

        expect(suggestNextCall(hand("KQ32.32.AQ432.32"), "South", [
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "1S", basis: "handbook" });

        expect(suggestNextCall(hand("KQ32.J9876.32.32"), "South", [
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "1S", basis: "handbook" });
    });

    it("accepts a four-card minor in a major-suit 2/1 response", () => {
        expect(suggestNextCall(hand("J43.32.KQ32.AK32"), "South", [
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2C", basis: "handbook" });
    });

    it("applies the 1NT five-five major priorities and minor-suit Stayman", () => {
        expect(suggestNextCall(hand("KQ987.AQJ87.32.3"), "South", [
            { player: "North", call: "1NT" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2D" });

        expect(suggestNextCall(hand("KQ987.QJ987.32.3"), "South", [
            { player: "North", call: "1NT" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2H" });

        expect(suggestNextCall(hand("A.32.KQ32.AKJ987"), "South", [
            { player: "North", call: "1NT" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2S" });
    });

    it("shows hearts first after Stayman when opener holds both four-card majors", () => {
        expect(suggestNextCall(hand("AK32.AQ32.K32.32"), "North", [
            { player: "North", call: "1NT" },
            { player: "East", call: "P" },
            { player: "South", call: "2C" },
            { player: "West", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2H" });
    });

    it("uses a two-level forcing new suit over a weak two and does not make it game-forcing", () => {
        expect(suggestNextCall(hand("AKQJ98.A2.K32.32"), "South", [
            { player: "North", call: "2H" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2S" });

        const weakTwoState = replayAuction([
            { player: "North", call: "2H" },
            { player: "East", call: "P" },
            { player: "South", call: "2S" },
        ]);
        expect(weakTwoState.partnerships.NS.force).toMatchObject({
            kind: "one-round",
            responder: "North",
        });
        expect(weakTwoState.hcpRanges.South).toEqual({ lowerBound: 16, upperBound: 40 });

        const weakJumpShiftState = replayAuction([
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
            { player: "South", call: "2S" },
            { player: "West", call: "P" },
        ]);
        expect(weakJumpShiftState.partnerships.NS.force).toBeNull();
        expect(weakJumpShiftState.hcpRanges.South).toEqual({ lowerBound: 4, upperBound: 8 });
        expect(advanceAuctionState(weakJumpShiftState, { player: "North", call: "P" }).kind)
            .toBe("valid");
    });

    it("answers a doubled weak two with Ogust rather than a Lebensohl relay", () => {
        const auction: PublicAuctionCall[] = [
            { player: "North", call: "2H" },
            { player: "East", call: "X" },
            { player: "South", call: "2NT" },
            { player: "West", call: "P" },
        ];
        expect(suggestNextCall(hand("32.AKQ765.32.432"), "North", auction)).toMatchObject({
            kind: "call",
            call: "3NT",
            explanation: expect.stringMatching(/Ogust/i),
        });
    });

    it("treats a double over 4H as takeout and a 2D Reverse Cappelletti response as forced", () => {
        expect(suggestNextCall(hand("AK32.2.AK32.Q32"), "East", [
            { player: "North", call: "4H" },
        ])).toMatchObject({
            kind: "call",
            call: "X",
            explanation: expect.stringMatching(/takeout/i),
        });

        expect(suggestNextCall(hand("K32.Q32.J432.K32"), "West", [
            { player: "North", call: "1NT" },
            { player: "East", call: "2D" },
            { player: "South", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2H" });
    });

    it("uses the 1H-(2S) negative-double values range", () => {
        const auction: PublicAuctionCall[] = [
            { player: "North", call: "1H" },
            { player: "East", call: "2S" },
        ];
        expect(suggestNextCall(hand("32.K32.AQ32.Q32"), "South", auction)).toMatchObject({
            kind: "call",
            call: "X",
        });

        expect(replayAuction([
            ...auction,
            { player: "South", call: "X" },
        ]).hcpRanges.South).toEqual({ lowerBound: 10, upperBound: 40 });

        expect(suggestNextCall(hand("KQ32.32.QJ32.K32"), "South", auction)).toMatchObject({
            kind: "call",
            call: "2NT",
        });
        expect(replayAuction([
            ...auction,
            { player: "South", call: "2NT" },
        ]).shapeRanges.South.balanced).toBe(true);
    });

    it("rebids the takeout-doubled major at the handbook level", () => {
        expect(suggestNextCall(hand("KQ32.KQ32.Q3.A32"), "East", [
            { player: "North", call: "1D" },
            { player: "East", call: "X" },
            { player: "South", call: "P" },
            { player: "West", call: "1H" },
            { player: "North", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2H" });
    });

    it("answers RKCB interference at 5D using DOPI", () => {
        expect(suggestNextCall(hand("KQ9872.A32.KQ.Q3"), "North", [
            { player: "North", call: "1S" },
            { player: "East", call: "P" },
            { player: "South", call: "2S" },
            { player: "West", call: "P" },
            { player: "North", call: "3S" },
            { player: "East", call: "P" },
            { player: "South", call: "4NT" },
            { player: "West", call: "5D" },
        ])).toMatchObject({ kind: "call", call: "5H" });
    });

    it("records the notrump invitation and quantitative ranges exactly", () => {
        expect(replayAuction([
            { player: "North", call: "1NT" },
            { player: "East", call: "P" },
            { player: "South", call: "2NT" },
        ]).hcpRanges.South).toEqual({ lowerBound: 8, upperBound: 9 });

        expect(replayAuction([
            { player: "North", call: "1NT" },
            { player: "East", call: "P" },
            { player: "South", call: "4NT" },
        ]).hcpRanges.South).toEqual({ lowerBound: 16, upperBound: 17 });
    });
});

describe("public auction constraints", () => {
    it("uses an opening pass to narrow a later natural overcall", () => {
        const auction = [
            { player: "North" as const, call: "P" as const },
            { player: "East" as const, call: "1D" as const },
            { player: "South" as const, call: "P" as const },
            { player: "West" as const, call: "P" as const },
        ];
        const state = replayAuction(auction);

        expect(state.hcpRanges.North).toEqual({ lowerBound: 0, upperBound: 11 });
        expect(state.hcpRanges.East).toEqual({ lowerBound: 12, upperBound: 21 });
        expect(suggestNextCall(hand("J53.AKJ73.8.T943"), "North", state)).toMatchObject({
            kind: "call",
            call: "1H",
        });

        const transition = advanceAuctionState(state, { player: "North", call: "1H" });
        expect(transition.kind).toBe("valid");
        if (transition.kind === "valid") {
            expect(transition.state.hcpRanges.North).toEqual({ lowerBound: 9, upperBound: 11 });
            expect(transition.state.shapeRanges.North.suitLengths.hearts)
                .toEqual({ lowerBound: 5, upperBound: 13 });
        }
    });

    it("tracks suit lengths promised by natural openings, overcalls, and raises", () => {
        const state = replayAuction([
            { player: "North", call: "P" },
            { player: "East", call: "1D" },
            { player: "South", call: "1S" },
            { player: "West", call: "3D" },
        ]);

        expect(state.shapeRanges.East.suitLengths.diamonds.lowerBound).toBe(3);
        expect(state.shapeRanges.South.suitLengths.spades.lowerBound).toBe(5);
        expect(state.shapeRanges.West.suitLengths.diamonds.lowerBound).toBe(4);
    });

    it("adds one card for each natural same-player suit rebid, excluding support and inverted minors", () => {
        const secondNaturalHeartCall = replayAuction([
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
            { player: "South", call: "1NT" },
            { player: "West", call: "P" },
            { player: "North", call: "2H" },
        ]);
        expect(secondNaturalHeartCall.shapeRanges.North.suitLengths.hearts.lowerBound).toBe(6);

        const thirdNaturalHeartCall = replayAuction([
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
            { player: "South", call: "1NT" },
            { player: "West", call: "P" },
            { player: "North", call: "2H" },
            { player: "East", call: "P" },
            { player: "South", call: "2NT" },
            { player: "West", call: "P" },
            { player: "North", call: "3H" },
        ]);
        expect(thirdNaturalHeartCall.shapeRanges.North.suitLengths.hearts.lowerBound).toBe(7);

        const supportRaises = replayAuction([
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
            { player: "South", call: "2H" },
            { player: "West", call: "P" },
            { player: "North", call: "3H" },
            { player: "East", call: "P" },
            { player: "South", call: "4H" },
            { player: "West", call: "P" },
        ]);
        expect(supportRaises.shapeRanges.South.suitLengths.hearts.lowerBound).toBe(3);

        const invertedMinor = replayAuction([
            { player: "North", call: "1C" },
            { player: "East", call: "P" },
            { player: "South", call: "2C" },
            { player: "West", call: "P" },
            { player: "North", call: "3C" },
        ]);
        expect(invertedMinor.shapeRanges.North.suitLengths.clubs.lowerBound).toBe(3);
    });
});

describe("auction generation", () => {
    it("derives the final contract, declarer, and doubling from the auction", () => {
        expect(getAuctionContract([
            { player: "North", call: "1H", explanation: "", basis: "handbook" },
            { player: "East", call: "X", explanation: "", basis: "handbook" },
            { player: "South", call: "XX", explanation: "", basis: "handbook" },
            { player: "West", call: "P", explanation: "", basis: "handbook" },
            { player: "North", call: "P", explanation: "", basis: "handbook" },
            { player: "East", call: "P", explanation: "", basis: "handbook" },
        ])).toEqual({
            level: 1,
            strain: "hearts",
            declarer: "North",
            doubling: "redoubled",
        });
        expect(getAuctionContract([])).toBeNull();
    });

    it("uses the natural suit-order rule for equal-length major responses", () => {
        expect(suggestNextCall(hand("KQ9876.KQ9876.2.-"), "South", [
            { player: "North", call: "1C" },
            { player: "East", call: "P" },
        ])).toMatchObject({
            kind: "call",
            call: "1S",
        });

        expect(suggestNextCall(hand("234567.AKQJT9.2.-"), "South", [
            { player: "North", call: "1C" },
            { player: "East", call: "P" },
        ])).toMatchObject({
            kind: "call",
            call: "1H",
            basis: "inferred",
        });

        expect(suggestNextCall(hand("KQ32.KJ32.Q32.A2"), "South", [
            { player: "North", call: "1C" },
            { player: "East", call: "P" },
        ])).toMatchObject({
            kind: "call",
            call: "1H",
        });
    });

    it("offers a handbook 2/1 response as game-forcing", () => {
        expect(suggestNextCall(hand("KQ.AJ32.AKQ98.32"), "South", [
            { player: "North", call: "1S" },
            { player: "East", call: "P" },
        ])).toMatchObject({
            kind: "call",
            call: "2D",
            basis: "handbook",
        });
    });

    it("chooses 1S first on an equal five-five major response", () => {
        expect(suggestNextCall(hand("J9876.AKQ32.A.32"), "South", [
            { player: "North", call: "1C" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "1S", basis: "handbook" });
    });

    it("uses fit-support points for major raises only after an eight-card fit is known", () => {
        const openingAuction: PublicAuctionCall[] = [
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
        ];
        const voidHand = hand("QJ32.543.987654.-");
        const singletonHand = hand("QJ32.654.Q9876.5");
        const noEightCardFitHand = hand("QJ32.54.9876543.-");

        expect(suggestNextCall(voidHand, "South", openingAuction)).toMatchObject({
            kind: "call",
            call: "2H",
            explanation: expect.stringMatching(/6 support points/i),
        });
        expect(suggestNextCall(singletonHand, "South", openingAuction)).toMatchObject({
            kind: "call",
            call: "2H",
            explanation: expect.stringMatching(/6 support points/i),
        });
        expect(suggestNextCall(noEightCardFitHand, "South", openingAuction)).toMatchObject({
            kind: "call",
            call: "P",
        });

        const afterRaise = replayAuction([
            ...openingAuction,
            { player: "South", call: "2H" },
            { player: "West", call: "P" },
            { player: "North", call: "2NT" },
            { player: "East", call: "P" },
        ]);
        expect(afterRaise.hcpRanges.South).toEqual({ lowerBound: 0, upperBound: 9 });
        expect(suggestNextCall(voidHand, "South", afterRaise).kind).not.toBe("unsupported");
    });

    it("prefers notrump to an eight-card major fit when both hands are known balanced", () => {
        const state = replayAuction([
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
            { player: "South", call: "2H" },
            { player: "West", call: "P" },
            { player: "North", call: "2NT" },
            { player: "East", call: "P" },
        ]);

        expect(state.shapeRanges.North.balanced).toBe(true);
        expect(suggestNextCall(hand("K32.Q32.J432.K32"), "South", state)).toMatchObject({
            kind: "call",
            call: "3NT",
        });
    });

    describe("remaining handbook constructive conventions", () => {
        it("uses a one-level overcall with the handbook's range, suit length, and honors", () => {
            expect(suggestNextCall(hand("KQ987.A32.KQ2.54"), "East", [
                { player: "North", call: "1C" },
            ])).toMatchObject({
                kind: "call",
                call: "1S",
                basis: "handbook",
            });
        });

        it("breaks equal-length natural overcalls by suit quality, then suit order", () => {
            expect(suggestNextCall(hand("KQ987.2.KQ987.43"), "East", [
                { player: "North", call: "1C" },
            ])).toMatchObject({
                kind: "call",
                call: "1S",
            });
            expect(suggestNextCall(hand("KQ987.2.AKQJT.43"), "East", [
                { player: "North", call: "1C" },
            ])).toMatchObject({
                kind: "call",
                call: "1D",
                basis: "inferred",
            });
        });

        it("avoids a natural rebid in the opponent's suit when another suit is available", () => {
            expect(suggestNextCall(hand("AKQ32.2.32.KQ543"), "South", [
                { player: "West", call: "1D" },
                { player: "North", call: "1H" },
                { player: "East", call: "P" },
            ])).toMatchObject({
                kind: "call",
                call: "1S",
            });

            expect(suggestNextCall(hand("AKQ32.32.4.KQ543"), "South", [
                { player: "West", call: "1S" },
                { player: "North", call: "2H" },
                { player: "East", call: "P" },
            ])).toMatchObject({
                kind: "call",
                call: "3C",
            });
        });

        it("uses takeout double with opening strength and support for the unbid suits", () => {
            expect(suggestNextCall(hand("KQ2.3.AK32.A432"), "East", [
                { player: "North", call: "1H" },
            ])).toMatchObject({
                kind: "call",
                call: "X",
            });
        });

        it("does not make a Lightner double from an unbid long side suit alone", () => {
            expect(suggestNextCall(hand("KQ9876.AKJ98.32.-"), "North", [
                { player: "North", call: "1S" },
                { player: "East", call: "P" },
                { player: "South", call: "P" },
                { player: "West", call: "7D" },
            ])).toMatchObject({
                kind: "call",
                call: "P",
            });
        });

        it("uses a negative double after an opponent overcall", () => {
            expect(suggestNextCall(hand("32.AKJ2.Q43.KQ32"), "South", [
                { player: "North", call: "1C" },
                { player: "East", call: "1S" },
            ])).toMatchObject({
                kind: "call",
                call: "X",
            });
        });

        it("prefers a natural five-card major response to a negative double", () => {
            expect(suggestNextCall(hand("AKJ972.965.94.Q6"), "West", [
                { player: "North", call: "P" },
                { player: "East", call: "1D" },
                { player: "South", call: "2C" },
            ])).toMatchObject({
                kind: "call",
                call: "2S",
                explanation: expect.stringMatching(/five-card.*non-forcing.*8-12 HCP/i),
            });
        });

        it("records a negative double as four cards in at least one unbid major", () => {
            const auctionBeforeDouble: PublicAuctionCall[] = [
                { player: "North", call: "P" },
                { player: "East", call: "1D" },
                { player: "South", call: "2C" },
            ];
            const state = replayAuction([
                ...auctionBeforeDouble,
                { player: "West", call: "X" },
            ]);
            const negativeDoubleMeaning = state.publicConstraints.West[0];

            expect(negativeDoubleMeaning).toMatchObject({
                kind: "and",
                constraints: expect.arrayContaining([
                    { kind: "hcp-range", range: { lowerBound: 8, upperBound: null } },
                    {
                        kind: "or",
                        constraints: expect.arrayContaining([
                            {
                                kind: "suit-length-range",
                                suit: "hearts",
                                range: { lowerBound: 4, upperBound: 13 },
                            },
                            {
                                kind: "suit-length-range",
                                suit: "spades",
                                range: { lowerBound: 4, upperBound: 13 },
                            },
                        ]),
                    },
                ]),
            });
            expect(suggestNextCall(
                hand("KQ3.KJ3.KJ43.Q42"),
                "West",
                auctionBeforeDouble,
            )).not.toMatchObject({ kind: "call", call: "X" });
        });

        it("uses natural opener major rebids across direct negative-double auctions", () => {
            const cases: Array<{
                readonly auction: PublicAuctionCall[];
                readonly east: Hand;
            }> = [
                {
                    auction: [
                        { player: "North", call: "P" },
                        { player: "East", call: "1D" },
                        { player: "South", call: "2C" },
                        { player: "West", call: "X" },
                        { player: "North", call: "P" },
                    ],
                    east: hand("T643.AKT3.AJ2.42"),
                },
                {
                    auction: [
                        { player: "North", call: "P" },
                        { player: "East", call: "1C" },
                        { player: "South", call: "2D" },
                        { player: "West", call: "X" },
                        { player: "North", call: "P" },
                    ],
                    east: hand("KJ2.AJ32.K32.432"),
                },
            ];

            for (const { auction, east } of cases) {
                expect(suggestNextCall(east, "East", auction)).toMatchObject({
                    kind: "call",
                    call: "2H",
                    explanation: expect.stringMatching(/natural.*12-14 HCP.*four or more/i),
                });

                const afterRebid = replayAuction([
                    ...auction,
                    { player: "East", call: "2H" },
                ]);
                expect(afterRebid.hcpRanges.East).toEqual({ lowerBound: 12, upperBound: 14 });
                expect(afterRebid.shapeRanges.East.suitLengths.hearts.lowerBound).toBe(4);
            }
        });

        it("shows a general stopper-aware 2NT rebid after a negative double", () => {
            const auction: PublicAuctionCall[] = [
                { player: "North", call: "P" },
                { player: "East", call: "1C" },
                { player: "South", call: "2D" },
                { player: "West", call: "X" },
                { player: "North", call: "P" },
            ];
            const east = hand("KJ3.QJ2.KJ3.K432");

            expect(suggestNextCall(east, "East", auction)).toMatchObject({
                kind: "call",
                call: "2NT",
                explanation: expect.stringMatching(/balanced 13-14 HCP.*diamonds/i),
            });

            const afterRebid = replayAuction([
                ...auction,
                { player: "East", call: "2NT" },
            ]);
            expect(afterRebid.hcpRanges.East).toEqual({ lowerBound: 13, upperBound: 14 });
            expect(afterRebid.shapeRanges.East.balanced).toBe(true);
        });

        it("does not promote a negative-double rebid after later interference", () => {
            const cases: Array<{
                readonly auction: PublicAuctionCall[];
                readonly east: Hand;
            }> = [
                {
                    auction: [
                        { player: "North", call: "P" },
                        { player: "East", call: "1D" },
                        { player: "South", call: "2C" },
                        { player: "West", call: "X" },
                        { player: "North", call: "4C" },
                    ],
                    east: hand("T643.AKT3.AJ2.42"),
                },
                {
                    auction: [
                        { player: "North", call: "P" },
                        { player: "East", call: "1C" },
                        { player: "South", call: "2D" },
                        { player: "West", call: "X" },
                        { player: "North", call: "4D" },
                    ],
                    east: hand("KJ2.AJ32.K32.432"),
                },
            ];

            for (const { auction, east } of cases) {
                expect(suggestNextCall(east, "East", auction)).toMatchObject({
                    kind: "unsupported",
                    message: expect.stringMatching(/handbook does not define/i),
                });
            }
        });

        it("treats 2NT over partner's natural overcall as natural, not Ogust", () => {
            const east = hand("QJ.K7532.Q852.Q6");
            const west = hand("AKT8762.6.AT76.A");
            const auction: PublicAuctionCall[] = [
                { player: "North", call: "2H" },
                { player: "East", call: "P" },
                { player: "South", call: "P" },
                { player: "West", call: "2S" },
                { player: "North", call: "P" },
            ];

            expect(suggestNextCall(east, "East", auction)).toMatchObject({
                kind: "call",
                call: "2NT",
                explanation: expect.stringMatching(/natural/i),
            });

            const afterNaturalInvite = replayAuction([
                ...auction,
                { player: "East", call: "2NT" },
                { player: "South", call: "P" },
            ]);
            expect(afterNaturalInvite.partnerships.EW.inquiry).toBeNull();
            expect(suggestNextCall(west, "West", afterNaturalInvite)).toMatchObject({
                kind: "call",
                call: "3S",
                explanation: expect.not.stringMatching(/Ogust/i),
            });

            const afterNaturalRebid = replayAuction([
                ...auction,
                { player: "East", call: "2NT" },
                { player: "South", call: "P" },
                { player: "West", call: "3S" },
                { player: "North", call: "P" },
            ]);
            expect(afterNaturalRebid.shapeRanges.West.suitLengths.spades.lowerBound).toBe(6);
            expect(suggestNextCall(east, "East", afterNaturalRebid)).toMatchObject({
                kind: "call",
                call: "4S",
            });
        });

        it("prefers a natural competitive suit response over forcing 1NT", () => {
            const west = hand("873.32.765.AKJ85");
            const auction: PublicAuctionCall[] = [
                { player: "North", call: "P" },
                { player: "East", call: "1H" },
                { player: "South", call: "1S" },
            ];

            expect(suggestNextCall(west, "West", auction)).toMatchObject({
                kind: "call",
                call: "2C",
                basis: "inferred",
                explanation: expect.stringMatching(/non-forcing/i),
            });

            const state = replayAuction([
                ...auction,
                { player: "West", call: "2C" },
            ]);
            expect(state.partnerships.EW.force).toBeNull();
            expect(state.hcpRanges.West).toMatchObject({
                lowerBound: 8,
            });
            expect(state.shapeRanges.West.suitLengths.clubs).toMatchObject({
                lowerBound: 5,
            });

            const balancedResponder = hand("K32.Q2.J432.QJ32");
            expect(suggestNextCall(balancedResponder, "West", auction)).toMatchObject({
                kind: "call",
                call: "1NT",
            });
            const naturalNotrumpState = replayAuction([
                ...auction,
                { player: "West", call: "1NT" },
            ]);
            expect(naturalNotrumpState.partnerships.EW.force).toBeNull();
            expect(naturalNotrumpState.shapeRanges.West.balanced).toBe(true);
        });

        it("routes an advancer after their earlier pass and makes a constructive simple raise", () => {
            expect(suggestNextCall(hand("J962.8.AT92.QT32"), "North", [
                { player: "North", call: "P" },
                { player: "East", call: "1H" },
                { player: "South", call: "1S" },
                { player: "West", call: "2C" },
            ])).toMatchObject({
                kind: "call",
                call: "2S",
            });
        });

        it("can show delayed support after passing over partner's natural overcall", () => {
            expect(suggestNextCall(hand("J962.8.AT92.QT32"), "North", [
                { player: "East", call: "1H" },
                { player: "South", call: "1S" },
                { player: "West", call: "2C" },
                { player: "North", call: "P" },
                { player: "East", call: "2H" },
                { player: "South", call: "2S" },
                { player: "West", call: "P" },
            ])).toMatchObject({
                kind: "call",
                call: "3S",
            });
        });

        it("passes over partner's reached game when no forcing obligation remains", () => {
            expect(suggestNextCall(hand("AKQ543.JT9.QJ8.7"), "South", [
                { player: "North", call: "P" },
                { player: "East", call: "1H" },
                { player: "South", call: "1S" },
                { player: "West", call: "1NT" },
                { player: "North", call: "P" },
                { player: "East", call: "2H" },
                { player: "South", call: "2S" },
                { player: "West", call: "P" },
                { player: "North", call: "4S" },
                { player: "East", call: "P" },
            ])).toMatchObject({
                kind: "call",
                call: "P",
            });
        });

        it("responds to takeout doubles and continues after partner's response", () => {
            expect(suggestNextCall(hand("KQ32.A32.432.432"), "West", [
                { player: "North", call: "1H" },
                { player: "East", call: "X" },
                { player: "South", call: "P" },
            ])).toMatchObject({
                kind: "call",
                call: "2S",
            });

            expect(suggestNextCall(hand("AK32.K32.Q32.A32"), "East", [
                { player: "North", call: "1H" },
                { player: "East", call: "X" },
                { player: "South", call: "P" },
                { player: "West", call: "2S" },
                { player: "North", call: "P" },
            ])).toMatchObject({
                kind: "call",
                call: "3S",
            });
        });

        it("continues the normal overcall sequence before public HCP bounds force game", () => {
            const overcaller = hand("KQ.KJ9876.AK32.5");
            const advancer = hand("AKT98.43.KQ32.54");
            const auction: PublicAuctionCall[] = [
                { player: "North", call: "2D" },
                { player: "East", call: "2H" },
                { player: "South", call: "P" },
                { player: "West", call: "2S" },
                { player: "North", call: "P" },
            ];

            expect(suggestNextCall(advancer, "West", auction.slice(0, 3))).toMatchObject({
                kind: "call",
                call: "2S",
            });
            expect(suggestNextCall(overcaller, "East", auction)).toMatchObject({
                kind: "call",
                call: "3H",
                basis: "inferred",
                confidence: "judgment",
                explanation: expect.stringMatching(/not game-forcing/i),
            });

            const state = replayAuction([
                ...auction,
                { player: "East", call: "3H" },
                { player: "South", call: "P" },
            ]);
            expect(state.partnerships.EW.force).toBeNull();
            expect(suggestNextCall(advancer, "West", state)).toMatchObject({
                kind: "call",
                call: "4H",
                explanation: expect.stringMatching(/force to game/i),
            });
            expect(advanceAuctionState(state, { player: "West", call: "3NT" }).kind).toBe("valid");
        });

        it("rejects a hand inconsistent with its publicly shown overcall", () => {
            expect(suggestNextCall(hand("9863.54.AK.QJ854"), "East", [
                { player: "North", call: "2D" },
                { player: "East", call: "2H" },
                { player: "South", call: "P" },
                { player: "West", call: "2S" },
                { player: "North", call: "P" },
            ])).toMatchObject({
                kind: "unsupported",
                message: expect.stringMatching(/public auction implies East has 12-17 HCP/i),
            });
        });

        it("invites game after partner's natural 1NT response to an overcall", () => {
            expect(suggestNextCall(hand("AK3.KJ987.A32.54"), "East", [
                { player: "North", call: "1D" },
                { player: "East", call: "1H" },
                { player: "South", call: "P" },
                { player: "West", call: "1NT" },
                { player: "North", call: "P" },
            ])).toMatchObject({
                kind: "call",
                call: "2NT",
                explanation: expect.stringMatching(/invite/i),
            });
        });

        it("uses Michaels and Unusual 2NT for their two-suited hands", () => {
            expect(suggestNextCall(hand("AKQ32.KQJ32.2.54"), "East", [
                { player: "North", call: "1D" },
            ])).toMatchObject({ kind: "call", call: "2D" });
            expect(suggestNextCall(hand("KQ.A.AKJ32.KQ543"), "East", [
                { player: "North", call: "1H" },
            ])).toMatchObject({ kind: "call", call: "2NT" });
        });

        it("uses Unusual vs Unusual cues and competitive weak-two responses", () => {
            expect(suggestNextCall(hand("A32.KQ32.432.K32"), "South", [
                { player: "North", call: "1C" },
                { player: "East", call: "2C" },
            ])).toMatchObject({
                kind: "call",
                call: "2H",
            });
            expect(suggestNextCall(hand("AK32.AQJ32.32.32"), "South", [
                { player: "North", call: "2H" },
                { player: "East", call: "2S" },
            ])).toMatchObject({
                kind: "call",
                call: "3H",
            });
        });

        it("uses the Lebensohl relay after a 1NT interference", () => {
            const relay = [
                { player: "North" as const, call: "1NT" as const },
                { player: "East" as const, call: "2D" as const },
                { player: "South" as const, call: "2NT" as const },
                { player: "West" as const, call: "P" as const },
            ];
            const openerHand = hand("AKJ2.KQ2.Q32.J32");
            const responderHand = hand("AK32.432.Q32.432");

            expect(suggestOpeningCall(openerHand)).toMatchObject({
                kind: "call",
                call: "1NT",
            });
            expect(suggestNextCall(openerHand, "North", relay)).toMatchObject({
                kind: "call",
                call: "3C",
            });
            expect(suggestNextCall(responderHand, "South", [
                ...relay,
                { player: "North", call: "3C" },
                { player: "East", call: "P" },
            ])).toMatchObject({
                kind: "call",
                call: "3NT",
            });
        });

        it("keeps a natural 3NT response available over a 1NT preemptive overcall", () => {
            const auction: PublicAuctionCall[] = [
                { player: "North", call: "1NT" },
                { player: "East", call: "3D" },
            ];
            const responder = hand("J2.QT65.KT6.AJ54");

            expect(suggestNextCall(responder, "South", auction)).toMatchObject({
                kind: "call",
                call: "3NT",
                explanation: expect.stringContaining("10-15 HCP"),
            });

            const transition = advanceAuctionState(
                replayAuction(auction),
                { player: "South", call: "3NT" },
            );
            if (transition.kind === "invalid") throw new Error(transition.message);
            expect(transition.state.hcpRanges.South).toEqual({ lowerBound: 10, upperBound: 15 });
            expect(transition.state.shapeRanges.South.balanced).toBe(true);

            const hands = createEmptyHands();
            const notations = {
                North: "A94.K94.AQ2.Q632",
                East: "K5.A82.J987543.9",
                South: "J2.QT65.KT6.AJ54",
                West: "QT8763.J73.-.KT87",
            };
            for (const seat of DIRECTIONS) hands[seat] = hand(notations[seat]);
            const generated = generateAuction(hands, "North");

            expect(generated.status).toBe("complete");
            expect(generated.calls.slice(0, 3).map(({ player, call }) => `${player}:${call}`))
                .toEqual(["North:1NT", "East:3D", "South:3NT"]);
            expect(generated.contract).toMatchObject({
                level: 3,
                strain: "no-trump",
                declarer: "North",
            });
        });

        it("prefers a natural 3NT over a legal transfer when interference leaves it available", () => {
            const decision = suggestNextCall(hand("KQ432.Q32.K32.J4"), "South", [
                { player: "North", call: "1NT" },
                { player: "East", call: "2C" },
            ]);
            expect(decision).toMatchObject({
                kind: "call",
                call: "3NT",
                explanation: expect.stringContaining("10-15 HCP"),
            });
        });

        it("treats a partner's three-level suit overcall of 1NT as natural", () => {
            const decision = suggestNextCall(hand("QT8763.J73.-.KT87"), "West", [
                { player: "North", call: "1NT" },
                { player: "East", call: "3D" },
                { player: "South", call: "P" },
            ]);

            expect(decision).toMatchObject({ kind: "call", call: "P" });
            if (decision.kind === "call") {
                expect(decision.explanation).not.toContain("Reverse Cappelletti");
            }
        });

        it("starts New Minor Forcing with invitational values and a five-card major", () => {
            const auction: PublicAuctionCall[] = [
                { player: "North", call: "1C" },
                { player: "East", call: "P" },
                { player: "South", call: "1H" },
                { player: "West", call: "P" },
                { player: "North", call: "1NT" },
                { player: "East", call: "P" },
            ];
            expect(suggestNextCall(hand("KQ2.AJ987.543.32"), "South", auction)).toMatchObject({
                kind: "call",
                call: "2D",
                explanation: expect.stringMatching(/10\+ HCP and five or more hearts/i),
            });

            const afterInquiry = replayAuction([
                ...auction,
                { player: "South", call: "2D" },
            ]);
            expect(afterInquiry.partnerships.NS.inquiry).toMatchObject({
                kind: "new-minor-forcing",
                asker: "South",
            });
            expect(afterInquiry.shapeRanges.South.suitLengths.diamonds)
                .toEqual({ lowerBound: 0, upperBound: 13 });
        });

        it("uses a natural weak major sign-off below the New Minor Forcing range", () => {
            const auction: PublicAuctionCall[] = [
                { player: "North", call: "1C" },
                { player: "East", call: "P" },
                { player: "South", call: "1H" },
                { player: "West", call: "P" },
                { player: "North", call: "1NT" },
                { player: "East", call: "P" },
            ];
            const responder = hand("QJ2.QJ987.543.32");

            expect(suggestNextCall(responder, "South", auction)).toMatchObject({
                kind: "call",
                call: "2H",
                explanation: expect.stringMatching(/6-9 HCP and five or more hearts/i),
            });

            const afterSignoff = replayAuction([
                ...auction,
                { player: "South", call: "2H" },
            ]);
            expect(afterSignoff.hcpRanges.South).toEqual({ lowerBound: 6, upperBound: 9 });
            expect(afterSignoff.shapeRanges.South.suitLengths.hearts.lowerBound).toBe(5);
            expect(afterSignoff.partnerships.NS.force).toBeNull();

            expect(suggestNextCall(hand("KQ2.KJ987.543.32"), "South", auction)).toMatchObject({
                kind: "call",
                call: "2H",
            });
            expect(suggestNextCall(hand("QJ2.KJ87.543.32"), "South", auction)).toMatchObject({
                kind: "call",
                call: "P",
            });
            expect(suggestNextCall(hand("KJ987.QJ2.543.32"), "South", [
                { player: "North", call: "1D" },
                { player: "East", call: "P" },
                { player: "South", call: "1S" },
                { player: "West", call: "P" },
                { player: "North", call: "1NT" },
                { player: "East", call: "P" },
            ])).toMatchObject({ kind: "call", call: "2S" });
        });

        it("uses Fourth Suit Forcing after three natural suits have been bid", () => {
            const auction: PublicAuctionCall[] = [
                { player: "North", call: "1D" },
                { player: "East", call: "P" },
                { player: "South", call: "1H" },
                { player: "West", call: "P" },
                { player: "North", call: "1S" },
                { player: "East", call: "P" },
            ];
            expect(suggestNextCall(hand("AK32.KQ32.AK32.2"), "South", auction)).toMatchObject({
                kind: "call",
                call: "2C",
            });

            const state = replayAuction([...auction, { player: "South", call: "2C" }]);
            expect(state.partnerships.NS.force).toMatchObject({
                kind: "game",
                source: { player: "South", call: "2C" },
            });
            expect(state.partnerships.NS.inquiry).toMatchObject({
                kind: "fourth-suit-forcing",
                responder: "North",
            });
        });

        it("answers Roman Gerber and RKCB from the bidder's own hand", () => {
            const gerberHand = hand("AK32.Q32.K32.QJ2");
            expect(suggestOpeningCall(gerberHand)).toMatchObject({
                kind: "call",
                call: "1NT",
            });
            expect(suggestNextCall(gerberHand, "North", [
                { player: "North", call: "1NT" },
                { player: "East", call: "P" },
                { player: "South", call: "4C" },
                { player: "West", call: "P" },
            ])).toMatchObject({
                kind: "call",
                call: "4H",
            });

            const rkcbHand = hand("AKQ432.KQJ.K2.32");
            expect(suggestOpeningCall(rkcbHand)).toMatchObject({
                kind: "call",
                call: "1S",
            });
            expect(suggestNextCall(rkcbHand, "North", [
                { player: "North", call: "1S" },
                { player: "East", call: "P" },
                { player: "South", call: "2S" },
                { player: "West", call: "P" },
                { player: "North", call: "3S" },
                { player: "East", call: "P" },
                { player: "South", call: "4NT" },
                { player: "West", call: "P" },
            ])).toMatchObject({
                kind: "call",
                call: "5S",
            });
        });

        it("recognizes Jacoby 2NT and answers RKCB from a five-card major opening", () => {
            const openerHand = hand("AKQ2.AKJ32.Q3.32");
            expect(suggestOpeningCall(openerHand)).toMatchObject({
                kind: "call",
                call: "1H",
            });
            expect(suggestNextCall(openerHand, "North", [
                { player: "North", call: "1H" },
                { player: "East", call: "P" },
                { player: "South", call: "2NT" },
                { player: "West", call: "P" },
                { player: "North", call: "3H" },
                { player: "East", call: "P" },
                { player: "South", call: "4NT" },
                { player: "West", call: "P" },
            ])).toMatchObject({
                kind: "call",
                call: "5C",
            });
        });

        it("answers RKCB interference with DOPI/DEPO and redoubles a doubled cue-bid", () => {
            const rkcb = [
                { player: "North" as const, call: "1S" as const },
                { player: "East" as const, call: "P" as const },
                { player: "South" as const, call: "2S" as const },
                { player: "West" as const, call: "P" as const },
                { player: "North" as const, call: "3S" as const },
                { player: "East" as const, call: "P" as const },
                { player: "South" as const, call: "4NT" as const },
            ];
            const openerHand = hand("QJ9876.KQ3.KQ.KJ");
            expect(suggestOpeningCall(openerHand)).toMatchObject({
                kind: "call",
                call: "1S",
            });
            expect(suggestNextCall(openerHand, "North", [
                ...rkcb,
                { player: "West", call: "5C" },
            ])).toMatchObject({
                kind: "call",
                call: "X",
            });
            expect(suggestNextCall(openerHand, "North", [
                ...rkcb,
                { player: "West", call: "5D" },
            ])).toMatchObject({
                kind: "call",
                call: "X",
            });

            expect(suggestNextCall(hand("A432.432.A432.32"), "South", [
                { player: "North", call: "1S" },
                { player: "East", call: "P" },
                { player: "South", call: "2S" },
                { player: "West", call: "P" },
                { player: "North", call: "3D" },
                { player: "East", call: "X" },
            ])).toMatchObject({
                kind: "call",
                call: "XX",
            });
        });

        it("uses a Lightner double when void in a side suit called by the opponents", () => {
            const eastHand = hand("AQ32.-.J432.KJ432");
            expect(suggestNextCall(eastHand, "East", [
                { player: "North", call: "1H" },
            ])).toMatchObject({
                kind: "call",
                call: "P",
            });
            expect(suggestNextCall(eastHand, "East", [
                { player: "North", call: "1H" },
                { player: "East", call: "P" },
                { player: "South", call: "1S" },
                { player: "West", call: "P" },
                { player: "North", call: "2S" },
                { player: "East", call: "P" },
                { player: "South", call: "6S" },
                { player: "West", call: "P" },
                { player: "North", call: "P" },
            ])).toMatchObject({
                kind: "call",
                call: "X",
                basis: "inferred",
            });
        });
    });

    it("shows a four-card spade suit after Stayman", () => {
        const openerHand = hand("AKQ2.KJ3.A43.543");
        expect(suggestOpeningCall(openerHand)).toMatchObject({
            kind: "call",
            call: "1NT",
        });
        expect(suggestNextCall(openerHand, "North", [
            { player: "North", call: "1NT" },
            { player: "East", call: "P" },
            { player: "South", call: "2C" },
            { player: "West", call: "P" },
        ])).toMatchObject({
            kind: "call",
            call: "2S",
        });
    });

    it("uses a penalty double over 1NT with the handbook's strong balanced hand", () => {
        expect(suggestNextCall(hand("AKQ32.KJ2.A43.54"), "East", [
            { player: "North", call: "1NT" },
        ])).toMatchObject({
            kind: "call",
            call: "X",
        });
    });

    it("rejects a caller who is out of turn and an illegal double in supplied history", () => {
        expect(suggestNextCall(hand("AKQ32.KJ2.A43.54"), "South", [
            { player: "North", call: "1NT" },
        ])).toMatchObject({
            kind: "unsupported",
            message: expect.stringMatching(/next to call/i),
        });

        expect(suggestNextCall(hand("AKQ32.KJ2.A43.54"), "East", [
            { player: "North", call: "1NT" },
            { player: "East", call: "XX" },
        ])).toMatchObject({
            kind: "unsupported",
            message: expect.stringMatching(/not legal/i),
        });
    });

    it("replays and incrementally advances the same forcing state", () => {
        const auction: PublicAuctionCall[] = [
            { player: "North", call: "1S" },
            { player: "East", call: "P" },
            { player: "South", call: "2C" },
            { player: "West", call: "P" },
        ];
        const state = replayAuction(auction);
        const northHand = hand("AKJ32.AK32.A3.32");

        expect(suggestOpeningCall(northHand)).toMatchObject({
            kind: "call",
            call: "1S",
        });
        expect(state.partnerships.NS.force?.kind).toBe("game");
        expect(suggestNextCall(northHand, "North", state))
            .toEqual(suggestNextCall(northHand, "North", auction));
        expect(suggestNextCall(northHand, "North", state)).not.toMatchObject({
            kind: "call",
            call: "P",
        });
        expect(advanceAuctionState(state, { player: "North", call: "P" })).toMatchObject({
            kind: "invalid",
            message: expect.stringMatching(/forcing call or inquiry/i),
        });
    });

    it("tracks opener reverses, jump new suits, and strong 2C continuations", () => {
        expect(suggestNextCall(hand("432.432.432.5432"), "South", [
            { player: "North", call: "2C" },
            { player: "East", call: "P" },
        ])).toMatchObject({ kind: "call", call: "2D", basis: "handbook" });

        const reverse = replayAuction([
            { player: "North", call: "1C" },
            { player: "East", call: "P" },
            { player: "South", call: "1S" },
            { player: "West", call: "P" },
            { player: "North", call: "2D" },
            { player: "East", call: "P" },
        ]);
        expect(reverse.partnerships.NS.force).toMatchObject({
            kind: "one-round",
            source: { player: "North", call: "2D" },
            responder: "South",
        });
        expect(advanceAuctionState(reverse, { player: "South", call: "P" })).toMatchObject({
            kind: "invalid",
            message: expect.stringMatching(/forcing call or inquiry/i),
        });

        const nonforcingNewSuit = replayAuction([
            { player: "North", call: "1D" },
            { player: "East", call: "P" },
            { player: "South", call: "1S" },
            { player: "West", call: "P" },
            { player: "North", call: "2C" },
            { player: "East", call: "P" },
        ]);
        expect(nonforcingNewSuit.partnerships.NS.force).toBeNull();
        expect(advanceAuctionState(nonforcingNewSuit, { player: "South", call: "P" }).kind)
            .toBe("valid");

        const jumpNewSuit = replayAuction([
            { player: "North", call: "1C" },
            { player: "East", call: "P" },
            { player: "South", call: "1D" },
            { player: "West", call: "P" },
            { player: "North", call: "3H" },
            { player: "East", call: "P" },
        ]);
        expect(jumpNewSuit.partnerships.NS.force).toMatchObject({
            kind: "game",
            source: { player: "North", call: "3H" },
            responder: null,
        });

        expect(replayAuction([
            { player: "North", call: "2C" },
            { player: "East", call: "P" },
        ]).partnerships.NS.force).toMatchObject({
            kind: "one-round",
            responder: "South",
        });

        const waitingResponse = replayAuction([
            { player: "North", call: "2C" },
            { player: "East", call: "P" },
            { player: "South", call: "2D" },
            { player: "West", call: "P" },
        ]);
        expect(waitingResponse.partnerships.NS.force).toMatchObject({
            kind: "one-round",
            responder: "North",
        });
        const oneRoundContinuation = replayAuction([
            { player: "North", call: "2C" },
            { player: "East", call: "P" },
            { player: "South", call: "2D" },
            { player: "West", call: "P" },
            { player: "North", call: "2H" },
            { player: "East", call: "P" },
        ]);
        expect(oneRoundContinuation.partnerships.NS.force).toMatchObject({
            kind: "one-round",
            responder: "South",
        });

        const gameContinuation = replayAuction([
            { player: "North", call: "2C" },
            { player: "East", call: "P" },
            { player: "South", call: "2H" },
            { player: "West", call: "P" },
            { player: "North", call: "2NT" },
            { player: "East", call: "P" },
        ]);
        expect(gameContinuation.partnerships.NS.force).toMatchObject({
            kind: "game",
            responder: null,
        });
    });

    it("keeps a game force active through interference until our side bids game", () => {
        const auctions: readonly (readonly PublicAuctionCall[])[] = [
            [
                { player: "North", call: "1H" },
                { player: "East", call: "P" },
                { player: "South", call: "2C" },
                { player: "West", call: "X" },
                { player: "North", call: "P" },
                { player: "East", call: "P" },
            ],
            [
                { player: "North", call: "1H" },
                { player: "East", call: "P" },
                { player: "South", call: "2C" },
                { player: "West", call: "4S" },
                { player: "North", call: "P" },
                { player: "East", call: "P" },
            ],
        ];
        for (const auction of auctions) {
            const state = replayAuction(auction);
            expect(state.partnerships.NS.force).toMatchObject({
                kind: "game",
                competitivePassAllowed: true,
            });
            const transition = advanceAuctionState(state, { player: "South", call: "5C" });
            expect(transition.kind).toBe("valid");
            if (transition.kind === "valid") {
                expect(transition.state.partnerships.NS.force).toBeNull();
            }
        }

        const afterOurRebid = replayAuction([
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
            { player: "South", call: "2C" },
            { player: "West", call: "2D" },
            { player: "North", call: "3H" },
            { player: "East", call: "P" },
        ]);
        expect(afterOurRebid.partnerships.NS.force).toMatchObject({
            kind: "game",
            competitivePassAllowed: false,
        });
    });

    it("tracks forcing new suits after natural overcalls by their response level", () => {
        const oneLevelResponse = replayAuction([
            { player: "North", call: "1C" },
            { player: "East", call: "1H" },
            { player: "South", call: "P" },
            { player: "West", call: "1S" },
            { player: "North", call: "P" },
        ]);
        expect(oneLevelResponse.partnerships.EW.force).toMatchObject({
            kind: "one-round",
            source: { player: "West", call: "1S" },
            responder: "East",
        });
        expect(advanceAuctionState(oneLevelResponse, { player: "East", call: "P" })).toMatchObject({
            kind: "invalid",
            message: expect.stringMatching(/forcing call or inquiry/i),
        });

        const twoLevelResponse = replayAuction([
            { player: "North", call: "1D" },
            { player: "East", call: "1H" },
            { player: "South", call: "P" },
            { player: "West", call: "2C" },
            { player: "North", call: "P" },
        ]);
        expect(twoLevelResponse.partnerships.EW.force).toBeNull();
        expect(advanceAuctionState(twoLevelResponse, { player: "East", call: "P" }).kind).toBe("valid");

        const threeLevelResponse = replayAuction([
            { player: "North", call: "1D" },
            { player: "East", call: "1H" },
            { player: "South", call: "P" },
            { player: "West", call: "3C" },
            { player: "North", call: "P" },
        ]);
        expect(threeLevelResponse.partnerships.EW.force).toMatchObject({
            kind: "game",
            source: { player: "West", call: "3C" },
            responder: null,
        });
        expect(advanceAuctionState(threeLevelResponse, { player: "East", call: "P" })).toMatchObject({
            kind: "invalid",
            message: expect.stringMatching(/forcing call or inquiry/i),
        });
    });

    it("allows a competitive pass without discarding the active force", () => {
        const auction: PublicAuctionCall[] = [
            { player: "North", call: "1H" },
            { player: "East", call: "P" },
            { player: "South", call: "2C" },
            { player: "West", call: "2D" },
            { player: "North", call: "P" },
            { player: "East", call: "P" },
        ];
        const state = replayAuction(auction);

        expect(state.partnerships.NS.force).toMatchObject({
            kind: "game",
            competitivePassAllowed: true,
        });
        const transition = advanceAuctionState(state, { player: "South", call: "P" });
        expect(transition.kind).toBe("valid");
        if (transition.kind === "valid") {
            expect(transition.state.partnerships.NS.force).toMatchObject({
                kind: "game",
                competitivePassAllowed: true,
            });
        }
    });

    it("expires a one-round force when the designated responder acts", () => {
        const state = replayAuction([
            { player: "North", call: "1C" },
            { player: "East", call: "P" },
            { player: "South", call: "1H" },
            { player: "West", call: "P" },
        ]);
        expect(state.partnerships.NS.force).toMatchObject({
            kind: "one-round",
            responder: "North",
        });
        expect(advanceAuctionState(state, { player: "North", call: "P" })).toMatchObject({
            kind: "invalid",
            message: expect.stringMatching(/forcing call or inquiry/i),
        });

        const transition = advanceAuctionState(state, { player: "North", call: "2C" });
        expect(transition.kind).toBe("valid");
        if (transition.kind === "valid") {
            expect(transition.state.partnerships.NS.force).toBeNull();
        }
    });

    it("tracks convention inquiries until the partner responds without reviving old asks", () => {
        const state = replayAuction([
            { player: "North", call: "1NT" },
            { player: "East", call: "P" },
            { player: "South", call: "2C" },
            { player: "West", call: "P" },
        ]);
        expect(state.partnerships.NS.inquiry).toMatchObject({
            kind: "stayman",
            responder: "North",
        });

        const answered = replayAuction([
            { player: "North", call: "1NT" },
            { player: "East", call: "P" },
            { player: "South", call: "2C" },
            { player: "West", call: "P" },
            { player: "North", call: "2H" },
            { player: "East", call: "P" },
            { player: "South", call: "2S" },
        ]);
        expect(answered.partnerships.NS.inquiry).toBeNull();
    });

    it("answers a fourth-suit inquiry within an existing 2/1 force and does not replay it", () => {
        const eastHand = hand("KQ32.KJ2.AQ32.32");
        const westHand = hand("KQ32.AJ3.32.KJ32");
        const auctionBeforeInquiry: PublicAuctionCall[] = [
            { player: "North", call: "P" },
            { player: "East", call: "1D" },
            { player: "South", call: "P" },
            { player: "West", call: "2C" },
            { player: "North", call: "P" },
            { player: "East", call: "2S" },
            { player: "South", call: "P" },
        ];

        expect(suggestNextCall(westHand, "West", replayAuction(auctionBeforeInquiry))).toMatchObject({
            kind: "call",
            call: "3H",
        });

        const awaitingAnswer = replayAuction([
            ...auctionBeforeInquiry,
            { player: "West", call: "3H" },
            { player: "North", call: "P" },
        ]);
        expect(awaitingAnswer.partnerships.EW.force).toMatchObject({
            kind: "game",
            source: { player: "West", call: "2C" },
        });
        expect(awaitingAnswer.partnerships.EW.inquiry).toMatchObject({
            kind: "fourth-suit-forcing",
            source: { player: "West", call: "3H" },
            responder: "East",
        });
        expect(suggestNextCall(eastHand, "East", awaitingAnswer)).toMatchObject({
            kind: "call",
            call: "3NT",
        });

        const afterAnswer = replayAuction([
            ...auctionBeforeInquiry,
            { player: "West", call: "3H" },
            { player: "North", call: "P" },
            { player: "East", call: "3NT" },
            { player: "South", call: "P" },
        ]);
        expect(afterAnswer.partnerships.EW.inquiry).toBeNull();
        expect(afterAnswer.partnerships.EW.force).toBeNull();
        expect(suggestNextCall(westHand, "West", afterAnswer)).toMatchObject({
            kind: "call",
            call: "P",
        });
    });

    it("generates a complete uncontested sequence from a full deal", () => {
        const result = generateAuction(deal(), "North");
        expect(result.status).toBe("complete");
        expect(result.calls.map(({ call }) => call)).toEqual([
            "P", "P", "P", "1D", "P", "1S", "P", "1NT", "P",
            "2S", "P", "3NT", "P", "P", "P",
        ]);
    });

    it("keeps competitive raises in context instead of escalating to a grand slam", () => {
        const hands = createEmptyHands();
        const notations = {
            North: "J53.AKJ73.8.T943",
            East: "Q.Q6.AQT94.KQ652",
            South: "AKT862.8.J72.A87",
            West: "974.T9542.K653.J",
        };
        for (const seat of DIRECTIONS) {
            hands[seat] = hand(notations[seat]);
        }

        const result = generateAuction(hands, "North");
        const calls = result.calls.map(({ call }) => call);

        expect(result.status).toBe("complete");
        expect(result.message).toBe("The competitive auction is complete.");
        expect(result.contract).toMatchObject({ level: 4, strain: "diamonds" });
        expect(calls).toContain("3S");
        expect(result.calls.some(({ player, call }) => player === "South" && call === "4D")).toBe(false);
        expect(calls).not.toContain("7D");
        expect(calls).not.toContain("7H");
        expect(calls).not.toContain("XX");
    });

    it("treats a weak-two opener's 4D rebid as an invitation, not a raise of their own opening", () => {
        const auction: PublicAuctionCall[] = [
            { player: "North", call: "2D" },
            { player: "East", call: "P" },
            { player: "South", call: "3D" },
            { player: "West", call: "X" },
        ];
        const weakOpener = hand("Q7.JT3.KJ9432.43");
        const invitationalOpener = hand("QJ2.AJ3.KT9432.4");

        expect(suggestNextCall(weakOpener, "North", auction)).toMatchObject({
            kind: "call",
            call: "P",
        });
        expect(suggestNextCall(invitationalOpener, "North", auction)).toMatchObject({
            kind: "call",
            call: "4D",
            explanation: expect.stringContaining("Invite 5D with 10-11 HCP"),
        });

        const state = replayAuction(auction);
        const invitation = advanceAuctionState(state, { player: "North", call: "4D" });
        if (invitation.kind === "invalid") throw new Error(invitation.message);
        expect(invitation.state.hcpRanges.North).toEqual({ lowerBound: 10, upperBound: 11 });

        expect(suggestNextCall(hand("AKJ6.Q642.T85.T9"), "South", [
            ...auction,
            { player: "North", call: "4D" },
            { player: "East", call: "P" },
        ])).toMatchObject({
            kind: "call",
            call: "5D",
            explanation: expect.stringContaining("Accept partner's 4D invitation"),
        });
    });

    it("records call meanings, including pass and fit information, through auction replay", () => {
        const weakTwoSequence: PublicAuctionCall[] = [
            { player: "North", call: "2D" },
            { player: "East", call: "P" },
            { player: "South", call: "3D" },
            { player: "West", call: "X" },
        ];
        const openerPass = advanceAuctionState(
            replayAuction(weakTwoSequence),
            { player: "North", call: "P" },
        );
        if (openerPass.kind === "invalid") throw new Error(openerPass.message);
        expect(openerPass.state.hcpRanges.North).toEqual({ lowerBound: 6, upperBound: 9 });

        const invitationSequence: PublicAuctionCall[] = [
            { player: "North", call: "2D" },
            { player: "East", call: "P" },
            { player: "South", call: "3D" },
            { player: "West", call: "P" },
            { player: "North", call: "4D" },
            { player: "East", call: "P" },
        ];
        const lowResponder = hand("AKJ6.J642.T85.T9");
        expect(suggestNextCall(lowResponder, "South", invitationSequence)).toMatchObject({
            kind: "call",
            call: "P",
        });
        const responderPass = advanceAuctionState(
            replayAuction(invitationSequence),
            { player: "South", call: "P" },
        );
        if (responderPass.kind === "invalid") throw new Error(responderPass.message);
        expect(responderPass.state.hcpRanges.South).toEqual({ lowerBound: 0, upperBound: 9 });
        expect(responderPass.state.shapeRanges.South.suitLengths.diamonds.lowerBound).toBe(3);

        const interruptedSequence: PublicAuctionCall[] = [
            { player: "North", call: "2D" },
            { player: "East", call: "P" },
            { player: "South", call: "3D" },
            { player: "West", call: "3S" },
        ];
        const interruptedPass = advanceAuctionState(
            replayAuction(interruptedSequence),
            { player: "North", call: "P" },
        );
        if (interruptedPass.kind === "invalid") throw new Error(interruptedPass.message);
        expect(interruptedPass.state.hcpRanges.North).toEqual({ lowerBound: 6, upperBound: 11 });
    });

    it("keeps takeout-doubler and advancer roles after opponents continue bidding", () => {
        expect(suggestNextCall(hand("953.987.Q7.A8765"), "East", [
            { player: "North", call: "2D" },
            { player: "East", call: "P" },
            { player: "South", call: "3D" },
            { player: "West", call: "X" },
            { player: "North", call: "4D" },
        ])).toMatchObject({
            kind: "call",
            call: "P",
            explanation: expect.stringContaining("0-7 HCP"),
        });

        expect(suggestNextCall(hand("T842.AK5.A6.KQJ2"), "West", [
            { player: "North", call: "2D" },
            { player: "East", call: "P" },
            { player: "South", call: "3D" },
            { player: "West", call: "X" },
            { player: "North", call: "4D" },
            { player: "East", call: "P" },
            { player: "South", call: "5D" },
        ])).toMatchObject({
            kind: "call",
            call: "P",
            explanation: expect.stringContaining("takeout doubler after partner passes"),
        });
    });

    it("does not make the reported weak-two deal's opener invite without invitational strength", () => {
        const hands = createEmptyHands();
        const notations = {
            North: "Q7.JT3.KJ9432.43",
            East: "953.987.Q7.A8765",
            South: "AKJ6.Q642.T85.T9",
            West: "T842.AK5.A6.KQJ2",
        };
        for (const seat of DIRECTIONS) hands[seat] = hand(notations[seat]);

        const result = generateAuction(hands, "North");
        expect(result.status).toBe("complete");
        expect(result.calls.some(({ player, call }) => player === "North" && call === "4D")).toBe(false);
        expect(result.calls.some(({ player, call }) => player === "South" && call === "5D")).toBe(false);
        expect(result.calls.some(({ explanation }) => explanation.includes("(3NT)"))).toBe(false);
    });

    it("keeps the natural 2NT rebid before completing a HCP game force", () => {
        const hands = createEmptyHands();
        const notations = {
            North: "964.AK97.AJ6.AQJ",
            East: "KJ.J85.KQ95.T965",
            South: "A532.QT43.82.873",
            West: "QT87.62.T743.K42",
        };
        for (const seat of DIRECTIONS) hands[seat] = hand(notations[seat]);

        const result = generateAuction(hands, "North");

        expect(result.status).toBe("complete");
        expect(result.calls.map(({ player, call }) => `${player}:${call}`)).toEqual([
            "North:1C",
            "East:P",
            "South:1H",
            "West:P",
            "North:2NT",
            "East:P",
            "South:3NT",
            "West:P",
            "North:P",
            "East:P",
        ]);
        expect(result.contract).toMatchObject({ level: 3, strain: "no-trump" });
    });

    it("does not turn a game-force range into a slam invitation through Ogust", () => {
        const hands = createEmptyHands();
        const notations = {
            North: "Q4.AJT986.Q73.32",
            East: "962.K432.J942.98",
            South: "AJT7.Q7.A86.AK76",
            West: "K853.5.KT5.QJT54",
        };
        for (const seat of DIRECTIONS) hands[seat] = hand(notations[seat]);

        const result = generateAuction(hands, "North");

        expect(result.status).toBe("complete");
        const calls = result.calls.map(({ player, call }) => `${player}:${call}`);
        expect(calls).toContain("South:4H");
        expect(calls).not.toContain("South:4NT");
    });

    it("completes the Stayman example with a natural spade description", () => {
        const hands = createEmptyHands();
        const notations = {
            North: "KQT63.T5.T.QJT87",
            East: "J982.843.K982.32",
            South: "A74.J972.AJ4.AK4",
            West: "5.AKQ6.Q7653.965",
        };
        for (const seat of DIRECTIONS) hands[seat] = hand(notations[seat]);

        const result = generateAuction(hands, "North");

        expect(result.status).toBe("complete");
        expect(result.contract).not.toBeNull();
        expect(result.calls.map(({ player, call }) => `${player}:${call}`)).toContain("North:2S");
        expect(result.calls.some(({ confidence }) => confidence === "judgment")).toBe(true);
    });

    it("reaches 3NT after Stayman finds no fit with an unbalanced ten-point responder", () => {
        const hands = createEmptyHands();
        const notations = {
            North: "J42.KT87.98642.T",
            East: "9863.54.AK.QJ854",
            South: "K75.A63.T73.K963",
            West: "AQT.QJ92.QJ5.A72",
        };
        for (const seat of DIRECTIONS) hands[seat] = hand(notations[seat]);

        const result = generateAuction(hands, "North");

        expect(result.status).toBe("complete");
        expect(result.calls.map(({ player, call }) => `${player}:${call}`)).toContain("East:3NT");
        expect(result.contract).toEqual({
            level: 3,
            strain: "no-trump",
            declarer: "West",
            doubling: "undoubled",
        });
    });

    it("applies the paired 24, 30, and 35 HCP bands across notrump auctions", () => {
        const cases = [
            {
                hand: "KQJ.J32.Q432.432",
                player: "South" as const,
                auction: [
                    { player: "North" as const, call: "1NT" as const },
                    { player: "East" as const, call: "P" as const },
                ],
                call: "2NT",
            },
            {
                hand: "Q32.432.432.432",
                player: "South" as const,
                auction: [
                    { player: "North" as const, call: "2NT" as const },
                    { player: "East" as const, call: "P" as const },
                ],
                call: "P",
            },
            {
                hand: "K72.J654.T65.987",
                player: "South" as const,
                auction: [
                    { player: "North" as const, call: "2NT" as const },
                    { player: "East" as const, call: "P" as const },
                ],
                call: "3NT",
            },
            {
                hand: "KQ2.J32.Q32.432",
                player: "South" as const,
                auction: [
                    { player: "North" as const, call: "2NT" as const },
                    { player: "East" as const, call: "P" as const },
                ],
                call: "3NT",
            },
            {
                hand: "AK2.KQ2.432.5432",
                player: "South" as const,
                auction: [
                    { player: "North" as const, call: "1NT" as const },
                    { player: "East" as const, call: "P" as const },
                ],
                call: "3NT",
            },
            {
                hand: "AK2.KQ2.A32.5432",
                player: "South" as const,
                auction: [
                    { player: "North" as const, call: "1NT" as const },
                    { player: "East" as const, call: "P" as const },
                ],
                call: "4NT",
            },
            {
                hand: "AKJ.KQ2.Q32.Q432",
                player: "South" as const,
                auction: [
                    { player: "North" as const, call: "1NT" as const },
                    { player: "East" as const, call: "P" as const },
                ],
                call: "4NT",
            },
            {
                hand: "KQ3.JT3.K432.432",
                player: "South" as const,
                auction: [
                    { player: "North" as const, call: "2NT" as const },
                    { player: "East" as const, call: "P" as const },
                ],
                call: "4NT",
            },
            {
                hand: "AKQ.AQJ.K32.J432",
                player: "South" as const,
                auction: [
                    { player: "North" as const, call: "1NT" as const },
                    { player: "East" as const, call: "P" as const },
                ],
                call: "5NT",
            },
            {
                hand: "AKQ.KQ2.J32.5432",
                player: "South" as const,
                auction: [
                    { player: "North" as const, call: "2NT" as const },
                    { player: "East" as const, call: "P" as const },
                ],
                call: "5NT",
            },
            {
                hand: "AKJ.KQ2.Q32.5432",
                player: "South" as const,
                auction: [
                    { player: "North" as const, call: "2NT" as const },
                    { player: "East" as const, call: "P" as const },
                ],
                call: "5NT",
            },
        ] as const;

        for (const testCase of cases) {
            const decision = suggestNextCall(
                hand(testCase.hand),
                testCase.player,
                testCase.auction,
            );
            expect(decision).toMatchObject({
                kind: "call",
                call: testCase.call,
            });
        }
    });

    it("allows partner to decline a game invitation below the forcing threshold", () => {
        expect(suggestNextCall(
            hand("KQJ2.KQ2.A32.432"),
            "North",
            [
                { player: "North", call: "1NT" },
                { player: "East", call: "P" },
                { player: "South", call: "2NT" },
                { player: "West", call: "P" },
            ],
        )).toMatchObject({
            kind: "call",
            call: "P",
        });
    });

    it("chooses game without asking for key cards when the HCP range is 25-27", () => {
        expect(suggestNextCall(
            hand("J942.JT5.86.AK85"),
            "South",
            [
                { player: "North", call: "1S" },
                { player: "East", call: "P" },
                { player: "South", call: "2S" },
                { player: "West", call: "P" },
                { player: "North", call: "3S" },
                { player: "East", call: "P" },
            ],
        )).toMatchObject({
            kind: "call",
            call: "4S",
        });
    });

    it("does not invite slam from a 21-30 HCP range after a spade fit is agreed", () => {
        expect(suggestNextCall(
            hand("J942.JT5.86.AK85"),
            "West",
            [
                { player: "North", call: "P" },
                { player: "East", call: "1C" },
                { player: "South", call: "P" },
                { player: "West", call: "1S" },
                { player: "North", call: "P" },
                { player: "East", call: "2S" },
                { player: "South", call: "P" },
            ],
        )).toMatchObject({
            kind: "call",
            call: "P",
        });
    });

    it("shows controls before asking for key cards in an agreed-suit slam invitation", () => {
        const responderHand = hand("AKJ32.AQ4.K2.543");
        const auctionBeforeResponderCue = [
            { player: "North" as const, call: "1S" as const },
            { player: "East" as const, call: "P" as const },
            { player: "South" as const, call: "2NT" as const },
            { player: "West" as const, call: "P" as const },
            { player: "North" as const, call: "3C" as const },
            { player: "East" as const, call: "P" as const },
        ];

        expect(suggestNextCall(
            responderHand,
            "South",
            auctionBeforeResponderCue,
        )).toMatchObject({
            kind: "call",
            call: "3H",
        });

        expect(suggestNextCall(
            hand("AKJ32.QJ2.AJ3.A5"),
            "North",
            [
                ...auctionBeforeResponderCue,
                { player: "South" as const, call: "3H" as const },
                { player: "West" as const, call: "P" as const },
            ],
        )).toMatchObject({
            kind: "call",
            call: "4D",
        });

        expect(suggestNextCall(
            responderHand,
            "South",
            [
                ...auctionBeforeResponderCue,
                { player: "South" as const, call: "3H" as const },
                { player: "West" as const, call: "P" as const },
                { player: "North" as const, call: "4D" as const },
                { player: "East" as const, call: "P" as const },
            ],
        )).toMatchObject({
            kind: "call",
            call: "4NT",
        });
    });

    it("passes an opposing RKCB 4NT when no interference defense is implemented", () => {
        const northHand = hand("9876.432.32.9876");
        expect(suggestNextCall(
            northHand,
            "North",
            [
                { player: "East", call: "1S" },
                { player: "South", call: "P" },
                { player: "West", call: "2S" },
                { player: "North", call: "P" },
                { player: "East", call: "3S" },
                { player: "South", call: "P" },
                { player: "West", call: "4NT" },
            ],
        )).toMatchObject({
            kind: "call",
            call: "P",
            explanation: expect.stringMatching(/without an implemented defense/i),
        });
    });

    it("completes legal auctions across seeded deals and all dealer positions", () => {
        for (let seed = 1; seed <= 32; seed += 1) {
            const hands = createSeededDeal(seed);
            for (const dealer of DIRECTIONS) {
                const result = generateAuction(hands, dealer);
            expect(
                ["complete", "passed-out"],
                `Seed ${seed}, dealer ${dealer}: ${result.status} - ${result.message}`,
            ).toContain(result.status);
                expect(result.calls.length).toBeLessThanOrEqual(160);

                const history: { player: (typeof DIRECTIONS)[number]; call: string }[] = [];
                for (const step of result.calls) {
                    expect(isAuctionCallLegal(step.player, step.call, history)).toBe(true);
                    history.push({ player: step.player, call: step.call });
                }

                if (result.status === "complete") {
                    expect(result.contract).not.toBeNull();
                    expect(result.calls.slice(-3).every(({ call }) => call === "P")).toBe(true);
                } else {
                    expect(result.contract).toBeNull();
                    expect(result.calls).toHaveLength(4);
                    expect(result.calls.every(({ call }) => call === "P")).toBe(true);
                }
            }
        }
    });

    it("uses the natural opening as the competitive anchor after an artificial ask", () => {
        expect(suggestNextCall(hand("AK3.432.32.AKJ98"), "West", [
            { player: "North", call: "2H" },
            { player: "East", call: "P" },
            { player: "South", call: "2NT" },
        ])).toMatchObject({
            kind: "call",
            call: "3C",
            explanation: expect.stringMatching(/natural overcall/i),
        });
    });
});
