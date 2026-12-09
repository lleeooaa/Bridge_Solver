import { describe, expect, it } from "vitest";
import {
    createEmptyHands, SUITS,
    type Card, type Contract, type Direction, type PlayedCard, type Rank, type Suit,
} from "../bridge";
import { getLegalCards, type PlayState } from "../play";
import { chooseHumanLikeDefensiveCard } from "./defensePolicy";

const contract: Contract = {
    level: 1, strain: "no-trump", declarer: "South", doubling: "undoubled",
};

const position = (
    playerToMove: Direction,
    currentTrick: readonly PlayedCard[],
    ownHand: Partial<Record<Suit, readonly Rank[]>>,
    lastTrick: readonly PlayedCard[] = [],
): PlayState => {
    const hands = createEmptyHands();
    for (const suit of SUITS) {
        hands[playerToMove][suit] = [...(ownHand[suit] ?? [])];
    }
    return {
        hands, playerToMove, currentTrick, lastTrick,
        declarerTricksWon: 0, defenderTricksWon: 0, totalTricks: 1,
        cardsPlayed: currentTrick.length, isComplete: false,
    };
};

const card = (rank: Rank, suit: Suit = "spades"): Card => ({ suit, rank });
const play = (player: Direction, rank: Rank, suit: Suit = "spades"): PlayedCard =>
    ({ player, card: card(rank, suit) });

const choose = (state: PlayState, recommendedCards: readonly Card[]): Card | undefined => {
    const selected = chooseHumanLikeDefensiveCard(state, contract, recommendedCards);
    if (selected !== undefined) {
        expect(recommendedCards).toContainEqual(selected);
        expect(getLegalCards(state)).toContainEqual(selected);
    }
    return selected;
};

describe("human-like DDS defensive tie-breaks", () => {
    it("plays low in second hand when the declarer leads", () => {
        const state = position("West", [play("South", "A")], { spades: ["Q", "6"] });
        expect(choose(state, [card("Q"), card("6")])).toEqual(card("6"));
    });

    it("uses the cheapest optimal card when a defender needs to win", () => {
        const state = position("East", [play("West", "5"), play("North", "Q")], { spades: ["A", "K"] });
        expect(choose(state, [card("A"), card("K")])).toEqual(card("K"));
    });

    it("does not overtake a partner who is already winning when a tied underplay exists", () => {
        const state = position("East", [play("West", "Q"), play("North", "2")], { spades: ["K", "6"] });
        expect(choose(state, [card("K"), card("6")])).toEqual(card("6"));
    });

    it("unblocks a tied honor under partner's winning honor using public play only", () => {
        const state = position("East", [play("West", "A"), play("North", "2")], { spades: ["K", "6"] });
        const recommendations = [card("K"), card("6")];

        expect(choose(state, recommendations)).toEqual(card("K"));

        state.hands.West.spades = ["Q", "J"];
        expect(choose(state, recommendations)).toEqual(card("K"));
        state.hands.West.spades = [];
        expect(choose(state, recommendations)).toEqual(card("K"));
    });

    it("plays low when the current winning card cannot be beaten", () => {
        const state = position(
            "East",
            [play("South", "A"), play("West", "2"), play("North", "3")],
            { spades: ["Q", "6"] },
        );
        expect(choose(state, [card("Q"), card("6")])).toEqual(card("6"));
    });

    it("continues either defender's most recently played suit at a new trick", () => {
        const lastTrick = [
            play("North", "2", "diamonds"),
            play("East", "3", "hearts"),
            play("South", "4", "diamonds"),
            play("West", "A", "diamonds"),
        ];
        const ownSuit = position("West", [], { spades: ["A"], diamonds: ["K"] }, lastTrick);
        expect(choose(ownSuit, [card("A"), card("K", "diamonds")])).toEqual(card("K", "diamonds"));

        const partnerSuit = position("West", [], { spades: ["A"], hearts: ["Q"] }, lastTrick);
        expect(choose(partnerSuit, [card("A"), card("Q", "hearts")])).toEqual(card("Q", "hearts"));
    });

    it("preserves the first DDS recommendation on declarer-side turns", () => {
        const state = position("North", [play("East", "3")], { spades: ["K", "6"] });
        expect(chooseHumanLikeDefensiveCard(state, contract, [card("K"), card("6")])).toEqual(card("K"));
    });

    it("ignores recommendations that are not legal in the current hand", () => {
        const state = position("West", [play("South", "A")], { spades: ["Q", "6"] });
        expect(chooseHumanLikeDefensiveCard(state, contract, [card("A")])).toBeUndefined();
    });
});
