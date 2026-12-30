import {
    assessDeal,
    DIRECTIONS,
    RANKS,
    SUITS,
    type Direction,
    type Hand,
    type Hands,
    type Rank,
    type Contract,
    type Doubling,
    type Strain,
    type Suit,
} from "./bridge";
import type { AuctionCallValue } from "./ai/context";
import { nextPlayer } from "./play";

type BidCode = "C" | "D" | "H" | "S" | "NT";
type ContractBid = Exclude<AuctionCallValue, "P" | "X" | "XX">;

export type AuctionRuleBasis = "handbook" | "inferred";
export type AuctionCallConfidence = "judgment";

type AuctionObligationKind = "none" | "answer" | "one-round" | "game";

interface AuctionObligation {
    readonly kind: AuctionObligationKind;
    readonly source: ContractAuctionCall | undefined;
    readonly mustContinue: boolean;
    readonly explanation: string;
}

export interface PublicAuctionCall {
    readonly player: Direction;
    readonly call: AuctionCallValue;
}

export interface AuctionStep extends PublicAuctionCall {
    readonly explanation: string;
    readonly basis: AuctionRuleBasis;
    readonly confidence?: AuctionCallConfidence;
}

export type AuctionDecision =
    | {
        readonly kind: "call";
        readonly call: AuctionCallValue;
        readonly explanation: string;
        readonly basis: AuctionRuleBasis;
        readonly confidence?: AuctionCallConfidence;
    }
    | {
        readonly kind: "unsupported" | "ambiguous";
        readonly message: string;
    };

export interface AuctionResult {
    readonly status: "complete" | "passed-out" | "unsupported" | "ambiguous";
    readonly dealer: Direction;
    readonly calls: readonly AuctionStep[];
    readonly contract: Contract | null;
    readonly message: string;
}

export type ContractAuctionCall = PublicAuctionCall & { readonly call: ContractBid };

export type AuctionPartnership = "NS" | "EW";
export type AuctionForceKind = "one-round" | "game";
export type AuctionInquiryKind =
    | "stayman"
    | "minor-suit-stayman"
    | "transfer"
    | "ogust"
    | "gerber"
    | "key-card"
    | "fourth-suit-forcing"
    | "new-minor-forcing";

export interface AuctionForceState {
    readonly kind: AuctionForceKind;
    readonly source: ContractAuctionCall;
    readonly responder: Direction | null;
    readonly competitivePassAllowed: boolean;
}

export interface AuctionInquiryState {
    readonly kind: AuctionInquiryKind;
    readonly source: ContractAuctionCall;
    readonly asker: Direction;
    readonly responder: Direction;
}

export interface AuctionHcpRange {
    readonly lowerBound: number | null;
    readonly upperBound: number | null;
}

export type AuctionHandConstraint =
    | { readonly kind: "hcp-range"; readonly range: AuctionHcpRange }
    | { readonly kind: "fit-support-points-range"; readonly suit: Suit; readonly range: AuctionHcpRange }
    | { readonly kind: "suit-length-range"; readonly suit: Suit; readonly range: AuctionSuitLengthRange }
    | { readonly kind: "balanced"; readonly value: boolean }
    | { readonly kind: "not"; readonly constraint: AuctionHandConstraint }
    | { readonly kind: "and"; readonly constraints: readonly AuctionHandConstraint[] }
    | { readonly kind: "or"; readonly constraints: readonly AuctionHandConstraint[] };

export interface AuctionSuitLengthRange {
    readonly lowerBound: number;
    readonly upperBound: number;
}

export interface AuctionShapeRange {
    readonly balanced: boolean | null;
    readonly suitLengths: Readonly<Record<Suit, AuctionSuitLengthRange>>;
}

export interface AuctionPartnershipState {
    readonly force: AuctionForceState | null;
    readonly inquiry: AuctionInquiryState | null;
}

export interface AuctionState {
    readonly dealer: Direction;
    readonly calls: readonly PublicAuctionCall[];
    readonly bids: readonly ContractAuctionCall[];
    readonly nextPlayer: Direction;
    readonly consecutivePasses: number;
    readonly hasContract: boolean;
    readonly status: "active" | "complete";
    readonly partnerships: Readonly<Record<AuctionPartnership, AuctionPartnershipState>>;
    readonly hcpRanges: Readonly<Record<Direction, AuctionHcpRange | null>>;
    readonly shapeRanges: Readonly<Record<Direction, AuctionShapeRange>>;
    readonly publicConstraints: Readonly<Record<Direction, readonly AuctionHandConstraint[]>>;
}

export type AuctionStateResolution =
    | { readonly kind: "valid"; readonly state: AuctionState }
    | { readonly kind: "invalid"; readonly message: string };

interface AuctionContext {
    readonly player: Direction;
    readonly state: AuctionState;
    readonly auction: readonly PublicAuctionCall[];
    readonly bids: readonly ContractAuctionCall[];
    readonly opening: ContractAuctionCall | undefined;
    readonly latestBid: ContractAuctionCall | undefined;
    readonly lastCall: PublicAuctionCall | undefined;
    readonly lastAction: PublicAuctionCall | undefined;
    readonly consecutivePasses: number;
    readonly isCompetitive: boolean;
    readonly obligation: AuctionObligation;
}

type AuctionActorRole =
    | "opener"
    | "responder"
    | "overcaller"
    | "advancer"
    | "takeout-doubler"
    | "doubler-partner";

interface AuctionChoicePattern {
    readonly actorRole: AuctionActorRole;
    readonly openingCall?: ContractBid;
    readonly partnerCall?: ContractBid;
    readonly partnerCallPosition?: "first-after-opening" | "last-after-opening";
    readonly actorPreviousCall?: ContractBid;
    readonly partnerCallAfterActorCall?: boolean;
    readonly onlyPassesBeforePartnerCall?: boolean;
    readonly noOpponentContractAfter?: "actor-call" | "partner-call";
    readonly noActorCallAfterPartnerCall?: boolean;
    readonly requiredLegalCall?: ContractBid;
}

interface AuctionChoiceAlternative {
    readonly call: ContractBid;
    readonly condition: AuctionHandConstraint;
    readonly explanation: string;
}

interface AuctionChoiceRule {
    readonly id: string;
    readonly pattern: AuctionChoicePattern;
    readonly alternatives: readonly AuctionChoiceAlternative[];
    readonly fallback: {
        readonly call: "P";
        readonly explanation: string;
    };
    readonly inferFallbackComplement: boolean;
}

interface AuctionCallMeaning {
    readonly constraint: AuctionHandConstraint | null;
    readonly hcpRange: AuctionHcpRange | null;
    readonly shapeDeclaration: AuctionShapeDeclaration | null;
}

type AuctionContextResolution =
    | { readonly kind: "valid"; readonly context: AuctionContext }
    | { readonly kind: "invalid"; readonly message: string };

type RuleResolution =
    | { readonly kind: "matched"; readonly decision: AuctionDecision }
    | { readonly kind: "not-applicable" };

type SuitChoice =
    | {
        readonly kind: "selected";
        readonly suit: Suit;
        readonly basis?: AuctionRuleBasis;
        readonly tieBreak?: "suit-quality" | "suit-order";
    }
    | { readonly kind: "none" }
    | { readonly kind: "ambiguous"; readonly message: string };

const BID_SUITS = ["clubs", "diamonds", "hearts", "spades"] as const;
interface SuitChoicePolicy {
    readonly equalLength: "bridge-order" | "higher" | "lower" | "ambiguous";
    readonly qualityOverrideHcp?: number;
    readonly excludedSuits?: readonly Suit[];
}

const SYSTEM_SUIT_ORDER: SuitChoicePolicy = {
    equalLength: "bridge-order",
};
const QUALITY_AWARE_SUIT_ORDER: SuitChoicePolicy = {
    equalLength: "bridge-order",
    qualityOverrideHcp: 4,
};
const SUIT_CODES: Record<Suit, Exclude<BidCode, "NT">> = {
    clubs: "C",
    diamonds: "D",
    hearts: "H",
    spades: "S",
};
const BID_CODE_ORDER: readonly BidCode[] = ["C", "D", "H", "S", "NT"];
const HCP_VALUES: Partial<Record<Rank, number>> = {
    A: 4,
    K: 3,
    Q: 2,
    J: 1,
};

const call = (
    value: AuctionCallValue,
    explanation: string,
    basis: AuctionRuleBasis = "handbook",
    confidence?: AuctionCallConfidence,
): AuctionDecision => ({
    kind: "call",
    call: value,
    explanation,
    basis,
    ...(confidence === undefined ? {} : { confidence }),
});

const unsupported = (message: string): AuctionDecision => ({
    kind: "unsupported",
    message,
});

const ambiguous = (message: string): AuctionDecision => ({
    kind: "ambiguous",
    message,
});

const bidCall = (level: number, suit: Suit): AuctionCallValue =>
    `${level}${SUIT_CODES[suit]}` as AuctionCallValue;

const ntCall = (level: number): AuctionCallValue =>
    `${level}NT` as AuctionCallValue;

const gameCallForSuit = (suit: Suit): AuctionCallValue =>
    bidCall(suit === "clubs" || suit === "diamonds" ? 5 : 4, suit);

const suitForCall = (value: AuctionCallValue): Suit | null => {
    switch (value.slice(1)) {
        case "C":
            return "clubs";
        case "D":
            return "diamonds";
        case "H":
            return "hearts";
        case "S":
            return "spades";
        default:
            return null;
    }
};

const weakMajorSignoffSuit = (
    openingCall: AuctionCallValue,
    responseCall: AuctionCallValue,
    openerCall: AuctionCallValue,
): Suit | null => {
    if ((openingCall !== "1C" && openingCall !== "1D") ||
        (responseCall !== "1H" && responseCall !== "1S") ||
        openerCall !== "1NT") {
        return null;
    }
    return suitForCall(responseCall);
};

const isNaturalSuitOvercall = (opening: ContractBid, overcall: ContractBid): boolean => {
    const openingSuit = suitForCall(opening);
    const overcallSuit = suitForCall(overcall);
    return opening !== "1NT" &&
        openingSuit !== null &&
        overcallSuit !== null &&
        openingSuit !== overcallSuit;
};

const isBid = (value: AuctionCallValue): value is ContractBid =>
    /^[1-7](C|D|H|S|NT)$/.test(value);

const bidOrder = (value: AuctionCallValue): number | null => {
    if (!isBid(value)) return null;
    const level = Number(value[0]);
    const strain = value.slice(1) as BidCode;
    const strainIndex = BID_CODE_ORDER.indexOf(strain);
    return strainIndex < 0 ? null : (level - 1) * BID_CODE_ORDER.length + strainIndex;
};

const lastContractBid = (
    auction: readonly PublicAuctionCall[],
): PublicAuctionCall & { readonly call: ContractBid } | undefined =>
    [...auction].reverse().find(
        (entry): entry is PublicAuctionCall & { readonly call: ContractBid } => isBid(entry.call),
    );

const lastNonPassCall = (
    auction: readonly PublicAuctionCall[],
): PublicAuctionCall | undefined =>
    [...auction].reverse().find((entry) => entry.call !== "P");

const isLegalCall = (
    player: Direction,
    proposed: AuctionCallValue,
    auction: readonly PublicAuctionCall[],
): boolean => {
    const previousCall = lastNonPassCall(auction);
    const previousBid = lastContractBid(auction);

    if (proposed === "P") return true;
    if (proposed === "X") {
        return previousBid !== undefined &&
            previousCall?.call !== "X" &&
            previousCall?.call !== "XX" &&
            !samePartnership(player, previousBid.player);
    }
    if (proposed === "XX") {
        return previousCall?.call === "X" &&
            !samePartnership(player, previousCall.player) &&
            previousBid !== undefined &&
            samePartnership(player, previousBid.player);
    }

    if (previousBid === undefined) return true;
    const previousOrder = bidOrder(previousBid.call);
    const proposedOrder = bidOrder(proposed);
    return previousOrder !== null && proposedOrder !== null && proposedOrder > previousOrder;
};

const minimumLegalBid = (
    suit: Suit,
    precedingBid: AuctionCallValue,
    minimumLevel = 1,
): AuctionCallValue | null => {
    const precedingOrder = bidOrder(precedingBid);
    if (precedingOrder === null) return null;

    for (let level = minimumLevel; level <= 7; level += 1) {
        const candidate = bidCall(level, suit);
        const candidateOrder = bidOrder(candidate);
        if (candidateOrder !== null && candidateOrder > precedingOrder) return candidate;
    }

    return null;
};

const minimumNotrumpBid = (
    precedingBid: AuctionCallValue,
    minimumLevel = 1,
): AuctionCallValue | null => {
    const precedingOrder = bidOrder(precedingBid);
    if (precedingOrder === null) return null;
    for (let level = minimumLevel; level <= 7; level += 1) {
        const candidate = ntCall(level);
        const candidateOrder = bidOrder(candidate);
        if (candidateOrder !== null && candidateOrder > precedingOrder) return candidate;
    }
    return null;
};

const highCardPoints = (hand: Readonly<Record<Suit, readonly Rank[]>>): number =>
    SUITS.reduce(
        (total, suit) =>
            total +
            hand[suit].reduce((suitTotal, rank) => suitTotal + (HCP_VALUES[rank] ?? 0), 0),
        0,
    );

const topHonorCount = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    suit: Suit,
): number => hand[suit].filter((rank) => rank === "A" || rank === "K" || rank === "Q").length;

const suitLength = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    suit: Suit,
): number => hand[suit].length;

const suitHighCardPoints = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    suit: Suit,
): number => hand[suit].reduce(
    (total, rank) => total + (HCP_VALUES[rank] ?? 0),
    0,
);

const hasStopper = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    suit: Suit,
): boolean => {
    const ranks = new Set(hand[suit]);
    const length = hand[suit].length;
    return ranks.has("A") ||
        (ranks.has("K") && length >= 2) ||
        (ranks.has("Q") && (ranks.has("J") || length >= 3)) ||
        (ranks.has("J") && ranks.has("T") && length >= 3);
};

const isBalanced = (hand: Readonly<Record<Suit, readonly Rank[]>>): boolean => {
    const shape = SUITS.map((suit) => suitLength(hand, suit))
        .sort((left, right) => right - left)
        .join("");
    return ["4333", "4432", "5332"].includes(shape);
};

const isNotrumpShape = (hand: Readonly<Record<Suit, readonly Rank[]>>): boolean => {
    const lengths = SUITS.map((suit) => suitLength(hand, suit));
    return lengths.every((length) => length >= 2 && length <= 5);
};

const is4333 = (hand: Readonly<Record<Suit, readonly Rank[]>>): boolean =>
    SUITS.map((suit) => suitLength(hand, suit))
        .sort((left, right) => right - left)
        .join("") === "4333";

const samePartnership = (left: Direction, right: Direction): boolean =>
    DIRECTIONS.indexOf(left) % 2 === DIRECTIONS.indexOf(right) % 2;

const isCompetitiveAuction = (
    auction: readonly PublicAuctionCall[],
    firstBid: PublicAuctionCall & { readonly call: ContractBid },
): boolean => auction.some((entry) =>
    entry.call === "X" || entry.call === "XX" ||
    (isBid(entry.call) && !samePartnership(entry.player, firstBid.player)),
);

const isGameContract = (value: AuctionCallValue): boolean => {
    if (!isBid(value)) return false;
    const strain = value.slice(1);
    const gameLevel = strain === "NT" ? 3 :
        strain === "H" || strain === "S" ? 4 : 5;
    return Number(value[0]) >= gameLevel;
};

const partnershipFor = (player: Direction): AuctionPartnership =>
    DIRECTIONS.indexOf(player) % 2 === 0 ? "NS" : "EW";

const partnerOf = (player: Direction): Direction => {
    switch (player) {
        case "North": return "South";
        case "East": return "West";
        case "South": return "North";
        case "West": return "East";
    }
};

const hcpRange = (
    lowerBound: number | null,
    upperBound: number | null,
): AuctionHcpRange => ({ lowerBound, upperBound });

interface AuctionHandFacts {
    readonly hcp: number;
    readonly balanced: boolean;
    readonly suitLengths: Readonly<Record<Suit, number>>;
}

const hcpConstraint = (range: AuctionHcpRange): AuctionHandConstraint => ({
    kind: "hcp-range",
    range,
});

const suitLengthConstraint = (
    suit: Suit,
    range: AuctionSuitLengthRange,
): AuctionHandConstraint => ({ kind: "suit-length-range", suit, range });

const notConstraint = (constraint: AuctionHandConstraint): AuctionHandConstraint => ({
    kind: "not",
    constraint,
});

const allConstraints = (
    constraints: readonly AuctionHandConstraint[],
): AuctionHandConstraint => {
    const only = constraints[0];
    return constraints.length === 1 && only !== undefined
        ? only
        : { kind: "and", constraints };
};

const anyConstraint = (
    constraints: readonly AuctionHandConstraint[],
): AuctionHandConstraint => {
    const only = constraints[0];
    return constraints.length === 1 && only !== undefined
        ? only
        : { kind: "or", constraints };
};

const extractAuctionHandFacts = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
): AuctionHandFacts => ({
    hcp: highCardPoints(hand),
    balanced: isBalanced(hand),
    suitLengths: {
        clubs: suitLength(hand, "clubs"),
        diamonds: suitLength(hand, "diamonds"),
        hearts: suitLength(hand, "hearts"),
        spades: suitLength(hand, "spades"),
    },
});

const fitSupportPoints = (
    facts: AuctionHandFacts,
    trumpSuit: Suit,
): number => facts.hcp + SUITS.reduce((points, suit) => {
    if (suit === trumpSuit) return points;
    const length = facts.suitLengths[suit];
    return points + (length === 0 ? 3 : length === 1 ? 1 : 0);
}, 0);

const evaluateAuctionHandConstraint = (
    facts: AuctionHandFacts,
    constraint: AuctionHandConstraint,
): boolean => {
    switch (constraint.kind) {
        case "hcp-range":
            return (constraint.range.lowerBound === null ||
                facts.hcp >= constraint.range.lowerBound) &&
                (constraint.range.upperBound === null ||
                    facts.hcp <= constraint.range.upperBound);
        case "fit-support-points-range": {
            const points = fitSupportPoints(facts, constraint.suit);
            return (constraint.range.lowerBound === null ||
                points >= constraint.range.lowerBound) &&
                (constraint.range.upperBound === null ||
                    points <= constraint.range.upperBound);
        }
        case "suit-length-range": {
            const length = facts.suitLengths[constraint.suit];
            return length >= constraint.range.lowerBound &&
                length <= constraint.range.upperBound;
        }
        case "balanced":
            return facts.balanced === constraint.value;
        case "not":
            return !evaluateAuctionHandConstraint(facts, constraint.constraint);
        case "and":
            return constraint.constraints.every((part) =>
                evaluateAuctionHandConstraint(facts, part),
            );
        case "or":
            return constraint.constraints.some((part) =>
                evaluateAuctionHandConstraint(facts, part),
            );
    }
};

const hcpConstraintResult = (
    constraint: AuctionHandConstraint,
    points: number,
    shapeRange: AuctionShapeRange,
): boolean | null => {
    switch (constraint.kind) {
        case "hcp-range":
            return (constraint.range.lowerBound === null ||
                points >= constraint.range.lowerBound) &&
                (constraint.range.upperBound === null ||
                    points <= constraint.range.upperBound);
        case "fit-support-points-range":
            return null;
        case "suit-length-range": {
            const knownRange = shapeRange.suitLengths[constraint.suit];
            if (knownRange.upperBound < constraint.range.lowerBound ||
                knownRange.lowerBound > constraint.range.upperBound) {
                return false;
            }
            return knownRange.lowerBound >= constraint.range.lowerBound &&
                knownRange.upperBound <= constraint.range.upperBound
                ? true
                : null;
        }
        case "balanced":
            return shapeRange.balanced === null ? null : shapeRange.balanced === constraint.value;
        case "not": {
            const result = hcpConstraintResult(constraint.constraint, points, shapeRange);
            return result === null ? null : !result;
        }
        case "and": {
            const results = constraint.constraints.map((part) =>
                hcpConstraintResult(part, points, shapeRange),
            );
            if (results.some((result) => result === false)) return false;
            return results.every((result) => result === true) ? true : null;
        }
        case "or": {
            const results = constraint.constraints.map((part) =>
                hcpConstraintResult(part, points, shapeRange),
            );
            if (results.some((result) => result === true)) return true;
            return results.every((result) => result === false) ? false : null;
        }
    }
};

const containsHcpConstraint = (constraint: AuctionHandConstraint): boolean => {
    switch (constraint.kind) {
        case "hcp-range":
            return true;
        case "fit-support-points-range":
        case "suit-length-range":
        case "balanced":
            return false;
        case "not":
            return containsHcpConstraint(constraint.constraint);
        case "and":
        case "or":
            return constraint.constraints.some(containsHcpConstraint);
    }
};

const projectHcpRangeWithConstraint = (
    current: AuctionHcpRange | null,
    constraint: AuctionHandConstraint | null,
    shapeRange: AuctionShapeRange,
): AuctionHcpRange | null => {
    if (constraint === null || !containsHcpConstraint(constraint)) return current;
    const lower = current?.lowerBound ?? 0;
    const upper = current?.upperBound ?? 40;
    const possible: number[] = [];
    for (let points = lower; points <= upper; points += 1) {
        if (hcpConstraintResult(constraint, points, shapeRange) !== false) possible.push(points);
    }
    const minimum = possible[0];
    const maximum = possible[possible.length - 1];
    if (minimum === undefined || maximum === undefined) return null;
    if (current === null && minimum === 0 && maximum === 40) return null;
    return hcpRange(minimum, maximum);
};

const constraintHasPossibleHcp = (
    current: AuctionHcpRange | null,
    constraint: AuctionHandConstraint | null,
    shapeRange: AuctionShapeRange,
): boolean => {
    if (constraint === null || !containsHcpConstraint(constraint)) return true;
    const lower = current?.lowerBound ?? 0;
    const upper = current?.upperBound ?? 40;
    for (let points = lower; points <= upper; points += 1) {
        if (hcpConstraintResult(constraint, points, shapeRange) !== false) return true;
    }
    return false;
};

const suitLengthRange = (
    lowerBound: number,
    upperBound: number,
): AuctionSuitLengthRange => ({ lowerBound, upperBound });

const minimumSuitLengthRange = (lowerBound: number): AuctionSuitLengthRange =>
    suitLengthRange(lowerBound, 13);

const emptyAuctionShapeRange = (): AuctionShapeRange => ({
    balanced: null,
    suitLengths: {
        clubs: suitLengthRange(0, 13),
        diamonds: suitLengthRange(0, 13),
        hearts: suitLengthRange(0, 13),
        spades: suitLengthRange(0, 13),
    },
});

interface AuctionShapeDeclaration {
    readonly balanced?: boolean;
    readonly suitLengths: Partial<Record<Suit, AuctionSuitLengthRange>>;
}

const balancedShapeDeclaration = (): AuctionShapeDeclaration => ({
    balanced: true,
    suitLengths: {
        clubs: suitLengthRange(2, 5),
        diamonds: suitLengthRange(2, 5),
        hearts: suitLengthRange(2, 5),
        spades: suitLengthRange(2, 5),
    },
});

const notrumpShapeDeclaration = (): AuctionShapeDeclaration => ({
    suitLengths: {
        clubs: suitLengthRange(2, 5),
        diamonds: suitLengthRange(2, 5),
        hearts: suitLengthRange(2, 5),
        spades: suitLengthRange(2, 5),
    },
});

const openingHcpRange = (opening: ContractAuctionCall): AuctionHcpRange | null => {
    if (opening.call === "1NT") return hcpRange(15, 17);
    if (opening.call === "2C") return hcpRange(22, null);
    if (opening.call === "2NT") return hcpRange(20, 21);
    if (opening.call === "3NT") return hcpRange(25, 27);

    const level = Number(opening.call[0]);
    const suit = suitForCall(opening.call);
    if (level === 1 && suit !== null) return hcpRange(12, 21);
    if (level === 2 && (suit === "diamonds" || suit === "hearts" || suit === "spades")) {
        return hcpRange(6, 11);
    }
    if (level === 3 && suit !== null) return hcpRange(0, 11);
    return null;
};

const responderHcpRange = (
    openingCall: ContractBid,
    responseCall: ContractBid,
): AuctionHcpRange | null => {
    if (openingCall === "1NT") {
        if (responseCall === "2C") return hcpRange(8, null);
        if (responseCall === "2S") return hcpRange(10, null);
        if (responseCall === "2NT") return hcpRange(8, 9);
        if (responseCall === "3NT") return hcpRange(10, 15);
        if (responseCall === "3C" || responseCall === "3D") return hcpRange(6, 7);
        if (responseCall === "4D" || responseCall === "4H") return hcpRange(9, 15);
        if (responseCall === "4NT") return hcpRange(16, 17);
        if (responseCall === "5NT") return hcpRange(20, 21);
        return null;
    }

    if (openingCall === "2NT") {
        if (responseCall === "3C") return hcpRange(5, null);
        if (responseCall === "3NT") return hcpRange(4, null);
        if (responseCall === "4NT") return hcpRange(9, null);
        if (responseCall === "5NT") return hcpRange(14, null);
        return null;
    }

    const openingSuit = suitForCall(openingCall);
    const responseSuit = suitForCall(responseCall);
    const openingLevel = Number(openingCall[0]);
    const responseLevel = Number(responseCall[0]);
    if (openingLevel === 1 && openingSuit !== null) {
        const openingIsMajor = openingSuit === "hearts" || openingSuit === "spades";
        if (responseCall === "1NT") {
            if (openingIsMajor) return hcpRange(6, 12);
            return openingCall === "1C" ? hcpRange(6, 10) : hcpRange(6, 9);
        }
        if (openingCall === "1H" && responseCall === "2S") return hcpRange(4, 8);
        if ((openingCall === "1H" && responseCall === "3S") ||
            (openingCall === "1S" && responseCall === "3H") ||
            (openingIsMajor && (responseCall === "4C" || responseCall === "4D"))) {
            return hcpRange(13, null);
        }
        if (openingIsMajor && responseLevel === 4 &&
            ((openingCall === "1H" && responseCall === "4S") ||
                (openingCall === "1S" && responseCall === "4H"))) {
            return hcpRange(4, 9);
        }
        if (openingIsMajor && responseLevel === 3 &&
            (responseCall === "3C" || responseCall === "3D")) {
            return responseCall === "3C" ? hcpRange(10, 12) : hcpRange(6, 9);
        }
        if ((openingCall === "1C" && responseCall === "3D") ||
            (openingCall === "1D" && responseCall === "3C")) {
            return hcpRange(8, 11);
        }
        if (openingIsMajor && responseSuit === openingSuit && responseLevel === 4) {
            return hcpRange(0, 9);
        }
        if (responseCall === "2NT") {
            if (openingIsMajor) return hcpRange(13, null);
            return openingCall === "1C" ? hcpRange(10, 12) : hcpRange(11, 12);
        }
        if (responseLevel === 1 && responseSuit !== null && responseSuit !== openingSuit) {
            return hcpRange(6, null);
        }
        if (responseSuit === openingSuit && responseLevel === 2) {
            return openingIsMajor ? hcpRange(0, 9) : hcpRange(10, null);
        }
        if (responseSuit === openingSuit && responseLevel === 3) {
            return openingIsMajor ? hcpRange(0, 5) : hcpRange(0, 8);
        }
        if (responseLevel === 2 && responseSuit !== null && responseSuit !== openingSuit) {
            if (openingIsMajor) {
                return hcpRange(13, null);
            }
            if (openingCall === "1C" && responseSuit === "diamonds") {
                return hcpRange(4, 8);
            }
            return responseSuit === "hearts" || responseSuit === "spades"
                ? hcpRange(4, 8)
                : hcpRange(13, null);
        }
        if (responseCall === "3NT") return hcpRange(13, null);
    }

    if (openingLevel === 2 &&
        (openingSuit === "diamonds" || openingSuit === "hearts" || openingSuit === "spades")) {
        if (responseCall === "2NT") return hcpRange(16, null);
        if (responseCall === "3NT") return hcpRange(19, null);
        if (responseLevel === 2 && responseSuit !== null && responseSuit !== openingSuit) {
            return hcpRange(16, null);
        }
        if (responseLevel === 3 && responseSuit !== openingSuit) return hcpRange(16, null);
        if (responseSuit === openingSuit && (responseLevel === 3 || responseLevel === 4)) {
            return hcpRange(0, 10);
        }
    }

    if (openingLevel === 3 && openingSuit !== null) {
        if (responseCall === "3NT") return hcpRange(16, null);
        if (responseSuit === openingSuit && responseLevel === 4) return hcpRange(0, 9);
    }
    return null;
};

const fitSupportPointsConstraintForCall = (
    previousCalls: readonly PublicAuctionCall[],
    entry: ContractAuctionCall,
): AuctionHandConstraint | null => {
    const previousBids = previousCalls.filter(
        (bid): bid is ContractAuctionCall => isBid(bid.call),
    );
    const opening = previousBids[0];
    const openingSuit = opening === undefined ? null : suitForCall(opening.call);
    if (previousBids.length !== 1 ||
        opening === undefined ||
        (openingSuit !== "hearts" && openingSuit !== "spades") ||
        Number(opening.call[0]) !== 1 ||
        entry.player === opening.player ||
        !samePartnership(entry.player, opening.player) ||
        entry.call !== bidCall(2, openingSuit)) {
        return null;
    }

    return {
        kind: "fit-support-points-range",
        suit: openingSuit,
        range: hcpRange(6, null),
    };
};

const isFirstNaturalResponseToOneNotrump = (
    previousBids: readonly ContractAuctionCall[],
    entry: ContractAuctionCall,
): boolean => {
    const opening = previousBids[0];
    if (opening?.call !== "1NT" ||
        !samePartnership(opening.player, entry.player) ||
        opening.player === entry.player) {
        return false;
    }
    const teamBids = previousBids.filter((bid) => samePartnership(bid.player, entry.player));
    const hasFirstResponseContext = teamBids.length === 1 &&
        teamBids[0]?.player === opening.player &&
        teamBids[0]?.call === opening.call &&
        previousBids.some((bid) => !samePartnership(bid.player, entry.player));
    if (!hasFirstResponseContext) return false;

    const opponentBid = previousBids.find((bid) =>
        !samePartnership(bid.player, entry.player),
    );
    if (entry.call === "3C" || entry.call === "3D" || entry.call === "3NT") return true;
    if (entry.call === "2NT") return opponentBid === undefined || Number(opponentBid.call[0]) !== 2;
    return entry.call === "4NT" &&
        opponentBid !== undefined &&
        Number(opponentBid.call[0]) <= 3;
};

const rebidHcpRange = (
    teamBids: readonly ContractAuctionCall[],
    player: Direction,
    callValue: ContractBid,
): AuctionHcpRange | null => {
    const opening = teamBids[0];
    const response = teamBids[1];
    if (opening === undefined || response === undefined) return null;

    const openingSuit = suitForCall(opening.call);
    const responseSuit = suitForCall(response.call);
    const callSuit = suitForCall(callValue);
    const callLevel = Number(callValue[0]);
    const openingLevel = Number(opening.call[0]);
    const responseLevel = Number(response.call[0]);
    if (teamBids.length === 2 && player === opening.player && opening.call === "1D") {
        if ((response.call === "1H" || response.call === "1S") &&
            callValue === "2C") {
            return hcpRange(12, 18);
        }
        if (response.call === "1NT" && callValue === "2C") {
            return hcpRange(12, 18);
        }
        if (response.call === "2C" && callValue === "3NT") {
            return hcpRange(12, 14);
        }
    }
    if (player === opening.player) {
        if (openingLevel === 1 && (openingSuit === "hearts" || openingSuit === "spades")) {
            if (response.call === "2NT") {
                if (callValue === "3NT") return hcpRange(14, 17);
                if (callSuit === openingSuit && callLevel === 4) return hcpRange(12, 13);
            }
            if (responseSuit === openingSuit &&
                response.call === bidCall(2, openingSuit) &&
                callValue === "2NT") {
                return hcpRange(18, 19);
            }
            if (responseSuit === openingSuit && response.call === bidCall(2, openingSuit)) {
                if (callSuit === openingSuit && callLevel === 3) return hcpRange(16, 18);
                if (callSuit === openingSuit && callLevel === 4) return hcpRange(19, null);
            }
            if (response.call === "1NT" && callValue === "2NT") return hcpRange(18, 19);
        }
        if (openingLevel === 1 && (openingSuit === "clubs" || openingSuit === "diamonds")) {
            if (responseLevel === 1 &&
                (responseSuit === "hearts" || responseSuit === "spades") &&
                callValue === "2NT") {
                return hcpRange(18, 19);
            }
            if (response.call === "1NT") {
                if (callValue === "2NT") return hcpRange(18, 19);
                if (callValue === "1NT") return hcpRange(12, 14);
            }
            if (responseSuit === openingSuit && response.call === bidCall(2, openingSuit) &&
                callValue === "3NT") {
                return hcpRange(18, 19);
            }
        }
    }
    return null;
};

const directOvercallHcpRange = (
    opening: ContractAuctionCall,
    overcall: ContractAuctionCall,
): AuctionHcpRange | null => {
    const level = Number(overcall.call[0]);
    const suit = suitForCall(overcall.call);
    const openingSuit = suitForCall(opening.call);
    if (opening.call === "1NT") {
        if (overcall.call === "2D") return hcpRange(10, null);
        if (overcall.call === "2C" || overcall.call === "2H" || overcall.call === "2S") {
            return hcpRange(12, null);
        }
        if (overcall.call === "2NT") return hcpRange(15, null);
        if (level === 3 && suit !== null) return hcpRange(6, 11);
        return null;
    }
    if (openingSuit === null) return null;
    if (overcall.call === "1NT") return hcpRange(15, 18);
    if (overcall.call === "2NT") {
        return Number(opening.call[0]) === 1
            ? hcpRange(16, null)
            : hcpRange(15, 18);
    }
    if (suit === null) return null;
    if (suit === openingSuit && Number(opening.call[0]) === 1) {
        if (level === 2) return hcpRange(12, null);
        if (level === 3) return hcpRange(16, 18);
        return null;
    }
    if (level === 1) return hcpRange(9, 17);
    if (Number(opening.call[0]) === 2 && level === 2) return hcpRange(12, 17);
    if (level >= 2 && level <= 3) return hcpRange(6, 17);
    return null;
};

const overcallResponseHcpRange = (
    opening: ContractAuctionCall,
    overcall: ContractAuctionCall,
    response: ContractAuctionCall,
    previousBids: readonly ContractAuctionCall[],
): AuctionHcpRange | null => {
    if (overcall.call === "2NT" ||
        (Number(opening.call[0]) === 1 &&
            Number(overcall.call[0]) === 2 &&
            suitForCall(overcall.call) === suitForCall(opening.call))) {
        return null;
    }

    const openingSuit = suitForCall(opening.call);
    const overcallSuit = suitForCall(overcall.call);
    const responseSuit = suitForCall(response.call);
    const responseLevel = Number(response.call[0]);
    const overcallLevel = Number(overcall.call[0]);
    const latestBid = previousBids[previousBids.length - 1];
    const opponentsRaisedOpening = openingSuit !== null &&
        latestBid !== undefined &&
        samePartnership(latestBid.player, opening.player) &&
        suitForCall(latestBid.call) === openingSuit &&
        Number(latestBid.call[0]) > Number(opening.call[0]);

    if (overcall.call === "1NT") {
        if (response.call === "1NT") return hcpRange(8, 12);
        if (response.call === "2NT") return hcpRange(8, 12);
        if (response.call === "3NT") return hcpRange(13, null);
        if (responseSuit === openingSuit) return hcpRange(11, null);
        return null;
    }
    if (overcallSuit === null || responseSuit === null) return null;
    if (responseSuit === overcallSuit) {
        if (responseLevel >= overcallLevel + 2) return hcpRange(0, 5);
        if (opponentsRaisedOpening || responseLevel === overcallLevel + 1) {
            return hcpRange(6, 10);
        }
    }
    if (responseSuit === openingSuit && responseLevel > Number(opening.call[0])) {
        return hcpRange(11, null);
    }
    if (response.call === "1NT") return hcpRange(8, 12);
    if (response.call === "2NT") return hcpRange(10, 12);
    if (response.call === "3NT") return hcpRange(15, null);
    if (responseLevel === 1) return hcpRange(8, null);
    if (responseLevel === 2) return hcpRange(5, 12);
    if (responseLevel >= 3) return hcpRange(13, null);
    return null;
};

const naturalOvercallerRebidHcpRange = (
    opening: ContractAuctionCall,
    teamBids: readonly ContractAuctionCall[],
    call: ContractBid,
): AuctionHcpRange | null => {
    const overcall = teamBids[0];
    const partnerResponse = teamBids[1];
    if (overcall === undefined || partnerResponse === undefined ||
        !isNaturalSuitOvercall(opening.call, overcall.call)) {
        return null;
    }

    const openingSuit = suitForCall(opening.call);
    const overcallSuit = suitForCall(overcall.call);
    const responseSuit = suitForCall(partnerResponse.call);
    const callSuit = suitForCall(call);
    if (partnerResponse.call === "1NT") {
        if (call === "2NT") return hcpRange(15, 17);
        if (call === "3NT") return hcpRange(18, null);
    }
    if (partnerResponse.call === "2NT" && call === "3NT") {
        return hcpRange(15, null);
    }
    if (responseSuit !== null && responseSuit === overcallSuit &&
        callSuit === overcallSuit && isGameContract(call)) {
        return hcpRange(16, null);
    }
    if (callSuit === overcallSuit && callSuit !== null) return hcpRange(8, null);
    if (callSuit === responseSuit && callSuit !== null) return hcpRange(15, null);
    if (callSuit === openingSuit && callSuit !== null) return hcpRange(11, null);
    return null;
};

const competitiveOpeningResponseHcpRange = (
    opening: ContractAuctionCall,
    response: ContractAuctionCall,
    previousBids: readonly ContractAuctionCall[],
): AuctionHcpRange | null => {
    const openingSuit = suitForCall(opening.call);
    const responseSuit = suitForCall(response.call);
    const responseLevel = Number(response.call[0]);
    const opposingBid = [...previousBids].reverse().find(
        (bid) => !samePartnership(bid.player, opening.player),
    );
    const opposingSuit = opposingBid === undefined ? null : suitForCall(opposingBid.call);
    if (Number(opening.call[0]) === 2 && response.call === "3NT" &&
        opposingBid?.call === "2NT") {
        return hcpRange(10, null);
    }
    if (opposingSuit === null) return null;
    if (opening.call === "1NT" && response.call === "2NT" &&
        opposingBid !== undefined && Number(opposingBid.call[0]) === 2) {
        return null;
    }
    if (Number(opening.call[0]) === 2 && openingSuit !== null) {
        if (responseSuit === openingSuit &&
            responseLevel === Number(opening.call[0]) + 1) {
            return hcpRange(8, 15);
        }
        if (responseSuit === opposingSuit) return hcpRange(16, null);
        if (responseSuit !== null) return hcpRange(11, null);
    }
    if (response.call === "1NT") return hcpRange(8, 10);
    if (response.call === "2NT") return hcpRange(11, 12);
    if (response.call === "3NT") return hcpRange(13, null);
    if (responseSuit !== null && responseSuit === openingSuit) {
        if (responseLevel === Number(opening.call[0]) + 1) return hcpRange(6, 10);
        if (responseLevel >= Number(opening.call[0]) + 2) return hcpRange(0, 5);
    }
    if (responseSuit === opposingSuit) return hcpRange(10, null);
    if (responseSuit === null) return null;
    if (responseLevel === 1) return hcpRange(8, null);
    if (responseLevel === 2) return hcpRange(8, 12);
    if (responseLevel >= 3) return hcpRange(13, null);
    return null;
};

const isDirectUnusualVsUnusualResponse = (
    previousBids: readonly ContractAuctionCall[],
    player: Direction,
): boolean => {
    if (previousBids.length !== 2) return false;
    const opening = previousBids[0];
    const overcall = previousBids[1];
    const openingSuit = opening === undefined ? null : suitForCall(opening.call);
    if (opening === undefined || overcall === undefined ||
        openingSuit === null ||
        Number(opening.call[0]) !== 1 ||
        samePartnership(opening.player, overcall.player) ||
        !samePartnership(opening.player, player) ||
        opening.player === player) {
        return false;
    }
    return overcall.call === "2NT" ||
        (Number(overcall.call[0]) === 2 && suitForCall(overcall.call) === openingSuit);
};

const hcpRangeAfterPartnerDouble = (
    previousCalls: readonly PublicAuctionCall[],
    previousBids: readonly ContractAuctionCall[],
    entry: ContractAuctionCall,
): AuctionHcpRange | null => {
    const lastAction = [...previousCalls].reverse().find((bid) => bid.call !== "P");
    if (lastAction?.call !== "X" ||
        !samePartnership(lastAction.player, entry.player) ||
        previousBids.some((bid) => samePartnership(bid.player, entry.player))) {
        return null;
    }
    const suit = suitForCall(entry.call);
    if (entry.call === "2NT") return hcpRange(11, 12);
    if (entry.call === "3NT") return hcpRange(13, 15);
    if (suit === "hearts" || suit === "spades") return hcpRange(8, 17);
    if (suit !== null) return hcpRange(6, 17);
    return null;
};

interface NegativeDoubleTerms {
    readonly unbidMajors: readonly Suit[];
    readonly minimumHcp: number;
}

const negativeDoubleTermsForCalls = (
    opening: ContractBid,
    overcall: ContractBid,
): NegativeDoubleTerms | null => {
    const openingSuit = suitForCall(opening);
    const overcallSuit = suitForCall(overcall);
    const overcallOrder = bidOrder(overcall);
    const negativeDoubleLimit = bidOrder("4H");
    if (Number(opening[0]) !== 1 ||
        openingSuit === null ||
        overcallSuit === null ||
        !isNaturalSuitOvercall(opening, overcall) ||
        overcallOrder === null ||
        negativeDoubleLimit === null ||
        overcallOrder > negativeDoubleLimit) {
        return null;
    }

    const unbidMajors = (["hearts", "spades"] as const).filter(
        (suit) => suit !== openingSuit && suit !== overcallSuit,
    );
    const isOneHeartTwoSpadeException = opening === "1H" && overcall === "2S";
    if (unbidMajors.length === 0 && !isOneHeartTwoSpadeException) return null;

    const overcallLevel = Number(overcall[0]);
    const minimumHcp = overcallLevel === 1 || overcall === "2C"
        ? 8
        : overcallLevel === 2
            ? 10
            : overcallLevel === 3
                ? 13
                : 10;
    return { unbidMajors, minimumHcp };
};

const negativeDoubleTermsForCall = (
    previousCalls: readonly PublicAuctionCall[],
    entry: PublicAuctionCall,
): NegativeDoubleTerms | null => {
    if (entry.call !== "X") return null;
    const previousBids = previousCalls.filter(
        (bid): bid is ContractAuctionCall => isBid(bid.call),
    );
    const opening = previousBids[0];
    const overcall = previousBids[1];
    const lastAction = lastNonPassCall(previousCalls);
    if (previousBids.length !== 2 ||
        opening === undefined ||
        overcall === undefined ||
        opening.player === entry.player ||
        !samePartnership(opening.player, entry.player) ||
        samePartnership(overcall.player, entry.player) ||
        lastAction?.player !== overcall.player ||
        lastAction.call !== overcall.call) {
        return null;
    }
    return negativeDoubleTermsForCalls(opening.call, overcall.call);
};

const negativeDoubleMajorConstraintForCall = (
    previousCalls: readonly PublicAuctionCall[],
    entry: PublicAuctionCall,
): AuctionHandConstraint | null => {
    const terms = negativeDoubleTermsForCall(previousCalls, entry);
    return terms === null || terms.unbidMajors.length === 0
        ? null
        : anyConstraint(terms.unbidMajors.map(
            (suit) => suitLengthConstraint(suit, minimumSuitLengthRange(4)),
        ));
};

interface NegativeDoubleOpenerRebidContext {
    readonly opening: ContractAuctionCall;
    readonly overcall: ContractAuctionCall;
}

const negativeDoubleOpenerRebidContextForCall = (
    previousCalls: readonly PublicAuctionCall[],
    entry: ContractAuctionCall,
): NegativeDoubleOpenerRebidContext | null => {
    const previousBids = previousCalls.filter(
        (bid): bid is ContractAuctionCall => isBid(bid.call),
    );
    const opening = previousBids[0];
    const overcall = previousBids[1];
    const lastAction = lastNonPassCall(previousCalls);
    if (previousBids.length !== 2 ||
        opening === undefined ||
        overcall === undefined ||
        entry.player !== opening.player ||
        lastAction?.call !== "X" ||
        lastAction.player !== partnerOf(opening.player)) {
        return null;
    }
    const negativeDoubleIndex = previousCalls.lastIndexOf(lastAction);
    if (negativeDoubleIndex < 0 ||
        negativeDoubleTermsForCall(
            previousCalls.slice(0, negativeDoubleIndex),
            lastAction,
        ) === null) {
        return null;
    }
    return { opening, overcall };
};

const negativeDoubleOpenerRebidHcpRange = (
    previousCalls: readonly PublicAuctionCall[],
    entry: ContractAuctionCall,
): AuctionHcpRange | null => {
    const context = negativeDoubleOpenerRebidContextForCall(previousCalls, entry);
    if (context === null) return null;
    if (entry.call === "2NT" && Number(context.overcall.call[0]) === 2) {
        return hcpRange(13, 14);
    }
    const suit = suitForCall(entry.call);
    const openingSuit = suitForCall(context.opening.call);
    const overcallSuit = suitForCall(context.overcall.call);
    if ((suit === "hearts" || suit === "spades") &&
        suit !== openingSuit &&
        suit !== overcallSuit) {
        if (Number(entry.call[0]) === 2) return hcpRange(12, 14);
        if (Number(entry.call[0]) >= 3) return hcpRange(15, null);
    }
    return null;
};

const negativeDoubleOpenerRebidShapeDeclaration = (
    previousCalls: readonly PublicAuctionCall[],
    entry: ContractAuctionCall,
): AuctionShapeDeclaration | null => {
    const context = negativeDoubleOpenerRebidContextForCall(previousCalls, entry);
    if (context === null) return null;
    if (entry.call === "2NT" && Number(context.overcall.call[0]) === 2) {
        return balancedShapeDeclaration();
    }
    const suit = suitForCall(entry.call);
    const openingSuit = suitForCall(context.opening.call);
    const overcallSuit = suitForCall(context.overcall.call);
    return (suit === "hearts" || suit === "spades") &&
        suit !== openingSuit &&
        suit !== overcallSuit
        ? { suitLengths: { [suit]: minimumSuitLengthRange(4) } }
        : null;
};

const publicHcpRangeForCall = (
    previousCalls: readonly PublicAuctionCall[],
    entry: PublicAuctionCall,
): AuctionHcpRange | null => {
    const previousBids = previousCalls.filter(
        (bid): bid is ContractAuctionCall => isBid(bid.call),
    );
    if (entry.call === "P") {
        return previousBids.length === 0 ? hcpRange(0, 11) : null;
    }
    if (entry.call === "X") {
        const negativeDoubleTerms = negativeDoubleTermsForCall(previousCalls, entry);
        if (negativeDoubleTerms !== null) {
            return hcpRange(negativeDoubleTerms.minimumHcp, null);
        }
        if (previousBids.length === 1) {
            const opening = previousBids[0];
            if (opening !== undefined && !samePartnership(opening.player, entry.player)) {
                if (opening.call === "1NT") return hcpRange(16, null);
                return Number(opening.call[0]) >= 4
                    ? hcpRange(16, null)
                    : hcpRange(12, null);
            }
        }
        if (previousBids.length === 2) {
            const opening = previousBids[0];
            const partnerOpening = previousBids[1];
            if (opening !== undefined && partnerOpening !== undefined &&
                samePartnership(opening.player, entry.player) &&
                !samePartnership(partnerOpening.player, entry.player)) {
                return hcpRange(6, null);
            }
        }
        return null;
    }
    if (entry.call === "XX") {
        const lastAction = [...previousCalls].reverse().find((bid) => bid.call !== "P");
        const latestBid = previousBids[previousBids.length - 1];
        if (lastAction?.call === "X" &&
            samePartnership(lastAction.player, entry.player) &&
            latestBid !== undefined &&
            samePartnership(latestBid.player, entry.player)) {
            return hcpRange(10, null);
        }
        return null;
    }
    if (!isBid(entry.call)) return null;
    const entryBid: ContractAuctionCall = { player: entry.player, call: entry.call };
    if (previousBids.length === 0) return openingHcpRange(entryBid);
    if (previousBids.length === 3) {
        const opening = previousBids[0];
        const response = previousBids[1];
        const openerRebid = previousBids[2];
        const signoffSuit = opening === undefined || response === undefined || openerRebid === undefined
            ? null
            : weakMajorSignoffSuit(opening.call, response.call, openerRebid.call);
        const isUncontested = opening !== undefined &&
            previousCalls.every((bid) =>
                bid.call === "P" || samePartnership(bid.player, opening.player),
            );
        if (signoffSuit !== null &&
            response?.player === entry.player &&
            opening?.player === openerRebid?.player &&
            entry.call === bidCall(2, signoffSuit) &&
            isUncontested) {
            return hcpRange(6, 9);
        }
    }
    if (isDirectUnusualVsUnusualResponse(previousBids, entry.player)) {
        return entryBid.call === "3NT" ? hcpRange(13, null) : hcpRange(6, 17);
    }
    if (isFirstNaturalResponseToOneNotrump(previousBids, entryBid)) {
        return responderHcpRange("1NT", entryBid.call);
    }
    const negativeDoubleRebidRange = negativeDoubleOpenerRebidHcpRange(previousCalls, entryBid);
    if (negativeDoubleRebidRange !== null) return negativeDoubleRebidRange;
    const partnerDoubleRange = hcpRangeAfterPartnerDouble(previousCalls, previousBids, entryBid);
    if (partnerDoubleRange !== null) return partnerDoubleRange;
    if (previousCalls.some(
        (bid) => bid.call === "X" && samePartnership(bid.player, entry.player),
    )) {
        return null;
    }

    const teamBids = previousBids.filter((bid) => samePartnership(bid.player, entry.player));
    if (teamBids.length === 0) {
        const firstBid = previousBids[0];
        return firstBid === undefined ? null : directOvercallHcpRange(firstBid, entryBid);
    }
    const firstTeamBid = teamBids[0];
    if (teamBids.length === 1 && firstTeamBid !== undefined &&
        firstTeamBid.player !== entry.player) {
        const firstBid = previousBids[0];
        if (firstBid !== undefined && firstTeamBid !== firstBid) {
            return overcallResponseHcpRange(firstBid, firstTeamBid, entryBid, previousBids);
        }
        if (firstBid !== undefined && previousBids.some(
            (bid) => !samePartnership(bid.player, firstBid.player),
        )) {
            return competitiveOpeningResponseHcpRange(firstBid, entryBid, previousBids);
        }
        return responderHcpRange(firstTeamBid.call, entryBid.call);
    }
    if (teamBids.length >= 2 && firstTeamBid !== undefined &&
        firstTeamBid !== previousBids[0]) {
        const firstBid = previousBids[0];
        return firstBid === undefined || firstTeamBid.player !== entry.player
            ? null
            : naturalOvercallerRebidHcpRange(firstBid, teamBids, entryBid.call);
    }
    return rebidHcpRange(teamBids, entry.player, entryBid.call);
};

const mergeHcpRange = (
    current: AuctionHcpRange | null,
    declared: AuctionHcpRange,
): AuctionHcpRange | null => {
    if (current === null) return declared;
    const lowerBound = current.lowerBound === null
        ? declared.lowerBound
        : declared.lowerBound === null
            ? current.lowerBound
            : Math.max(current.lowerBound, declared.lowerBound);
    const upperBound = current.upperBound === null
        ? declared.upperBound
        : declared.upperBound === null
            ? current.upperBound
            : Math.min(current.upperBound, declared.upperBound);
    if (lowerBound !== null && upperBound !== null && lowerBound > upperBound) return null;
    return hcpRange(lowerBound, upperBound);
};

const basePublicShapeDeclarationForCall = (
    previousCalls: readonly PublicAuctionCall[],
    entry: ContractAuctionCall,
): AuctionShapeDeclaration | null => {
    const previousBids = previousCalls.filter(
        (bid): bid is ContractAuctionCall => isBid(bid.call),
    );
    const level = Number(entry.call[0]);
    const suit = suitForCall(entry.call);
    if (previousBids.length === 0) {
        if (suit === null) {
            return level <= 3 && entry.call.endsWith("NT")
                ? balancedShapeDeclaration()
                : null;
        }
        if (level === 1) {
            return {
                suitLengths: {
                    [suit]: minimumSuitLengthRange(
                        suit === "hearts" || suit === "spades" ? 5 : 3,
                    ),
                },
            };
        }
        if (level === 2 && suit !== "clubs") {
            return {
                balanced: false,
                suitLengths: { [suit]: minimumSuitLengthRange(6) },
            };
        }
        if (level === 3) {
            return {
                balanced: false,
                suitLengths: { [suit]: minimumSuitLengthRange(7) },
            };
        }
        return null;
    }

    const opening = previousBids[0];
    if (opening === undefined) return null;
    const openingSuit = suitForCall(opening.call);
    const hasOpponentInterference = previousBids.some(
        (bid) => !samePartnership(bid.player, opening.player),
    );
    const teamBids = previousBids.filter((bid) => samePartnership(bid.player, entry.player));
    const negativeDoubleRebidShape = negativeDoubleOpenerRebidShapeDeclaration(previousCalls, entry);
    if (negativeDoubleRebidShape !== null) return negativeDoubleRebidShape;
    const reverseCappellettiForcedHeartResponse =
        opening.call === "1NT" &&
        previousBids.length === 2 &&
        previousBids[1]?.call === "2D" &&
        entry.call === "2H" &&
        samePartnership(previousBids[1].player, entry.player) &&
        !samePartnership(opening.player, entry.player);
    if (reverseCappellettiForcedHeartResponse) return null;
    if (isDirectUnusualVsUnusualResponse(previousBids, entry.player)) {
        if (entry.call === "3NT") return balancedShapeDeclaration();
        if (suit !== null && suit === openingSuit) {
            return { suitLengths: { [suit]: minimumSuitLengthRange(3) } };
        }
        return null;
    }
    if (isFirstNaturalResponseToOneNotrump(previousBids, entry)) {
        if (entry.call.endsWith("NT")) return balancedShapeDeclaration();
        const responseSuit = suitForCall(entry.call);
        return responseSuit === null
            ? null
            : {
                balanced: false,
                suitLengths: { [responseSuit]: minimumSuitLengthRange(6) },
            };
    }
    const lastAction = [...previousCalls].reverse().find((bid) => bid.call !== "P");
    if (lastAction?.call === "X" &&
        samePartnership(lastAction.player, entry.player) &&
        teamBids.length === 0) {
        if (entry.call === "2NT" || entry.call === "3NT") {
            return balancedShapeDeclaration();
        }
        if (suit !== null) {
            return {
                suitLengths: {
                    [suit]: minimumSuitLengthRange(
                        suit === "hearts" || suit === "spades" ? 4 : 3,
                    ),
                },
            };
        }
        return null;
    }
    if (teamBids.length === 0) {
        if (entry.call === "1NT") return balancedShapeDeclaration();
        if (suit === null || openingSuit === null) return null;
        if (samePartnership(entry.player, opening.player) &&
            suit === openingSuit && level > Number(opening.call[0])) {
            const openingLevel = Number(opening.call[0]);
            const openingIsMajor = openingSuit === "hearts" || openingSuit === "spades";
            const minimumSupport = openingLevel === 2
                ? level === openingLevel + 1 ? 3 : 4
                : openingLevel === 1
                    ? openingIsMajor
                        ? level === 2 ? 3 : 4
                        : level === 2 ? 4 : 5
                    : openingLevel === 3 && level === 4 ? 4 : 0;
            if (minimumSupport > 0) {
                return {
                    suitLengths: { [suit]: minimumSuitLengthRange(minimumSupport) },
                };
            }
        }
        if (suit === openingSuit && Number(opening.call[0]) === 1 && level === 2) {
            const shownMajors = openingSuit === "clubs" || openingSuit === "diamonds"
                ? { hearts: minimumSuitLengthRange(5), spades: minimumSuitLengthRange(5) }
                : {
                    [openingSuit === "hearts" ? "spades" : "hearts"]: minimumSuitLengthRange(5),
                };
            return { suitLengths: shownMajors };
        }
        if (suit === openingSuit && Number(opening.call[0]) === 1 && level === 3) {
            return {
                balanced: false,
                suitLengths: { [suit]: minimumSuitLengthRange(6) },
            };
        }
        if (suit !== openingSuit) {
            return { suitLengths: { [suit]: minimumSuitLengthRange(5) } };
        }
        return null;
    }

    if (teamBids.length === 2 &&
        teamBids[0] === opening &&
        opening.player === entry.player &&
        (openingSuit === "hearts" || openingSuit === "spades") &&
        Number(opening.call[0]) === 1 &&
        teamBids[1]?.player !== entry.player &&
        entry.call === "2NT" &&
        !previousBids.some((bid) => !samePartnership(bid.player, opening.player))) {
        return balancedShapeDeclaration();
    }

    if (teamBids.length === 2 &&
        teamBids[0] === opening &&
        opening.call === "1D" &&
        opening.player === entry.player &&
        teamBids[1]?.player !== entry.player &&
        !hasOpponentInterference) {
        const response = teamBids[1];
        if ((response?.call === "1H" || response?.call === "1S") &&
            entry.call === "2C") {
            return {
                suitLengths: {
                    clubs: minimumSuitLengthRange(4),
                    diamonds: minimumSuitLengthRange(4),
                },
            };
        }
        if (response?.call === "1NT" && entry.call === "2C") {
            return { suitLengths: { clubs: minimumSuitLengthRange(4) } };
        }
        if (response?.call === "2C") {
            if (entry.call === "2D") {
                return { suitLengths: { diamonds: minimumSuitLengthRange(5) } };
            }
            if (entry.call === "2H") {
                return {
                    suitLengths: {
                        diamonds: suitLengthRange(0, 4),
                        hearts: minimumSuitLengthRange(4),
                    },
                };
            }
            if (entry.call === "2S") {
                return {
                    suitLengths: {
                        diamonds: suitLengthRange(0, 4),
                        spades: minimumSuitLengthRange(4),
                    },
                };
            }
            if (entry.call === "2NT") {
                return {
                    suitLengths: {
                        spades: suitLengthRange(3, 3),
                        hearts: suitLengthRange(3, 3),
                        diamonds: suitLengthRange(4, 4),
                        clubs: suitLengthRange(3, 3),
                    },
                };
            }
            if (entry.call === "3C") {
                return { suitLengths: { clubs: minimumSuitLengthRange(4) } };
            }
        }
    }

    const partnerBid = teamBids[0];
    if (teamBids.length !== 1 || partnerBid === undefined || partnerBid.player === entry.player) {
        if (teamBids.length === 2 &&
            teamBids[0]?.player === entry.player &&
            teamBids[1]?.player !== entry.player &&
            teamBids[1]?.call === "2NT" &&
            isNaturalSuitOvercall(opening.call, teamBids[0].call) &&
            suit !== null &&
            suit === suitForCall(teamBids[0].call) &&
            level > Number(teamBids[0].call[0])) {
            return {
                balanced: false,
                suitLengths: { [suit]: minimumSuitLengthRange(6) },
            };
        }
        return null;
    }
    if (entry.call === "2NT" &&
        isNaturalSuitOvercall(opening.call, partnerBid.call)) {
        return notrumpShapeDeclaration();
    }
    const isFirstResponse = partnerBid === opening && partnerBid.player !== entry.player;
    if (!hasOpponentInterference &&
        isFirstResponse &&
        opening.call === "2C" &&
        (entry.call === "2D" || entry.call === "2H" || entry.call === "2S")) {
        return null;
    }
    if (isFirstResponse && suit !== null && openingSuit !== null) {
        if (!hasOpponentInterference &&
            opening.call === "1H" && entry.call === "2S") {
            return {
                balanced: false,
                suitLengths: { spades: minimumSuitLengthRange(6) },
            };
        }
        if (Number(opening.call[0]) === 2 &&
            (openingSuit === "diamonds" || openingSuit === "hearts" || openingSuit === "spades") &&
            suit !== openingSuit) {
            return {
                balanced: false,
                suitLengths: { [suit]: minimumSuitLengthRange(5) },
            };
        }
        if (!hasOpponentInterference &&
            opening.call === "1C" && entry.call === "2D") {
            return {
                balanced: false,
                suitLengths: { diamonds: minimumSuitLengthRange(6) },
            };
        }
        if (opening.call === "1D" && entry.call === "2C") {
            return { suitLengths: { clubs: minimumSuitLengthRange(4) } };
        }
        if (!hasOpponentInterference &&
            ((opening.call === "1C" && entry.call === "3D") ||
            (opening.call === "1D" && entry.call === "3C"))) {
            return {
                balanced: false,
                suitLengths: { [suit]: minimumSuitLengthRange(6) },
            };
        }
        if (!hasOpponentInterference &&
            (opening.call === "1C" || opening.call === "1D") &&
            Number(entry.call[0]) === 2 &&
            (suit === "hearts" || suit === "spades")) {
            return {
                balanced: false,
                suitLengths: { [suit]: minimumSuitLengthRange(6) },
            };
        }
        if ((openingSuit === "hearts" || openingSuit === "spades") &&
            Number(opening.call[0]) === 1 &&
            Number(entry.call[0]) === 2 &&
            suit !== openingSuit) {
            return {
                suitLengths: {
                    [suit]: minimumSuitLengthRange(
                        !hasOpponentInterference &&
                        (entry.call === "2C" || entry.call === "2D")
                            ? 4
                            : 5,
                    ),
                },
            };
        }
    }
    if (partnerBid === opening && !hasOpponentInterference &&
        (opening.call === "1H" || opening.call === "1S")) {
        const openingMajor = suitForCall(opening.call);
        if (openingMajor === null) return null;
        if (entry.call === "3C" || entry.call === "3D") {
            return { suitLengths: { [openingMajor]: minimumSuitLengthRange(4) } };
        }
        if ((opening.call === "1H" && entry.call === "3S") ||
            (opening.call === "1S" && entry.call === "3H") ||
            entry.call === "4C" || entry.call === "4D") {
            const shortSuit = suitForCall(entry.call);
            if (shortSuit === null || shortSuit === openingMajor) return null;
            return {
                balanced: false,
                suitLengths: {
                    [openingMajor]: minimumSuitLengthRange(4),
                    [shortSuit]: suitLengthRange(1, 1),
                },
            };
        }
        if (entry.call === "2NT") {
            return { suitLengths: { [openingMajor]: minimumSuitLengthRange(4) } };
        }
        if ((opening.call === "1H" && entry.call === "4S") ||
            (opening.call === "1S" && entry.call === "4H")) {
            const oppositeMajor: Suit = opening.call === "1H" ? "spades" : "hearts";
            return { suitLengths: { [oppositeMajor]: minimumSuitLengthRange(8) } };
        }
        if (entry.call === bidCall(4, openingMajor)) {
            return { suitLengths: { [openingMajor]: minimumSuitLengthRange(5) } };
        }
    }
    const latestOpponentBid = [...previousBids].reverse().find(
        (bid) => !samePartnership(bid.player, opening.player),
    );
    const isCompetitiveOpeningResponse =
        partnerBid.player === opening.player && latestOpponentBid !== undefined;
    if (suit === null) {
        return isCompetitiveOpeningResponse && entry.call.endsWith("NT")
            ? balancedShapeDeclaration()
            : null;
    }
    const partnerSuit = suitForCall(partnerBid.call);
    if (partnerSuit === null) return null;
    if (suit === partnerSuit) {
        const latestBid = previousBids[previousBids.length - 1];
        const opponentsRaisedOpening = openingSuit !== null &&
            latestBid !== undefined &&
            samePartnership(latestBid.player, opening.player) &&
            suitForCall(latestBid.call) === openingSuit &&
            Number(latestBid.call[0]) > Number(opening.call[0]);
        const partnerOpened = partnerBid.player === opening.player;
        const isWeakJumpRaise = partnerOpened &&
            !opponentsRaisedOpening &&
            level >= Number(partnerBid.call[0]) + 2;
        const minimumSupport = isWeakJumpRaise
            ? partnerSuit === "hearts" || partnerSuit === "spades"
                ? 4
                : hasOpponentInterference
                    ? 4
                    : 5
            : 3;
        return {
            suitLengths: {
                [suit]: minimumSuitLengthRange(minimumSupport),
            },
        };
    }
    if (suit === openingSuit ||
        (latestOpponentBid !== undefined && suit === suitForCall(latestOpponentBid.call))) {
        return null;
    }
    return {
        suitLengths: {
            [suit]: minimumSuitLengthRange(
                isCompetitiveOpeningResponse
                    ? level === 1 ? 4 : level === 2 ? 5 : 6
                    : level <= 2 ? 4 : 5,
            ),
        },
    };
};

interface NaturalSuitCallTrace {
    readonly firstMinimum: number;
    count: number;
}

const isInvertedMinorSequenceForSuit = (
    previousCalls: readonly PublicAuctionCall[],
    suit: Suit,
): boolean => {
    const previousBids = previousCalls.filter(
        (bid): bid is ContractAuctionCall => isBid(bid.call),
    );
    const opening = previousBids[0];
    const openingSuit = opening === undefined ? null : suitForCall(opening.call);
    if (opening === undefined ||
        (openingSuit !== "clubs" && openingSuit !== "diamonds") ||
        openingSuit !== suit) {
        return false;
    }
    const firstPartnerBid = previousBids.find(
        (bid) => samePartnership(bid.player, opening.player) && bid.player !== opening.player,
    );
    if (firstPartnerBid?.call !== bidCall(2, openingSuit)) return false;
    const openingIndex = previousCalls.indexOf(opening);
    const responseIndex = previousCalls.indexOf(firstPartnerBid);
    return !previousCalls.slice(openingIndex + 1, responseIndex).some(
        (bid) => bid.call !== "P" && !samePartnership(bid.player, opening.player),
    );
};

const isFourthSuitForcingCall = (
    previousCalls: readonly PublicAuctionCall[],
    entry: ContractAuctionCall,
): boolean => {
    const previousBids = previousCalls.filter(
        (bid): bid is ContractAuctionCall => isBid(bid.call),
    );
    if (previousBids.length !== 3) return false;
    const opening = previousBids[0];
    const response = previousBids[1];
    const openerRebid = previousBids[2];
    const suit = suitForCall(entry.call);
    const previousSuits = previousBids.map((bid) => suitForCall(bid.call));
    return opening !== undefined &&
        response !== undefined &&
        openerRebid !== undefined &&
        suit !== null &&
        Number(opening.call[0]) === 1 &&
        opening.player === openerRebid.player &&
        response.player === entry.player &&
        samePartnership(opening.player, entry.player) &&
        previousSuits.every((previousSuit) => previousSuit !== null) &&
        new Set(previousSuits).size === 3 &&
        !previousSuits.includes(suit);
};

const isNewMinorForcingCall = (
    previousCalls: readonly PublicAuctionCall[],
    entry: ContractAuctionCall,
): boolean => {
    const suit = suitForCall(entry.call);
    if (suit !== "clubs" && suit !== "diamonds") return false;
    const previousBids = previousCalls.filter(
        (bid): bid is ContractAuctionCall => isBid(bid.call),
    );
    const opening = previousBids[0];
    const openingSuit = opening === undefined ? null : suitForCall(opening.call);
    const teamBids = previousBids.filter(
        (bid) => samePartnership(bid.player, entry.player),
    );
    const lastTeamBid = teamBids[teamBids.length - 1];
    return opening !== undefined &&
        teamBids.length >= 3 &&
        lastTeamBid !== undefined &&
        lastTeamBid.player !== entry.player &&
        (lastTeamBid.call === "1NT" ||
            lastTeamBid.call === "2NT" ||
            (suitForCall(lastTeamBid.call) === openingSuit &&
                Number(lastTeamBid.call[0]) === 2)) &&
        !teamBids.some((bid) => suitForCall(bid.call) === suit);
};

const isArtificialSuitCall = (
    previousCalls: readonly PublicAuctionCall[],
    entry: ContractAuctionCall,
): boolean => {
    const opening = previousCalls.find(
        (bid): bid is ContractAuctionCall => isBid(bid.call),
    );
    if (opening === undefined) return false;
    const previousBids = previousCalls.filter(
        (bid): bid is ContractAuctionCall => isBid(bid.call),
    );
    const teamBids = previousBids.filter(
        (bid) => samePartnership(bid.player, entry.player),
    );
    const lastTeamBid = teamBids[teamBids.length - 1];
    const hasOpponentInterference = previousBids.some(
        (bid) => !samePartnership(bid.player, opening.player),
    );
    const isFirstResponse = teamBids.length === 1 &&
        teamBids[0] === opening &&
        entry.player !== opening.player;

    if (isNewMinorForcingCall(previousCalls, entry) ||
        isFourthSuitForcingCall(previousCalls, entry)) {
        return true;
    }
    if (!hasOpponentInterference && isFirstResponse &&
        ((opening.call === "1NT" &&
            (entry.call === "2C" || entry.call === "2D" ||
                entry.call === "2H" || entry.call === "2S")) ||
            (opening.call === "2NT" &&
                (entry.call === "3C" || entry.call === "3D" || entry.call === "3H")))) {
        return true;
    }
    const partnerResponse = previousBids[1];
    if (!hasOpponentInterference &&
        previousBids.length === 2 &&
        partnerResponse?.player === partnerOf(opening.player) &&
        entry.player === opening.player &&
        ((opening.call === "1H" || opening.call === "1S") &&
            partnerResponse.call === "2NT") &&
        (entry.call === "3C" || entry.call === "3D" ||
            entry.call === "3H" || entry.call === "3S" ||
            entry.call === "4C" || entry.call === "4D" ||
            entry.call === "4H" || entry.call === "4S")) {
        return true;
    }
    if (!hasOpponentInterference &&
        previousBids.length === 2 &&
        (opening.call === "2D" || opening.call === "2H" || opening.call === "2S") &&
        partnerResponse?.player === partnerOf(opening.player) &&
        partnerResponse.call === "2NT" &&
        entry.player === opening.player &&
        (entry.call === "3C" || entry.call === "3D" ||
            entry.call === "3H" || entry.call === "3S")) {
        return true;
    }
    if (!hasOpponentInterference &&
        opening.call === "2C" &&
        isFirstResponse &&
        (entry.call === "2D" || entry.call === "2H" || entry.call === "2S")) {
        return true;
    }
    if (entry.call === "4C") {
        const beforeLastTeamBid = teamBids[teamBids.length - 2];
        if (lastTeamBid?.player !== entry.player &&
            (lastTeamBid?.call === "1NT" || lastTeamBid?.call === "2NT" ||
                (teamBids.length >= 3 &&
                    beforeLastTeamBid?.call === "2D" &&
                    teamBids[teamBids.length - 3]?.call === "2C"))) {
            return true;
        }
    }
    if (lastTeamBid?.player !== entry.player &&
        ((lastTeamBid?.call === "4NT" &&
            (entry.call === "5C" || entry.call === "5D" ||
                entry.call === "5H" || entry.call === "5S")) ||
            (lastTeamBid?.call === "4C" &&
                (entry.call === "4D" || entry.call === "4H" || entry.call === "4S")))) {
        return true;
    }
    return false;
};

const naturalSuitCallTraceBefore = (
    previousCalls: readonly PublicAuctionCall[],
    player: Direction,
    suit: Suit,
): NaturalSuitCallTrace | undefined => {
    const traces = new Map<Direction, NaturalSuitCallTrace>();
    for (let index = 0; index < previousCalls.length; index += 1) {
        const entry = previousCalls[index];
        if (entry === undefined || !isBid(entry.call) || suitForCall(entry.call) !== suit) continue;
        const contractEntry: ContractAuctionCall = { player: entry.player, call: entry.call };
        const callsBeforeEntry = previousCalls.slice(0, index);
        if (isArtificialSuitCall(callsBeforeEntry, contractEntry) ||
            isInvertedMinorSequenceForSuit(callsBeforeEntry, suit)) {
            continue;
        }
        const ownTrace = traces.get(entry.player);
        if (ownTrace !== undefined) {
            ownTrace.count += 1;
            continue;
        }
        if (traces.has(partnerOf(entry.player)) ||
            DIRECTIONS.some((direction) =>
                !samePartnership(direction, entry.player) && traces.has(direction),
            )) {
            continue;
        }
        const declaration = basePublicShapeDeclarationForCall(callsBeforeEntry, contractEntry);
        const range = declaration?.suitLengths[suit];
        if (range === undefined || range.lowerBound < 3 || range.upperBound < 3) continue;
        traces.set(entry.player, { firstMinimum: range.lowerBound, count: 1 });
    }
    return traces.get(player);
};

const publicShapeDeclarationForCall = (
    previousCalls: readonly PublicAuctionCall[],
    entry: ContractAuctionCall,
): AuctionShapeDeclaration | null => {
    const baseDeclaration = basePublicShapeDeclarationForCall(previousCalls, entry);
    const suit = suitForCall(entry.call);
    if (suit === null ||
        isArtificialSuitCall(previousCalls, entry) ||
        isInvertedMinorSequenceForSuit(previousCalls, suit)) {
        return baseDeclaration;
    }
    const trace = naturalSuitCallTraceBefore(previousCalls, entry.player, suit);
    if (trace === undefined) return baseDeclaration;

    const lowerBound = trace.firstMinimum + trace.count;
    const baseRange = baseDeclaration?.suitLengths[suit];
    const combinedLowerBound = Math.max(baseRange?.lowerBound ?? 0, lowerBound);
    const upperBound = baseRange !== undefined && baseRange.upperBound >= combinedLowerBound
        ? baseRange.upperBound
        : 13;
    return {
        ...(baseDeclaration?.balanced === undefined
            ? {}
            : { balanced: baseDeclaration.balanced }),
        suitLengths: {
            ...(baseDeclaration?.suitLengths ?? {}),
            [suit]: suitLengthRange(combinedLowerBound, upperBound),
        },
    };
};

const mergeShapeRange = (
    current: AuctionShapeRange,
    declared: AuctionShapeDeclaration,
): AuctionShapeRange | null => {
    if (current.balanced !== null && declared.balanced !== undefined &&
        current.balanced !== declared.balanced) {
        return null;
    }
    const suitLengths = { ...current.suitLengths };
    for (const suit of SUITS) {
        const constraint = declared.suitLengths[suit];
        if (constraint === undefined) continue;
        const existing = suitLengths[suit];
        const lowerBound = Math.max(existing.lowerBound, constraint.lowerBound);
        const upperBound = Math.min(existing.upperBound, constraint.upperBound);
        if (lowerBound > upperBound) return null;
        suitLengths[suit] = suitLengthRange(lowerBound, upperBound);
    }
    return {
        balanced: current.balanced ?? declared.balanced ?? null,
        suitLengths,
    };
};

type HcpThresholdTarget = "game" | "slam" | "grand-slam";
type HcpThresholdMode = "invite" | "force";

interface HcpThresholdDecision {
    readonly target: HcpThresholdTarget;
    readonly mode: HcpThresholdMode;
    readonly threshold: number;
}

const combinedHcpRange = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    player: Direction,
    hcpRanges: Readonly<Record<Direction, AuctionHcpRange | null>>,
): AuctionHcpRange | null => {
    const partnerRange = hcpRanges[partnerOf(player)];
    if (partnerRange === null) return null;
    const ownPoints = highCardPoints(hand);
    return hcpRange(
        partnerRange.lowerBound === null ? null : ownPoints + partnerRange.lowerBound,
        partnerRange.upperBound === null ? null : ownPoints + partnerRange.upperBound,
    );
};

const hcpThresholdDecision = (range: AuctionHcpRange | null): HcpThresholdDecision | null => {
    if (range === null) return null;
    const lower = range.lowerBound;
    const upper = range.upperBound;
    if (lower !== null && lower >= 35) return { target: "grand-slam", mode: "force", threshold: 35 };
    if (lower !== null && lower >= 33 && upper !== null && upper >= 35) {
        return { target: "grand-slam", mode: "invite", threshold: 35 };
    }
    if (lower !== null && lower >= 30) return { target: "slam", mode: "force", threshold: 30 };
    if (lower !== null && lower >= 28 && upper !== null && upper >= 30) {
        return { target: "slam", mode: "invite", threshold: 30 };
    }
    if (lower !== null && lower >= 24) return { target: "game", mode: "force", threshold: 24 };
    if (lower !== null && lower >= 22 && upper !== null && upper >= 24) {
        return { target: "game", mode: "invite", threshold: 24 };
    }
    return null;
};

const createEmptyPartnershipState = (): AuctionPartnershipState => ({
    force: null,
    inquiry: null,
});

const createEmptyHcpRanges = (): Record<Direction, AuctionHcpRange | null> => ({
    North: null,
    East: null,
    South: null,
    West: null,
});

const createEmptyShapeRanges = (): Record<Direction, AuctionShapeRange> => ({
    North: emptyAuctionShapeRange(),
    East: emptyAuctionShapeRange(),
    South: emptyAuctionShapeRange(),
    West: emptyAuctionShapeRange(),
});

const createEmptyPublicConstraints = (): Record<Direction, readonly AuctionHandConstraint[]> => ({
    North: [],
    East: [],
    South: [],
    West: [],
});

export const createAuctionState = (dealer: Direction): AuctionState => ({
    dealer,
    calls: [],
    bids: [],
    nextPlayer: dealer,
    consecutivePasses: 0,
    hasContract: false,
    status: "active",
    partnerships: {
        NS: createEmptyPartnershipState(),
        EW: createEmptyPartnershipState(),
    },
    hcpRanges: createEmptyHcpRanges(),
    shapeRanges: createEmptyShapeRanges(),
    publicConstraints: createEmptyPublicConstraints(),
});

const fourthSuitResponseForCall = (
    state: AuctionState,
    source: ContractAuctionCall,
): {
    readonly previousBids: readonly ContractAuctionCall[];
    readonly oneRoundException: boolean;
} | null => {
    const teamBids = state.bids.filter((entry) =>
        samePartnership(entry.player, source.player),
    );
    const previousBids = teamBids.slice(-3);
    const previousSuits = previousBids.map((entry) => suitForCall(entry.call));
    const fourthSuit = suitForCall(source.call);
    const firstTeamBid = teamBids[0];
    if (firstTeamBid === undefined ||
        teamBids.length !== 3 ||
        Number(firstTeamBid.call[0]) !== 1 ||
        suitForCall(firstTeamBid.call) === null ||
        previousBids.length !== 3 ||
        previousSuits.some((suit) => suit === null) ||
        new Set(previousSuits).size !== 3 ||
        fourthSuit === null ||
        previousSuits.includes(fourthSuit)) {
        return null;
    }

    const firstTeamBidIndex = state.calls.indexOf(firstTeamBid);
    if (firstTeamBidIndex < 0 ||
        state.calls.slice(firstTeamBidIndex + 1).some(
            (entry) => !samePartnership(entry.player, source.player) && entry.call !== "P",
        )) {
        return null;
    }

    return {
        previousBids,
        oneRoundException: previousBids[0]?.call === "1C" &&
            previousBids[1]?.call === "1D" &&
            previousBids[2]?.call === "1H" &&
            source.call === "1S",
    };
};

const deriveForceFromCall = (
    state: AuctionState,
    source: ContractAuctionCall,
): AuctionForceState | null => {
    if (state.bids.length === 0 && source.call === "2C") {
        return {
            kind: "one-round",
            source,
            responder: partnerOf(source.player),
            competitivePassAllowed: false,
        };
    }
    const opening = state.bids[0];
    if (opening === undefined) return null;
    const openingSuit = suitForCall(opening.call);
    const responseSuit = suitForCall(source.call);
    const openingLevel = Number(opening.call[0]);
    const responseLevel = Number(source.call[0]);
    const hasOpponentInterference = state.bids.some(
        (entry) => !samePartnership(entry.player, opening.player),
    );

    if (opening.call === "2C" && !hasOpponentInterference) {
        if (state.bids.length === 1 &&
            source.player === partnerOf(opening.player)) {
            return {
                kind: "one-round",
                source,
                responder: opening.player,
                competitivePassAllowed: false,
            };
        }
        if (state.bids.length === 2 && source.player === opening.player) {
            const response = state.bids[1];
            if (response?.call === "2D" &&
                responseSuit !== null &&
                responseSuit !== openingSuit) {
                return {
                    kind: "one-round",
                    source,
                    responder: response.player,
                    competitivePassAllowed: false,
                };
            }
            return {
                kind: "game",
                source,
                responder: null,
                competitivePassAllowed: false,
            };
        }
    }

    if (!samePartnership(opening.player, source.player)) {
        const priorTeamBids = state.bids.filter(
            (entry) => samePartnership(entry.player, source.player),
        );
        const partnerOvercall = priorTeamBids[0];
        const overcallSuit = partnerOvercall === undefined
            ? null
            : suitForCall(partnerOvercall.call);
        if (priorTeamBids.length !== 1 ||
            partnerOvercall === undefined ||
            partnerOvercall.player === source.player ||
            samePartnership(opening.player, partnerOvercall.player) ||
            !isNaturalSuitOvercall(opening.call, partnerOvercall.call) ||
            responseSuit === null ||
            responseSuit === openingSuit ||
            responseSuit === overcallSuit ||
            isGameContract(source.call)) {
            return null;
        }
        if (responseLevel === 1) {
            return {
                kind: "one-round",
                source,
                responder: partnerOvercall.player,
                competitivePassAllowed: false,
            };
        }
        if (responseLevel >= 3) {
            return { kind: "game", source, responder: null, competitivePassAllowed: false };
        }
        return null;
    }

    const fourthSuitResponse = fourthSuitResponseForCall(state, source);
    if (fourthSuitResponse !== null) {
        if (fourthSuitResponse.oneRoundException) {
            return {
                kind: "one-round",
                source,
                responder: opening.player,
                competitivePassAllowed: false,
            };
        }
        return { kind: "game", source, responder: null, competitivePassAllowed: false };
    }

    if (!hasOpponentInterference &&
        state.bids.length === 2 &&
        source.player === opening.player &&
        openingLevel === 1) {
        const response = state.bids[1];
        const firstResponseSuit = response === undefined
            ? null
            : suitForCall(response.call);
        if (response !== undefined &&
            response.player === partnerOf(opening.player) &&
            Number(response.call[0]) === 1 &&
            openingSuit !== null &&
            firstResponseSuit !== null &&
            responseSuit !== null &&
            responseSuit !== openingSuit &&
            responseSuit !== firstResponseSuit) {
            if (responseLevel === 3) {
                return { kind: "game", source, responder: null, competitivePassAllowed: false };
            }
            if (responseLevel === 2 &&
                BID_SUITS.indexOf(responseSuit) > BID_SUITS.indexOf(openingSuit)) {
                return {
                    kind: "one-round",
                    source,
                    responder: response.player,
                    competitivePassAllowed: false,
                };
            }
        }
    }

    if (opening.player === source.player ||
        state.bids.some((entry) =>
            samePartnership(entry.player, opening.player) && entry.player !== opening.player,
        )) {
        return null;
    }

    const isMajorOpening = openingSuit === "hearts" || openingSuit === "spades";
    const isWeakJumpShift = !hasOpponentInterference &&
        opening.call === "1H" &&
        source.call === "2S";
    const isTwoOverOne = !hasOpponentInterference && openingLevel === 1 && isMajorOpening &&
        responseLevel === 2 && responseSuit !== null && responseSuit !== openingSuit &&
        !isWeakJumpShift;
    const isStrongMinorTwoOverOne = !hasOpponentInterference &&
        opening.call === "1D" && source.call === "2C";
    const isJacobyTwoNotrump = !hasOpponentInterference &&
        isMajorOpening && source.call === "2NT";
    const isSplinter = !hasOpponentInterference && isMajorOpening && responseSuit !== null &&
        responseSuit !== openingSuit &&
        ((openingSuit === "hearts" && source.call === "3S") ||
            (openingSuit === "spades" && source.call === "3H") ||
            source.call === "4C" || source.call === "4D");

    if (isTwoOverOne || isStrongMinorTwoOverOne || isJacobyTwoNotrump || isSplinter) {
        return { kind: "game", source, responder: null, competitivePassAllowed: false };
    }

    const isNewSuitResponse = responseLevel === 1 &&
        responseSuit !== null && responseSuit !== openingSuit;
    const isForcingOneNotrump = !hasOpponentInterference &&
        isMajorOpening && source.call === "1NT";
    const isInvertedMinorRaise = !hasOpponentInterference &&
        ((opening.call === "1C" && source.call === "2C") ||
            (opening.call === "1D" && source.call === "2D"));
    const isWeakTwoNewSuit = openingLevel === 2 && openingSuit !== null &&
        responseSuit !== null && responseSuit !== openingSuit;

    if (isNewSuitResponse || isForcingOneNotrump || isInvertedMinorRaise || isWeakTwoNewSuit) {
        return {
            kind: "one-round",
            source,
            responder: opening.player,
            competitivePassAllowed: false,
        };
    }
    return null;
};

const jacobyTrumpSuit = (
    teamBids: readonly ContractAuctionCall[],
    auction: readonly PublicAuctionCall[],
): Suit | null => {
    const opening = teamBids[0];
    const response = teamBids[1];
    if (opening === undefined || response === undefined ||
        (opening.call !== "1H" && opening.call !== "1S") ||
        response.call !== "2NT" ||
        response.player !== partnerOf(opening.player)) {
        return null;
    }

    const firstBid = auction.find(
        (entry): entry is PublicAuctionCall & { readonly call: ContractBid } => isBid(entry.call),
    );
    if (firstBid?.player !== opening.player || firstBid.call !== opening.call) return null;

    const openingIndex = auction.indexOf(opening);
    const responseIndex = auction.indexOf(response);
    if (openingIndex < 0 || responseIndex <= openingIndex) return null;
    const interferenceBeforeResponse = auction
        .slice(openingIndex + 1, responseIndex)
        .some((entry) => !samePartnership(entry.player, opening.player) && entry.call !== "P");
    return interferenceBeforeResponse ? null : suitForCall(opening.call);
};

const deriveInquiryKind = (
    state: AuctionState,
    source: ContractAuctionCall,
): AuctionInquiryKind | null => {
    const teamBids = state.bids.filter((entry) => samePartnership(entry.player, source.player));
    const firstTeamBid = teamBids[0];
    if (firstTeamBid === undefined) return null;

    const openingIndex = state.calls.indexOf(firstTeamBid);
    const opposingActions = state.calls
        .slice(openingIndex + 1)
        .filter((entry) => !samePartnership(entry.player, source.player) && entry.call !== "P");
    const openingSuit = suitForCall(firstTeamBid.call);
    const lastTeamBid = teamBids[teamBids.length - 1];
    const previousTeamBid = teamBids[teamBids.length - 2];
    const isFirstResponse = teamBids.length === 1 && firstTeamBid.player !== source.player;
    const isOgustInquiry = isFirstResponse &&
        state.bids[0] === firstTeamBid &&
        openingSuit !== null &&
        Number(firstTeamBid.call[0]) === 2 &&
        (openingSuit === "diamonds" || openingSuit === "hearts" || openingSuit === "spades") &&
        source.call === "2NT";
    const isDoubledOgustInquiry = isOgustInquiry &&
        opposingActions.length === 1 &&
        opposingActions[0]?.call === "X";
    if (opposingActions.length > 0 && !isDoubledOgustInquiry) return null;

    const isOneNotrumpInquiry = isFirstResponse && firstTeamBid.call === "1NT" &&
        (source.call === "2C" || source.call === "2S" ||
            source.call === "2D" || source.call === "2H" ||
            source.call === "4D" || source.call === "4H");
    const isTwoNotrumpInquiry = isFirstResponse && firstTeamBid.call === "2NT" &&
        (source.call === "3C" || source.call === "3D" || source.call === "3H");
    const isGerberInquiry = source.call === "4C" &&
        ((teamBids.length === 1 && lastTeamBid?.call === "1NT") ||
            (isFirstResponse && firstTeamBid.call === "2NT") ||
            (teamBids.length >= 3 && lastTeamBid?.call === "2NT" &&
                previousTeamBid?.call === "2D" &&
                teamBids[teamBids.length - 3]?.call === "2C"));

    const teamSuitCallers = new Map<Suit, Set<Direction>>();
    for (const entry of teamBids) {
        const suit = suitForCall(entry.call);
        if (suit === null) continue;
        const callers = teamSuitCallers.get(suit) ?? new Set<Direction>();
        callers.add(entry.player);
        teamSuitCallers.set(suit, callers);
    }
    const hasAgreedSuit = [...teamSuitCallers.values()].some((callers) => callers.size >= 2) ||
        jacobyTrumpSuit(teamBids, state.calls) !== null;
    const completedTexasTransfer = source.call === "4NT" &&
        (lastTeamBid?.call === "4H" || lastTeamBid?.call === "4S") &&
        previousTeamBid !== undefined &&
        ((lastTeamBid.call === "4H" && previousTeamBid.call === "4D") ||
            (lastTeamBid.call === "4S" && previousTeamBid.call === "4H"));
    const isKeycardInquiry = source.call === "4NT" && (hasAgreedSuit || completedTexasTransfer);
    const isFourthSuitInquiry = fourthSuitResponseForCall(state, source) !== null;
    const newMinor = suitForCall(source.call);
    const isNewMinorInquiry = (newMinor === "clubs" || newMinor === "diamonds") &&
        teamBids.length >= 3 &&
        (lastTeamBid?.call === "1NT" || lastTeamBid?.call === "2NT" ||
            (suitForCall(lastTeamBid?.call ?? "P") === openingSuit &&
                Number(lastTeamBid?.call[0]) === 2)) &&
        !teamBids.some((entry) => suitForCall(entry.call) === newMinor);

    if (isOgustInquiry) return "ogust";
    if (isOneNotrumpInquiry) {
        if (source.call === "2S") return "minor-suit-stayman";
        if (source.call === "2C") return "stayman";
        return "transfer";
    }
    if (isTwoNotrumpInquiry) {
        if (source.call === "3C") return "stayman";
        return "transfer";
    }
    if (isGerberInquiry) return "gerber";
    if (isKeycardInquiry) return "key-card";
    if (isFourthSuitInquiry) return "fourth-suit-forcing";
    if (isNewMinorInquiry) return "new-minor-forcing";
    return null;
};

const isPassBlockedByObligation = (state: AuctionState, player: Direction): boolean => {
    const partnership = state.partnerships[partnershipFor(player)];
    if (partnership.inquiry?.responder === player) return true;
    const force = partnership.force;
    return force !== null &&
        (force.kind === "game" || force.responder === player) &&
        !force.competitivePassAllowed;
};

export const advanceAuctionState = (
    state: AuctionState,
    entry: PublicAuctionCall,
): AuctionStateResolution => {
    if (state.status === "complete") {
        return { kind: "invalid", message: "The supplied auction is already complete." };
    }
    if (entry.player !== state.nextPlayer) {
        return { kind: "invalid", message: "Auction calls must follow the clockwise order of the four seats." };
    }
    if (!isLegalCall(entry.player, entry.call, state.calls)) {
        return {
            kind: "invalid",
            message: `The supplied ${entry.call} by ${entry.player} is not legal at that point in the auction.`,
        };
    }
    if (entry.call === "P" && isPassBlockedByObligation(state, entry.player)) {
        return {
            kind: "invalid",
            message: "Passing would violate an outstanding forcing call or inquiry.",
        };
    }

    const contextResolution = createAuctionContext(entry.player, state);
    if (contextResolution.kind === "invalid") {
        return { kind: "invalid", message: contextResolution.message };
    }
    const contractCall: ContractAuctionCall | null = isBid(entry.call)
        ? { player: entry.player, call: entry.call }
        : null;
    const recordedCall: PublicAuctionCall = contractCall ?? {
        player: entry.player,
        call: entry.call,
    };
    const meaning = auctionCallMeaning(contextResolution.context, recordedCall);
    const calls = [...state.calls, recordedCall];
    const bids = contractCall === null ? state.bids : [...state.bids, contractCall];
    const hcpRanges = { ...state.hcpRanges };
    const publicConstraints = { ...state.publicConstraints };
    const previousConstraints = publicConstraints[entry.player];
    const combinedConstraints = meaning.constraint === null
        ? allConstraints(previousConstraints)
        : allConstraints([...previousConstraints, meaning.constraint]);
    const shapeRanges = { ...state.shapeRanges };
    if (contractCall !== null && meaning.shapeDeclaration !== null) {
        const mergedShapeRange = mergeShapeRange(
            shapeRanges[entry.player],
            meaning.shapeDeclaration,
        );
        if (mergedShapeRange === null) {
            return {
                kind: "invalid",
                message: `${entry.player}'s ${entry.call} conflicts with their public suit-length or shape constraints from earlier calls.`,
            };
        }
        shapeRanges[entry.player] = mergedShapeRange;
    }
    if (meaning.constraint !== null) {
        publicConstraints[entry.player] = [...previousConstraints, meaning.constraint];
    }
    const declaredHcpRange = meaning.hcpRange;
    const mergedHcpRange = declaredHcpRange === null
        ? hcpRanges[entry.player]
        : mergeHcpRange(hcpRanges[entry.player], declaredHcpRange);
    if (declaredHcpRange !== null && mergedHcpRange === null) {
        return {
            kind: "invalid",
            message: `${entry.player}'s ${entry.call} conflicts with their public HCP range from earlier calls.`,
        };
    }
    const projectedHcpRange = projectHcpRangeWithConstraint(
        mergedHcpRange,
        combinedConstraints,
        shapeRanges[entry.player],
    );
    if (!constraintHasPossibleHcp(
        mergedHcpRange,
        combinedConstraints,
        shapeRanges[entry.player],
    )) {
        return {
            kind: "invalid",
            message: `${entry.player}'s ${entry.call} conflicts with their previously stated hand constraints.`,
        };
    }
    if (projectedHcpRange !== null) hcpRanges[entry.player] = projectedHcpRange;
    const partnerships: Record<AuctionPartnership, AuctionPartnershipState> = {
        NS: { ...state.partnerships.NS },
        EW: { ...state.partnerships.EW },
    };

    for (const partnership of ["NS", "EW"] as const) {
        const current = partnerships[partnership];
        let force = current.force !== null &&
            ((current.force.kind === "one-round" && current.force.responder === entry.player) ||
                (current.force.kind === "game" && contractCall !== null &&
                    samePartnership(entry.player, current.force.source.player) &&
                    isGameContract(contractCall.call)))
            ? null
            : current.force;
        if (force !== null) {
            if (contractCall !== null && samePartnership(entry.player, force.source.player)) {
                force = { ...force, competitivePassAllowed: false };
            } else if (!samePartnership(entry.player, force.source.player) && entry.call !== "P") {
                force = { ...force, competitivePassAllowed: true };
            }
        }
        const inquiry = current.inquiry?.responder === entry.player ? null : current.inquiry;
        partnerships[partnership] = { force, inquiry };
    }

    if (contractCall !== null) {
        const newForce = deriveForceFromCall(state, contractCall);
        if (newForce !== null) {
            const partnership = partnershipFor(contractCall.player);
            const existing = partnerships[partnership].force;
            if (existing === null ||
                (existing.kind === "one-round" && newForce.kind === "game")) {
                partnerships[partnership] = { ...partnerships[partnership], force: newForce };
            }
        }

        const inquiryKind = deriveInquiryKind(state, contractCall);
        if (inquiryKind !== null) {
            const partnership = partnershipFor(contractCall.player);
            partnerships[partnership] = {
                ...partnerships[partnership],
                inquiry: {
                    kind: inquiryKind,
                    source: contractCall,
                    asker: contractCall.player,
                    responder: nextPlayer(nextPlayer(contractCall.player)),
                },
            };
        }
    }

    const consecutivePasses = entry.call === "P" ? state.consecutivePasses + 1 : 0;
    const hasContract = state.hasContract || contractCall !== null;
    const isComplete = consecutivePasses >= (hasContract ? 3 : 4);
    return {
        kind: "valid",
        state: {
            dealer: state.dealer,
            calls,
            bids,
            nextPlayer: nextPlayer(entry.player),
            consecutivePasses,
            hasContract,
            status: isComplete ? "complete" : "active",
            partnerships,
            hcpRanges,
            shapeRanges,
            publicConstraints,
        },
    };
};

const deriveAuctionObligation = (
    player: Direction,
    state: AuctionState,
): AuctionObligation => {
    const partnership = state.partnerships[partnershipFor(player)];
    if (partnership.inquiry?.responder === player) {
        return {
            kind: "answer",
            source: partnership.inquiry.source,
            mustContinue: true,
            explanation: `Answer partner's ${partnership.inquiry.source.call} ${partnership.inquiry.kind} inquiry.`,
        };
    }

    const force = partnership.force;
    if (force === null ||
        (force.kind === "one-round" && force.responder !== player)) {
        return {
            kind: "none",
            source: undefined,
            mustContinue: false,
            explanation: "No outstanding forcing call.",
        };
    }

    return {
        kind: force.kind,
        source: force.source,
        mustContinue: !force.competitivePassAllowed,
        explanation: force.kind === "game"
            ? force.competitivePassAllowed
                ? "The game force remains active; interference permits a competitive pass without cancelling it."
                : "Continue the game force until this partnership bids a game contract."
            : force.competitivePassAllowed
                ? "The one-round force remains active; interference permits a free pass this turn."
                : "Answer partner's forcing call for one round.",
    };
};

const createAuctionContext = (
    player: Direction,
    state: AuctionState,
): AuctionContextResolution => {
    if (state.status === "complete") {
        return { kind: "invalid", message: "The supplied auction is already complete." };
    }
    if (state.nextPlayer !== player) {
        return { kind: "invalid", message: "The requested player is not next to call in this auction." };
    }

    const opening = state.bids[0];
    const latestBid = state.bids[state.bids.length - 1];
    const lastCall = state.calls[state.calls.length - 1];
    const lastAction = lastNonPassCall(state.calls);
    return {
        kind: "valid",
        context: {
            player,
            state,
            auction: state.calls,
            bids: state.bids,
            opening,
            latestBid,
            lastCall,
            lastAction,
            consecutivePasses: state.consecutivePasses,
            isCompetitive: opening !== undefined && isCompetitiveAuction(state.calls, opening),
            obligation: deriveAuctionObligation(player, state),
        },
    };
};

const auctionActorRole = (context: AuctionContext): AuctionActorRole => {
    const ownDouble = [...context.auction].reverse().find(
        (entry) => entry.call === "X" && samePartnership(entry.player, context.player),
    );
    if (ownDouble !== undefined) {
        return ownDouble.player === context.player ? "takeout-doubler" : "doubler-partner";
    }

    const opening = context.opening;
    if (opening === undefined) return "overcaller";
    if (samePartnership(context.player, opening.player)) {
        return context.player === opening.player ? "opener" : "responder";
    }

    const ownBids = context.bids.filter((entry) =>
        samePartnership(entry.player, context.player),
    );
    return ownBids[0] === undefined || ownBids[0].player === context.player
        ? "overcaller"
        : "advancer";
};

const auctionChoiceRules: readonly AuctionChoiceRule[] = [
    {
        id: "weak-two-raise-opener-invitation",
        pattern: {
            actorRole: "opener",
            openingCall: "2D",
            partnerCall: "3D",
            partnerCallPosition: "first-after-opening",
            onlyPassesBeforePartnerCall: true,
            noOpponentContractAfter: "partner-call",
            noActorCallAfterPartnerCall: true,
            requiredLegalCall: "4D",
        },
        alternatives: [{
            call: "4D",
            condition: hcpConstraint(hcpRange(10, 11)),
            explanation: "Invite 5D with 10-11 HCP after partner's preemptive 3D raise.",
        }],
        fallback: {
            call: "P",
            explanation: "Pass below the 10-HCP invitation range after partner's 3D raise.",
        },
        inferFallbackComplement: true,
    },
    {
        id: "weak-two-raise-invitation-response",
        pattern: {
            actorRole: "responder",
            openingCall: "2D",
            actorPreviousCall: "3D",
            partnerCall: "4D",
            partnerCallPosition: "last-after-opening",
            partnerCallAfterActorCall: true,
            noOpponentContractAfter: "actor-call",
            noActorCallAfterPartnerCall: true,
            requiredLegalCall: "5D",
        },
        alternatives: [{
            call: "5D",
            condition: allConstraints([
                hcpConstraint(hcpRange(10, null)),
                suitLengthConstraint("diamonds", suitLengthRange(3, 13)),
            ]),
            explanation: "Accept partner's 4D invitation with 10 HCP and three-card diamond support.",
        }],
        fallback: {
            call: "P",
            explanation: "Decline the 4D invitation without 10 HCP and three-card diamond support.",
        },
        inferFallbackComplement: true,
    },
];

const partnerBidAfterOpening = (
    context: AuctionContext,
    position: "first-after-opening" | "last-after-opening",
): ContractAuctionCall | undefined => {
    const opening = context.opening;
    if (opening === undefined) return undefined;
    const openingIndex = context.auction.indexOf(opening);
    const partnerBids = context.bids.filter((entry) =>
        entry.player === partnerOf(context.player) &&
        context.auction.indexOf(entry) > openingIndex,
    );
    return position === "first-after-opening"
        ? partnerBids[0]
        : partnerBids[partnerBids.length - 1];
};

const actorBidAfterOpening = (
    context: AuctionContext,
): ContractAuctionCall | undefined => {
    const opening = context.opening;
    if (opening === undefined) return undefined;
    const openingIndex = context.auction.indexOf(opening);
    return [...context.bids].reverse().find((entry) =>
        entry.player === context.player &&
        context.auction.indexOf(entry) > openingIndex,
    );
};

const matchesAuctionChoiceRule = (
    context: AuctionContext,
    rule: AuctionChoiceRule,
): boolean => {
    const { pattern } = rule;
    const opening = context.opening;
    if (auctionActorRole(context) !== pattern.actorRole ||
        (pattern.openingCall !== undefined && opening?.call !== pattern.openingCall)) {
        return false;
    }

    const openingIndex = opening === undefined ? -1 : context.auction.indexOf(opening);
    const partnerBid = pattern.partnerCall === undefined
        ? undefined
        : partnerBidAfterOpening(
            context,
            pattern.partnerCallPosition ?? "last-after-opening",
        );
    if (pattern.partnerCall !== undefined && partnerBid?.call !== pattern.partnerCall) {
        return false;
    }

    const partnerBidIndex = partnerBid === undefined
        ? -1
        : context.auction.indexOf(partnerBid);
    const actorBid = actorBidAfterOpening(context);
    const actorBidIndex = actorBid === undefined ? -1 : context.auction.indexOf(actorBid);
    if (pattern.actorPreviousCall !== undefined &&
        actorBid?.call !== pattern.actorPreviousCall) {
        return false;
    }
    if (pattern.partnerCallAfterActorCall === true &&
        (actorBidIndex < 0 || partnerBidIndex <= actorBidIndex)) {
        return false;
    }
    if (pattern.onlyPassesBeforePartnerCall === true &&
        (openingIndex < 0 ||
            partnerBidIndex < 0 ||
            context.auction.slice(openingIndex + 1, partnerBidIndex)
                .some((entry) => entry.call !== "P"))) {
        return false;
    }
    if (pattern.noOpponentContractAfter !== undefined) {
        const triggerIndex = pattern.noOpponentContractAfter === "actor-call"
            ? actorBidIndex
            : partnerBidIndex;
        if (triggerIndex < 0 ||
            context.auction.slice(triggerIndex + 1).some((entry) =>
                isBid(entry.call) && !samePartnership(entry.player, context.player),
            )) {
            return false;
        }
    }
    if (pattern.noActorCallAfterPartnerCall === true &&
        (partnerBidIndex < 0 ||
            context.auction.slice(partnerBidIndex + 1)
                .some((entry) => entry.player === context.player))) {
        return false;
    }
    return pattern.requiredLegalCall === undefined ||
        isLegalCall(context.player, pattern.requiredLegalCall, context.auction);
};

const matchingAuctionChoiceRule = (
    context: AuctionContext,
): AuctionChoiceRule | undefined =>
    auctionChoiceRules.find((rule) => matchesAuctionChoiceRule(context, rule));

const auctionChoiceMeaningForCall = (
    rule: AuctionChoiceRule,
    callValue: AuctionCallValue,
): AuctionHandConstraint | undefined => {
    const alternative = rule.alternatives.find((candidate) => candidate.call === callValue);
    if (alternative !== undefined) return alternative.condition;
    if (callValue === rule.fallback.call && rule.inferFallbackComplement) {
        return notConstraint(anyConstraint(
            rule.alternatives.map((candidate) => candidate.condition),
        ));
    }
    return undefined;
};

const shapeDeclarationFromConstraint = (
    constraint: AuctionHandConstraint,
): AuctionShapeDeclaration | null => {
    if (constraint.kind === "balanced") {
        return constraint.value ? balancedShapeDeclaration() : null;
    }
    if (constraint.kind === "suit-length-range") {
        return { suitLengths: { [constraint.suit]: constraint.range } };
    }
    if (constraint.kind !== "and") return null;

    const suitLengths: Partial<Record<Suit, AuctionSuitLengthRange>> = {};
    let balanced: boolean | undefined;
    for (const part of constraint.constraints) {
        const partDeclaration = shapeDeclarationFromConstraint(part);
        if (partDeclaration === null) continue;
        if (partDeclaration.balanced !== undefined) {
            if (balanced !== undefined && balanced !== partDeclaration.balanced) return null;
            balanced = partDeclaration.balanced;
        }
        for (const suit of SUITS) {
            const range = partDeclaration.suitLengths[suit];
            if (range === undefined) continue;
            const current = suitLengths[suit];
            const lowerBound = Math.max(current?.lowerBound ?? 0, range.lowerBound);
            const upperBound = Math.min(current?.upperBound ?? 13, range.upperBound);
            if (lowerBound > upperBound) return null;
            suitLengths[suit] = suitLengthRange(lowerBound, upperBound);
        }
    }
    if (balanced === undefined && Object.keys(suitLengths).length === 0) return null;
    return { ...(balanced === undefined ? {} : { balanced }), suitLengths };
};

const auctionCallMeaning = (
    context: AuctionContext,
    entry: PublicAuctionCall,
): AuctionCallMeaning => {
    const choiceRule = matchingAuctionChoiceRule(context);
    const choiceMeaning = choiceRule === undefined
        ? undefined
        : auctionChoiceMeaningForCall(choiceRule, entry.call);
    if (choiceMeaning !== undefined) {
        return {
            constraint: choiceMeaning,
            hcpRange: null,
            shapeDeclaration: shapeDeclarationFromConstraint(choiceMeaning),
        };
    }

    const hcpRange = publicHcpRangeForCall(context.auction, entry);
    const negativeDoubleConstraint = negativeDoubleMajorConstraintForCall(context.auction, entry);
    const shapeDeclaration = isBid(entry.call)
        ? publicShapeDeclarationForCall(context.auction, {
            player: entry.player,
            call: entry.call,
        })
        : null;
    const fitSupportConstraint = isBid(entry.call)
        ? fitSupportPointsConstraintForCall(context.auction, {
            player: entry.player,
            call: entry.call,
        })
        : null;
    const constraints: AuctionHandConstraint[] = [];
    if (hcpRange !== null) constraints.push(hcpConstraint(hcpRange));
    if (negativeDoubleConstraint !== null) constraints.push(negativeDoubleConstraint);
    if (fitSupportConstraint !== null) constraints.push(fitSupportConstraint);
    if (shapeDeclaration?.balanced !== undefined) {
        constraints.push({ kind: "balanced", value: shapeDeclaration.balanced });
    }
    if (shapeDeclaration !== null) {
        for (const suit of SUITS) {
            const range = shapeDeclaration.suitLengths[suit];
            if (range !== undefined) constraints.push(suitLengthConstraint(suit, range));
        }
    }
    return {
        constraint: constraints.length === 0 ? null : allConstraints(constraints),
        hcpRange,
        shapeDeclaration,
    };
};

const auctionChoiceDecision = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    context: AuctionContext,
): AuctionDecision | undefined => {
    const rule = matchingAuctionChoiceRule(context);
    if (rule === undefined) return undefined;

    const facts = extractAuctionHandFacts(hand);
    const applicableAlternatives = rule.alternatives.filter((alternative) =>
        evaluateAuctionHandConstraint(facts, alternative.condition),
    );
    if (applicableAlternatives.length > 1) {
        return ambiguous(`More than one alternative in auction rule '${rule.id}' matches this hand.`);
    }
    const alternative = applicableAlternatives[0];
    if (alternative !== undefined) {
        if (!isLegalCall(context.player, alternative.call, context.auction)) {
            return unsupported(`Auction rule '${rule.id}' produced illegal call ${alternative.call}.`);
        }
        return call(alternative.call, alternative.explanation);
    }
    if (context.obligation.mustContinue) {
        return unsupported(
            `Auction rule '${rule.id}' has no applicable non-pass call, but the auction obligation requires a continuation.`,
        );
    }
    return call(rule.fallback.call, rule.fallback.explanation, "inferred");
};

const chooseLongestSuit = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    candidates: readonly Suit[],
    label: string,
    policy: SuitChoicePolicy = SYSTEM_SUIT_ORDER,
): SuitChoice => {
    const eligible = candidates.filter((suit) => !policy.excludedSuits?.includes(suit));
    if (eligible.length === 0) return { kind: "none" };
    const longest = Math.max(...eligible.map((suit) => suitLength(hand, suit)));
    const tied = eligible.filter((suit) => suitLength(hand, suit) === longest);
    if (tied.length === 1) {
        const suit = tied[0];
        return suit === undefined ? { kind: "none" } : { kind: "selected", suit, basis: "handbook" };
    }

    if (longest >= 5 && policy.qualityOverrideHcp !== undefined) {
        const quality = tied
            .map((suit) => ({ suit, points: suitHighCardPoints(hand, suit) }))
            .sort((left, right) => right.points - left.points);
        const best = quality[0];
        const runnerUp = quality[1];
        if (best !== undefined && runnerUp !== undefined &&
            best.points - runnerUp.points >= policy.qualityOverrideHcp) {
            return {
                kind: "selected",
                suit: best.suit,
                basis: "inferred",
                tieBreak: "suit-quality",
            };
        }
    }

    let preference = policy.equalLength;
    if (preference === "bridge-order") {
        preference = longest >= 5 ? "higher" : "lower";
    }
    if (preference === "ambiguous") {
        return {
            kind: "ambiguous",
            message: `The ${label} has an unresolved tie between ${tied.join(" and ")}.`,
        };
    }

    const ordered = [...tied].sort(
        (left, right) => BID_SUITS.indexOf(left) - BID_SUITS.indexOf(right),
    );
    const selected = preference === "higher"
        ? ordered[ordered.length - 1]
        : ordered[0];
    return selected === undefined
        ? { kind: "none" }
        : { kind: "selected", suit: selected, basis: "handbook", tieBreak: "suit-order" };
};

const suitTieBreakExplanation = (choice: SuitChoice): string => {
    if (choice.kind !== "selected") return "";
    if (choice.tieBreak === "suit-quality") return " The materially stronger suit takes priority.";
    if (choice.tieBreak === "suit-order") return " Apply the equal-length suit-order rule.";
    return "";
};

const chooseMajorOpening = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
): SuitChoice => {
    if (suitLength(hand, "hearts") === 5 && suitLength(hand, "spades") === 5) {
        return {
            kind: "selected",
            suit: "spades",
            basis: "handbook",
            tieBreak: "suit-order",
        };
    }
    const candidates = (["hearts", "spades"] as const).filter(
        (suit) => suitLength(hand, suit) >= 5,
    );
    return chooseLongestSuit(hand, candidates, "major opening", QUALITY_AWARE_SUIT_ORDER);
};

const chooseMinorOpening = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
): SuitChoice => {
    const clubs = suitLength(hand, "clubs");
    const diamonds = suitLength(hand, "diamonds");
    const majorsAreFourFour =
        suitLength(hand, "hearts") === 4 && suitLength(hand, "spades") === 4;
    const candidates: Suit[] = [];

    if (clubs >= 3) candidates.push("clubs");
    if (diamonds >= 4 || (diamonds === 3 && clubs === 2 && majorsAreFourFour)) {
        candidates.push("diamonds");
    }

    if (candidates.length < 2) {
        const suit = candidates[0];
        return suit === undefined ? { kind: "none" } : { kind: "selected", suit };
    }
    if (clubs !== diamonds) {
        return { kind: "selected", suit: clubs > diamonds ? "clubs" : "diamonds" };
    }
    if (clubs === 3) return { kind: "selected", suit: "clubs" };
    if (clubs === 4 || clubs === 5) return { kind: "selected", suit: "diamonds" };
    return {
        kind: "ambiguous",
        message: "The eligible minor suits are tied beyond the handbook's stated tie-breaks.",
    };
};

const openingPass = (): AuctionDecision =>
    call("P", "Pass with 0-11 HCP when no exact weak-two or seven-card preempt applies.");

export const suggestOpeningCall = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
): AuctionDecision => {
    const points = highCardPoints(hand);
    const balanced = isBalanced(hand);

    if (balanced && points >= 15 && points <= 17) {
        return call("1NT", "Open 1NT with a balanced 15-17 HCP hand, including 5-3-3-2.");
    }
    if (balanced && points >= 20 && points <= 21) {
        return call("2NT", "Open 2NT with a balanced 20-21 HCP hand.");
    }
    if (balanced && points >= 25 && points <= 27) {
        return call("3NT", "Open 3NT with a balanced 25-27 HCP hand.");
    }

    if (points >= 6 && points <= 11) {
        const sevenCardSuits = BID_SUITS.filter((suit) => suitLength(hand, suit) === 7);
        if (sevenCardSuits.length > 0) {
            const choice = chooseLongestSuit(hand, sevenCardSuits, "seven-card preempt", QUALITY_AWARE_SUIT_ORDER);
            if (choice.kind === "ambiguous") return ambiguous(choice.message);
            if (choice.kind === "selected") {
                return call(
                    bidCall(3, choice.suit),
                    `Open a three-level preempt with exactly seven ${choice.suit} and 6-11 HCP.${suitTieBreakExplanation(choice)}`,
                    choice.basis ?? "handbook",
                );
            }
        }

        const weakTwoSuits = (["diamonds", "hearts", "spades"] as const).filter(
            (suit) => suitLength(hand, suit) === 6,
        );
        if (weakTwoSuits.length > 0) {
            const choice = chooseLongestSuit(hand, weakTwoSuits, "weak-two opening", QUALITY_AWARE_SUIT_ORDER);
            if (choice.kind === "ambiguous") return ambiguous(choice.message);
            if (choice.kind === "selected") {
                return call(
                    bidCall(2, choice.suit),
                    `Open a weak two with exactly six ${choice.suit} and 6-11 HCP.${suitTieBreakExplanation(choice)}`,
                    choice.basis ?? "handbook",
                );
            }
        }
    }

    if (points < 12) return openingPass();
    if (points >= 22) {
        return call("2C", "Open strong 2C with 22+ HCP; the handbook's winner-count trigger is not used.");
    }

    if (balanced && ((points >= 12 && points <= 14) || (points >= 18 && points <= 19))) {
        const minor = chooseMinorOpening(hand);
        if (minor.kind === "ambiguous") return ambiguous(minor.message);
        if (minor.kind === "selected") {
            return call(
                bidCall(1, minor.suit),
                `Open a minor with a balanced ${points}-HCP hand; plan a ${points <= 14 ? "1NT" : "2NT"} rebid.`,
            );
        }

        const major = chooseMajorOpening(hand);
        if (major.kind === "ambiguous") return ambiguous(major.message);
        if (major.kind === "selected") {
            return call(
                bidCall(1, major.suit),
                `No minor meets the opening requirements, so use the approved five-card-major fallback with ${points} HCP.${suitTieBreakExplanation(major)}`,
                major.basis ?? "inferred",
            );
        }
        return unsupported("The balanced-minor opening rule does not identify an eligible minor suit.");
    }

    const major = chooseMajorOpening(hand);
    if (major.kind === "ambiguous") return ambiguous(major.message);
    if (major.kind === "selected") {
        return call(
            bidCall(1, major.suit),
            `Prefer the eligible ${major.suit} major opening over a minor suit.${suitTieBreakExplanation(major)}`,
            major.basis ?? "handbook",
        );
    }

    const minor = chooseMinorOpening(hand);
    if (minor.kind === "ambiguous") return ambiguous(minor.message);
    if (minor.kind === "selected") {
        return call(bidCall(1, minor.suit), `Open the eligible ${minor.suit} minor.`);
    }
    return unsupported("No handbook opening rule identifies a natural one-level suit opening for this hand.");
};

const chooseResponseMajor = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
): SuitChoice => {
    if (suitLength(hand, "hearts") === 5 && suitLength(hand, "spades") === 5) {
        return {
            kind: "selected",
            suit: "spades",
            basis: "handbook",
            tieBreak: "suit-order",
        };
    }
    const candidates = (["hearts", "spades"] as const).filter(
        (suit) => suitLength(hand, suit) >= 4,
    );
    return chooseLongestSuit(hand, candidates, "responder major response", QUALITY_AWARE_SUIT_ORDER);
};

const respondToOneMajor = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingSuit: "hearts" | "spades",
): AuctionDecision => {
    const points = highCardPoints(hand);
    const fit = suitLength(hand, openingSuit);
    const supportPoints = fit >= 3
        ? fitSupportPoints(extractAuctionHandFacts(hand), openingSuit)
        : points;
    const oppositeMajor = openingSuit === "hearts" ? "spades" : "hearts";

    if (openingSuit === "hearts" &&
        points >= 4 && points <= 8 && suitLength(hand, "spades") >= 6) {
        return call("2S", "Make the weak jump shift with 4-8 HCP and six or more spades.");
    }
    if (openingSuit === "hearts" &&
        points >= 6 && suitLength(hand, "spades") >= 4) {
        return call("1S", "Show four or more spades directly over 1H at the one level.");
    }

    if (points <= 9 && fit >= 5) {
        return call(
            bidCall(4, openingSuit),
            `Make a preemptive game raise with 0-9 HCP and five-card support for ${openingSuit}.`,
        );
    }
    if (points <= 5) {
        if (fit >= 4) {
            return call(
                bidCall(3, openingSuit),
                `Make a preemptive jump raise with 0-5 HCP and four-card support for ${openingSuit}.`,
            );
        }
        if (fit >= 3 && supportPoints >= 6) {
            return call(
                bidCall(2, openingSuit),
                `Raise ${openingSuit} with ${points} HCP plus shortness for ${supportPoints} support points.`,
            );
        }
        if (points >= 4 && suitLength(hand, oppositeMajor) >= 8) {
            return call(
                bidCall(4, oppositeMajor),
                `Show an eight-card ${oppositeMajor} suit and 4-9 HCP to play.`,
            );
        }
        return call("P", "Pass with 0-5 HCP and no qualifying preemptive raise.");
    }

    if (points >= 13 && is4333(hand)) {
        return call("3NT", "Show a 13+ HCP 4-3-3-3 hand directly in 3NT.");
    }
    if (points >= 13 && fit >= 4) {
        const shortSuits = BID_SUITS.filter((suit) =>
            suit !== openingSuit &&
            suitLength(hand, suit) === 1 &&
            !hand[suit].includes("A"),
        );
        if (shortSuits.length > 1) {
            return ambiguous("A splinter response is ambiguous because the hand has multiple eligible singletons.");
        }
        const shortSuit = shortSuits[0];
        if (shortSuit !== undefined) {
            const splinter = shortSuit === "hearts" || shortSuit === "spades"
                ? bidCall(3, shortSuit)
                : bidCall(4, shortSuit);
            return call(
                splinter,
                `Show 13+ HCP, four-card support, and a singleton ${shortSuit}.`,
            );
        }
    }

    if (points >= 13 && fit >= 4) {
        return call("2NT", "Use Jacoby 2NT with 13+ HCP and four-card support.");
    }
    if (fit >= 4 && points >= 6 && points <= 9) {
        return call(
            "3D",
            `Use the weak Reverse Bergen raise with 6-9 HCP and four-card ${openingSuit} support.`,
        );
    }
    if (fit >= 4 && points >= 10 && points <= 12) {
        return call(
            "3C",
            `Use the invitational Reverse Bergen raise with 10-12 HCP and four-card ${openingSuit} support.`,
        );
    }
    if (points >= 6 && points <= 9 && fit >= 3) {
        return call(bidCall(2, openingSuit), "Raise the major with 6-9 HCP and three-card support.");
    }
    if (points >= 10 && points <= 12 && fit >= 3) {
        return call("1NT", "Use forcing 1NT with 10-12 HCP and three-card major support.");
    }

    if (points >= 4 && points <= 9 && suitLength(hand, oppositeMajor) >= 8) {
        return call(
            bidCall(4, oppositeMajor),
            `Show an eight-card ${oppositeMajor} suit and 4-9 HCP to play.`,
        );
    }
    if (points >= 6 && points <= 12 &&
        BID_SUITS.some((suit) => suit !== openingSuit && suitLength(hand, suit) >= 5)) {
        return call("1NT", "Use forcing 1NT with 6-12 HCP and a five-card side suit.");
    }
    if (points >= 6 && points <= 12 && openingSuit === "hearts" && suitLength(hand, "spades") >= 4) {
        return call("1S", "Show four or more spades at the one level.");
    }
    if (points >= 6 && points <= 12) {
        return call("1NT", "Use forcing 1NT with 6-12 HCP when no higher-priority response applies.");
    }

    if (points >= 13) {
        const sideSuits = BID_SUITS.filter(
            (suit) => suit !== openingSuit &&
                suitLength(hand, suit) >=
                    (openingSuit === "spades" && suit === "hearts" ? 5 : 4),
        );
        const choice = chooseLongestSuit(hand, sideSuits, "2/1 response");
        if (choice.kind === "ambiguous") return ambiguous(choice.message);
        if (choice.kind === "selected") {
            const minimumLength = openingSuit === "spades" && choice.suit === "hearts" ? 5 : 4;
            return call(
                bidCall(2, choice.suit),
                `Start a game-forcing 2/1 with 13+ HCP and ${minimumLength}+ ${choice.suit}.${suitTieBreakExplanation(choice)}`,
            );
        }
    }

    return unsupported("The major-opening response is not covered by the implemented constructive rules.");
};

const respondToOneMinor = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingSuit: "clubs" | "diamonds",
): AuctionDecision => {
    const points = highCardPoints(hand);
    const fit = suitLength(hand, openingSuit);

    if (points >= 0 && points <= 8 && fit >= 5) {
        return call(bidCall(3, openingSuit), "Make a preemptive minor raise with 0-8 HCP and five-card support.");
    }

    const major = chooseResponseMajor(hand);
    if (major.kind === "ambiguous") return ambiguous(major.message);

    const otherMinor = openingSuit === "clubs" ? "diamonds" : "clubs";
    if (points >= 4 && points <= 8 &&
        openingSuit === "clubs" &&
        suitLength(hand, otherMinor) >= 6 &&
        (major.kind !== "selected" || suitLength(hand, major.suit) < 6)) {
        return call("2D", "Make a weak jump shift with 4-8 HCP and six or more diamonds.");
    }
    if (points >= 4 && points <= 8 &&
        major.kind === "selected" &&
        suitLength(hand, major.suit) >= 6) {
        return call(
            bidCall(2, major.suit),
            `Make a weak jump shift with 4-8 HCP and six or more ${major.suit}.`,
        );
    }
    if (points <= 5) return call("P", "Pass with 0-5 HCP and no qualifying weak jump or minor fit.");

    if (points >= 6 && major.kind === "selected") {
        return call(
            bidCall(1, major.suit),
            `Show four or more ${major.suit} before a minor-suit raise.${suitTieBreakExplanation(major)}`,
            major.basis ?? "handbook",
        );
    }

    if (points >= 10 && fit >= 4) {
        return call(bidCall(2, openingSuit), "Make an inverted minor raise with 10+ HCP and four-card support.");
    }

    if (points >= 8 && points <= 11 &&
        suitLength(hand, otherMinor) >= 6 &&
        topHonorCount(hand, otherMinor) >= 2) {
        return call(
            bidCall(3, otherMinor),
            `Invite game with 8-11 HCP, six or more ${otherMinor}, and two top honors.`,
        );
    }

    if (openingSuit === "clubs" && points >= 6 && suitLength(hand, "diamonds") >= 4) {
        return call("1D", "Show four or more diamonds with 6+ HCP.");
    }

    if (points >= 13 && suitLength(hand, otherMinor) >= 4) {
        return call(
            bidCall(2, otherMinor),
            `Start a game-forcing 2/1 in four or more ${otherMinor}.`,
            "inferred",
        );
    }

    if (isBalanced(hand)) {
        const oneNotrumpMaximum = openingSuit === "clubs" ? 10 : 9;
        if (points >= 6 && points <= oneNotrumpMaximum) {
            return call("1NT", "Show a balanced minimum response to a minor opening.");
        }
        const twoNotrumpMinimum = openingSuit === "clubs" ? 11 : 10;
        if (points >= twoNotrumpMinimum && points <= 12) {
            return call("2NT", "Invite game with a balanced 10-12 or 11-12 HCP hand.");
        }
        if (points >= 13 && points <= 15) {
            return call("3NT", "Show a balanced 13-15 HCP hand.");
        }
    }

    return unsupported("No implemented response rule applies to this minor opening.");
};

const respondToOneNotrump = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    options: {
        readonly legalCall?: (candidate: ContractBid) => boolean;
        readonly naturalOnly?: boolean;
        readonly naturalCall?: (candidate: ContractBid) => boolean;
    } = {},
): AuctionDecision => {
    const canCall = (candidate: ContractBid): boolean =>
        (options.legalCall?.(candidate) ?? true) &&
        (!options.naturalOnly || (options.naturalCall?.(candidate) ?? true));
    const points = highCardPoints(hand);
    const hearts = suitLength(hand, "hearts");
    const spades = suitLength(hand, "spades");
    const bothMajorsFive = hearts >= 5 && spades >= 5;
    const hasFourCardMajor = hearts >= 4 || spades >= 4;

    if (!options.naturalOnly && bothMajorsFive && points >= 10 && canCall("2D")) {
        return call("2D", "Start with the heart transfer on a 10+ HCP 5-5 major hand.");
    }
    if (!options.naturalOnly && bothMajorsFive && points >= 8 && points <= 9 && canCall("2H")) {
        return call("2H", "Transfer to spades with an 8-9 HCP 5-5 major hand.");
    }
    if (!options.naturalOnly &&
        points >= 8 && hasFourCardMajor && (!bothMajorsFive || points >= 10) &&
        canCall("2C")) {
        return call("2C", "Use Stayman with 8+ HCP and a four-card major.");
    }
    if (!options.naturalOnly && points >= 10 && canCall("2S") &&
        (suitLength(hand, "clubs") >= 6 || suitLength(hand, "diamonds") >= 6)) {
        return call("2S", "Use minor-suit Stayman with 10+ HCP and a six-card minor.");
    }
    if (points >= 9 && points <= 15 && Math.max(hearts, spades) >= 6) {
        const major = options.naturalOnly
            ? { kind: "none" } as const
            : chooseLongestSuit(
                hand,
                (["hearts", "spades"] as const).filter(
                    (suit) => suitLength(hand, suit) >= 6 &&
                        canCall(suit === "hearts" ? "4D" : "4H"),
                ),
                "Texas transfer",
                QUALITY_AWARE_SUIT_ORDER,
            );
        if (major.kind === "ambiguous") return ambiguous(major.message);
        if (major.kind === "selected") {
            return call(
                major.suit === "hearts" ? "4D" : "4H",
                `Use a Texas transfer with 9-15 HCP and six or more ${major.suit}.${suitTieBreakExplanation(major)}`,
                major.basis ?? "handbook",
            );
        }
    }

    if (!options.naturalOnly && Math.max(hearts, spades) >= 5) {
        const major = chooseLongestSuit(
            hand,
            (["hearts", "spades"] as const).filter(
                (suit) => suitLength(hand, suit) >= 5 &&
                    canCall(suit === "hearts" ? "2D" : "2H"),
            ),
            "major opening",
            QUALITY_AWARE_SUIT_ORDER,
        );
        if (major.kind === "ambiguous") return ambiguous(major.message);
        if (major.kind === "selected") {
            return call(
                major.suit === "hearts" ? "2D" : "2H",
                `Transfer to five or more ${major.suit}.${suitTieBreakExplanation(major)}`,
                major.basis ?? "handbook",
            );
        }
    }

    if (isBalanced(hand) && points >= 8 && points <= 9 && canCall("2NT")) {
        return call("2NT", "Invite game with a balanced 8-9 HCP hand.");
    }
    if (isBalanced(hand) && points >= 10 && points <= 15 && canCall("3NT")) {
        return call("3NT", "Bid game with a balanced 10-15 HCP hand.");
    }
    if (isBalanced(hand) && points >= 16 && points <= 17 && canCall("4NT")) {
        return call("4NT", "Invite slam quantitatively with 16-17 HCP.");
    }
    if (isBalanced(hand) && points >= 20 && points <= 21 && canCall("5NT")) {
        return call("5NT", "Invite grand slam quantitatively with 20-21 HCP.");
    }

    if (points >= 6 && points <= 7) {
        const minors = BID_SUITS.slice(0, 2).filter((suit) => {
            const bid = bidCall(3, suit);
            return suitLength(hand, suit) >= 6 &&
                hand[suit].filter((rank) => rank === "A" || rank === "K" || rank === "Q").length >= 2 &&
                isBid(bid) &&
                canCall(bid);
        });
        const minor = chooseLongestSuit(hand, minors, "invitational minor response");
        if (minor.kind === "ambiguous") return ambiguous(minor.message);
        if (minor.kind === "selected") {
            return call(bidCall(3, minor.suit), `Invite game with six or more ${minor.suit} and two honors.`);
        }
    }

    if (points <= 7) return call("P", "Pass a 1NT opening with 0-7 HCP when no long-suit action applies.");
    return unsupported("This 1NT response is outside the implemented Stayman, transfer, and notrump ranges.");
};

const strongClubResponsePoints = (hand: Readonly<Record<Suit, readonly Rank[]>>): number =>
    SUITS.reduce(
        (total, suit) =>
            total + hand[suit].reduce(
                (suitTotal, rank) => suitTotal + (rank === "A" ? 4 : rank === "K" ? 3 : rank === "Q" ? 2 : 0),
                0,
            ),
        0,
    );

const respondToStrongTwoClubs = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
): AuctionDecision => {
    const points = strongClubResponsePoints(hand);
    if (points <= 4) return call("2D", "Show 0-4 A/K/Q response points to strong 2C.");
    if (points <= 7) return call("2H", "Show 5-7 A/K/Q response points to strong 2C.");
    if (points <= 11) return call("2S", "Show 8-11 A/K/Q response points to strong 2C.");
    return call("2NT", "Show 12+ A/K/Q response points to strong 2C.");
};

const respondToWeakTwo = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingSuit: Suit,
): AuctionDecision => {
    const points = highCardPoints(hand);
    const fit = suitLength(hand, openingSuit);
    if (points >= 19 && isBalanced(hand)) {
        return call("3NT", "Bid 3NT with 19+ HCP and a balanced hand.");
    }
    if (points >= 16) {
        const newSuits = BID_SUITS.filter(
            (suit) => suit !== openingSuit && suitLength(hand, suit) >= 5,
        );
        const newSuit = chooseLongestSuit(hand, newSuits, "forcing new-suit response to a weak two");
        if (newSuit.kind === "ambiguous") return ambiguous(newSuit.message);
        if (newSuit.kind === "selected") {
            const bid = minimumLegalBid(newSuit.suit, bidCall(2, openingSuit), 2);
            if (bid === null) return unsupported("No legal forcing new-suit response is available over the weak two.");
            return call(
                bid,
                `Show 16+ HCP and a five-card ${newSuit.suit} suit, forcing one round.`,
            );
        }
        return call("2NT", "Use the Ogust inquiry with 16+ HCP.");
    }
    if (points <= 10 && fit >= 4) {
        return call(bidCall(4, openingSuit), "Make a preemptive game raise with four-card support and 0-10 HCP.");
    }
    if (points <= 10 && fit === 3) {
        return call(bidCall(3, openingSuit), "Make a preemptive raise with three-card support and 0-10 HCP.");
    }
    return call("P", "Pass without a strong response or a preemptive fit.");
};

const respondToThreeLevelPreempt = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingSuit: Suit,
): AuctionDecision => {
    const points = highCardPoints(hand);
    if (points >= 16 && isBalanced(hand)) {
        return call("3NT", "Choose 3NT with 16+ HCP and a balanced hand.", "inferred");
    }
    if (points <= 9 && suitLength(hand, openingSuit) >= 4) {
        return call(bidCall(4, openingSuit), "Raise the preempt with four-card support and limited HCP.", "inferred");
    }
    return call("P", "Pass the preempt without a supported game or raise.", "inferred");
};

const respondToTwoNotrump = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
): AuctionDecision => {
    const points = highCardPoints(hand);
    const hearts = suitLength(hand, "hearts");
    const spades = suitLength(hand, "spades");
    if (points >= 5 && (hearts >= 4 || spades >= 4)) {
        return call("3C", "Use Stayman with a four-card major over 2NT.", "inferred");
    }
    if (Math.max(hearts, spades) >= 5) {
        const major = chooseMajorOpening(hand);
        if (major.kind === "ambiguous") return ambiguous(major.message);
        if (major.kind === "selected") {
            return call(
                major.suit === "hearts" ? "3D" : "3H",
                `Transfer to five or more ${major.suit} over 2NT.`,
                "inferred",
            );
        }
    }
    if (points >= 5 && isBalanced(hand)) {
        return call("3NT", "Bid game with a balanced hand opposite 20-21 HCP.", "inferred");
    }
    return call("P", "Pass 2NT without a supported Stayman, transfer, or game response.", "inferred");
};

const responseToOpening = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingCall: AuctionCallValue,
): AuctionDecision => {
    if (openingCall === "1NT") return respondToOneNotrump(hand);
    if (openingCall === "2NT") return respondToTwoNotrump(hand);
    if (openingCall === "2C") return respondToStrongTwoClubs(hand);
    if (openingCall === "3NT") {
        return call("P", "Pass the 3NT opening.", "inferred");
    }

    const suit = suitForCall(openingCall);
    const level = Number(openingCall[0]);
    if (suit === null || Number.isNaN(level)) {
        return unsupported(`No response rules are implemented for the opening ${openingCall}.`);
    }
    if (level === 1 && (suit === "hearts" || suit === "spades")) {
        return respondToOneMajor(hand, suit);
    }
    if (level === 1 && (suit === "clubs" || suit === "diamonds")) {
        return respondToOneMinor(hand, suit);
    }
    if (level === 2 && (suit === "diamonds" || suit === "hearts" || suit === "spades")) {
        return respondToWeakTwo(hand, suit);
    }
    if (level === 3) return respondToThreeLevelPreempt(hand, suit);
    return unsupported(`No response rules are implemented for the opening ${openingCall}.`);
};

const isNaturalOpeningResponse = (
    openingCall: ContractBid,
    responseCall: ContractBid,
    opponentOvercalledAtTwoLevel: boolean,
    opponentOvercalledAtThreeOrLower: boolean,
): boolean => {
    if (openingCall === "1NT") {
        if (responseCall === "2NT") return !opponentOvercalledAtTwoLevel;
        if (responseCall === "4NT") return opponentOvercalledAtThreeOrLower;
        return responseCall === "3C" ||
            responseCall === "3D" ||
            responseCall === "3NT";
    }
    if (openingCall === "2NT") {
        return responseCall === "3NT" || responseCall === "4NT" || responseCall === "5NT";
    }
    if (openingCall === "2C") return false;

    const openingSuit = suitForCall(openingCall);
    const openingLevel = Number(openingCall[0]);
    if (responseCall === "2NT" &&
        ((openingLevel === 1 &&
            (openingSuit === "hearts" || openingSuit === "spades")) ||
            openingLevel === 2)) {
        return false;
    }
    return true;
};

const naturalCompetitiveMajorResponse = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    opening: ContractAuctionCall,
    overcall: ContractAuctionCall,
    context: AuctionContext,
): AuctionDecision | null => {
    const openingSuit = suitForCall(opening.call);
    const overcallSuit = suitForCall(overcall.call);
    if ((openingSuit !== "hearts" && openingSuit !== "spades") ||
        overcallSuit === null ||
        !isNaturalSuitOvercall(opening.call, overcall.call)) {
        return null;
    }

    const points = highCardPoints(hand);
    const support = suitLength(hand, openingSuit);
    const canBid = (candidate: AuctionCallValue): boolean =>
        isLegalCall(context.player, candidate, context.auction);

    if (support >= 3 && points >= 6 && points <= 10) {
        const raise = minimumLegalBid(openingSuit, overcall.call, 2);
        if (raise !== null &&
            Number(raise[0]) === Number(opening.call[0]) + 1 &&
            canBid(raise)) {
            return call(raise, "Make a natural constructive raise with three-card support and 6-10 HCP.", "inferred");
        }
    }

    if (support >= 4 && points <= 5) {
        const weakRaise = minimumLegalBid(openingSuit, overcall.call, 3);
        if (weakRaise !== null && Number(weakRaise[0]) === 3 && canBid(weakRaise)) {
            return call(weakRaise, "Make a weak natural jump raise with four-card support and 0-5 HCP.", "inferred");
        }
    }

    if (openingSuit === "hearts" &&
        overcallSuit !== "spades" &&
        suitLength(hand, "spades") >= 4 &&
        points >= 6 &&
        canBid("1S")) {
        return call("1S", "Show four or more spades naturally with constructive values.", "inferred");
    }

    const excludedSuits = [openingSuit, overcallSuit];
    const newSuit = chooseLongestSuit(
        hand,
        points < 8
            ? []
            : BID_SUITS.filter((suit) =>
                !excludedSuits.includes(suit) && suitLength(hand, suit) >= 5,
            ),
        "competitive response to a major opening",
        QUALITY_AWARE_SUIT_ORDER,
    );
    if (newSuit.kind === "ambiguous") return ambiguous(newSuit.message);
    if (newSuit.kind === "selected" && points >= 8) {
        const bid = minimumLegalBid(newSuit.suit, overcall.call, 2);
        if (bid !== null && Number(bid[0]) === 2 && canBid(bid)) {
            return call(
                bid,
                `Show a natural five-card ${newSuit.suit} suit with 8+ HCP as a non-forcing competitive response.`,
                "inferred",
            );
        }
    }

    if (isBalanced(hand) && hasStopper(hand, overcallSuit)) {
        if (points >= 8 && points <= 10 && canBid("1NT")) {
            return call("1NT", "Show a natural balanced 8-10 HCP response with a stopper in the overcall suit.", "inferred");
        }
        if (points >= 11 && points <= 12 && canBid("2NT")) {
            return call("2NT", "Show a natural balanced 11-12 HCP response with a stopper in the overcall suit.", "inferred");
        }
        if (points >= 13 && canBid("3NT")) {
            return call("3NT", "Show a natural balanced game response with a stopper in the overcall suit.", "inferred");
        }
    }

    return null;
};

const naturalFirstOpeningResponse = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    context: AuctionContext,
): AuctionDecision | null => {
    const opening = context.opening;
    const lastAction = context.lastAction;
    if (opening === undefined ||
        !context.isCompetitive ||
        context.player !== partnerOf(opening.player) ||
        lastAction === undefined ||
        !isBid(lastAction.call) ||
        samePartnership(lastAction.player, context.player)) {
        return null;
    }

    const teamBids = context.bids.filter((entry) => samePartnership(entry.player, context.player));
    if (teamBids.length !== 1 ||
        teamBids[0]?.player !== opening.player ||
        teamBids[0]?.call !== opening.call) {
        return null;
    }

    const opponentCalls = context.bids.filter(
        (entry) => !samePartnership(entry.player, opening.player),
    );
    const opponentOvercall = opponentCalls[opponentCalls.length - 1];
    if ((opening.call === "1H" || opening.call === "1S") &&
        opponentOvercall !== undefined &&
        isNaturalSuitOvercall(opening.call, opponentOvercall.call)) {
        return naturalCompetitiveMajorResponse(hand, opening, opponentOvercall, context);
    }
    const opponentOvercalledAtTwoLevel = opponentCalls.some(
        (entry) => Number(entry.call[0]) === 2,
    );
    const opponentOvercalledAtThreeOrLower = opponentCalls.some(
        (entry) => Number(entry.call[0]) <= 3,
    );
    const decision = opening.call === "1NT"
        ? respondToOneNotrump(hand, {
            legalCall: (candidate) => isLegalCall(context.player, candidate, context.auction),
            naturalOnly: true,
            naturalCall: (candidate) => {
                if (candidate === "2NT") return !opponentOvercalledAtTwoLevel;
                if (candidate === "4NT") return opponentOvercalledAtThreeOrLower;
                return true;
            },
        })
        : responseToOpening(hand, opening.call);
    if (decision.kind !== "call" ||
        !isBid(decision.call) ||
        !isLegalCall(context.player, decision.call, context.auction) ||
        !isNaturalOpeningResponse(
            opening.call,
            decision.call,
            opponentOvercalledAtTwoLevel,
            opponentOvercalledAtThreeOrLower,
        )) {
        return null;
    }
    return decision;
};

const replyToOneNotrump = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    responseCall: AuctionCallValue,
): AuctionDecision => {
    if (responseCall === "2C") {
        if (suitLength(hand, "hearts") >= 4) {
            return call("2H", "Show four hearts first after Stayman; this may also include four spades.");
        }
        if (suitLength(hand, "spades") >= 4) {
            return call("2S", "Show four spades and deny four hearts after Stayman.");
        }
        return call("2D", "Deny a four-card major after Stayman.");
    }
    if (responseCall === "2S") {
        if (suitLength(hand, "clubs") >= 4) return call("3C", "Show four or more clubs after minor-suit Stayman.");
        if (suitLength(hand, "diamonds") >= 4) return call("3D", "Show four or more diamonds after minor-suit Stayman.");
        return call("2NT", "Deny a four-card minor after minor-suit Stayman.");
    }
    if (responseCall === "2D") return call("2H", "Complete the transfer to hearts.");
    if (responseCall === "2H") return call("2S", "Complete the transfer to spades.");
    if (responseCall === "4D") return call("4H", "Complete the Texas transfer to hearts.");
    if (responseCall === "4H") return call("4S", "Complete the Texas transfer to spades.");
    if (responseCall === "2NT") {
        return highCardPoints(hand) >= 16
            ? call("3NT", "Accept the 2NT game invitation with 16-17 HCP.")
            : call("P", "Decline the 2NT game invitation with 15 HCP.");
    }
    if (responseCall === "4NT") {
        return highCardPoints(hand) >= 17
            ? call("6NT", "Accept the quantitative slam invitation with 17 HCP.")
            : call("P", "Decline the quantitative slam invitation.");
    }
    if (responseCall === "5NT") {
        return highCardPoints(hand) >= 17
            ? call("7NT", "Accept the quantitative grand-slam invitation with a maximum 1NT opening.")
            : call("6NT", "Decline the quantitative grand-slam invitation with a minimum 1NT opening.");
    }
    if (responseCall === "3C" || responseCall === "3D") {
        return highCardPoints(hand) >= 16
            ? call("3NT", "Accept the minor-suit invitation with 16-17 HCP.", "inferred")
            : call("P", "Decline the minor-suit invitation.", "inferred");
    }
    return call("P", "Pass a game-going or unsupported 1NT response.");
};

const replyToTwoNotrump = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    responseCall: AuctionCallValue,
): AuctionDecision => {
    if (responseCall === "3C") {
        if (suitLength(hand, "spades") >= 4) {
            return call("3S", "Show four spades after Stayman.", "inferred");
        }
        if (suitLength(hand, "hearts") >= 4) {
            return call("3H", "Show four hearts after Stayman.", "inferred");
        }
        return call("3D", "Deny a four-card major after Stayman.", "inferred");
    }
    if (responseCall === "3D") return call("3H", "Complete the transfer to hearts.", "inferred");
    if (responseCall === "3H") return call("3S", "Complete the transfer to spades.", "inferred");
    return call("P", "Pass a game-going or unsupported 2NT response.", "inferred");
};

const replyToStrongTwoClubs = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    responseCall: AuctionCallValue,
): AuctionDecision => {
    const points = highCardPoints(hand);
    if (isBalanced(hand)) {
        if (points >= 28) return call("3NT", "Show the balanced 28-29 HCP strong 2C hand.");
        if (points >= 22) return call("2NT", "Show the balanced 22-24 HCP strong 2C hand.");
    }
    const suitChoice = chooseLongestSuit(
        hand,
        BID_SUITS.filter((suit) => suitLength(hand, suit) >= 5),
        "strong 2C rebid",
    );
    if (suitChoice.kind === "ambiguous") return ambiguous(suitChoice.message);
    if (suitChoice.kind === "selected") {
        const minimumLevel = suitChoice.suit === "clubs" ? 3 : 2;
        const bid = minimumLegalBid(suitChoice.suit, responseCall, minimumLevel);
        if (bid !== null) {
            return call(bid, `Show the longest five-card suit after strong 2C; new suits are forcing.`);
        }
    }
    return unsupported("The strong 2C hand has no implemented balanced or long-suit rebid.");
};

const replyToWeakTwo = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingSuit: Suit,
    responseCall: AuctionCallValue,
): AuctionDecision => {
    if (responseCall === "2NT") {
        const points = highCardPoints(hand);
        const honors = hand[openingSuit].filter(
            (rank) => rank === "A" || rank === "K" || rank === "Q",
        ).length;
        if (honors === 3) return call("3NT", "Show AKQ in the preempt suit in response to Ogust.");
        if (points <= 8) {
            return call(honors >= 2 ? "3D" : "3C", "Show a 6-8 HCP weak two with one or two top honors to Ogust.");
        }
        return call(honors >= 2 ? "3S" : "3H", "Show a 9-11 HCP weak two with one or two top honors to Ogust.");
    }
    const responseSuit = suitForCall(responseCall);
    if (Number(responseCall[0]) === 2 && responseSuit !== null && responseSuit !== openingSuit) {
        if (suitLength(hand, openingSuit) >= 6) {
            return call(
                bidCall(3, openingSuit),
                "Rebid the weak-two suit after responder's forcing two-level new suit.",
            );
        }
        return unsupported("The weak-two opener lacks the promised six-card suit for this forcing rebid.");
    }
    if (responseSuit === openingSuit && responseCall !== bidCall(2, openingSuit)) {
        return call("P", "Pass after the preemptive raise.");
    }
    if (Number(responseCall[0]) >= 3) {
        const newSuit = suitForCall(responseCall);
        if (newSuit === openingSuit) return call("P", "Pass after a preemptive raise.");
        if (suitLength(hand, openingSuit) >= 6) {
            return call(bidCall(3, openingSuit), "Rebid the six-card weak-two suit.", "inferred");
        }
        return unsupported("The weak-two opener's rebid after a forcing new suit is not covered.");
    }
    return call("P", "Pass after the responder's weak-two action.");
};

const rebidAfterOneMajor = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingSuit: "hearts" | "spades",
    responseCall: AuctionCallValue,
): AuctionDecision => {
    const points = highCardPoints(hand);
    const openingLength = suitLength(hand, openingSuit);
    const responseSuit = suitForCall(responseCall);

    if (openingSuit === "hearts" && responseCall === "2S") {
        return points >= 15 && suitLength(hand, "spades") >= 3
            ? call("3S", "Show extra values and spade support after the non-forcing weak jump shift.", "inferred")
            : call("P", "Pass the non-forcing weak jump shift with a minimum or no spade fit.");
    }

    if (responseCall === bidCall(2, openingSuit)) {
        if (points >= 19) {
            return call(bidCall(4, openingSuit), "Accept the major-suit invitation with 19+ HCP.");
        }
        if (points >= 16) {
            return call(bidCall(3, openingSuit), "Invite game with 16-18 HCP after the simple major raise.");
        }
        return call("P", "Decline the simple major raise with a minimum opening.");
    }
    if (Number(responseCall[0]) >= 3) {
        return call("P", "Pass after a direct game or preemptive response.");
    }

    if (responseCall === "2NT") {
        const shortSuits = BID_SUITS.filter(
            (suit) => suit !== openingSuit && suitLength(hand, suit) === 1 &&
                !hand[suit].includes("A"),
        );
        if (shortSuits.length > 1) {
            return ambiguous("Jacoby 2NT asks for shortness, but the opener has multiple eligible singleton suits.");
        }
        const shortSuit = shortSuits[0];
        if (shortSuit !== undefined) {
            return call(bidCall(3, shortSuit), `Show a singleton ${shortSuit} after Jacoby 2NT.`);
        }
        if (points <= 13) {
            return call(bidCall(4, openingSuit), "Show a minimum opening with no singleton after Jacoby 2NT.");
        }
        if (points <= 17) {
            return call("3NT", "Show 14-17 HCP with no singleton after Jacoby 2NT.");
        }
        return call(bidCall(3, openingSuit), "Show a strong hand with no singleton after Jacoby 2NT.", "inferred");
    }

    if (responseCall === "1NT") {
        if (points >= 18 && points <= 19 && isBalanced(hand)) {
            return call("2NT", "Show a balanced 18-19 HCP rebid.");
        }
        if (openingLength >= 6) {
            return call(bidCall(2, openingSuit), "Show a six-card or longer opening major.");
        }
        if (points >= 16) {
            const sideSuits = BID_SUITS.filter(
                (suit) => suit !== openingSuit && suitLength(hand, suit) >= 4,
            );
            const sideSuit = chooseLongestSuit(hand, sideSuits, "strong opener rebid");
            if (sideSuit.kind === "ambiguous") return ambiguous(sideSuit.message);
            if (sideSuit.kind === "selected") {
                const bid = minimumLegalBid(sideSuit.suit, responseCall, 2);
                if (bid !== null) return call(bid, `Show a second suit with 16+ HCP after forcing 1NT.`);
            }
        }
        const sideSuits = BID_SUITS.filter(
            (suit) => suit !== openingSuit && suitLength(hand, suit) >= 3,
        );
        const sideSuit = chooseLongestSuit(hand, sideSuits, "opener rebid after forcing 1NT");
        if (sideSuit.kind === "ambiguous") return ambiguous(sideSuit.message);
        if (sideSuit.kind === "selected") {
            const bid = minimumLegalBid(sideSuit.suit, responseCall, 2);
            if (bid !== null) return call(bid, `Describe the longest side suit after forcing 1NT.`, "inferred");
        }
        if (openingLength >= 5) {
            return call(bidCall(2, openingSuit), "Make a natural rebid in the opening major.", "inferred");
        }
        return unsupported("The opener has no implemented rebid after forcing 1NT.");
    }

    if (responseSuit !== null && Number(responseCall[0]) === 1) {
        if (points >= 18 && points <= 19 && isBalanced(hand)) {
            return call("2NT", "Show a balanced 18-19 HCP rebid.");
        }
        if (suitLength(hand, responseSuit) >= 4) {
            const level = points >= 16 ? 3 : 2;
            return call(
                bidCall(level, responseSuit),
                points >= 16
                    ? "Invite game with 16-18 HCP and a four-card fit."
                    : "Raise responder's suit with a four-card fit.",
            );
        }
        if (openingLength >= 6) {
            return call(bidCall(2, openingSuit), "Show a six-card or longer opening major.");
        }
        if (isBalanced(hand) && points >= 12 && points <= 14) {
            return call("1NT", "Show a balanced 12-14 HCP rebid.");
        }
        if (points >= 16) {
            const sideSuits = BID_SUITS.filter(
                (suit) => suit !== openingSuit && suit !== responseSuit && suitLength(hand, suit) >= 4,
            );
            const sideSuit = chooseLongestSuit(hand, sideSuits, "strong opener rebid");
            if (sideSuit.kind === "ambiguous") return ambiguous(sideSuit.message);
            if (sideSuit.kind === "selected") {
                const bid = minimumLegalBid(sideSuit.suit, responseCall, 2);
                if (bid !== null) return call(bid, "Show a second suit with 16+ HCP.");
            }
        }
        return unsupported("The opener's rebid after a one-level major response is not covered.");
    }

    if (Number(responseCall[0]) === 2 && responseSuit !== null) {
        if (points >= 15 && suitLength(hand, responseSuit) >= 3 && responseSuit !== openingSuit) {
            const raise = minimumLegalBid(responseSuit, responseCall, 3);
            if (raise !== null) return call(raise, "Show strong support after a game-forcing 2/1 response.", "inferred");
        }
        if (openingLength >= 6) {
            const rebid = minimumLegalBid(openingSuit, responseCall, 2);
            if (rebid !== null) return call(rebid, "Rebid the six-card opening major in the game-forcing auction.");
        }
        if (isBalanced(hand) && points <= 14) {
            const notrumpOrder = bidOrder("2NT");
            const responseOrder = bidOrder(responseCall);
            if (notrumpOrder !== null && responseOrder !== null && notrumpOrder > responseOrder) {
                return call("2NT", "Show a balanced minimum while keeping the game force alive.", "inferred");
            }
        }
        const sideSuits = BID_SUITS.filter(
            (suit) => suit !== openingSuit && suit !== responseSuit && suitLength(hand, suit) >= 4,
        );
        const sideSuit = chooseLongestSuit(hand, sideSuits, "opener's 2/1 rebid");
        if (sideSuit.kind === "ambiguous") return ambiguous(sideSuit.message);
        if (sideSuit.kind === "selected") {
            const rebid = minimumLegalBid(sideSuit.suit, responseCall, 2);
            if (rebid !== null) return call(rebid, "Show a second suit in the game-forcing auction.", "inferred");
        }
        if (suitLength(hand, openingSuit) >= 3 && points <= 14) {
            return call(bidCall(4, openingSuit), "Use fast arrival to show a minimum with support.", "inferred");
        }
    }

    return unsupported("The opener's rebid after this major response is not implemented.");
};

const rebidAfterOneMinor = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingSuit: "clubs" | "diamonds",
    responseCall: AuctionCallValue,
): AuctionDecision => {
    const points = highCardPoints(hand);
    const openingLength = suitLength(hand, openingSuit);
    const responseSuit = suitForCall(responseCall);

    if (responseCall === "1NT") {
        if (openingSuit === "diamonds" &&
            points >= 12 && points <= 18 &&
            suitLength(hand, "clubs") >= 4) {
            return call("2C", "Show 12-18 HCP with four or more clubs after 1D-1NT.");
        }
        if (points >= 18 && points <= 19 && isBalanced(hand)) {
            return call("2NT", "Show a balanced 18-19 HCP rebid.");
        }
        if (openingLength >= 6 && points >= 12 && points <= 15) {
            return call(bidCall(2, openingSuit), "Rebid a six-card minor with 12-15 HCP.");
        }
        return call("P", "Pass the non-forcing 1NT response without a descriptive rebid.");
    }

    if (responseCall === "2NT") {
        return points >= 18 && isBalanced(hand)
            ? call("3NT", "Accept the balanced game invitation with 18-19 HCP.", "inferred")
            : call("P", "Decline the balanced game invitation.", "inferred");
    }

    if (responseCall === "2H" || responseCall === "2S") {
        return call("P", "Pass after a weak jump shift response.", "inferred");
    }

    if (responseSuit === openingSuit && Number(responseCall[0]) === 2) {
        if (points >= 18 && points <= 19 && isBalanced(hand)) {
            return call("3NT", "Show a strong balanced hand opposite the inverted minor raise.", "inferred");
        }
        if (points <= 13 && isBalanced(hand) && openingLength === 3) {
            return call("2NT", "Show a balanced 12-13 HCP hand with three-card support.");
        }
        if (points >= 14 && suitLength(hand, openingSuit) >= 4) {
            const sideSuits = BID_SUITS.filter(
                (suit) => suit !== openingSuit && suitLength(hand, suit) >= 4,
            );
            const sideSuit = chooseLongestSuit(hand, sideSuits, "strong inverted-minor rebid");
            if (sideSuit.kind === "ambiguous") return ambiguous(sideSuit.message);
            if (sideSuit.kind === "selected") {
                const bid = minimumLegalBid(sideSuit.suit, responseCall, 2);
                if (bid !== null) return call(bid, "Show a strong side suit after the inverted minor raise.");
            }
        }
        return call(bidCall(3, openingSuit), "Show four-card or longer support after the inverted minor raise.");
    }

    if (responseSuit !== null && Number(responseCall[0]) === 1) {
        if (points >= 18 && points <= 19 && isBalanced(hand)) {
            return call("2NT", "Show a balanced 18-19 HCP rebid.");
        }
        if (suitLength(hand, responseSuit) >= 4) {
            return call(bidCall(2, responseSuit), "Raise responder's major with four-card support.");
        }
        if (openingSuit === "diamonds" &&
            (responseSuit === "hearts" || responseSuit === "spades") &&
            points >= 12 && points <= 18 &&
            openingLength >= 4 &&
            suitLength(hand, "clubs") >= 4) {
            return call("2C", "Show 12-18 HCP with four or more diamonds and clubs after 1D-1M.");
        }
        if (openingSuit === "clubs" && responseSuit === "hearts" && suitLength(hand, "spades") >= 4) {
            return call("1S", "Show a four-card spade suit after 1C-1H.");
        }
        if (isBalanced(hand) && points >= 12 && points <= 14) {
            return call("1NT", "Show a balanced 12-14 HCP rebid.");
        }
        if (openingLength >= 6) {
            return call(bidCall(2, openingSuit), "Rebid a six-card or longer minor.");
        }
        if (points >= 16) {
            const sideSuits = BID_SUITS.filter(
                (suit) => suit !== openingSuit && suit !== responseSuit && suitLength(hand, suit) >= 4,
            );
            const sideSuit = chooseLongestSuit(hand, sideSuits, "strong minor opener rebid");
            if (sideSuit.kind === "ambiguous") return ambiguous(sideSuit.message);
            if (sideSuit.kind === "selected") {
                const bid = minimumLegalBid(sideSuit.suit, responseCall, 2);
                if (bid !== null) return call(bid, "Show a second suit with 16+ HCP.");
            }
        }
        return call("1NT", "Make a natural rebid when no longer suit or fit is available.", "inferred");
    }

    if (responseSuit !== null && Number(responseCall[0]) === 2) {
        if (openingSuit === "diamonds" && responseCall === "2C") {
            if (openingLength >= 5) {
                return call("2D", "Show five or more diamonds after 1D-2C.");
            }
            if (suitLength(hand, "hearts") === 4) {
                return call("2H", "Show four hearts without five diamonds after 1D-2C.");
            }
            if (suitLength(hand, "spades") === 4) {
                return call("2S", "Show four spades without five diamonds after 1D-2C.");
            }
            if (suitLength(hand, "spades") === 3 &&
                suitLength(hand, "hearts") === 3 &&
                suitLength(hand, "diamonds") === 4 &&
                suitLength(hand, "clubs") === 3) {
                return call("2NT", "Show three-card club support in a 3-3-4-3 hand after 1D-2C.");
            }
            if (suitLength(hand, "clubs") >= 4) {
                return call("3C", "Show four or more clubs after 1D-2C.");
            }
            if (points >= 12 && points <= 14) {
                return call("3NT", "Show a poor 12-14 HCP hand after 1D-2C.");
            }
        }
        if (isBalanced(hand) && points >= 12 && points <= 14) {
            const bid = minimumLegalBid("clubs", responseCall, 2);
            if (bid === "2NT") return call("2NT", "Show a balanced hand while continuing the game force.", "inferred");
        }
        if (suitLength(hand, responseSuit) >= 4) {
            const bid = minimumLegalBid(responseSuit, responseCall, 2);
            if (bid !== null) return call(bid, "Support responder's game-forcing minor suit.", "inferred");
        }
        if (openingLength >= 6) {
            const bid = minimumLegalBid(openingSuit, responseCall, 2);
            if (bid !== null) return call(bid, "Rebid a six-card opening minor.", "inferred");
        }
        const sideSuits = BID_SUITS.filter(
            (suit) => suit !== openingSuit && suit !== responseSuit && suitLength(hand, suit) >= 4,
        );
        const sideSuit = chooseLongestSuit(hand, sideSuits, "minor opener's 2/1 rebid");
        if (sideSuit.kind === "ambiguous") return ambiguous(sideSuit.message);
        if (sideSuit.kind === "selected") {
            const bid = minimumLegalBid(sideSuit.suit, responseCall, 2);
            if (bid !== null) return call(bid, "Show a second suit in the game-forcing auction.", "inferred");
        }
        return unsupported("The minor opener's rebid after a 2/1 response is not implemented.");
    }

    return call("P", "Pass after a non-forcing jump response.");
};

const openerRebid = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingCall: AuctionCallValue,
    responseCall: AuctionCallValue,
): AuctionDecision => {
    if (openingCall === "1NT") return replyToOneNotrump(hand, responseCall);
    if (openingCall === "2NT") return replyToTwoNotrump(hand, responseCall);
    if (openingCall === "2C") return replyToStrongTwoClubs(hand, responseCall);
    if (openingCall === "3NT") return call("P", "Pass after the 3NT opening response.", "inferred");

    const openingSuit = suitForCall(openingCall);
    const openingLevel = Number(openingCall[0]);
    if (openingSuit === null || Number.isNaN(openingLevel)) {
        return unsupported(`No rebid rules are implemented after ${openingCall}.`);
    }
    if (openingLevel === 1 && (openingSuit === "hearts" || openingSuit === "spades")) {
        return rebidAfterOneMajor(hand, openingSuit, responseCall);
    }
    if (openingLevel === 1 && (openingSuit === "clubs" || openingSuit === "diamonds")) {
        return rebidAfterOneMinor(hand, openingSuit, responseCall);
    }
    if (openingLevel === 2 && (openingSuit === "diamonds" || openingSuit === "hearts" || openingSuit === "spades")) {
        return replyToWeakTwo(hand, openingSuit, responseCall);
    }
    return unsupported(`No rebid rules are implemented after ${openingCall}.`);
};

const responderRebidAfterOneNotrump = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    responseCall: AuctionCallValue,
    openerCall: AuctionCallValue,
): AuctionDecision => {
    const points = highCardPoints(hand);

    if (responseCall === "3NT" || responseCall === "4D" || responseCall === "4H") {
        return call("P", "Pass after reaching a game contract.");
    }
    if (responseCall === "4NT") return call("P", "Pass after the quantitative invitation is declined or accepted.");

    if (responseCall === "2C") {
        const shownMajor = openerCall === "2H" ? "hearts" : openerCall === "2S" ? "spades" : null;
        if (shownMajor !== null && suitLength(hand, shownMajor) >= 4) {
            if (points <= 9) return call(bidCall(3, shownMajor), "Invite game with an eight- or nine-point major fit.");
            return call(bidCall(4, shownMajor), "Raise the major to game with ten or more HCP.");
        }
        if (openerCall === "2H" && suitLength(hand, "spades") >= 5) {
            return call(
                "2S",
                "Describe the five-card spade suit naturally after Stayman.",
                "inferred",
                "judgment",
            );
        }
        if (points <= 9) return call("2NT", "Invite game after Stayman finds no major fit.");
        if (points <= 15) return call("3NT", "Choose notrump game after Stayman finds no major fit.");
        return unsupported("The Stayman continuation is outside the supported invitational and game ranges.");
    }

    const transferSuit = responseCall === "2D" ? "hearts" : responseCall === "2H" ? "spades" : null;
    if (transferSuit !== null) {
        if (openerCall !== bidCall(2, transferSuit)) {
            return unsupported("The expected transfer completion was not made.");
        }
        const length = suitLength(hand, transferSuit);
        if (points <= 6) return call("P", "Stop in the transferred major with 0-6 HCP.");
        if (points <= 8 && length >= 6) {
            return call(bidCall(3, transferSuit), "Invite game with 7-8 HCP and a six-card major.");
        }
        if (points <= 9) return call("2NT", "Invite game with 8-9 HCP after a five-card-major transfer.");
        if (points <= 15 && isBalanced(hand)) {
            return call("3NT", "Choose notrump game with 10-15 HCP after the transfer.");
        }
        if (points >= 16 && length >= 6) {
            return call(bidCall(4, transferSuit), "Show a six-card major with slam interest.", "inferred");
        }
        if (points >= 16) return call("4NT", "Invite slam quantitatively with 16-17 HCP.");
        return unsupported("The transfer continuation is not covered by the implemented ranges.");
    }

    if (responseCall === "2NT") {
        if (openerCall === "3NT") return call("P", "Pass after accepting the game invitation.");
        return call("P", "Pass after declining the game invitation.");
    }
    if (responseCall === "3C" || responseCall === "3D") {
        return call("P", "Pass after the opener declines or accepts the minor-suit invitation.", "inferred");
    }
    return call("P", "Pass after a completed 1NT response sequence.");
};

const responderRebidAfterTwoNotrump = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    responseCall: AuctionCallValue,
    openerCall: AuctionCallValue,
): AuctionDecision => {
    if (responseCall === "3NT") return call("P", "Pass the 3NT game contract.", "inferred");
    if (responseCall === "3C") {
        if (openerCall === "3D") {
            return highCardPoints(hand) >= 5
                ? call("3NT", "Choose game after Stayman finds no major fit.", "inferred")
                : call("P", "Stop below game after Stayman finds no fit.", "inferred");
        }
        const major = openerCall === "3H" ? "hearts" : openerCall === "3S" ? "spades" : null;
        if (major !== null && suitLength(hand, major) >= 4) {
            return call(bidCall(4, major), "Raise the major fit to game.", "inferred");
        }
        return unsupported("The 2NT Stayman continuation is not covered.");
    }
    const transferSuit = responseCall === "3D" ? "hearts" : responseCall === "3H" ? "spades" : null;
    if (transferSuit !== null) {
        if (suitLength(hand, transferSuit) >= 4 && highCardPoints(hand) >= 5) {
            return call(bidCall(4, transferSuit), "Raise the major fit to game.", "inferred");
        }
        return highCardPoints(hand) >= 5
            ? call("3NT", "Choose notrump game after the transfer.", "inferred")
            : call("P", "Stop in the transferred major with a weak hand.", "inferred");
    }
    return call("P", "Pass after the 2NT response sequence.", "inferred");
};

const responderRebidAfterStrongTwoClubs = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openerCall: AuctionCallValue,
): AuctionDecision => {
    if (openerCall === "3NT") return call("P", "Pass the 3NT contract.");
    if (openerCall === "2NT") {
        const major = chooseResponseMajor(hand);
        if (highCardPoints(hand) >= 8 && major.kind === "selected") {
            return call("3C", "Use Stayman after the strong 2C opener rebids 2NT.", "inferred");
        }
        if (highCardPoints(hand) >= 5 && isBalanced(hand)) {
            return call("3NT", "Choose game opposite the balanced strong 2C rebid.", "inferred");
        }
        return call("P", "Stop at 2NT with a weak waiting response.", "inferred");
    }
    const suit = suitForCall(openerCall);
    if (suit === null) return unsupported("The strong 2C continuation requires a natural suit or notrump rebid.");
    if (suit === "hearts" || suit === "spades") {
        if (suitLength(hand, suit) >= 3 && highCardPoints(hand) >= 5) {
            return call(bidCall(4, suit), "Raise the major fit opposite the strong 2C opener.", "inferred");
        }
    } else if (suitLength(hand, suit) >= 4 && highCardPoints(hand) >= 5) {
        return call(bidCall(5, suit), "Raise the minor fit opposite the strong 2C opener.", "inferred");
    }
    if (highCardPoints(hand) >= 5 && isBalanced(hand)) {
        return call("3NT", "Choose notrump game opposite the strong 2C opener.", "inferred");
    }
    return unsupported("The responder's continuation after a strong 2C suit rebid is not implemented.");
};

const responderRebidAfterWeakTwo = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingSuit: Suit,
    responseCall: AuctionCallValue,
    openerCall: AuctionCallValue,
): AuctionDecision => {
    if (responseCall === "2NT") {
        if (openerCall === "3NT") return call("P", "Pass the Ogust response showing AKQ.");
        const points = highCardPoints(hand);
        const fit = suitLength(hand, openingSuit);
        if (points >= 16 && fit >= 2) {
            return call(
                gameCallForSuit(openingSuit),
                `Choose game with ${points} HCP and an eight-card fit after Ogust.`,
                "inferred",
            );
        }
        return call("P", "Decline to bid game after the Ogust response.");
    }
    const responseSuit = suitForCall(responseCall);
    if (Number(responseCall[0]) === 2 && responseSuit !== null && responseSuit !== openingSuit) {
        const continuation = minimumLegalBid(responseSuit, openerCall, 3);
        if (continuation !== null && Number(continuation[0]) === 3) {
            return call(continuation, `Rebid the forcing ${responseSuit} suit after partner's weak-two rebid.`);
        }
    }
    if (openingSuit === "diamonds" && responseCall === "3D" && openerCall === "4D") {
        if (highCardPoints(hand) >= 10 && suitLength(hand, "diamonds") >= 3) {
            return call("5D", "Accept partner's 4D invitation with 10 HCP and three-card diamond support.");
        }
        return call("P", "Decline partner's 4D invitation without maximum values and diamond support.");
    }
    return call("P", "Pass after the weak-two continuation.");
};

const responderRebidAfterOneSuit = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingCall: AuctionCallValue,
    responseCall: AuctionCallValue,
    openerCall: AuctionCallValue,
): AuctionDecision => {
    const points = highCardPoints(hand);
    const openingSuit = suitForCall(openingCall);
    const responseSuit = suitForCall(responseCall);
    if (openingSuit === null) return unsupported("The opening suit is unavailable for this continuation.");

    if (responseCall === "1NT") {
        if (openerCall === "2NT") {
            return points >= 8
                ? call("3NT", "Accept the notrump invitation with 8+ HCP.", "inferred")
                : call("P", "Decline the notrump invitation.", "inferred");
        }
        if (points <= 7) return call("P", "Pass with a minimum forcing-1NT response.");
        if ((openingSuit === "hearts" || openingSuit === "spades") && suitLength(hand, openingSuit) >= 3) {
            if (points >= 13) return call(bidCall(4, openingSuit), "Reach game with a major fit.", "inferred");
            if (points >= 10) return call(bidCall(3, openingSuit), "Invite game with three-card support.", "inferred");
        }
        if (points >= 10 && isBalanced(hand)) {
            return call(points >= 13 ? "3NT" : "2NT", "Invite or bid notrump game with a balanced hand.", "inferred");
        }
        return call("P", "Pass without an additional forcing or invitational action.", "inferred");
    }

    if (responseCall === "2NT") {
        if (openerCall === bidCall(4, openingSuit)) {
            return call("P", "Pass after the Jacoby sequence reaches game.", "inferred");
        }
        if (openingSuit === "hearts" || openingSuit === "spades") {
            return call(bidCall(4, openingSuit), "Reach game after the Jacoby 2NT response.", "inferred");
        }
        return call("P", "Pass after a minor-opening notrump invitation.", "inferred");
    }

    if ((openingSuit === "clubs" || openingSuit === "diamonds") &&
        (responseCall === "2H" || responseCall === "2S")) {
        return call("P", "Pass after the weak jump-shift continuation.", "inferred");
    }

    if (responseSuit !== null && Number(responseCall[0]) === 2) {
        if ((openingSuit === "hearts" || openingSuit === "spades") && responseSuit !== openingSuit) {
            if (suitLength(hand, openingSuit) >= 3) {
                return call(bidCall(4, openingSuit), "Complete the game-forcing 2/1 auction in the agreed major.", "inferred");
            }
            if (isBalanced(hand)) return call("3NT", "Complete the game-forcing 2/1 auction in notrump.", "inferred");
            if (responseSuit === "hearts" || responseSuit === "spades") {
                return call(bidCall(4, responseSuit), "Choose game in responder's long major.", "inferred");
            }
            return unsupported("The game-forcing 2/1 continuation does not identify a safe game contract.");
        }
        if (openingSuit === responseSuit) {
            if (points >= 13 && isBalanced(hand)) {
                return call("3NT", "Choose game after the inverted-minor sequence.", "inferred");
            }
            if (points >= 13 && suitLength(hand, openingSuit) >= 5) {
                return call(bidCall(5, openingSuit), "Choose game in the long minor fit.", "inferred");
            }
            return call("P", "Stop after the non-game-forcing inverted-minor continuation.", "inferred");
        }
        if (isBalanced(hand)) return call("3NT", "Complete the game-forcing minor 2/1 in notrump.", "inferred");
        if (responseSuit === "hearts" || responseSuit === "spades") {
            return call(bidCall(4, responseSuit), "Choose game in responder's long major.", "inferred");
        }
        if (suitLength(hand, responseSuit) >= 5) {
            return call(bidCall(5, responseSuit), "Choose game in the long minor fit.", "inferred");
        }
        return unsupported("The game-forcing minor 2/1 continuation is not covered.");
    }

    if (responseSuit !== null && Number(responseCall[0]) === 1) {
        if (openerCall === bidCall(2, responseSuit) || openerCall === bidCall(3, responseSuit)) {
            if (points >= 13 && (responseSuit === "hearts" || responseSuit === "spades")) {
                return call(bidCall(4, responseSuit), "Raise the major response to game.", "inferred");
            }
            if (points >= 10) {
                const gameTry = minimumLegalBid(responseSuit, openerCall, 3);
                if (gameTry !== null) return call(gameTry, "Invite game with support for responder's major.", "inferred");
            }
        }
        if (points >= 13 && isBalanced(hand)) {
            return call("3NT", "Choose game with a balanced 13+ HCP response.", "inferred");
        }
        if (points >= 10 && isBalanced(hand)) {
            return call("2NT", "Invite game with a balanced 10-12 HCP response.", "inferred");
        }
        return call("P", "Pass after a non-forcing one-level response continuation.", "inferred");
    }

    if (Number(responseCall[0]) >= 3) {
        return call("P", "Pass after a direct game or preemptive response.");
    }
    return unsupported("The responder's second call is not covered by the implemented continuations.");
};

const responderForcingConvention = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingCall: AuctionCallValue,
    responseCall: AuctionCallValue,
    openerCall: AuctionCallValue,
): AuctionDecision | null => {
    const openingSuit = suitForCall(openingCall);
    const responseSuit = suitForCall(responseCall);
    const openerSuit = suitForCall(openerCall);
    if (openingSuit === null || responseSuit === null || openingCall === "1NT") return null;

    const points = highCardPoints(hand);
    const openerLevel = Number(openerCall[0]);
    const weakSignoffSuit = weakMajorSignoffSuit(openingCall, responseCall, openerCall);
    if (weakSignoffSuit !== null &&
        points >= 6 && points <= 9 &&
        suitLength(hand, weakSignoffSuit) >= 5) {
        return call(
            bidCall(2, weakSignoffSuit),
            `Sign off naturally with 6-9 HCP and five or more ${weakSignoffSuit}.`,
        );
    }

    const isNmfPosition =
        openerCall === "1NT" ||
        openerCall === "2NT" ||
        (openerSuit === openingSuit && openerLevel === 2);
    if (isNmfPosition) {
        const hasNmfHand =
            (points >= 10 && suitLength(hand, responseSuit) >= 5) ||
            (points >= 13 && suitLength(hand, responseSuit) >= 6) ||
            (points >= 16 && suitLength(hand, openingSuit) >= 4);
        const previousSuits = new Set(
            [openingSuit, responseSuit, openerSuit].filter((suit): suit is Suit => suit !== null),
        );
        const newMinor = (["clubs", "diamonds"] as const).find(
            (suit) => !previousSuits.has(suit) &&
                minimumLegalBid(suit, openerCall, 2) !== null,
        );
        if (hasNmfHand && newMinor !== undefined) {
            const bid = minimumLegalBid(newMinor, openerCall, 2);
            if (bid !== null) {
                const nmfStrength = points >= 16 && suitLength(hand, openingSuit) >= 4
                    ? `16+ HCP and four or more ${openingSuit}`
                    : points >= 13 && suitLength(hand, responseSuit) >= 6
                        ? `13+ HCP and six or more ${responseSuit}`
                        : `10+ HCP and five or more ${responseSuit}`;
                return call(
                    bid,
                    `Use New Minor Forcing with ${nmfStrength} to ask opener to clarify shape and support.`,
                );
            }
        }
    }

    const namedSuits = [openingSuit, responseSuit, openerSuit];
    if (points >= 13 && namedSuits.every((suit) => suit !== null)) {
        const uniqueSuits = new Set(namedSuits);
        if (uniqueSuits.size === 3) {
            const fourthSuit = BID_SUITS.find((suit) => !uniqueSuits.has(suit));
            if (fourthSuit !== undefined) {
                const bid = minimumLegalBid(fourthSuit, openerCall, 2);
                if (bid !== null) {
                    return call(
                        bid,
                        `Use Fourth Suit Forcing with 13+ HCP after three natural suits have been shown.`,
                    );
                }
            }
        }
    }
    return null;
};

const agreedTrumpSuit = (
    player: Direction,
    auction: readonly PublicAuctionCall[],
): Suit | null => {
    const bids = auction.filter(
        (entry): entry is PublicAuctionCall & { readonly call: ContractBid } => isBid(entry.call),
    );
    const agreements: Suit[] = [];

    for (const suit of BID_SUITS) {
        const callers = new Set(
            bids
                .filter((entry) => samePartnership(entry.player, player) && suitForCall(entry.call) === suit)
                .map((entry) => entry.player),
        );
        if (callers.has(player) && callers.has(partnerOf(player))) {
            agreements.push(suit);
        }
    }

    const partnershipBids = bids.filter((entry) => samePartnership(entry.player, player));
    const jacobySuit = jacobyTrumpSuit(partnershipBids, auction);
    if (jacobySuit !== null) agreements.push(jacobySuit);

    return agreements.find((suit) => suit === "spades") ??
        agreements.find((suit) => suit === "hearts") ??
        agreements[agreements.length - 1] ??
        null;
};

const controlsSuit = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    suit: Suit,
): { readonly first: boolean; readonly second: boolean } => {
    const ranks = new Set(hand[suit]);
    return {
        first: ranks.has("A") || hand[suit].length === 0,
        second: ranks.has("K") || hand[suit].length === 1,
    };
};

const chooseCueBid = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    player: Direction,
    auction: readonly PublicAuctionCall[],
    trump: Suit,
    minimumPoints = 16,
): AuctionDecision | null => {
    if (highCardPoints(hand) < minimumPoints) return null;
    const sameSideBids = auction.filter(
        (entry) => isBid(entry.call) && samePartnership(entry.player, player),
    );
    const cueBids = new Set(
        sameSideBids
            .filter((entry) => {
                const suit = suitForCall(entry.call);
                return suit !== null && suit !== trump && Number(entry.call[0]) >= 3;
            })
            .map((entry) => suitForCall(entry.call))
            .filter((suit): suit is Suit => suit !== null),
    );
    const alreadyCalled = new Set(
        sameSideBids
            .map((entry) => suitForCall(entry.call))
            .filter((suit): suit is Suit => suit !== null),
    );
    const lastBid = lastContractBid(auction);
    if (lastBid === undefined) return null;

    const controlledUnbidSuits = BID_SUITS.filter((suit) => {
        if (suit === trump || cueBids.has(suit) || alreadyCalled.has(suit)) return false;
        return controlsSuit(hand, suit).first;
    });
    const firstControl = controlledUnbidSuits[0];
    if (firstControl !== undefined) {
        const cue = minimumLegalBid(firstControl, lastBid.call, 3);
        const gameOrder = bidOrder(gameCallForSuit(trump));
        if (cue !== null && bidOrder(cue) !== null && gameOrder !== null &&
            (bidOrder(cue) ?? 0) <= gameOrder) {
            return call(cue, `Show first-round control in ${firstControl} with slam interest.`);
        }
    }

    const secondControlSuit = BID_SUITS.find((suit) => {
        if (suit === trump || cueBids.has(suit) || alreadyCalled.has(suit)) return false;
        return controlsSuit(hand, suit).second;
    });
    if (secondControlSuit !== undefined) {
        const cue = minimumLegalBid(secondControlSuit, lastBid.call, 3);
        const gameOrder = bidOrder(gameCallForSuit(trump));
        if (cue !== null && bidOrder(cue) !== null && gameOrder !== null &&
            (bidOrder(cue) ?? 0) <= gameOrder) {
            return call(cue, `Show second-round control in ${secondControlSuit} after partner's cue-bid.`);
        }
    }
    return null;
};

const responderRebid = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    openingCall: AuctionCallValue,
    responseCall: AuctionCallValue,
    openerCall: AuctionCallValue,
    context?: AuctionContext,
): AuctionDecision => {
    const countAces = (hand: Readonly<Record<Suit, readonly Rank[]>>): number =>
        SUITS.reduce((count, suit) => count + (hand[suit].includes("A") ? 1 : 0), 0);

    const countKeyCards = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        trump: Suit,
    ): number => countAces(hand) + (hand[trump].includes("K") ? 1 : 0);

    const gameLevelFor = (strain: Suit | "no-trump"): number =>
        strain === "no-trump" ? 3 :
            strain === "hearts" || strain === "spades" ? 4 : 5;

    const gameCallFor = (strain: Suit | "no-trump"): AuctionCallValue =>
        strain === "no-trump" ? "3NT" : bidCall(gameLevelFor(strain), strain);

    const isGameOrHigher = (value: AuctionCallValue): boolean => {
        if (!isBid(value)) return false;
        const strain = value.slice(1);
        const threshold = strain === "NT" ? 3 :
            strain === "H" || strain === "S" ? 4 : 5;
        return Number(value[0]) >= threshold;
    };

    const gerberAnswer = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
    ): AuctionCallValue => {
        const aces = BID_SUITS.filter((suit) => hand[suit].includes("A"));
        if (aces.length === 0 || aces.length === 3) return "4D";
        if (aces.length === 1 || aces.length === 4) return "4H";
        const indices = aces.map((suit) => BID_SUITS.indexOf(suit)).sort((left, right) => left - right);
        return indices[1] !== undefined && indices[0] !== undefined && indices[1] - indices[0] === 1
            ? "4S"
            : "4NT";
    };

    const isGerberQuestion = (
        bids: readonly (PublicAuctionCall & { readonly call: ContractBid })[],
    ): boolean => {
        if (bids[bids.length - 1]?.call !== "4C") return false;
        const before = bids.slice(0, -1);
        const previous = before[before.length - 1]?.call;
        if (previous === "1NT" || previous === "2NT") return true;
        return before.length >= 3 &&
            before[before.length - 3]?.call === "2C" &&
            before[before.length - 2]?.call === "2D";
    };

    const keycardAnswer = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        trump: Suit,
    ): AuctionCallValue => {
        const count = countKeyCards(hand, trump);
        if (count === 0 || count === 3) return "5C";
        if (count === 1 || count === 4) return "5D";
        return hand[trump].includes("Q") ? "5S" : "5H";
    };

    const keycardAnswerWithInterference = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        trump: Suit,
        interference: AuctionCallValue,
    ): AuctionCallValue => {
        const count = countKeyCards(hand, trump);
        if (interference === "X") {
            if (count === 0 || count === 3) return "XX";
            if (count === 1 || count === 4) return "P";
            return "5C";
        }
        if (interference === "5C") {
            if (count === 0 || count === 3) return "X";
            if (count === 1 || count === 4) return "P";
            return "5D";
        }
        if (interference === "5D") {
            if (count === 0 || count === 3) return "X";
            if (count === 1 || count === 4) return "P";
            return "5H";
        }
        return count % 2 === 0 ? "X" : "P";
    };

    const answerQuantitativeNotrump = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        auction: readonly (PublicAuctionCall & { readonly call: ContractBid })[],
    ): AuctionDecision => {
        const points = highCardPoints(hand);
        const opening = auction[0]?.call;
        if (opening === "1NT") {
            return points >= 17
                ? call("6NT", "Accept the quantitative 4NT invitation with 17 HCP.")
                : call("P", "Decline the quantitative 4NT invitation with 15-16 HCP.");
        }
        if (opening === "2NT" || auction.some((entry) => entry.call === "3NT" && entry.player !== auction[0]?.player)) {
            return points >= 12
                ? call("6NT", "Accept the quantitative invitation opposite a strong balanced opening.", "inferred")
                : call("P", "Decline the quantitative invitation.", "inferred");
        }
        return unsupported("4NT has no agreed trump suit or recognized quantitative context.");
    };

    const partnershipBidsBeforeInquiry = (
        bids: readonly ContractAuctionCall[],
        source: ContractAuctionCall,
    ): readonly ContractAuctionCall[] => {
        const sourceIndex = bids.indexOf(source);
        if (sourceIndex < 0) return [];
        return bids.slice(0, sourceIndex).filter(
            (entry) => samePartnership(entry.player, source.player),
        );
    };

    const answerNewMinorForcing = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        bids: readonly ContractAuctionCall[],
        source: ContractAuctionCall,
    ): AuctionDecision => {
        const priorBids = partnershipBidsBeforeInquiry(bids, source).slice(-3);
        const opening = priorBids[0]?.call;
        const response = priorBids[1]?.call;
        const openerRebidCall = priorBids[2]?.call;
        const forceCall = source.call;
        if (opening === undefined || response === undefined || openerRebidCall === undefined || forceCall === undefined) {
            return unsupported("The New Minor Forcing auction is incomplete.");
        }
        const openingSuit = suitForCall(opening);
        const responseSuit = suitForCall(response);
        if (openingSuit === null || responseSuit === null) {
            return unsupported("New Minor Forcing requires a natural opening and response.");
        }
        const points = highCardPoints(hand);
        const forceSuit = suitForCall(forceCall);

        if (suitLength(hand, responseSuit) >= 3) {
            const bid = minimumLegalBid(responseSuit, forceCall, 2);
            if (bid !== null) {
                return call(bid, `Show three-card support for responder's ${responseSuit} after New Minor Forcing.`);
            }
        }

        const otherMajor = responseSuit === "hearts" ? "spades" : "hearts";
        if (suitLength(hand, otherMajor) >= 4) {
            const bid = minimumLegalBid(otherMajor, forceCall, 2);
            if (bid !== null) {
                return call(bid, `Show four ${otherMajor} after New Minor Forcing.`);
            }
        }

        if (suitLength(hand, openingSuit) >= 5) {
            const bid = minimumLegalBid(openingSuit, forceCall, 2);
            if (bid !== null) {
                return call(bid, `Show the five-card ${openingSuit} opening suit after New Minor Forcing.`);
            }
        }

        if (isBalanced(hand)) {
            const notrumpLevel = points >= 14 ? 3 : 2;
            const notrump = ntCall(notrumpLevel);
            if (bidOrder(notrump) !== null && bidOrder(forceCall) !== null &&
                (bidOrder(notrump) ?? -1) > (bidOrder(forceCall) ?? Number.MAX_SAFE_INTEGER)) {
                return call(notrump, `Show a balanced ${points}-HCP hand after New Minor Forcing.`);
            }
        }

        const forceSuitLength = forceSuit === null ? 0 : suitLength(hand, forceSuit);
        if (forceSuit !== null && forceSuitLength >= 5) {
            const bid = minimumLegalBid(forceSuit, forceCall, 3);
            if (bid !== null) return call(bid, `Show a five-card ${forceSuit} suit after New Minor Forcing.`);
        }
        return unsupported("The opener's shape after New Minor Forcing is not resolved by the handbook rules implemented here.");
    };

    const answerFourthSuitForcing = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        bids: readonly ContractAuctionCall[],
        source: ContractAuctionCall,
    ): AuctionDecision => {
        const priorBids = partnershipBidsBeforeInquiry(bids, source).slice(-3);
        const openingSuit = priorBids[0] === undefined ? null : suitForCall(priorBids[0].call);
        const responseSuit = priorBids[1] === undefined ? null : suitForCall(priorBids[1].call);
        const forceSuit = suitForCall(source.call);
        const currentBid = source.call;
        if (openingSuit === null || responseSuit === null || forceSuit === null || currentBid === undefined) {
            return unsupported("The Fourth Suit Forcing auction is incomplete.");
        }

        if (suitLength(hand, responseSuit) >= 3) {
            const support = minimumLegalBid(responseSuit, currentBid, 2);
            if (support !== null) {
                return call(support, `Show three-card support for responder's ${responseSuit} before describing a stopper.`);
            }
        }

        if (hasStopper(hand, forceSuit)) {
            const points = highCardPoints(hand);
            if (points <= 13) {
                return call("3NT", "Use fast arrival to show a minimum hand with a stopper in the fourth suit.");
            }
            const notrump = minimumNotrumpBid(currentBid, 2);
            if (notrump === "2NT" || notrump === "3NT") {
                return call(notrump, `Show a stopper in ${forceSuit} after Fourth Suit Forcing.`);
            }
        }

        const sideSuits = BID_SUITS.filter(
            (suit) => suit !== openingSuit && suit !== responseSuit && suit !== forceSuit &&
                suitLength(hand, suit) >= 5,
        );
        const sideSuit = chooseLongestSuit(hand, sideSuits, "Fourth Suit Forcing rebid");
        if (sideSuit.kind === "ambiguous") return ambiguous(sideSuit.message);
        if (sideSuit.kind === "selected") {
            const bid = minimumLegalBid(sideSuit.suit, currentBid, 2);
            if (bid !== null) return call(bid, `Show a five-card ${sideSuit.suit} suit after Fourth Suit Forcing.`);
        }

        const openingRebidSuit = priorBids[2] === undefined
            ? null
            : suitForCall(priorBids[2].call);
        if (openingRebidSuit !== null) {
            const bid = minimumLegalBid(openingRebidSuit, currentBid, 2);
            if (bid !== null) {
                return call(bid, `Rebid the higher of opener's previously shown suits while denying a fourth-suit stopper.`);
            }
        }
        return unsupported("The opener cannot show support, a safe stopper, or a further natural suit after Fourth Suit Forcing.");
    };

    const continueUncontestedAuction = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        player: Direction,
        auction: readonly PublicAuctionCall[],
        bids: readonly (PublicAuctionCall & { readonly call: ContractBid })[],
    ): AuctionDecision => {
        const latest = bids[bids.length - 1];
        if (latest === undefined) return suggestOpeningCall(hand);

        const partnershipBids = bids.filter((entry) =>
            samePartnership(entry.player, player),
        );
        const previousPartnershipBids = partnershipBids.slice(-3);
        const firstPreviousBid = previousPartnershipBids[0];
        const secondPreviousBid = previousPartnershipBids[1];
        const thirdPreviousBid = previousPartnershipBids[2];
        const previousSuits = previousPartnershipBids.map((entry) => suitForCall(entry.call));
        if (partnershipBids.length === 3 &&
            firstPreviousBid !== undefined &&
            secondPreviousBid !== undefined &&
            thirdPreviousBid !== undefined &&
            firstPreviousBid.player === thirdPreviousBid.player &&
            secondPreviousBid.player === player &&
            Number(firstPreviousBid.call[0]) === 1 &&
            previousSuits.every((suit) => suit !== null) &&
            new Set(previousSuits).size === 3) {
            const forcingConvention = responderForcingConvention(
                hand,
                firstPreviousBid.call,
                secondPreviousBid.call,
                thirdPreviousBid.call,
            );
            if (forcingConvention !== null) return forcingConvention;
        }

        const openingBid = bids[0];
        const staymanBid = bids[1];
        const staymanReply = bids[2];
        if (
            bids.length === 3 &&
            openingBid?.call === "1NT" &&
            staymanBid?.call === "2C" &&
            staymanReply !== undefined &&
            samePartnership(staymanBid.player, player) &&
            !samePartnership(openingBid.player, staymanBid.player) &&
            staymanReply.player === openingBid.player &&
            (staymanReply.call === "2D" || staymanReply.call === "2H" || staymanReply.call === "2S")
        ) {
            return responderRebidAfterOneNotrump(hand, staymanBid.call, staymanReply.call);
        }

        if (isGerberQuestion(bids)) return call(gerberAnswer(hand), "Answer the Roman Gerber ace inquiry.");

        const agreedTrump = agreedTrumpSuit(player, auction);
        const lastNonPass = lastNonPassCall(auction);
        if (lastNonPass?.call === "4NT") {
            if (agreedTrump !== null) {
                return call(keycardAnswer(hand, agreedTrump), `Show ${countKeyCards(hand, agreedTrump)} key cards in response to RKCB.`);
            }
            return answerQuantitativeNotrump(hand, bids);
        }

        if (latest.call === "4C" && isGerberQuestion(bids.slice(0, -1))) {
            return call(gerberAnswer(hand), "Answer the Roman Gerber ace inquiry.");
        }

        if (bids.length >= 5 && agreedTrump !== null &&
            (latest.call === "5C" || latest.call === "5D" || latest.call === "5H" || latest.call === "5S")) {
            const previous = bids[bids.length - 2];
            if (previous?.call === "4NT" && previous.player !== latest.player) {
                const ownKeyCards = countKeyCards(hand, agreedTrump);
                const exactTwoKeycards = latest.call === "5H" || latest.call === "5S";
                if (exactTwoKeycards && ownKeyCards >= 2 && highCardPoints(hand) >= 15) {
                    const slam = bidCall(gameLevelFor(agreedTrump) + 2, agreedTrump);
                    return call(slam, "Continue to small slam after the RKCB response shows two key cards.", "inferred");
                }
                return call("P", "Stop at the five-level because the RKCB response does not establish a safe slam.");
            }
        }

        if (isGameOrHigher(latest.call)) {
            if (agreedTrump !== null && highCardPoints(hand) >= 18) {
                const cue = chooseCueBid(hand, player, auction, agreedTrump);
                if (cue !== null) return cue;
            }
            return call("P", "Pass the game contract unless the auction establishes a safe slam try.");
        }

        if (agreedTrump !== null) {
            const cue = chooseCueBid(hand, player, auction, agreedTrump);
            if (cue !== null) return cue;
            const game = gameCallFor(agreedTrump);
            if (bidOrder(game) !== null && bidOrder(latest.call) !== null &&
                (bidOrder(game) ?? 0) > (bidOrder(latest.call) ?? Number.MAX_SAFE_INTEGER) &&
                highCardPoints(hand) >= 13) {
                return call(game, `Choose game in the agreed ${agreedTrump} fit.`, "inferred");
            }
        }

        if (isBalanced(hand) && highCardPoints(hand) >= 13 &&
            (bidOrder("3NT") ?? 0) > (bidOrder(latest.call) ?? Number.MAX_SAFE_INTEGER)) {
            return call("3NT", "Choose notrump game with a balanced game-going hand.", "inferred");
        }

        const longMajor = chooseLongestSuit(
            hand,
            (["hearts", "spades"] as const).filter((suit) => suitLength(hand, suit) >= 5),
            "game-going major continuation",
        );
        if (longMajor.kind === "ambiguous") return ambiguous(longMajor.message);
        if (longMajor.kind === "selected" && highCardPoints(hand) >= 13) {
            const game = gameCallFor(longMajor.suit);
            if (bidOrder(game) !== null && bidOrder(latest.call) !== null &&
                (bidOrder(game) ?? 0) > (bidOrder(latest.call) ?? Number.MAX_SAFE_INTEGER)) {
                return call(game, `Choose game in the long ${longMajor.suit} suit.`, "inferred");
            }
        }

        if (auction.length >= 64) return unsupported("The auction continuation exceeded the safe generation limit.");
        return call("P", "Stop below game because no implemented continuation promises enough strength or fit.", "inferred");
    };

    const suitsNotYetBid = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        auction: readonly PublicAuctionCall[],
    ): Suit[] => {
        const called = new Set(
            auction
                .filter((entry) => isBid(entry.call))
                .map((entry) => suitForCall(entry.call))
                .filter((suit): suit is Suit => suit !== null),
        );
        return BID_SUITS.filter((suit) => !called.has(suit) && hand[suit].length > 0);
    };

    const hasTakeoutDoubleShape = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        openingSuit: Suit,
    ): boolean => {
        const unbid = BID_SUITS.filter((suit) => suit !== openingSuit);
        return unbid.every((suit) => {
            const length = suitLength(hand, suit);
            const isMajor = suit === "hearts" || suit === "spades";
            return length >= 4 || (length === 3 && (!isMajor || topHonorCount(hand, suit) > 0));
        });
    };

    const michaelsSuits = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        enemySuit: Suit,
    ): readonly Suit[] | null => {
        if (enemySuit === "clubs" || enemySuit === "diamonds") {
            return ["hearts", "spades"];
        }
        const otherMajor = enemySuit === "hearts" ? "spades" : "hearts";
        const minor = chooseLongestSuit(hand, ["clubs", "diamonds"], "Michaels minor");
        if (minor.kind === "ambiguous") return null;
        if (minor.kind === "selected") return [otherMajor, minor.suit];
        return null;
    };

    const michaelsPossibleSuits = (enemySuit: Suit): readonly Suit[] => {
        if (enemySuit === "clubs" || enemySuit === "diamonds") {
            return ["hearts", "spades"];
        }
        return [
            enemySuit === "hearts" ? "spades" : "hearts",
            "clubs",
            "diamonds",
        ];
    };

    const unusualNotrumpSuits = (enemySuit: Suit): readonly Suit[] => {
        const suits = BID_SUITS.filter((suit) => suit !== enemySuit);
        return suits.slice(0, 2);
    };

    const chooseStrongestNaturalOvercall = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        precedingBid: ContractBid,
        excludedSuit?: Suit,
    ): AuctionDecision | null => {
        const points = highCardPoints(hand);
        const candidates = BID_SUITS.flatMap((suit) => {
            if (suit === excludedSuit) return [];
            const length = suitLength(hand, suit);
            const honors = topHonorCount(hand, suit);
            const minimum = minimumLegalBid(suit, precedingBid);
            if (minimum === null) return [];
            const level = Number(minimum[0]);
            const isJump = level > 1 && bidOrder(minimum) !== null &&
                minimumLegalBid(suit, precedingBid, 1) !== minimum;

            if (isJump) {
                if (points >= 6 && points <= 11 &&
                    ((level === 2 && length === 6) || (level === 3 && length === 7))) {
                    return [{ suit, bid: minimum, quality: length }];
                }
                return [];
            }
            if (level === 1 && length >= 5 &&
                points >= 9 && points <= 17 &&
                (points >= 12 || honors >= 2)) {
                return [{ suit, bid: minimum, quality: length }];
            }
            if (level === 2 && length >= 5 && honors >= 2 &&
                ((points >= 11 && points <= 12 && length >= 6) ||
                    (points >= 13 && points <= 17))) {
                return [{ suit, bid: minimum, quality: length }];
            }
            if (level >= 3 && points >= 6 && points <= 11 && length === 7) {
                return [{ suit, bid: minimum, quality: length }];
            }
            return [];
        });

        if (candidates.length === 0) return null;
        const longest = Math.max(...candidates.map((entry) => entry.quality));
        const best = candidates.filter((entry) => entry.quality === longest);
        const choice = chooseLongestSuit(
            hand,
            best.map((entry) => entry.suit),
            "natural overcall",
            QUALITY_AWARE_SUIT_ORDER,
        );
        if (choice.kind === "ambiguous") return ambiguous(choice.message);
        if (choice.kind !== "selected") return null;
        const selected = best.find((entry) => entry.suit === choice.suit);
        return selected === undefined
            ? null
            : call(
                selected.bid,
                `Make a natural ${selected.bid} overcall with ${points} HCP and ${selected.quality} ${selected.suit}.${suitTieBreakExplanation(choice)}`,
                choice.basis ?? "handbook",
            );
    };

    const directOvercallAgainstOneSuit = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        if (openingSuit === null) return unsupported("A natural suit opening is required for this overcall.");
        const points = highCardPoints(hand);
        const level = Number(opening[0]);

        if (opening === "2C") {
            if (suitLength(hand, "hearts") >= 5 && suitLength(hand, "spades") >= 5 && points >= 12) {
                return call("X", "Show both majors, at least five cards in each, over the strong 2C opening.");
            }
            if (suitLength(hand, "clubs") >= 5 && suitLength(hand, "diamonds") >= 5 && points >= 12) {
                return call("2NT", "Show both minors, at least five cards in each, over the strong 2C opening.");
            }
            const natural = chooseStrongestNaturalOvercall(hand, opening, openingSuit);
            return natural ?? call("P", "Pass without a two-suited or natural overcall hand.");
        }

        if (level === 1) {
            const michaels = michaelsSuits(hand, openingSuit);
            if (points >= 12 && michaels !== null &&
                michaels.every((suit) => suitLength(hand, suit) >= 5)) {
                const cue = minimumLegalBid(openingSuit, opening, 2);
                if (cue !== null) {
                    return call(cue, `Use Michaels to show five or more ${michaels[0]} and ${michaels[1]}.`);
                }
            }

            const unusual = unusualNotrumpSuits(openingSuit);
            if (points >= 16 && unusual.every((suit) => suitLength(hand, suit) >= 5)) {
                const nt = minimumNotrumpBid(opening, 2);
                if (nt !== null) return call(nt, `Use Unusual 2NT to show five or more ${unusual[0]} and ${unusual[1]}.`);
            }

            if (points >= 16 && points <= 18 && suitLength(hand, openingSuit) >= 6 &&
                topHonorCount(hand, openingSuit) >= 2) {
                const jumpCue = minimumLegalBid(openingSuit, opening, 3);
                if (jumpCue !== null) {
                    return call(jumpCue, "Jump-cue the opponent's suit with a six-card suit and two top honors.");
                }
            }

            if (points >= 15 && points <= 18 && isBalanced(hand) && hasStopper(hand, openingSuit)) {
                const nt = minimumNotrumpBid(opening);
                if (nt === "1NT") return call(nt, "Overcall 1NT with 15-18 HCP, a balanced hand, and a stopper.");
            }

            const natural = chooseStrongestNaturalOvercall(hand, opening, openingSuit);
            if (natural !== null) return natural;
            if (points >= 12 &&
                (points >= 18 || hasTakeoutDoubleShape(hand, openingSuit))) {
                return call("X", "Make a takeout double with support for the unbid suits or 18+ HCP.");
            }
            return call("P", "Pass without a qualifying natural overcall, two-suited call, or takeout double.");
        }

        if (level === 2 && (openingSuit === "diamonds" || openingSuit === "hearts" || openingSuit === "spades")) {
            if (points >= 15 && points <= 18 && isBalanced(hand) && hasStopper(hand, openingSuit)) {
                return call("2NT", "Overcall 2NT with 15-18 HCP, a balanced hand, and a stopper.");
            }
            if (points >= 19 && isBalanced(hand) && hasStopper(hand, openingSuit)) {
                return call("3NT", "Overcall 3NT with 19+ HCP, a balanced hand, and a stopper.");
            }

            const strongSuits = BID_SUITS.flatMap((suit) => {
                if (suit === openingSuit) return [];
                const bid = minimumLegalBid(suit, opening);
                if (bid === null) return [];
                const levelNeeded = Number(bid[0]);
                const length = suitLength(hand, suit);
                const qualifies = (levelNeeded === 2 && points >= 12 && points <= 17 && length >= 5) ||
                    (levelNeeded >= 3 && points >= 15 && points <= 17 && length >= 5);
                return qualifies ? [{ suit, bid, length }] : [];
            });
            if (strongSuits.length > 0) {
                const longest = Math.max(...strongSuits.map((entry) => entry.length));
                const best = strongSuits.filter((entry) => entry.length === longest);
                if (best.length > 1) {
                    return ambiguous("Two natural overcalls over the weak two qualify with equal suit length.");
                }
                const selected = best[0];
                if (selected !== undefined) {
                    return call(selected.bid, `Make a strong natural overcall with ${selected.length} ${selected.suit}.`);
                }
            }
            if (points >= 12) return call("X", "Make a takeout double of the weak two with 12+ HCP.");
            return chooseStrongestNaturalOvercall(hand, opening, openingSuit) ??
                call("P", "Pass without a qualifying takeout double or natural overcall.");
        }

        if (level >= 4) {
            const fiveCardSuits = BID_SUITS.filter(
                (suit) => suit !== openingSuit && suitLength(hand, suit) >= 5,
            );
            if (points >= 16 && fiveCardSuits.length >= 2) {
                return call("4NT", "Show two other five-card suits over a high-level preempt.");
            }
            const longSuit = chooseLongestSuit(
                hand,
                BID_SUITS.filter((suit) => suit !== openingSuit && suitLength(hand, suit) >= 6),
                "natural overcall over a high-level preempt",
            );
            if (longSuit.kind === "ambiguous") return ambiguous(longSuit.message);
            if (points >= 16 && longSuit.kind === "selected") {
                const bid = minimumLegalBid(longSuit.suit, opening, 5);
                if (bid !== null) return call(bid, `Show a strong six-card ${longSuit.suit} suit over the preempt.`);
            }
            const takeoutCeiling = bidOrder("4H");
            const openingOrder = bidOrder(opening);
            if (points >= 16 && takeoutCeiling !== null && openingOrder !== null &&
                openingOrder <= takeoutCeiling && hasTakeoutDoubleShape(hand, openingSuit)) {
                return call("X", "Make a takeout double through 4H with shortness in opener's suit and support for the unbid suits.");
            }
            if (points >= 16 && suitLength(hand, openingSuit) >= 1) {
                if (takeoutCeiling === null || openingOrder === null || openingOrder > takeoutCeiling) {
                    return call("X", "Make a penalty double of a 4S-or-higher preempt with 16+ HCP.");
                }
            }
            return call("P", "Pass without a penalty double or strong natural overcall.");
        }

        if (points >= 12 && (points >= 18 || hasTakeoutDoubleShape(hand, openingSuit))) {
            return call("X", "Make a takeout double with opening strength and support for the unbid suits.");
        }
        const natural = chooseStrongestNaturalOvercall(hand, opening, openingSuit);
        return natural ?? call("P", "Pass without a qualifying natural overcall.");
    };

    const directOvercallAgainstOneNotrump = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
    ): AuctionDecision => {
        const points = highCardPoints(hand);
        if (points >= 16) return call("X", "Double the 1NT opening for penalty with 16+ HCP.");

        if (points >= 12 && suitLength(hand, "hearts") >= 4 && suitLength(hand, "spades") >= 4) {
            const bothMajors = chooseLongestSuit(hand, ["hearts", "spades"], "Reverse Cappelletti majors");
            if (bothMajors.kind === "ambiguous") {
                if (suitLength(hand, "hearts") >= 5 && suitLength(hand, "spades") >= 5) {
                    return call("2C", "Show both majors, at least five cards in each, in Reverse Cappelletti.");
                }
            }
            if (bothMajors.kind === "selected" &&
                suitLength(hand, bothMajors.suit) >= 5 &&
                suitLength(hand, bothMajors.suit === "hearts" ? "spades" : "hearts") >= 4) {
                return call("2C", "Show both majors in Reverse Cappelletti.");
            }
        }

        const sixCardSuits = BID_SUITS.filter((suit) => suitLength(hand, suit) >= 6);
        const oneSuit = chooseLongestSuit(hand, sixCardSuits, "Reverse Cappelletti one-suit overcall");
        if (oneSuit.kind === "ambiguous") return ambiguous(oneSuit.message);
        if (points >= 10 && oneSuit.kind === "selected") {
            return call("2D", `Show a six-card or longer one-suit hand in Reverse Cappelletti; suit is not yet specified.`);
        }

        const majorMinorCombos = (["hearts", "spades"] as const).flatMap((major) =>
            BID_SUITS.slice(0, 2)
                .filter((minor) => suitLength(hand, major) >= 5 && suitLength(hand, minor) >= 4)
                .map((minor) => ({ major, minor, length: suitLength(hand, major) })),
        );
        if (points >= 12 && points <= 15 && majorMinorCombos.length > 0) {
            const longest = Math.max(...majorMinorCombos.map((entry) => entry.length));
            const best = majorMinorCombos.filter((entry) => entry.length === longest);
            if (best.length > 1) return ambiguous("Both major-minor Reverse Cappelletti calls qualify equally.");
            const selected = best[0];
            if (selected !== undefined) {
                return call(bidCall(2, selected.major), `Show five or more ${selected.major} and four or more ${selected.minor}.`);
            }
        }

        if (points >= 15 && suitLength(hand, "clubs") >= 5 && suitLength(hand, "diamonds") >= 5) {
            return call("2NT", "Show both minors, at least five cards in each, in Reverse Cappelletti.");
        }

        if (points >= 6 && points <= 11) {
            const preempt = BID_SUITS.filter((suit) => suitLength(hand, suit) === 7);
            const choice = chooseLongestSuit(hand, preempt, "three-level preempt over 1NT");
            if (choice.kind === "ambiguous") return ambiguous(choice.message);
            if (choice.kind === "selected") return call(bidCall(3, choice.suit), "Make a seven-card preempt over 1NT.");
        }

        return call("P", "Pass the 1NT opening without a Reverse Cappelletti or preemptive hand.");
    };

    const directOvercall = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opposingBid: ContractBid,
    ): AuctionDecision => {
        if (opposingBid === "1NT") return directOvercallAgainstOneNotrump(hand);
        if (suitForCall(opposingBid) === null) {
            return call("P", "Pass the opposing notrump or artificial call without an implemented defense.");
        }
        return directOvercallAgainstOneSuit(hand, opposingBid);
    };

    const responseToTakeoutDouble = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        currentHighBid: ContractBid = opening,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        if (openingSuit === null) return unsupported("A suit opening is required to respond to a takeout double.");
        const points = highCardPoints(hand);
        const penaltyCards = suitLength(hand, openingSuit);
        if (points >= 6 && penaltyCards >= 5 && topHonorCount(hand, openingSuit) >= 2) {
            return call("P", "Convert the takeout double to penalties with a strong five-card holding in opener's suit.");
        }

        const unbidMajors = (["hearts", "spades"] as const).filter(
            (suit) => suit !== openingSuit && suitLength(hand, suit) >= 4,
        );
        const major = chooseLongestSuit(hand, unbidMajors, "response to takeout double");
        if (major.kind === "ambiguous") return ambiguous(major.message);

        if (points >= 13 && isBalanced(hand) && hasStopper(hand, openingSuit)) {
            const notrump = minimumNotrumpBid(currentHighBid, 3);
            if (notrump === "3NT") {
                return call("3NT", "Choose 3NT with 13-15 HCP and a stopper in opener's suit.");
            }
        }
        if (points >= 11 && points <= 12 && isBalanced(hand) && hasStopper(hand, openingSuit)) {
            const notrump = minimumNotrumpBid(currentHighBid, 2);
            if (notrump === "2NT") {
                return call("2NT", "Invite game with 11-12 HCP, a balanced hand, and a stopper.");
            }
        }
        if (major.kind === "selected") {
            const level = points >= 8 && points <= 12 ? 2 : 1;
            const bid = minimumLegalBid(major.suit, currentHighBid, level);
            if (bid !== null && (!isGameContract(bid) || points >= 13)) {
                return call(bid, `Show four or more ${major.suit} after partner's takeout double.`);
            }
        }

        const otherSuits = BID_SUITS.filter(
            (suit) => suit !== openingSuit && suitLength(hand, suit) >= (points >= 8 ? 4 : 3),
        );
        const other = chooseLongestSuit(hand, otherSuits, "response to takeout double");
        if (other.kind === "ambiguous") return ambiguous(other.message);
        if (other.kind === "selected" && points >= 8) {
            const bid = minimumLegalBid(other.suit, currentHighBid, 1);
            if (bid !== null && (!isGameContract(bid) || points >= 13)) {
                return call(bid, `Show ${suitLength(hand, other.suit)} ${other.suit} after the takeout double.`);
            }
        }

        if (points <= 7 && other.kind === "selected") {
            const bid = minimumLegalBid(other.suit, currentHighBid, 1);
            if (bid !== null && Number(bid[0]) <= 3 && !isGameContract(bid)) {
                return call(bid, `Make a minimum response with three or more ${other.suit}.`);
            }
        }

        if (points <= 7) return call("P", "Pass with 0-7 HCP and no suitable response.");
        if (isBalanced(hand) && hasStopper(hand, openingSuit)) {
            const nt = minimumNotrumpBid(currentHighBid);
            if (nt !== null && Number(nt[0]) <= 2) return call(nt, "Show a balanced hand with a stopper after the takeout double.");
        }
        return unsupported("No legal natural, notrump, or penalty response to the takeout double applies.");
    };

    const rebidAfterTakeoutDouble = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        partnerResponse: ContractBid,
        currentHighBid: ContractBid,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        const responseSuit = suitForCall(partnerResponse);
        const points = highCardPoints(hand);
        if (openingSuit === null) return unsupported("A natural opposing opening is required after a takeout double.");

        if (responseSuit !== null && suitLength(hand, responseSuit) >= 4 && points >= 15) {
            const level = points >= 18 ? 3 : 2;
            const raise = minimumLegalBid(responseSuit, currentHighBid, level);
            const gameLevel = responseSuit === "clubs" || responseSuit === "diamonds" ? 5 : 4;
            if (raise !== null &&
                Number(raise[0]) <= gameLevel &&
                (!isGameContract(raise) || points >= 18)) {
                return call(raise, "Raise partner's takeout-double response with four-card support and extra values.");
            }
        }
        if (responseSuit !== null && suitLength(hand, responseSuit) >= 3 && points >= 18) {
            const raise = minimumLegalBid(responseSuit, currentHighBid, 3);
            const gameLevel = responseSuit === "clubs" || responseSuit === "diamonds" ? 5 : 4;
            if (raise !== null && Number(raise[0]) <= gameLevel) {
                return call(raise, "Invite or force game with a fit and 18+ HCP after the takeout double.");
            }
        }
        if (isBalanced(hand) && points >= 19 && hasStopper(hand, openingSuit)) {
            const notrump = minimumNotrumpBid(currentHighBid, 2);
            if (notrump !== null) return call(notrump, "Show 19+ HCP and a stopper after partner's takeout-double response.");
        }
        if (points >= 18) {
            const suit = chooseLongestSuit(
                hand,
                BID_SUITS.filter((candidate) =>
                    candidate !== openingSuit && suitLength(hand, candidate) >= 5,
                ),
                "takeout doubler's rebid",
            );
            if (suit.kind === "ambiguous") return ambiguous(suit.message);
            if (suit.kind === "selected") {
                const bid = minimumLegalBid(suit.suit, currentHighBid, 2);
                const gameLevel = suit.suit === "clubs" || suit.suit === "diamonds" ? 5 : 4;
                if (bid !== null && Number(bid[0]) <= gameLevel) {
                    return call(bid, `Show a strong five-card ${suit.suit} suit after the takeout double.`);
                }
            }
        }
        return call("P", "Pass after partner's takeout-double response without extra strength.");
    };

    const rebidAfterTakeoutDoubleAndPartnerPass = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        currentHighBid: ContractBid,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        const points = highCardPoints(hand);
        if (points >= 18 && openingSuit !== null) {
            if (isBalanced(hand) && hasStopper(hand, openingSuit)) {
                const notrump = minimumNotrumpBid(currentHighBid, 2);
                if (notrump !== null && Number(notrump[0]) <= 3) {
                    return call(notrump, "Show a strong balanced hand after partner passes the takeout double.");
                }
            }

            const suit = chooseLongestSuit(
                hand,
                BID_SUITS.filter((candidate) =>
                    candidate !== openingSuit && suitLength(hand, candidate) >= 5,
                ),
                "takeout doubler's rebid after partner passes",
            );
            if (suit.kind === "ambiguous") return ambiguous(suit.message);
            if (suit.kind === "selected") {
                const bid = minimumLegalBid(suit.suit, currentHighBid, 2);
                if (bid !== null && !isGameContract(bid)) {
                    return call(bid, `Show a strong five-card ${suit.suit} suit after partner passes the takeout double.`);
                }
            }
        }
        return call("P", "Pass as the takeout doubler after partner passes; no safe natural rebid applies.");
    };

    const respondToNaturalOvercall = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        overcall: ContractBid,
        opponentCalledSuits: readonly Suit[] = [],
        currentHighBid: ContractBid = overcall,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        const overcallSuit = suitForCall(overcall);
        const points = highCardPoints(hand);

        if (overcall === "2NT") {
            if (points >= 10 && openingSuit !== null && hasStopper(hand, openingSuit)) {
                const game = minimumNotrumpBid(currentHighBid, 3);
                if (game !== null) {
                    return call(game, "Raise partner's strong 2NT overcall to game with 10+ HCP and an opening-suit stopper.");
                }
            }
            return call("P", "Pass partner's 2NT overcall without game-going values.");
        }
        if (overcallSuit === null) return unsupported("A natural suit overcall is required.");
        const support = suitLength(hand, overcallSuit);

        if (overcall === "1NT") {
            if (points <= 7) return call("P", "Pass the 1NT overcall with 0-7 HCP.");
            const cue = openingSuit === null ? null : minimumLegalBid(openingSuit, currentHighBid, 2);
            if (points >= 11 && cue !== null) return call(cue, "Cue-bid the opening suit with an invitational or stronger hand.");
            if (isBalanced(hand) && points >= 8 && hasStopper(hand, openingSuit ?? "clubs")) {
                const notrump = minimumNotrumpBid(currentHighBid, points >= 13 ? 3 : 2);
                if (notrump !== null) {
                    return call(notrump, "Invite or bid game with a balanced hand and a stopper.", "inferred");
                }
            }
            return call("P", "Pass without a constructive response to the 1NT overcall.");
        }

        if (points <= 5 && support >= 4) {
            const jump = minimumLegalBid(overcallSuit, currentHighBid, Number(overcall[0]) + 2);
            if (jump !== null) return call(jump, "Make a weak jump raise with four-card support.");
        }
        if (points >= 6 && points <= 10 && support >= 3) {
            const raise = minimumLegalBid(overcallSuit, currentHighBid, Number(overcall[0]) + 1);
            if (raise !== null) return call(raise, "Raise the overcall with 6-10 HCP and three-card support.");
        }

        if (openingSuit !== null && points >= 11 && support >= 3) {
            const cue = minimumLegalBid(openingSuit, currentHighBid, 2);
            if (cue !== null) return call(cue, "Cue-bid the opponent's suit with support and 11+ HCP.");
        }

        const excludedSuits = [openingSuit, overcallSuit, ...opponentCalledSuits].filter(
            (suit): suit is Suit => suit !== null,
        );
        const suitCandidates = BID_SUITS.filter(
            (suit) => suitLength(hand, suit) >= (points >= 13 ? 5 : 4),
        );
        const newSuit = chooseLongestSuit(
            hand,
            suitCandidates,
            "new-suit response to an overcall",
            { ...QUALITY_AWARE_SUIT_ORDER, excludedSuits },
        );
        if (newSuit.kind === "ambiguous") return ambiguous(newSuit.message);
        if (newSuit.kind === "selected") {
            const bid = minimumLegalBid(newSuit.suit, currentHighBid, 1);
            if (bid !== null) {
                const level = Number(bid[0]);
                if (level === 1 && points >= 8) {
                    return call(
                        bid,
                        `Show four or more ${newSuit.suit}; a one-level new suit is forcing one round.${suitTieBreakExplanation(newSuit)}`,
                        newSuit.basis ?? "handbook",
                    );
                }
                if (level === 2 && points >= 5 && points <= 12) {
                    return call(
                        bid,
                        `Show five or more ${newSuit.suit} non-forcing over the overcall.${suitTieBreakExplanation(newSuit)}`,
                        newSuit.basis ?? "handbook",
                    );
                }
                if (level >= 3 && points >= 13) {
                    return call(
                        bid,
                        `Show five or more ${newSuit.suit} with game-forcing values.${suitTieBreakExplanation(newSuit)}`,
                        newSuit.basis ?? "handbook",
                    );
                }
            }
        }

        if (openingSuit !== null && hasStopper(hand, openingSuit)) {
            if (isBalanced(hand)) {
                const nt = minimumNotrumpBid(currentHighBid);
                if (nt === "1NT" && points >= 8 && points <= 12) {
                    return call(nt, "Show a balanced 8-12 HCP hand with a stopper.");
                }
                if (nt === "2NT" && points >= 11 && points <= 14) {
                    return call(nt, "Invite game with 11-14 HCP and a stopper.");
                }
                if (points >= 15) {
                    const game = minimumNotrumpBid(currentHighBid, 3);
                    if (game !== null) return call(game, "Bid game with a stopper and 15+ HCP.");
                }
            }
            if (isNotrumpShape(hand)) {
                const nt = minimumNotrumpBid(currentHighBid);
                if (nt === "2NT" && points >= 10 && points <= 12) {
                    return call(
                        nt,
                        "Make a natural 2NT response with a semi-balanced 10-12 HCP hand and a stopper.",
                        "inferred",
                        "judgment",
                    );
                }
            }
        }

        return call("P", "Pass without a constructive fit, forcing new suit, or notrump response.");
    };

    const respondToPartnerOvercallAfterOpponentRaise = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        partnerOvercall: ContractBid,
        currentHighBid: ContractBid,
    ): AuctionDecision => {
        if (!isNaturalSuitOvercall(opening, partnerOvercall)) {
            return unsupported("A natural partner overcall is required after the opponents raise their opening.");
        }
        const openingSuit = suitForCall(opening);
        const overcallSuit = suitForCall(partnerOvercall);
        if (openingSuit === null || overcallSuit === null) {
            return unsupported("A natural opening and overcall suit are required.");
        }
        const points = highCardPoints(hand);
        const support = suitLength(hand, overcallSuit);

        if (points >= 11 && support >= 3) {
            const cue = minimumLegalBid(openingSuit, currentHighBid, 2);
            if (cue !== null &&
                (!isGameContract(cue) || points >= 16)) {
                return call(cue, "Cue-bid the opponents' raised opening with 11+ HCP and support for partner's overcall.");
            }
        }
        if (points >= 8 && points <= 10 && support >= 3) {
            const raise = minimumLegalBid(
                overcallSuit,
                currentHighBid,
                Number(partnerOvercall[0]) + 1,
            );
            if (raise !== null && !isGameContract(raise)) {
                return call(raise, "Make a constructive competitive raise with 8-10 HCP and three-card support for partner's overcall.");
            }
        }
        if (points <= 7 && support >= 4) {
            const raise = minimumLegalBid(
                overcallSuit,
                currentHighBid,
                Number(partnerOvercall[0]) + 1,
            );
            if (raise !== null && !isGameContract(raise)) {
                return call(raise, "Make a weak competitive raise with four-card support for partner's overcall.");
            }
        }
        if (points >= 13 && isBalanced(hand) && hasStopper(hand, openingSuit)) {
            const game = minimumNotrumpBid(currentHighBid, 3);
            if (game !== null && isGameContract(game)) {
                return call(game, "Choose notrump game with a balanced hand, game-going values, and a stopper in the opponents' opening suit.");
            }
        }
        return call("P", "Pass without a constructive fit, cue-bid, or notrump game after the opponents raise.");
    };

    const rebidOwnOvercallAfterOpponentRaise = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        ownOvercall: ContractBid,
        currentHighBid: ContractBid,
    ): AuctionDecision => {
        if (!isNaturalSuitOvercall(opening, ownOvercall)) {
            return unsupported("A natural overcall is required for a competitive rebid.");
        }
        const overcallSuit = suitForCall(ownOvercall);
        const openingSuit = suitForCall(opening);
        if (overcallSuit === null || openingSuit === null) {
            return unsupported("A natural opening and overcall suit are required.");
        }
        const points = highCardPoints(hand);
        const length = suitLength(hand, overcallSuit);
        if ((length >= 6 && points >= 9) || (length >= 5 && points >= 12)) {
            const rebid = minimumLegalBid(
                overcallSuit,
                currentHighBid,
                Number(ownOvercall[0]) + 1,
            );
            if (rebid !== null &&
                (!isGameContract(rebid) || points >= 16)) {
                return call(rebid, `Compete in the original ${overcallSuit} overcall with a long suit and constructive values.`);
            }
        }
        if (points >= 15 && isBalanced(hand) && hasStopper(hand, openingSuit)) {
            const notrump = minimumNotrumpBid(currentHighBid, 2);
            if (notrump !== null) {
                return call(notrump, "Show a balanced hand with a stopper and extra values after the opponents' raise.", "inferred");
            }
        }
        return call("P", "Pass after the opponents raise partner's opening without a safe competitive rebid.");
    };

    const continueAfterPartnerRaisesOvercall = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        ownOvercall: ContractBid,
        partnerRaise: ContractBid,
        context: AuctionContext,
    ): AuctionDecision => {
        if (!isNaturalSuitOvercall(opening, ownOvercall)) {
            return unsupported("A natural overcall is required to evaluate partner's competitive raise.");
        }
        const overcallSuit = suitForCall(ownOvercall);
        if (overcallSuit === null || suitForCall(partnerRaise) !== overcallSuit) {
            return unsupported("Partner's competitive call does not raise the natural overcall.");
        }
        if (isGameContract(partnerRaise)) return call("P", "Pass partner's reached game contract.");
        if (highCardPoints(hand) >= 16) {
            const game = gameCallForSuit(overcallSuit);
            if (isLegalCall(context.player, game, context.auction)) {
                return call(game, "Accept partner's competitive raise with 16+ HCP.");
            }
        }
        return call("P", "Pass partner's competitive raise without game-going values.");
    };

    const respondToWeakTwoOpening = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        overcall: ContractBid,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        const opponentSuit = suitForCall(overcall);
        if (openingSuit === null) {
            return unsupported("A natural weak-two opening and suit overcall are required.");
        }

        const points = highCardPoints(hand);
        const fit = suitLength(hand, openingSuit);
        if (overcall === "2NT") {
            return points >= 10 && hasStopper(hand, openingSuit)
                ? call("3NT", "Raise partner's weak two to game opposite a strong 2NT overcall.", "inferred")
                : call("P", "Pass the opponents' 2NT overcall without game-going values.");
        }
        if (opponentSuit === null) {
            return unsupported("A natural suit overcall is required after partner's weak two.");
        }
        if (isBalanced(hand) && points >= 10 && points <= 12 && hasStopper(hand, opponentSuit)) {
            const notrump = minimumNotrumpBid(overcall, 2);
            if (notrump === "2NT") {
                return call(notrump, "Invite game with 10-12 HCP and a stopper after partner's weak two.");
            }
        }
        if (points >= 13 && isBalanced(hand) && hasStopper(hand, opponentSuit)) {
            const notrump = minimumNotrumpBid(overcall, 3);
            if (notrump !== null) return call(notrump, "Bid notrump game with 13+ HCP and a stopper.");
        }
        if (fit >= 3 && points >= 16) {
            const cue = minimumLegalBid(opponentSuit, overcall, 3);
            if (cue !== null) return call(cue, "Cue-bid the overcall with a strong fit and game or slam interest.");
        }
        if (fit >= 3 && points >= 8 && points <= 15) {
            const raise = minimumLegalBid(openingSuit, overcall, 3);
            if (raise !== null) {
                return call(raise, `Raise partner's weak two with ${fit}-card support and ${points} HCP.`);
            }
        }
        const newSuit = chooseLongestSuit(
            hand,
            BID_SUITS.filter((suit) =>
                suit !== openingSuit && suit !== opponentSuit && suitLength(hand, suit) >= 5,
            ),
            "response to a weak two after interference",
        );
        if (newSuit.kind === "ambiguous") return ambiguous(newSuit.message);
        if (points >= 11 && newSuit.kind === "selected") {
            const bid = minimumLegalBid(newSuit.suit, overcall, 3);
            if (bid !== null) return call(bid, `Show a five-card ${newSuit.suit} suit with 11+ HCP after the weak-two opening.`);
        }
        return call("P", "Pass without a stopper, fit, or forcing new suit after partner's weak two.");
    };

    const respondToMichaels = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        michaelsCall: ContractBid,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        const cueSuit = suitForCall(michaelsCall);
        if (openingSuit === null || cueSuit === null) return unsupported("Michaels requires a natural opening-suit cue-bid.");
        const shown = michaelsPossibleSuits(openingSuit);
        const points = highCardPoints(hand);
        const available = shown.filter((suit) => suitLength(hand, suit) >= 3);
        const best = chooseLongestSuit(hand, available, "Michaels response");
        if (best.kind === "ambiguous") return ambiguous(best.message);
        if (best.kind === "selected" && points <= 9) {
            const bid = minimumLegalBid(best.suit, michaelsCall, 2);
            if (bid !== null) return call(bid, `Choose the better of partner's two Michaels suits, ${best.suit}.`);
        }
        if (points >= 10 && best.kind === "selected" && suitLength(hand, best.suit) >= 4) {
            const nt = minimumNotrumpBid(michaelsCall, 2);
            if (nt !== null && hasStopper(hand, openingSuit)) return call(nt, "Invite game with a stopper and support for a Michaels suit.", "inferred");
        }
        if (points >= 13) {
            const bid = minimumLegalBid(cueSuit, michaelsCall, 3);
            if (bid !== null) return call(bid, "Cue-bid again with game-forcing values after Michaels.");
        }
        return call("P", "Pass without a fit or invitational hand opposite Michaels.");
    };

    const respondToUnusualNotrump = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        unusualCall: ContractBid,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        if (openingSuit === null) return unsupported("Unusual 2NT requires a natural suit opening.");
        const shown = unusualNotrumpSuits(openingSuit);
        const points = highCardPoints(hand);
        const best = chooseLongestSuit(
            hand,
            shown.filter((suit) => suitLength(hand, suit) >= 3),
            "Unusual 2NT response",
        );
        if (best.kind === "ambiguous") return ambiguous(best.message);
        if (best.kind === "selected" && points <= 8) {
            const bid = minimumLegalBid(best.suit, unusualCall, 3);
            if (bid !== null) return call(bid, `Choose the better of partner's two Unusual 2NT suits, ${best.suit}.`);
        }
        if (points >= 9) {
            const cue = minimumLegalBid(openingSuit, unusualCall, 3);
            if (cue !== null) return call(cue, "Cue-bid the opponent's suit with game-forcing values.");
        }
        if (points >= 9 && isBalanced(hand) && hasStopper(hand, openingSuit)) {
            return call("3NT", "Choose 3NT with game-going values and a stopper.", "inferred");
        }
        return call("P", "Pass without a fit or game-going hand opposite Unusual 2NT.");
    };

    const respondToUnusualVsUnusual = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        overcall: ContractBid,
        enemySuits: readonly Suit[],
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        if (openingSuit === null || enemySuits.length !== 2) {
            return unsupported("Unusual vs Unusual requires an opening suit and two known enemy suits.");
        }

        const points = highCardPoints(hand);
        const orderedEnemySuits = [...enemySuits].sort(
            (left, right) => BID_SUITS.indexOf(left) - BID_SUITS.indexOf(right),
        );
        const lowerEnemySuit = orderedEnemySuits[0];
        const higherEnemySuit = orderedEnemySuits[1];
        if (points >= 10 && suitLength(hand, openingSuit) >= 3 && lowerEnemySuit !== undefined) {
            const cue = minimumLegalBid(lowerEnemySuit, overcall, 2);
            if (cue !== null) return call(cue, "Cue-bid the lower enemy suit to invite or better with support for partner.");
        }
        if (points >= 10 && higherEnemySuit !== undefined) {
            const cue = minimumLegalBid(higherEnemySuit, overcall, 2);
            if (cue !== null) return call(cue, "Cue-bid the higher enemy suit to show an invitational or stronger fourth-suit hand.");
        }
        if (points >= 13 && isBalanced(hand) &&
            enemySuits.some((suit) => hasStopper(hand, suit))) {
            return call("3NT", "Choose 3NT with game values and a stopper in an enemy suit.", "inferred");
        }

        if (points >= 6 && points <= 9 && suitLength(hand, openingSuit) >= 3) {
            const raise = minimumLegalBid(openingSuit, overcall, 2);
            if (raise !== null) return call(raise, "Make a non-forcing competitive raise with 6-9 HCP and three-card support.");
        }

        const sideSuits = BID_SUITS.filter(
            (suit) => suit !== openingSuit && !enemySuits.includes(suit) && suitLength(hand, suit) >= 5,
        );
        const sideSuit = chooseLongestSuit(hand, sideSuits, "Unusual vs Unusual competitive suit");
        if (sideSuit.kind === "ambiguous") return ambiguous(sideSuit.message);
        if (sideSuit.kind === "selected") {
            const bid = minimumLegalBid(sideSuit.suit, overcall, 2);
            if (bid !== null) return call(bid, `Compete with five or more ${sideSuit.suit} and no forcing values.`);
        }
        return call("P", "Pass without a fit, a competitive five-card suit, or invitational values.");
    };

    const respondToReverseCappelletti = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        overcall: ContractBid,
    ): AuctionDecision => {
        const points = highCardPoints(hand);
        if (overcall === "2C") {
            const majors = chooseLongestSuit(
                hand,
                (["hearts", "spades"] as const).filter((suit) => suitLength(hand, suit) >= 5),
                "response to Reverse Cappelletti 2C",
            );
            if (majors.kind === "ambiguous") return ambiguous(majors.message);
            if (points <= 9 && majors.kind === "selected") {
                return call(bidCall(2, majors.suit), `Choose ${majors.suit} with a five-card suit opposite both majors.`);
            }
            if (points <= 9) return call("2D", "Ask partner to choose a major when neither major is preferred.");
            if (points >= 10 && majors.kind === "selected" && suitLength(hand, majors.suit) >= 4) {
                return call("2NT", "Invite game with a major fit opposite the two-suited overcall.");
            }
            if (points >= 10 && majors.kind === "selected") {
                return call(bidCall(3, majors.suit), `Show a strong ${majors.suit} suit opposite both majors.`);
            }
            return call("2D", "Ask partner to choose a major with no clear natural continuation.");
        }

        if (overcall === "2D") {
            const major = chooseLongestSuit(
                hand,
                (["hearts", "spades"] as const).filter((suit) => suitLength(hand, suit) >= 5),
                "response to Reverse Cappelletti one-suit call",
            );
            if (major.kind === "ambiguous") return ambiguous(major.message);
            if (points < 10) {
                return call("2H", "Make the forced 2H response to partner's 2D one-suit call with fewer than 10 HCP.");
            }
            if (points >= 10 && major.kind === "selected" && points <= 12) {
                const bid = minimumLegalBid(major.suit, overcall, 2);
                if (bid !== null) return call(bid, `Show a five-card ${major.suit} suit over the one-suit overcall.`);
            }
            if (points >= 13 && major.kind === "selected") {
                const bid = minimumLegalBid(major.suit, overcall, 3);
                if (bid !== null) return call(bid, `Show a strong five-card ${major.suit} suit over the one-suit overcall.`);
            }
            return call("X", "Show 10+ HCP without a direct natural response to the one-suit overcall.");
        }

        if (overcall === "2H" || overcall === "2S") {
            const major = overcall === "2H" ? "hearts" : "spades";
            const fit = suitLength(hand, major);
            if (points <= 9) {
                if (fit >= 3) return call(bidCall(3, major), `Make a preemptive raise of partner's ${major}.`);
                return call("P", "Pass the major-minor overcall with a weak hand and no fit.");
            }
            if (points >= 10 && fit >= 3) {
                const nt = minimumNotrumpBid(overcall, 2);
                if (nt !== null && hasStopper(hand, major)) {
                    return call(nt, `Invite game with a stopper and support for ${major}.`, "inferred");
                }
                const raise = minimumLegalBid(major, overcall, 3);
                if (raise !== null) return call(raise, `Show invitational or better support for ${major}.`);
            }
            if (points >= 13) {
                const otherMajor = major === "hearts" ? "spades" : "hearts";
                if (suitLength(hand, otherMajor) >= 5) {
                    const bid = minimumLegalBid(otherMajor, overcall, 3);
                    if (bid !== null) return call(bid, `Show a strong ${otherMajor} suit.`);
                }
            }
            return call("P", "Pass without support or game-going values opposite the two-suited overcall.");
        }

        if (overcall === "2NT") {
            const minor = chooseLongestSuit(
                hand,
                (["clubs", "diamonds"] as const).filter((suit) => suitLength(hand, suit) >= 4),
                "response to Reverse Cappelletti minor-suit call",
            );
            if (minor.kind === "ambiguous") return ambiguous(minor.message);
            if (minor.kind === "selected" && points <= 9) {
                const bid = minimumLegalBid(minor.suit, overcall, 3);
                if (bid !== null) return call(bid, `Choose the better minor, ${minor.suit}, opposite the two-minor call.`);
            }
            if (points >= 10) return call("3NT", "Choose game with 10+ HCP opposite the strong two-minor call.", "inferred");
            return call("P", "Pass without a minor fit.");
        }
        return unsupported("The Reverse Cappelletti response is not covered for this overcall.");
    };

    const respondToOpposingNoTrumpOvercall = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        overcall: AuctionCallValue,
    ): AuctionDecision => {
        if (!isBid(overcall)) {
            if (overcall === "X") {
                const minor = chooseLongestSuit(
                    hand,
                    (["clubs", "diamonds"] as const).filter((suit) => suitLength(hand, suit) >= 6),
                    "escape suit over a doubled 1NT",
                );
                if (minor.kind === "ambiguous") return ambiguous(minor.message);
                if (minor.kind === "selected" && highCardPoints(hand) <= 7) {
                    return call("XX", `Redouble to escape to a long ${minor.suit} suit.`);
                }
                const major = chooseMajorOpening(hand);
                if (highCardPoints(hand) >= 8 && major.kind === "selected" &&
                    suitLength(hand, major.suit) >= 4) {
                    return call("2C", "Use Stayman over the doubled 1NT opening.");
                }
                if (major.kind === "selected" && suitLength(hand, major.suit) >= 5) {
                    return call(major.suit === "hearts" ? "2D" : "2H", `Transfer to ${major.suit} over the double.`);
                }
                return call("P", "Pass the penalty double with a balanced or unsuitable hand.", "inferred");
            }
            return unsupported("A natural or Reverse Cappelletti overcall is required.");
        }

        if (overcall === "2NT") {
            if (highCardPoints(hand) <= 7) return call("P", "Pass the two-minor overcall with 0-7 HCP.");
            if (highCardPoints(hand) >= 8) return call("X", "Show a constructive hand over the two-minor overcall.", "inferred");
        }
        if (overcall !== "2C" && overcall !== "2D" && overcall !== "2H" && overcall !== "2S") {
            return unsupported("The defense to this 1NT overcall is not specified by a recognized handbook sequence.");
        }

        const points = highCardPoints(hand);
        const knownEnemySuits: readonly Suit[] = overcall === "2C"
            ? ["hearts", "spades"]
            : overcall === "2H"
                ? ["hearts"]
                : overcall === "2S"
                    ? ["spades"]
                    : [];
        const naturalSuits = BID_SUITS.filter(
            (suit) => !knownEnemySuits.includes(suit) && suitLength(hand, suit) >= 5,
        );
        const natural = chooseLongestSuit(hand, naturalSuits, "Lebensohl response suit");
        if (natural.kind === "ambiguous") return ambiguous(natural.message);

        if (points >= 10 && natural.kind === "selected") {
            const bid = minimumLegalBid(natural.suit, overcall, 3);
            if (bid !== null) return call(bid, `Make a game-forcing natural ${natural.suit} bid over the 1NT interference.`);
        }
        if (points >= 10 && isBalanced(hand)) {
            const enemySuit = suitForCall(overcall);
            if (enemySuit !== null && !hasStopper(hand, enemySuit)) {
                return call("3NT", "Bid 3NT directly with game values and no stopper in the enemy suit.", "inferred");
            }
        }
        if (points >= 8) {
            if (overcall !== "2D" || points >= 10) {
                return call("X", "Show constructive values with a double after the 1NT interference.", "inferred");
            }
            return call("2NT", "Use Lebensohl's forcing relay with a constructive hand.");
        }
        if (natural.kind === "selected") {
            const bid = minimumLegalBid(natural.suit, overcall, 2);
            if (bid !== null) return call(bid, `Compete with a weak five-card ${natural.suit} suit.`);
        }
        return call("P", "Pass with a weak hand and no suitable natural suit.");
    };

    const respondToPartnerPenaltyDoubleOfNotrump = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
    ): AuctionDecision => {
        const points = highCardPoints(hand);
        if (points <= 3) {
            const minor = chooseLongestSuit(
                hand,
                (["clubs", "diamonds"] as const).filter((suit) => suitLength(hand, suit) >= 6),
                "escape from partner's penalty double of 1NT",
            );
            if (minor.kind === "ambiguous") return ambiguous(minor.message);
            if (minor.kind === "selected") {
                return call(bidCall(2, minor.suit), `Escape to a six-card ${minor.suit} suit with 0-3 HCP.`);
            }
        }
        return call("P", "Pass partner's penalty double of 1NT with no safe escape.");
    };

    const respondAfterLebensohlRelay = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        overcall: AuctionCallValue,
    ): AuctionDecision => {
        const points = highCardPoints(hand);
        const enemySuit = suitForCall(overcall);
        if (points >= 9 && isBalanced(hand) && enemySuit !== null && hasStopper(hand, enemySuit)) {
            return call("3NT", "Show a stopper in the enemy suit after the Lebensohl relay.");
        }

        const longSuit = chooseLongestSuit(
            hand,
            BID_SUITS.filter((suit) => suitLength(hand, suit) >= 5),
            "Lebensohl continuation suit",
        );
        if (longSuit.kind === "ambiguous") return ambiguous(longSuit.message);
        if (longSuit.kind === "selected") {
            if (longSuit.suit === "clubs" && points <= 9) {
                return call("P", "Pass the forced 3C relay with a weak club hand.");
            }
            const bid = minimumLegalBid(longSuit.suit, "3C", 3);
            if (bid !== null) {
                return call(
                    bid,
                    points >= 10
                        ? `Show a game-forcing ${longSuit.suit} suit after the Lebensohl relay.`
                        : `Show a competitive ${longSuit.suit} suit after the Lebensohl relay.`,
                );
            }
        }
        return call("P", "Pass after the Lebensohl relay without a suitable suit or game-going notrump hand.");
    };

    const respondToOpponentDouble = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
    ): AuctionDecision => {
        if (Number(opening[0]) >= 6) {
            return call("P", "Pass a doubled slam; HCP alone does not justify a redouble.");
        }
        const openingSuit = suitForCall(opening);
        if (openingSuit === null) return unsupported("A suit opening is required to respond to a double.");
        if (Number(opening[0]) === 2 &&
            (openingSuit === "diamonds" || openingSuit === "hearts" || openingSuit === "spades")) {
            return respondToWeakTwo(hand, openingSuit);
        }
        const points = highCardPoints(hand);
        const fit = suitLength(hand, openingSuit);
        if (points <= 7 && fit >= 4) {
            const jump = minimumLegalBid(openingSuit, opening, 3);
            if (jump !== null) return call(jump, "Make a weak jump raise with four-card support after the double.");
        }

        const majors = (["hearts", "spades"] as const).filter(
            (suit) => suit !== openingSuit && suitLength(hand, suit) >= 4,
        );
        const major = chooseLongestSuit(hand, majors, "response after an opponent's double");
        if (major.kind === "ambiguous") return ambiguous(major.message);
        if (major.kind === "selected" && points >= 8) {
            const bid = minimumLegalBid(major.suit, opening, 1);
            if (bid !== null) return call(bid, `Show four or more ${major.suit} after the double.`);
        }

        if (Number(opening[0]) === 2 && points >= 8 && points <= 10) {
            return call("2NT", "Use the Lebensohl relay after partner's weak two is doubled.");
        }

        if (points >= 10 && major.kind !== "selected" &&
            !(["hearts", "spades"] as const).some(
                (suit) => suit !== openingSuit && suitLength(hand, suit) >= 5,
            )) {
            return call("XX", "Redouble with 10+ HCP and no five-card major.");
        }

        if (points >= 6 && points <= 9 && fit >= 3) {
            const raise = minimumLegalBid(openingSuit, opening, 2);
            if (raise !== null) return call(raise, "Raise the opening suit with 6-9 HCP and three-card support.");
        }
        if (points >= 10 && fit >= 3) {
            const nt = minimumNotrumpBid(opening, 2);
            if (nt !== null) return call(nt, "Invite or better with support and 10+ HCP.", "inferred");
        }
        if (points <= 7) return call("P", "Pass with a weak hand and no suitable raise.");

        const newSuits = BID_SUITS.filter(
            (suit) => suit !== openingSuit && suitLength(hand, suit) >= (points >= 13 ? 5 : 4),
        );
        const newSuit = chooseLongestSuit(hand, newSuits, "response after an opponent's double");
        if (newSuit.kind === "ambiguous") return ambiguous(newSuit.message);
        if (newSuit.kind === "selected") {
            const bid = minimumLegalBid(newSuit.suit, opening, 1);
            if (bid !== null) {
                const level = Number(bid[0]);
                if (level === 1 && points >= 8) return call(bid, "Show a four-card or longer new suit.");
                if (level >= 2 && points >= 8 && points <= 12) return call(bid, "Show a five-card or longer new suit non-forcing.");
                if (level >= 3 && points >= 13) return call(bid, "Show a five-card or longer game-forcing new suit.");
            }
        }
        if (points >= 10) return call("XX", "Redouble with 10+ HCP when no more descriptive response applies.", "inferred");
        return unsupported("No legal response to the opponent's double is covered.");
    };

    const negativeDoubleResponse = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        overcall: ContractBid,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        const opponentSuit = suitForCall(overcall);
        if (openingSuit === null || opponentSuit === null) {
            return unsupported("A natural opening and overcall are required for a negative double.");
        }
        const points = highCardPoints(hand);
        const negativeDoubleTerms = negativeDoubleTermsForCalls(opening, overcall);
        const availableMajors = negativeDoubleTerms?.unbidMajors.filter(
            (suit) => suitLength(hand, suit) >= 4,
        ) ?? [];
        if (negativeDoubleTerms !== null &&
            negativeDoubleTerms.unbidMajors.length === 0 &&
            points >= negativeDoubleTerms.minimumHcp) {
            return call(
                "X",
                `Make a negative double with ${points} HCP after 1H-(2S).`,
            );
        }

        const newSuits = BID_SUITS.filter((suit) => {
            if (suit === openingSuit || suit === opponentSuit) return false;
            const bid = minimumLegalBid(suit, overcall, 1);
            if (bid === null) return false;
            const minimumLength = Number(bid[0]) === 1 ? 4 : 5;
            return suitLength(hand, suit) >= minimumLength;
        });
        const newSuit = chooseLongestSuit(hand, newSuits, "new suit after an overcall");
        if (newSuit.kind === "selected") {
            const bid = minimumLegalBid(newSuit.suit, overcall, 1);
            if (bid !== null) {
                const level = Number(bid[0]);
                if (level === 1 && points >= 8) {
                    return call(bid, "Show a four-card or longer new suit, forcing one round.");
                }
                if (level === 2 && points >= 8 && points <= 12) {
                    return call(bid, "Show a five-card or longer new suit non-forcing with 8-12 HCP.");
                }
                if (level >= 3 && points >= 13) {
                    return call(bid, "Show a five-card or longer new suit with game-forcing values.");
                }
            }
        }

        if (negativeDoubleTerms !== null &&
            points >= negativeDoubleTerms.minimumHcp &&
            availableMajors.length > 0) {
            return call(
                "X",
                `Make a negative double with ${points} HCP and four or more cards in at least one unbid major.`,
            );
        }
        if (newSuit.kind === "ambiguous") return ambiguous(newSuit.message);

        const fit = suitLength(hand, openingSuit);
        if (points <= 7 && fit >= 4) {
            const jump = minimumLegalBid(openingSuit, overcall, 3);
            if (jump !== null) return call(jump, "Make a weak jump raise with four-card support.");
        }
        if (points >= 6 && points <= 9 && fit >= 3) {
            const raise = minimumLegalBid(openingSuit, overcall, 2);
            if (raise !== null) return call(raise, "Raise opener with three-card support and 6-9 HCP.");
        }
        if (points >= 10 && fit >= 3) {
            const cue = minimumLegalBid(opponentSuit, overcall, 2);
            if (cue !== null) return call(cue, "Cue-bid the opponent's suit with support and invitational values.");
        }

        if (isBalanced(hand) && hasStopper(hand, opponentSuit)) {
            const nt = minimumNotrumpBid(overcall);
            if (nt === "1NT" && points >= 8 && points <= 10) return call(nt, "Show 8-10 HCP and a half-stopper in the opponent's suit.");
            if (nt === "2NT" && points >= 11 && points <= 12) return call(nt, "Invite game with 11-12 HCP and a stopper.");
            if (points >= 13) return call("3NT", "Bid 3NT with 13+ HCP and a stopper.");
        }
        return call("P", "Pass without a negative double, fit raise, or constructive new-suit action.");
    };

    const openerAfterNegativeDouble = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        overcall: ContractBid,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        const opponentSuit = suitForCall(overcall);
        if (openingSuit === null || opponentSuit === null) return unsupported("A natural negative-double auction is required.");
        const points = highCardPoints(hand);
        const availableMajors = (["hearts", "spades"] as const).filter(
            (suit) => suit !== openingSuit && suit !== opponentSuit && suitLength(hand, suit) >= 4,
        );
        const majorFit = chooseLongestSuit(hand, availableMajors, "opener rebid after negative double");

        if (Number(overcall[0]) === 2 &&
            points >= 13 && points <= 14 &&
            isBalanced(hand) && hasStopper(hand, opponentSuit)) {
            return call(
                "2NT",
                `Show a balanced 13-14 HCP hand with a stopper in ${opponentSuit} after partner's negative double.`,
            );
        }
        if (majorFit.kind === "ambiguous") return ambiguous(majorFit.message);
        if (majorFit.kind === "selected") {
            const level = points >= 15 ? 3 : 2;
            const bid = minimumLegalBid(majorFit.suit, overcall, level);
            if (bid !== null && (points >= 15 || Number(bid[0]) === 2)) {
                if (points >= 15) {
                    return call(
                        bid,
                        `Make a natural ${bid} rebid after partner's negative double.`,
                        "inferred",
                    );
                }
                return call(
                    bid,
                    `Make a natural ${bid} rebid with 12-14 HCP and four or more cards in ${majorFit.suit}.`,
                );
            }
        }
        if (points >= 18 && suitLength(hand, openingSuit) >= 6) {
            const game = gameCallFor(openingSuit);
            const legal = minimumLegalBid(openingSuit, overcall, Number(game[0]));
            if (legal !== null) return call(legal, "Show a strong six-card opening suit after the negative double.");
        }
        if (points >= 15 && suitLength(hand, openingSuit) >= 6) {
            const rebid = minimumLegalBid(openingSuit, overcall, 3);
            if (rebid !== null) return call(rebid, "Show a solid six-card opening suit and game interest.");
        }
        if (isBalanced(hand) && hasStopper(hand, opponentSuit) &&
            points >= 15 && Number(overcall[0]) <= 3) {
            const minimumNotrumpLevel = Number(overcall[0]) === 2
                ? 3
                : points >= 18 ? 2 : 1;
            const nt = minimumNotrumpBid(overcall, minimumNotrumpLevel);
            if (nt !== null) return call(nt, "Show a balanced hand with a stopper after partner's negative double.");
        }
        if (points >= 12 && suitLength(hand, openingSuit) >= 5) {
            const rebid = minimumLegalBid(openingSuit, overcall, 2);
            if (rebid !== null) return call(rebid, "Rebid the opening suit when no four-card major fit is available.");
        }
        return call("P", "Pass after the negative double when no descriptive rebid is available.", "inferred");
    };

    const openerAfterCompetitivePass = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        overcall: ContractBid,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        const enemySuit = suitForCall(overcall);
        const points = highCardPoints(hand);
        if (openingSuit === null || enemySuit === null) return unsupported("A natural opening and overcall are required.");

        if (points >= 18 && suitLength(hand, enemySuit) <= 2) {
            return call("X", "Reopen with a takeout double when strong and short in the opponent's suit.", "inferred");
        }
        if (isBalanced(hand) && hasStopper(hand, enemySuit)) {
            if (points >= 18) {
                const nt = minimumNotrumpBid(overcall, 2);
                if (nt !== null) return call(nt, "Show a balanced 18-19 HCP hand with a stopper.", "inferred");
            }
            if (points >= 12 && points <= 14) {
                const nt = minimumNotrumpBid(overcall);
                if (nt !== null) return call(nt, "Show a balanced 12-14 HCP hand with a stopper.", "inferred");
            }
        }
        if (points >= 15 && suitLength(hand, openingSuit) >= 6) {
            const rebid = minimumLegalBid(openingSuit, overcall, 2);
            if (rebid !== null) return call(rebid, "Rebid a six-card opening suit after partner's pass.");
        }
        return call("P", "Pass after partner's response to the overcall.");
    };

    const respondToPartnerOvercall = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        firstBid: ContractBid,
        partnerCall: AuctionCallValue,
        opponentCalledSuits: readonly Suit[] = [],
        isDirectMichaelsCall = false,
        currentHighBid: ContractBid = firstBid,
    ): AuctionDecision => {
        if (partnerCall === "X") return responseToTakeoutDouble(hand, firstBid, currentHighBid);
        if (!isBid(partnerCall)) {
            return unsupported("A natural, takeout-double, or conventional overcall is required.");
        }
        if (firstBid === "2C" && partnerCall === "2NT") {
            const minor = chooseLongestSuit(
                hand,
                (["clubs", "diamonds"] as const).filter((suit) => suitLength(hand, suit) >= 3),
                "response to a strong-2C two-minor overcall",
            );
            if (minor.kind === "ambiguous") return ambiguous(minor.message);
            if (minor.kind === "selected" && highCardPoints(hand) <= 9) {
                const bid = minimumLegalBid(minor.suit, partnerCall, 3);
                if (bid !== null) return call(bid, `Choose the better minor, ${minor.suit}, opposite the strong-2C two-minor overcall.`);
            }
            if (highCardPoints(hand) >= 10 && isBalanced(hand)) {
                return call("3NT", "Choose game with 10+ HCP opposite the strong-2C two-minor overcall.", "inferred");
            }
            return call("P", "Pass without a minor fit or game-going values.");
        }
        if (firstBid === "1NT") {
            if (partnerCall === "2C" ||
                partnerCall === "2D" ||
                partnerCall === "2H" ||
                partnerCall === "2S" ||
                partnerCall === "2NT") {
                return respondToReverseCappelletti(hand, partnerCall);
            }
            if (suitForCall(partnerCall) !== null) {
                return respondToNaturalOvercall(
                    hand,
                    firstBid,
                    partnerCall,
                    opponentCalledSuits,
                    currentHighBid,
                );
            }
            return unsupported("Only Reverse Cappelletti or a natural suit overcall is covered over 1NT.");
        }

        const openingSuit = suitForCall(firstBid);
        const overcallSuit = suitForCall(partnerCall);
        if (openingSuit === null || overcallSuit === null) {
            return respondToNaturalOvercall(
                hand,
                firstBid,
                partnerCall,
                opponentCalledSuits,
                currentHighBid,
            );
        }

        if (isDirectMichaelsCall &&
            overcallSuit === openingSuit &&
            Number(partnerCall[0]) === 2 &&
            Number(firstBid[0]) === 1) {
            return respondToMichaels(hand, firstBid, partnerCall);
        }
        if (partnerCall === "2NT" && Number(firstBid[0]) === 1) {
            return respondToUnusualNotrump(hand, firstBid, partnerCall);
        }
        return respondToNaturalOvercall(
            hand,
            firstBid,
            partnerCall,
            opponentCalledSuits,
            currentHighBid,
        );
    };

    const rebidAfterNaturalOvercallResponse = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        overcall: ContractBid,
        partnerResponse: ContractBid,
        currentHighBid: ContractBid,
        obligation: AuctionObligation,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        const overcallSuit = suitForCall(overcall);
        const responseSuit = suitForCall(partnerResponse);
        const points = highCardPoints(hand);
        if (!isNaturalSuitOvercall(opening, overcall) || overcallSuit === null) {
            return unsupported("A natural suit overcall is required for this rebid.");
        }
        if (isGameContract(partnerResponse)) {
            return call("P", "Pass partner's game contract.");
        }
        if (partnerResponse === "1NT") {
            if (isBalanced(hand) && openingSuit !== null &&
                hasStopper(hand, openingSuit) && points >= 18) {
                const game = minimumNotrumpBid(currentHighBid, 3);
                if (game !== null) {
                    return call(
                        game,
                        "Bid game opposite partner's natural 1NT response with extra values and an opening-suit stopper.",
                        "inferred",
                        "judgment",
                    );
                }
            }
            if (isBalanced(hand) && openingSuit !== null &&
                hasStopper(hand, openingSuit) && points >= 15) {
                const invitation = minimumNotrumpBid(currentHighBid, 2);
                if (invitation !== null) {
                    return call(
                        invitation,
                        "Invite game opposite partner's natural 1NT response with a balanced hand, extra values, and an opening-suit stopper.",
                        "inferred",
                        "judgment",
                    );
                }
            }
            return call(
                "P",
                "Pass partner's natural 1NT response without balanced invitational values.",
                "inferred",
                "judgment",
            );
        }
        if (partnerResponse === "2NT") {
            if (points >= 15 && isBalanced(hand) &&
                openingSuit !== null && hasStopper(hand, openingSuit)) {
                const game = minimumNotrumpBid(currentHighBid, 3);
                if (game !== null) {
                    return call(
                        game,
                        "Accept partner's natural 2NT invitation with a balanced hand, game values, and an opening-suit stopper.",
                        "inferred",
                        "judgment",
                    );
                }
            }
            if (suitLength(hand, overcallSuit) >= 6 && points >= 13) {
                const rebid = minimumLegalBid(
                    overcallSuit,
                    currentHighBid,
                    Number(overcall[0]) + 1,
                );
                if (rebid !== null) {
                    return call(
                        rebid,
                        `Rebid the original ${overcallSuit} naturally, showing six or more cards after partner's natural 2NT invitation.`,
                        "inferred",
                        "judgment",
                    );
                }
            }
            return call(
                "P",
                "Decline partner's natural 2NT invitation without a balanced game-accepting hand.",
                "inferred",
                "judgment",
            );
        }
        if (responseSuit === null) {
            return unsupported("A natural suit or 2NT response is required after the overcall.");
        }
        if (responseSuit === overcallSuit) {
            if (Number(partnerResponse[0]) === Number(overcall[0]) + 1 && points >= 16) {
                const game = gameCallForSuit(overcallSuit);
                const bid = minimumLegalBid(overcallSuit, currentHighBid, Number(game[0]));
                if (bid !== null && isGameContract(bid)) {
                    return call(
                        bid,
                        "Accept partner's simple raise with game-going values.",
                        "inferred",
                        "judgment",
                    );
                }
            }
            return call(
                "P",
                `Pass partner's raise in ${overcallSuit} without enough values to accept.`,
                "inferred",
                "judgment",
            );
        }
        if (responseSuit === openingSuit) {
            return unsupported("A cue-bid response to the opponent's suit is not handled as a natural new suit.");
        }

        if (points >= 15 && suitLength(hand, responseSuit) >= 3) {
            const raise = minimumLegalBid(
                responseSuit,
                currentHighBid,
                Number(partnerResponse[0]) + 1,
            );
            if (raise !== null) {
                return call(
                    raise,
                    `Raise partner's ${responseSuit} response with a three-card fit and extra values.`,
                    "inferred",
                    "judgment",
                );
            }
        }

        const overcallLength = suitLength(hand, overcallSuit);
        if (overcallLength >= 5 &&
            (points >= 13 || (overcallLength >= 6 && points >= 8))) {
            const rebid = minimumLegalBid(
                overcallSuit,
                currentHighBid,
                Number(partnerResponse[0]),
            );
            if (rebid !== null) {
                const explanation = obligation.mustContinue
                    ? `Rebid the original ${overcallSuit} while continuing partner's ${obligation.kind} force.`
                    : `Rebid the original ${overcallSuit} with extra values; this natural rebid is not game-forcing.`;
                return call(rebid, explanation, "inferred", "judgment");
            }
        }

        return call(
            "P",
            `Pass without extra values for a ${overcallSuit} rebid or a fit for partner's ${responseSuit}.`,
            "inferred",
            "judgment",
        );
    };

    const respondToNaturalOvercallerRebid = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        overcall: ContractBid,
        partnerResponse: ContractBid,
        partnerRebid: ContractBid,
        context: AuctionContext,
    ): AuctionDecision => {
        const openingSuit = suitForCall(opening);
        const overcallSuit = suitForCall(overcall);
        const responseSuit = suitForCall(partnerResponse);
        const rebidSuit = suitForCall(partnerRebid);
        const points = highCardPoints(hand);
        if (!isNaturalSuitOvercall(opening, overcall) || overcallSuit === null) {
            return unsupported("A natural suit overcall is required to evaluate partner's rebid.");
        }
        if (isGameContract(partnerRebid)) {
            return call("P", "Pass partner's reached game contract.");
        }

        if (rebidSuit !== null &&
            (rebidSuit === overcallSuit || rebidSuit === responseSuit) &&
            suitLength(hand, rebidSuit) >= 3 && points >= 13) {
            const game = gameCallForSuit(rebidSuit);
            if (isLegalCall(context.player, game, context.auction)) {
                return call(
                    game,
                    `Choose game with a three-card fit for partner's ${rebidSuit} rebid and game-going values.`,
                    "inferred",
                    "judgment",
                );
            }
        }

        if (rebidSuit === overcallSuit && isBalanced(hand) && points >= 13 &&
            openingSuit !== null && hasStopper(hand, openingSuit) &&
            isLegalCall(context.player, "3NT", context.auction)) {
            return call(
                "3NT",
                "Choose game in notrump with a balanced hand, game-going values, and an opening-suit stopper.",
                "inferred",
                "judgment",
            );
        }

        return call(
            "P",
            `Pass partner's ${partnerRebid} rebid without a game-going fit or notrump continuation.`,
            "inferred",
            "judgment",
        );
    };

    const respondAfterPassToPartnerOvercallRebid = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        opening: ContractBid,
        overcall: ContractBid,
        partnerRebid: ContractBid,
        currentHighBid: ContractBid,
        context: AuctionContext,
    ): AuctionDecision => {
        const overcallSuit = suitForCall(overcall);
        const partnerRebidSuit = suitForCall(partnerRebid);
        const points = highCardPoints(hand);
        if (!isNaturalSuitOvercall(opening, overcall) || overcallSuit === null) {
            return unsupported("A natural suit overcall is required to evaluate delayed support.");
        }
        if (isGameContract(partnerRebid)) {
            return call("P", "Pass partner's reached game contract.");
        }
        if (partnerRebidSuit !== overcallSuit ||
            suitLength(hand, overcallSuit) < 3 ||
            points < 6) {
            return call(
                "P",
                "Pass partner's rebid without a constructive delayed fit.",
                "inferred",
                "judgment",
            );
        }

        const raise = minimumLegalBid(
            overcallSuit,
            currentHighBid,
            Number(partnerRebid[0]) + 1,
        );
        if (raise === null || (isGameContract(raise) && points < 13) ||
            !isLegalCall(context.player, raise, context.auction)) {
            return call(
                "P",
                "Pass partner's rebid rather than raise to game without game-going values.",
                "inferred",
                "judgment",
            );
        }
        return call(
            raise,
            `Show delayed constructive support for partner's ${overcallSuit} overcall.`,
            "inferred",
            "judgment",
        );
    };

    const resolveConventionInterference = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        context: AuctionContext,
    ): RuleResolution => {
        const opening = context.opening;
        const latestBid = context.latestBid;
        if (opening === undefined || latestBid === undefined ||
            samePartnership(context.player, opening.player) ||
            latestBid.call !== "2NT" ||
            !samePartnership(opening.player, latestBid.player) ||
            context.bids.length !== 2) {
            return { kind: "not-applicable" };
        }

        const openingSuit = suitForCall(opening.call);
        if (Number(opening.call[0]) !== 2 ||
            (openingSuit !== "diamonds" && openingSuit !== "hearts" && openingSuit !== "spades")) {
            return { kind: "not-applicable" };
        }

        const openingIndex = context.auction.indexOf(opening);
        const askIndex = context.auction.indexOf(latestBid);
        const opponentInterference = context.auction
            .slice(openingIndex + 1, askIndex)
            .some((entry) => entry.call !== "P" && !samePartnership(entry.player, opening.player));
        if (opponentInterference) return { kind: "not-applicable" };

        return {
            kind: "matched",
            decision: directOvercall(hand, opening.call),
        };
    };

    const competitiveDecision = (
        hand: Readonly<Record<Suit, readonly Rank[]>>,
        context: AuctionContext,
    ): AuctionDecision => {
        const { player, auction } = context;
        const allBids = context.bids;
        const firstBid = context.opening;
        if (firstBid === undefined) return suggestOpeningCall(hand);
        const opponentCalledSuits = allBids
            .filter((entry) => !samePartnership(entry.player, player))
            .map((entry) => suitForCall(entry.call))
            .filter((suit): suit is Suit => suit !== null);
        const latestBid = context.latestBid;
        if (latestBid === undefined) return suggestOpeningCall(hand);

        const ownBids = allBids.filter((entry) => samePartnership(entry.player, player));
        const ownOpening = ownBids[0];
        const priorWeakTwoResponse = firstBid.call !== "2C" &&
            Number(firstBid.call[0]) === 2
            ? ownBids.find((entry) => entry.player === player && entry !== firstBid)
            : undefined;
        const ownTakeoutDouble = [...auction].reverse().find(
            (entry) => entry.call === "X" && samePartnership(entry.player, player),
        );
        const lastAction = context.lastAction;
        const lastOwnAction = [...auction].reverse().find(
            (entry) => samePartnership(entry.player, player) && entry.call !== "P",
        );
        const firstSideIsOurs = samePartnership(firstBid.player, player);
        const lastActionIndex = lastAction === undefined ? -1 : auction.lastIndexOf(lastAction);
        const openerAfterNegativeDoubleFromHistory = (): AuctionDecision => {
            const negativeDouble = [...auction].reverse().find(
                (entry) => entry.call === "X" &&
                    samePartnership(entry.player, player) &&
                    entry.player !== player,
            );
            if (negativeDouble === undefined) {
                return unsupported("The opener's negative double could not be found in the auction.");
            }
            const negativeDoubleIndex = auction.indexOf(negativeDouble);
            const precedingCalls = auction.slice(0, negativeDoubleIndex);
            if (negativeDoubleTermsForCall(precedingCalls, negativeDouble) === null) {
                return unsupported("The partner's double is not a direct negative double after a natural opening.");
            }
            const originalOvercall = lastContractBid(precedingCalls);
            if (originalOvercall === undefined) {
                return unsupported("The contract that prompted the negative double could not be identified.");
            }
            return openerAfterNegativeDouble(
                hand,
                firstBid.call,
                originalOvercall.call,
            );
        };
        const finalTrump = suitForCall(latestBid.call);
        const partnerNaturalOvercall = !firstSideIsOurs &&
            ownTakeoutDouble === undefined &&
            ownBids[0]?.player !== player
            ? allBids.find((entry) =>
                entry.player !== player &&
                samePartnership(entry.player, player) &&
                isNaturalSuitOvercall(firstBid.call, entry.call),
            )
            : undefined;
        const partnerOvercallIndex = partnerNaturalOvercall === undefined
            ? -1
            : auction.indexOf(partnerNaturalOvercall);
        const firstResponseToPartnerOvercall = partnerNaturalOvercall === undefined
            ? undefined
            : auction.slice(partnerOvercallIndex + 1).find(
                (entry) => entry.player === player,
            );
        const firstResponseIndex = firstResponseToPartnerOvercall === undefined
            ? -1
            : auction.indexOf(firstResponseToPartnerOvercall);
        const partnerRebidAfterPass = firstResponseToPartnerOvercall?.call === "P"
            ? auction.slice(firstResponseIndex + 1).find(
                (entry) =>
                    entry.player === partnerNaturalOvercall?.player &&
                    isBid(entry.call),
            )
            : undefined;
        const partnerMadeDirectMichaelsCall = allBids.length === 2 &&
            allBids[0] === firstBid &&
            allBids[1] === latestBid &&
            latestBid.player !== player &&
            Number(firstBid.call[0]) === 1 &&
            Number(latestBid.call[0]) === 2 &&
            suitForCall(latestBid.call) === suitForCall(firstBid.call);
        const opponentRaisedOpening = (() => {
            const openingSuit = suitForCall(firstBid.call);
            return openingSuit !== null &&
                samePartnership(latestBid.player, firstBid.player) &&
                suitForCall(latestBid.call) === openingSuit &&
                Number(latestBid.call[0]) > Number(firstBid.call[0]);
        })();
        if (isGameContract(latestBid.call) &&
            latestBid.player !== player &&
            samePartnership(latestBid.player, player) &&
            !context.obligation.mustContinue &&
            lastAction?.call !== "X" &&
            lastAction?.call !== "XX") {
            return call("P", "Pass partner's reached game contract.");
        }
        if (lastAction?.call === "XX" &&
            samePartnership(lastAction.player, player) &&
            latestBid.player === player) {
            return call("P", "Pass partner's redouble of our contract.");
        }
        if (Number(latestBid.call[0]) >= 6 &&
            !samePartnership(latestBid.player, player) &&
            lastAction?.call !== "X" && lastAction?.call !== "XX") {
            const opposingSuits = new Set(
                allBids
                    .filter((entry) => samePartnership(entry.player, latestBid.player))
                    .map((entry) => suitForCall(entry.call))
                    .filter((suit): suit is Suit => suit !== null && suit !== finalTrump),
            );
            const voidInCalledSideSuit = [...opposingSuits].some((suit) => suitLength(hand, suit) === 0);
            if (voidInCalledSideSuit && isLegalCall(player, "X", auction)) {
                return call("X", "Make a Lightner double to request an unusual opening lead.", "inferred");
            }
        }
        if (lastAction !== undefined && lastActionIndex >= 0 &&
            !samePartnership(lastAction.player, player) &&
            (lastAction.call === "X" || isBid(lastAction.call))) {
            const precedingBid = lastContractBid(auction.slice(0, lastActionIndex));
            if (precedingBid?.call === "4NT" && samePartnership(precedingBid.player, player)) {
                const trump = agreedTrumpSuit(player, auction);
                if (trump === null) {
                    return unsupported("RKCB interference cannot be answered because the agreed trump suit is unknown.");
                }
                return call(
                    keycardAnswerWithInterference(hand, trump, lastAction.call),
                    `Use ${lastAction.call === "X" || lastAction.call === "5C" || lastAction.call === "5D"
                        ? "DOPI"
                        : "DEPO"} to answer RKCB interference.`,
                );
            }
        }
        const conventionInterference = resolveConventionInterference(hand, context);
        if (conventionInterference.kind === "matched") return conventionInterference.decision;

        if (partnerNaturalOvercall !== undefined &&
            firstResponseToPartnerOvercall === undefined) {
            return respondToPartnerOvercall(
                hand,
                firstBid.call,
                partnerNaturalOvercall.call,
                opponentCalledSuits,
                false,
                latestBid.call,
            );
        }
        if (partnerNaturalOvercall !== undefined &&
            firstResponseToPartnerOvercall?.call === "P" &&
            partnerRebidAfterPass !== undefined &&
            partnerRebidAfterPass.player === latestBid.player &&
            partnerRebidAfterPass.call === latestBid.call &&
            suitForCall(partnerRebidAfterPass.call) ===
                suitForCall(partnerNaturalOvercall.call) &&
            isBid(partnerRebidAfterPass.call)) {
            return respondAfterPassToPartnerOvercallRebid(
                hand,
                firstBid.call,
                partnerNaturalOvercall.call,
                partnerRebidAfterPass.call,
                latestBid.call,
                context,
            );
        }

        if (!firstSideIsOurs) {
            const doubleIndex = auction.findIndex(
                (entry) => entry.call === "X" && samePartnership(entry.player, player),
            );
            if (doubleIndex >= 0) {
                const postDoubleBids = allBids.filter((entry) =>
                    auction.indexOf(entry) > doubleIndex &&
                    samePartnership(entry.player, player),
                );
                const ownRebid = postDoubleBids.find((entry) => entry.player === player);
                if (ownRebid !== undefined) {
                    return call("P", "Pass after already rebidding over partner's takeout double.");
                }
                const partnerResponse = postDoubleBids.find((entry) => entry.player !== player);
                if (partnerResponse !== undefined && latestBid !== undefined) {
                    return rebidAfterTakeoutDouble(
                        hand,
                        firstBid.call,
                        partnerResponse.call,
                        latestBid.call,
                    );
                }
            }
        }

        if (ownOpening === undefined) {
            if (ownTakeoutDouble !== undefined) {
                if (ownTakeoutDouble.player === player) {
                    if (firstBid.call === "1NT" || Number(firstBid.call[0]) >= 4) {
                        return call("P", "Pass after partner passes the penalty double.");
                    }
                    return rebidAfterTakeoutDoubleAndPartnerPass(
                        hand,
                        firstBid.call,
                        latestBid.call,
                    );
                }
                if (firstBid.call === "1NT") return respondToPartnerPenaltyDoubleOfNotrump(hand);
                if (Number(firstBid.call[0]) >= 4) {
                    return call("P", "Defend partner's penalty double of the high-level preempt.");
                }
                return responseToTakeoutDouble(hand, firstBid.call, latestBid.call);
            }
            return directOvercall(hand, latestBid.call);
        }

        if (!firstSideIsOurs &&
            lastAction?.call !== "X" &&
            lastAction?.call !== "XX" &&
            opponentRaisedOpening &&
            isNaturalSuitOvercall(firstBid.call, ownOpening.call)) {
            if (ownOpening.player === player && ownBids.length === 1) {
                return rebidOwnOvercallAfterOpponentRaise(
                    hand,
                    firstBid.call,
                    ownOpening.call,
                    latestBid.call,
                );
            }
            if (ownOpening.player !== player) {
                return respondToPartnerOvercallAfterOpponentRaise(
                    hand,
                    firstBid.call,
                    ownOpening.call,
                    latestBid.call,
                );
            }
        }

        if (lastAction?.call === "X" && !samePartnership(lastAction.player, player)) {
            const cueBid = lastActionIndex < 0
                ? undefined
                : lastContractBid(auction.slice(0, lastActionIndex));
            const trump = agreedTrumpSuit(player, auction);
            const cueSuit = cueBid === undefined ? null : suitForCall(cueBid.call);
            if (cueBid !== undefined && samePartnership(cueBid.player, player) &&
                cueSuit !== null && cueSuit !== trump && trump !== null) {
                const controls = controlsSuit(hand, cueSuit);
                if (controls.first) return call("XX", `Show first-round control in the doubled ${cueSuit} cue-bid.`);
                if (controls.second) {
                    return chooseCueBid(hand, player, auction, trump) ??
                        call("P", "Pass after the doubled cue-bid without a further control to show.");
                }
                return call("P", `Deny first- and second-round control in the doubled ${cueSuit} cue-bid.`);
            }
        }

        if (lastAction?.call === "X") {
            if (samePartnership(lastAction.player, player)) {
                if (firstSideIsOurs) {
                    if (priorWeakTwoResponse !== undefined) {
                        return call(
                            "P",
                            `Pass after already responding to partner's weak-two opening (${priorWeakTwoResponse.call}).`,
                        );
                    }
                    return openerAfterNegativeDoubleFromHistory();
                }
                return responseToTakeoutDouble(hand, firstBid.call, latestBid.call);
            }
            if (firstBid.call === "1NT" && firstSideIsOurs) {
                return respondToOpposingNoTrumpOvercall(hand, "X");
            }
            if (firstSideIsOurs) {
                if (priorWeakTwoResponse !== undefined) {
                    return call(
                        "P",
                        `Pass after already responding to partner's weak-two opening (${priorWeakTwoResponse.call}).`,
                    );
                }
                const doubledContract = lastContractBid(auction.slice(0, lastActionIndex));
                return doubledContract === undefined
                    ? unsupported("The doubled contract could not be identified.")
                    : respondToOpponentDouble(hand, doubledContract.call);
            }
            return unsupported("Responses when opponents double a competitive overcall are not implemented.");
        }

        if (lastAction?.call === "XX" && !samePartnership(lastAction.player, player)) {
            return call("P", "Pass after the opponents' redouble unless a later bid changes the contract.", "inferred");
        }

        if (firstBid.call === "1NT" && firstSideIsOurs) {
            const opposingBid = allBids.find((entry) => !samePartnership(entry.player, player));
            const opposingBidIndex = opposingBid === undefined ? -1 : auction.indexOf(opposingBid);
            const relay = auction.find(
                (entry, index) => index > opposingBidIndex && entry.call === "2NT" &&
                    samePartnership(entry.player, player),
            );
            if (opposingBid !== undefined && relay !== undefined) {
                const relayIndex = auction.indexOf(relay);
                const forcedThreeClubs = auction.find(
                    (entry, index) => index > relayIndex && entry.call === "3C" &&
                        samePartnership(entry.player, player),
                );
                if (forcedThreeClubs === undefined && player === firstBid.player &&
                    latestBid.call === "2NT") {
                    return call("3C", "Complete the Lebensohl relay by bidding 3C.");
                }
                if (forcedThreeClubs !== undefined && player === relay.player &&
                    latestBid.call === "3C") {
                    return respondAfterLebensohlRelay(hand, opposingBid.call);
                }
            }
        }

        if (firstBid.call === "1NT" && firstSideIsOurs && !samePartnership(latestBid.player, player)) {
            const lastCall = lastAction?.call ?? latestBid.call;
            if (isBid(lastCall)) {
                return respondToOpposingNoTrumpOvercall(hand, lastCall);
            }
        }

        if (samePartnership(latestBid.player, player)) {
            if (!firstSideIsOurs) {
                const partnerResponse = ownBids[1];
                if (ownOpening !== undefined &&
                    ownOpening.player === player &&
                    ownBids.length === 2 &&
                    isNaturalSuitOvercall(firstBid.call, ownOpening.call) &&
                    partnerResponse !== undefined &&
                    partnerResponse.player !== player &&
                    suitForCall(partnerResponse.call) === suitForCall(ownOpening.call)) {
                    return continueAfterPartnerRaisesOvercall(
                        hand,
                        firstBid.call,
                        ownOpening.call,
                        partnerResponse.call,
                        context,
                    );
                }
                if (ownOpening !== undefined &&
                    isNaturalSuitOvercall(firstBid.call, ownOpening.call)) {
                    if (ownOpening.player === player &&
                        ownBids.length === 2 &&
                        partnerResponse !== undefined &&
                        partnerResponse.player !== player &&
                        partnerResponse.player === latestBid.player &&
                        (partnerResponse.call.endsWith("NT") ||
                            (suitForCall(partnerResponse.call) !== null &&
                                suitForCall(partnerResponse.call) !== suitForCall(firstBid.call)))) {
                        return rebidAfterNaturalOvercallResponse(
                            hand,
                            firstBid.call,
                            ownOpening.call,
                            partnerResponse.call,
                            latestBid.call,
                            context.obligation,
                        );
                    }

                    const partnerRebid = ownBids[2];
                    if (ownOpening.player !== player &&
                        ownBids.length === 3 &&
                        partnerResponse !== undefined &&
                        partnerResponse.player === player &&
                        partnerRebid !== undefined &&
                        partnerRebid.player !== player &&
                        partnerRebid.player === latestBid.player &&
                        partnerRebid.call === latestBid.call &&
                        (isGameContract(partnerRebid.call) ||
                            suitForCall(partnerRebid.call) === suitForCall(ownOpening.call) ||
                            suitForCall(partnerRebid.call) === suitForCall(partnerResponse.call))) {
                        return respondToNaturalOvercallerRebid(
                            hand,
                            firstBid.call,
                            ownOpening.call,
                            partnerResponse.call,
                            partnerRebid.call,
                            context,
                        );
                    }
                }
                return respondToPartnerOvercall(
                    hand,
                    firstBid.call,
                    latestBid.call,
                    opponentCalledSuits,
                    partnerMadeDirectMichaelsCall,
                    latestBid.call,
                );
            }

            if (firstBid.call === "2D" &&
                ownOpening === firstBid &&
                latestBid.player === firstBid.player &&
                latestBid.call === "4D" &&
                lastAction?.call === "4D") {
                const partnerRaise = ownBids.find(
                    (entry) => entry.player === player && entry.call === "3D",
                );
                const openingIndex = auction.indexOf(firstBid);
                const partnerRaiseIndex = partnerRaise === undefined
                    ? -1
                    : auction.indexOf(partnerRaise);
                const inviteIndex = auction.indexOf(latestBid);
                const directWeakTwoRaise = partnerRaise !== undefined &&
                    partnerRaiseIndex > openingIndex &&
                    auction.slice(openingIndex + 1, partnerRaiseIndex)
                        .every((entry) => entry.call === "P") &&
                    !auction.slice(partnerRaiseIndex + 1, inviteIndex)
                        .some((entry) =>
                            isBid(entry.call) &&
                            !samePartnership(entry.player, firstBid.player),
                        );
                if (directWeakTwoRaise) {
                    return responderRebidAfterWeakTwo(hand, "diamonds", "3D", "4D");
                }
            }

            if (ownOpening === firstBid && ownOpening.player === player && ownBids.length >= 2) {
                const partnerAction = lastOwnAction?.call;
                if (partnerAction !== undefined && isBid(partnerAction)) {
                    return openerRebid(hand, firstBid.call, partnerAction);
                }
            }

            if (ownOpening.player !== player) {
                if (latestBid.player === player && priorWeakTwoResponse !== undefined) {
                    return call(
                        "P",
                        `Pass after already responding to partner's weak-two opening (${priorWeakTwoResponse.call}).`,
                    );
                }
                if (ownOpening !== firstBid &&
                    isNaturalSuitOvercall(firstBid.call, ownOpening.call)) {
                    return respondToPartnerOvercall(
                        hand,
                        firstBid.call,
                        latestBid.call,
                        opponentCalledSuits,
                        partnerMadeDirectMichaelsCall,
                        latestBid.call,
                    );
                }
                return call(
                    "P",
                    "Pass after partner's opening continuation; it is not a natural overcall to raise.",
                );
            }
            return continueUncontestedAuction(hand, player, ownBids, ownBids);
        }

        if (firstSideIsOurs) {
            const opponentBid = [...allBids].reverse().find(
                (entry) => !samePartnership(entry.player, player),
            );
            if (opponentBid === undefined) return call("P", "Pass after partner's action.");

            if (ownOpening.player === player) {
                if (lastOwnAction?.call === "X") {
                    return openerAfterNegativeDoubleFromHistory();
                }
                if (ownBids.length >= 2) {
                    const partnerResponse = ownBids.find(
                        (entry) => entry.player === partnerOf(player),
                    );
                    const openingSuit = suitForCall(firstBid.call);
                    if (firstBid.call === "2D" &&
                        openingSuit === "diamonds" &&
                        partnerResponse?.call === "3D") {
                        return call(
                            "P",
                            "Pass because an opposing contract interrupts the defined weak-two invitation sequence.",
                            "inferred",
                        );
                    }
                    return call("P", "Pass after partner's response when competition prevents a natural rebid.");
                }
                return openerAfterCompetitivePass(hand, firstBid.call, opponentBid.call);
            }

            const openingLevel = Number(firstBid.call[0]);
            const openingSuit = suitForCall(firstBid.call);
            const opposingSuit = suitForCall(opponentBid.call);
            if (openingLevel === 2 && firstBid.call !== "2C" && openingSuit !== null) {
                if (priorWeakTwoResponse !== undefined) {
                    return call(
                        "P",
                        `Pass after already responding to partner's weak-two opening (${priorWeakTwoResponse.call}).`,
                    );
                }
                return respondToWeakTwoOpening(hand, firstBid.call, opponentBid.call);
            }
            if (openingLevel === 1 && openingSuit !== null) {
                if (opposingSuit === openingSuit && Number(opponentBid.call[0]) > openingLevel) {
                    const directMichaels = allBids.length === 2 &&
                        allBids[0] === firstBid &&
                        allBids[1] === opponentBid &&
                        openingLevel === 1 &&
                        Number(opponentBid.call[0]) === 2;
                    if (directMichaels) {
                        return respondToUnusualVsUnusual(
                            hand,
                            firstBid.call,
                            opponentBid.call,
                            michaelsPossibleSuits(openingSuit),
                        );
                    }
                }
                if (opponentBid.call === "2NT" &&
                    allBids.length === 2 &&
                    allBids[0] === firstBid &&
                    allBids[1] === opponentBid &&
                    openingLevel === 1) {
                    return respondToUnusualVsUnusual(
                        hand,
                        firstBid.call,
                        opponentBid.call,
                        unusualNotrumpSuits(openingSuit),
                    );
                }
            }
            if (openingLevel === 2 && openingSuit !== null && opponentBid.call === "2NT") {
                return unsupported("Unusual vs Unusual is not defined after a weak-two opening.");
            }
            return negativeDoubleResponse(hand, firstBid.call, opponentBid.call);
        }

        if (!context.obligation.mustContinue) {
            return call("P", "Pass after the opponents' competitive action without a safe natural continuation.");
        }
        return unsupported("A forcing competitive continuation after the opponents' bid is not implemented.");
    };

    if (context !== undefined) {
        const opening = context.opening;
        if (opening === undefined) {
            return unsupported("A competitive continuation requires an opening bid.");
        }
        const inquiry = context.state.partnerships[partnershipFor(context.player)].inquiry;
        if (context.obligation.kind === "answer" &&
            inquiry?.responder === context.player) {
            if (inquiry.kind === "new-minor-forcing") {
                return answerNewMinorForcing(hand, context.bids, inquiry.source);
            }
            if (inquiry.kind === "fourth-suit-forcing") {
                return answerFourthSuitForcing(hand, context.bids, inquiry.source);
            }
        }
        if (context.isCompetitive || !samePartnership(context.player, opening.player)) {
            const naturalResponse = naturalFirstOpeningResponse(hand, context);
            if (naturalResponse !== null) return naturalResponse;
            return competitiveDecision(hand, context);
        }
        return continueUncontestedAuction(hand, context.player, context.auction, context.bids);
    }

    const forcingConvention = responderForcingConvention(hand, openingCall, responseCall, openerCall);
    if (forcingConvention !== null) return forcingConvention;
    if (openingCall === "1NT") return responderRebidAfterOneNotrump(hand, responseCall, openerCall);
    if (openingCall === "2NT") return responderRebidAfterTwoNotrump(hand, responseCall, openerCall);
    if (openingCall === "2C") return responderRebidAfterStrongTwoClubs(hand, openerCall);

    const openingSuit = suitForCall(openingCall);
    const openingLevel = Number(openingCall[0]);
    if (openingSuit === null || Number.isNaN(openingLevel)) {
        return unsupported(`No responder rebid is implemented after ${openingCall}.`);
    }
    if (openingLevel === 2 &&
        (openingSuit === "diamonds" || openingSuit === "hearts" || openingSuit === "spades")) {
        return responderRebidAfterWeakTwo(hand, openingSuit, responseCall, openerCall);
    }
    if (openingLevel === 1) {
        return responderRebidAfterOneSuit(hand, openingCall, responseCall, openerCall);
    }
    return call("P", "Pass after the opening sequence.", "inferred");
};

const suggestNextCallInState = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    player: Direction,
    state: AuctionState,
): AuctionDecision => {
    const resolution = createAuctionContext(player, state);
    if (resolution.kind === "invalid") return unsupported(resolution.message);
    const context = resolution.context;
    const ownHcp = highCardPoints(hand);
    const ownHcpRange = state.hcpRanges[player];
    if (ownHcpRange !== null &&
        ((ownHcpRange.lowerBound !== null && ownHcp < ownHcpRange.lowerBound) ||
            (ownHcpRange.upperBound !== null && ownHcp > ownHcpRange.upperBound))) {
        const rangeDescription = ownHcpRange.lowerBound === null
            ? `at most ${ownHcpRange.upperBound}`
            : ownHcpRange.upperBound === null
                ? `at least ${ownHcpRange.lowerBound}`
                : `${ownHcpRange.lowerBound}-${ownHcpRange.upperBound}`;
        return unsupported(
            `The public auction implies ${player} has ${rangeDescription} HCP, but this hand has ${ownHcp}.`,
        );
    }
    const ownFacts = extractAuctionHandFacts(hand);
    for (const constraint of state.publicConstraints[player]) {
        if (!evaluateAuctionHandConstraint(ownFacts, constraint)) {
            return unsupported(
                `The public auction's stated hand meanings for ${player} conflict with this hand.`,
            );
        }
    }
    const ownShapeRange = state.shapeRanges[player];
    if (ownShapeRange.balanced !== null && isBalanced(hand) !== ownShapeRange.balanced) {
        return unsupported(
            `The public auction implies ${player}'s hand is ${ownShapeRange.balanced ? "balanced" : "unbalanced"}, but this hand does not match.`,
        );
    }
    for (const suit of SUITS) {
        const length = suitLength(hand, suit);
        const range = ownShapeRange.suitLengths[suit];
        if (length < range.lowerBound || length > range.upperBound) {
            return unsupported(
                `The public auction implies ${player} has ${range.lowerBound}-${range.upperBound} ${suit}, but this hand has ${length}.`,
            );
        }
    }
    if (context.opening?.player === player) {
        const negativeDouble = [...context.auction].reverse().find(
            (entry) => entry.call === "X" && entry.player === partnerOf(player),
        );
        if (negativeDouble !== undefined) {
            const negativeDoubleIndex = context.auction.indexOf(negativeDouble);
            const precedingCalls = context.auction.slice(0, negativeDoubleIndex);
            const terms = negativeDoubleTermsForCall(precedingCalls, negativeDouble);
            const originalOvercall = lastContractBid(precedingCalls);
            const interveningAction = context.auction.slice(negativeDoubleIndex + 1).find(
                (entry) => entry.call !== "P" && !samePartnership(entry.player, player),
            );
            if (terms !== null && originalOvercall !== undefined && interveningAction !== undefined) {
                return unsupported(
                    `The opponents' ${interveningAction.call} interrupted partner's negative double over ${originalOvercall.call}; the handbook does not define an opener continuation here.`,
                );
            }
        }
    }
    const auction = context.auction;
    const opening = context.opening;
    const matched = (decision: AuctionDecision): RuleResolution => ({ kind: "matched", decision });
    const notApplicable = (): RuleResolution => ({ kind: "not-applicable" });
    const ruleLayers: readonly (() => RuleResolution)[] = [
        () => opening === undefined
            ? matched(suggestOpeningCall(hand))
            : notApplicable(),
        () => opening !== undefined &&
            (context.isCompetitive || !samePartnership(player, opening.player))
            ? matched(responderRebid(hand, opening.call, "P", "P", context))
            : notApplicable(),
        () => opening?.call === "1NT" &&
            !context.isCompetitive &&
            player === opening.player &&
            context.bids[1]?.call === "4C"
            ? matched(responderRebid(hand, opening.call, "P", "P", context))
            : notApplicable(),
        () => opening !== undefined &&
            !context.isCompetitive &&
            player === partnerOf(opening.player) &&
            context.bids.length === 1
            ? matched(responseToOpening(hand, opening.call))
            : notApplicable(),
        () => opening !== undefined &&
            !context.isCompetitive &&
            player === opening.player &&
            context.bids.length === 2 &&
            context.bids[1]?.player === partnerOf(opening.player)
            ? matched(openerRebid(hand, opening.call, context.bids[1]?.call ?? "P"))
            : notApplicable(),
        () => opening !== undefined &&
            !context.isCompetitive &&
            player === partnerOf(opening.player) &&
            context.bids.length === 3 &&
            context.bids[1]?.player === partnerOf(opening.player) &&
            context.bids[2]?.player === opening.player
            ? matched(responderRebid(
                hand,
                opening.call,
                context.bids[1]?.call ?? "P",
                context.bids[2]?.call ?? "P",
            ))
            : notApplicable(),
        () => opening !== undefined
            ? matched(responderRebid(hand, opening.call, "P", "P", context))
            : notApplicable(),
    ];

    const judgment = (value: AuctionCallValue, explanation: string): AuctionDecision =>
        call(value, explanation, "inferred", "judgment");
    const selectNaturalSuit = (candidates: readonly Suit[]): Suit | undefined => {
        const eligible = candidates.filter((suit) => suitLength(hand, suit) > 0);
        if (eligible.length === 0) return undefined;
        const longest = Math.max(...eligible.map((suit) => suitLength(hand, suit)));
        const tied = eligible.filter((suit) => suitLength(hand, suit) === longest);
        const quality = [...tied].sort(
            (left, right) => suitHighCardPoints(hand, right) - suitHighCardPoints(hand, left),
        );
        const best = quality[0];
        const runnerUp = quality[1];
        if (best !== undefined && runnerUp !== undefined &&
            suitHighCardPoints(hand, best) - suitHighCardPoints(hand, runnerUp) >= 4) {
            return best;
        }
        return [...tied].sort((left, right) =>
            BID_SUITS.indexOf(left) - BID_SUITS.indexOf(right),
        )[longest >= 5 ? tied.length - 1 : 0];
    };
    const legalContracts = (): ContractBid[] => {
        const candidates: AuctionCallValue[] = [];
        for (let level = 1; level <= 7; level += 1) {
            for (const suit of BID_SUITS) candidates.push(bidCall(level, suit));
            candidates.push(ntCall(level));
        }
        return candidates
            .filter((candidate): candidate is ContractBid =>
                isBid(candidate) && isLegalCall(player, candidate, auction),
            )
            .sort((left, right) => (bidOrder(left) ?? 0) - (bidOrder(right) ?? 0));
    };
    const hcpThreshold = hcpThresholdDecision(combinedHcpRange(hand, player, state.hcpRanges));
    const thresholdStrain = (): Suit | "no-trump" => {
        const agreedSuit = agreedTrumpSuit(player, auction);
        const partner = partnerOf(player);
        const partnerShape = state.shapeRanges[partner];
        const partnerSuitCalls = context.bids
            .filter((entry) =>
                samePartnership(entry.player, player) &&
                entry.player !== player &&
                deriveInquiryKind(state, entry) === null)
            .map((entry) => suitForCall(entry.call))
            .filter((suit): suit is Suit => suit !== null);
        const fitSuits = [...new Set(
            agreedSuit === null
                ? partnerSuitCalls
                : [...partnerSuitCalls, agreedSuit],
        )].filter((suit) =>
            suitLength(hand, suit) + partnerShape.suitLengths[suit].lowerBound >= 8,
        );
        const fitSuit = selectNaturalSuit(fitSuits);
        if (fitSuit !== undefined) {
            const knownFitLength = suitLength(hand, fitSuit) +
                partnerShape.suitLengths[fitSuit].lowerBound;
            const bothHandsKnownBalanced = isBalanced(hand) && partnerShape.balanced === true;
            if (!(bothHandsKnownBalanced && knownFitLength === 8)) return fitSuit;
        }
        return "no-trump";
    };
    const thresholdCall = (value: AuctionCallValue, explanation: string): AuctionDecision | null =>
        isBid(value) && isLegalCall(player, value, auction)
            ? call(value, explanation, "inferred", "judgment")
            : null;
    const thresholdTargetCall = (threshold: HcpThresholdDecision): AuctionDecision | null => {
        const strain = thresholdStrain();
        const options = legalContracts();
        const legal = (value: AuctionCallValue): value is ContractBid =>
            isBid(value) && options.includes(value);
        const gameCall = strain === "no-trump" ? "3NT" : gameCallForSuit(strain);
        const slamCall = strain === "no-trump" ? "6NT" : bidCall(6, strain);
        const grandSlamCall = strain === "no-trump" ? "7NT" : bidCall(7, strain);
        const latest = context.latestBid;
        const agreedTrump = agreedTrumpSuit(player, auction);

        if (threshold.target === "game") {
            if (threshold.mode === "invite") {
                if (strain === "no-trump" && legal("2NT")) {
                    return thresholdCall("2NT", "Invite game because the partnership's HCP upper bound reaches 24.");
                }
                if (strain !== "no-trump") {
                    const invitation = bidCall(3, strain);
                    if (legal(invitation)) {
                        return thresholdCall(invitation, `Invite game in ${strain} because the partnership's HCP upper bound reaches 24.`);
                    }
                }
            }
            if (legal(gameCall)) {
                return thresholdCall(gameCall, `Force to game because the partnership's HCP lower bound reaches 24.`);
            }
            const legalGame = options.find((candidate) => isGameContract(candidate));
            return legalGame === undefined
                ? null
                : thresholdCall(legalGame, "Continue toward game because the partnership's HCP lower bound reaches 24.");
        }

        if (threshold.target === "slam") {
            const answeringQuantitativeSlamInvite = latest?.call === "4NT" &&
                samePartnership(latest.player, player) && latest.player !== player &&
                agreedTrump === null;
            if (answeringQuantitativeSlamInvite && threshold.mode === "force") {
                return legal(slamCall)
                    ? thresholdCall(slamCall, "Commit to slam because the partnership's HCP lower bound reaches 30.")
                    : null;
            }

            if (agreedTrump !== null) {
                const controlCue = chooseCueBid(hand, player, auction, agreedTrump, 0);
                if (controlCue?.kind === "call" && isBid(controlCue.call)) {
                    const controlSuit = suitForCall(controlCue.call);
                    return thresholdCall(
                        controlCue.call,
                        `Show control in ${controlSuit ?? "a side suit"} before asking for key cards in the agreed ${agreedTrump} fit.`,
                    );
                }

                const cueBidders = new Set(
                    auction
                        .filter((entry) => {
                            if (!isBid(entry.call) || !samePartnership(entry.player, player)) return false;
                            const suit = suitForCall(entry.call);
                            return suit !== null && suit !== agreedTrump && Number(entry.call[0]) >= 3;
                        })
                        .map((entry) => entry.player),
                );
                const bothPartnersShowedControl =
                    cueBidders.has(player) && cueBidders.has(partnerOf(player));
                if (threshold.mode === "invite" && !bothPartnersShowedControl) return null;
            }

            if (legal("4NT")) {
                const bound = threshold.mode === "force" ? "lower" : "upper";
                const action = agreedTrump === null
                    ? threshold.mode === "force" ? "Continue the quantitative slam force" : "Invite slam quantitatively"
                    : "Ask for key cards after the control-bid progression";
                return thresholdCall(
                    "4NT",
                    `${action} because the partnership's HCP ${bound} bound reaches 30.`,
                );
            }
            return threshold.mode === "force" && legal(slamCall)
                ? thresholdCall(slamCall, "Commit to slam because the partnership's HCP lower bound reaches 30.")
                : null;
        }

        const answeringGrandSlamInvite = latest?.call === "5NT" &&
            samePartnership(latest.player, player) && latest.player !== player;
        if (answeringGrandSlamInvite && threshold.mode === "force") {
            return legal(grandSlamCall)
                ? thresholdCall(grandSlamCall, "Commit to grand slam because the partnership's HCP lower bound reaches 35.")
                : null;
        }
        if (legal("5NT")) {
            return thresholdCall(
                "5NT",
                `${threshold.mode === "force" ? "Continue the grand-slam force" : "Invite grand slam"} because the partnership's HCP ${threshold.mode === "force" ? "lower" : "upper"} bound reaches 35.`,
            );
        }
        return threshold.mode === "force" && legal(grandSlamCall)
            ? thresholdCall(grandSlamCall, "Commit to grand slam because the partnership's HCP lower bound reaches 35.")
            : null;
    };
    const applyHcpThreshold = (candidate: AuctionDecision): AuctionDecision | null => {
        if (hcpThreshold === null || context.obligation.kind === "answer") return null;

        const candidateCall = candidate.kind === "call" ? candidate.call : undefined;
        if (candidateCall !== undefined && isBid(candidateCall)) {
            const candidateBid: ContractAuctionCall = { player, call: candidateCall };
            const candidateForce = deriveForceFromCall(state, candidateBid);
            if (deriveInquiryKind(state, candidateBid) !== null ||
                candidateForce !== null) {
                return null;
            }
        }
        if (candidateCall === "X" || candidateCall === "XX") return null;

        if (hcpThreshold.target === "game" && hcpThreshold.mode === "force" &&
            candidateCall !== undefined && candidateCall !== "P" &&
            isBid(candidateCall) && !isGameContract(candidateCall)) {
            return null;
        }

        if (candidateCall !== undefined && candidateCall !== "P" &&
            isBid(candidateCall) && !isGameContract(candidateCall)) {
            const invitationStrain = thresholdStrain();
            const isGameInvitation = hcpThreshold.target === "game" &&
                hcpThreshold.mode === "invite" &&
                (invitationStrain === "no-trump"
                    ? candidateCall === "2NT"
                    : candidateCall === bidCall(3, invitationStrain));
            const gameFit = hcpThreshold.target === "game" &&
                invitationStrain !== "no-trump";
            if (!isGameInvitation && !gameFit) {
                return null;
            }
        }

        const partnershipRange = combinedHcpRange(hand, player, state.hcpRanges);
        if (hcpThreshold.mode === "invite" && partnershipRange !== null) {
            const latest = context.latestBid;
            const partnerMadeLatestBid = latest !== undefined &&
                samePartnership(latest.player, player) && latest.player !== player;
            const answeringInvitation =
                hcpThreshold.target === "game" && partnerMadeLatestBid && latest?.call === "2NT" ||
                hcpThreshold.target === "slam" && partnerMadeLatestBid && latest?.call === "4NT" &&
                    agreedTrumpSuit(player, auction) === null ||
                hcpThreshold.target === "grand-slam" && partnerMadeLatestBid && latest?.call === "5NT";
            if (answeringInvitation && (partnershipRange.lowerBound ?? -1) < hcpThreshold.threshold) {
                return null;
            }
        }

        const currentBid = candidateCall !== undefined && isBid(candidateCall)
            ? candidateCall
            : context.latestBid?.call;
        const targetReached = currentBid !== undefined && isBid(currentBid) &&
            (hcpThreshold.target === "game" && isGameContract(currentBid) ||
                hcpThreshold.target === "slam" && Number(currentBid[0]) >= 6 ||
                hcpThreshold.target === "grand-slam" && Number(currentBid[0]) >= 7);
        if (targetReached) return null;

        if (hcpThreshold.target === "game") {
            if (hcpThreshold.mode === "invite" && candidateCall !== "P" && candidate.kind === "call") {
                const strain = thresholdStrain();
                if (strain === "no-trump" && candidateCall === "2NT") return null;
                if (strain !== "no-trump" && candidateCall === bidCall(3, strain)) return null;
            }
        }

        if (hcpThreshold.target === "slam" && hcpThreshold.mode === "invite" &&
            candidateCall !== undefined && candidateCall !== "P" && candidate.kind === "call" &&
            !isGameContract(candidateCall)) return null;

        if (candidateCall !== undefined && candidateCall !== "P" &&
            hcpThreshold.mode === "force" && candidate.kind === "call") {
            const candidateAtTarget = isBid(candidateCall) &&
                (hcpThreshold.target === "game" && isGameContract(candidateCall) ||
                    hcpThreshold.target === "slam" && Number(candidateCall[0]) >= 6 ||
                    hcpThreshold.target === "grand-slam" && Number(candidateCall[0]) >= 7);
            if (candidateAtTarget) return null;
        }

        return thresholdTargetCall(hcpThreshold);
    };

    const validateCandidateConstraints = (candidate: AuctionDecision): AuctionDecision => {
        if (candidate.kind !== "call") return candidate;

        const callIssue = (callValue: AuctionCallValue): string | null => {
            const nextCall: PublicAuctionCall = { player, call: callValue };
            const meaning = auctionCallMeaning(context, nextCall);
            const constraints = meaning.constraint === null
                ? state.publicConstraints[player]
                : [...state.publicConstraints[player], meaning.constraint];
            const combinedConstraint = allConstraints(constraints);
            const mergedHcpRange = meaning.hcpRange === null
                ? ownHcpRange
                : mergeHcpRange(ownHcpRange, meaning.hcpRange);
            if (meaning.hcpRange !== null && mergedHcpRange === null) {
                return "its HCP meaning conflicts with earlier public calls";
            }
            const mergedShapeRange = meaning.shapeDeclaration === null
                ? ownShapeRange
                : mergeShapeRange(ownShapeRange, meaning.shapeDeclaration);
            if (mergedShapeRange === null) {
                return "its suit-length or shape meaning conflicts with earlier calls";
            }
            if (!constraintHasPossibleHcp(
                mergedHcpRange,
                combinedConstraint,
                mergedShapeRange,
            )) {
                return "its meaning conflicts with the hand constraints established by earlier calls";
            }
            if (meaning.constraint !== null &&
                !evaluateAuctionHandConstraint(ownFacts, meaning.constraint)) {
                return `its public meaning does not include this hand's ${ownHcp} HCP and shape`;
            }
            return null;
        };

        const issue = callIssue(candidate.call);

        if (issue === null) return candidate;
        if (!context.obligation.mustContinue && isLegalCall(player, "P", auction)) {
            if (callIssue("P") === null) {
                return call("P", `Pass instead of ${candidate.call}; ${issue}.`, "inferred", "judgment");
            }
        }
        return unsupported(`Cannot recommend ${candidate.call}: ${issue}.`);
    };

    const configuredChoice = auctionChoiceDecision(hand, context);
    if (configuredChoice !== undefined) {
        if (configuredChoice.kind !== "call") return configuredChoice;
        if (!isLegalCall(player, configuredChoice.call, auction) ||
            (configuredChoice.call === "P" && context.obligation.mustContinue)) {
            return unsupported(
                `Auction choice rule returned ${configuredChoice.call}, which is not legal for the current obligation.`,
            );
        }
        return validateCandidateConstraints(configuredChoice);
    }

    const fallbackDecision = (cause: string): AuctionDecision => {
        const points = highCardPoints(hand);
        const options = legalContracts();
        const bestContract = options[0];
        const suitBid = (suit: Suit): ContractBid | undefined =>
            options.find((candidate) => suitForCall(candidate) === suit);
        const notrumpBid = options.find((candidate) => candidate.endsWith("NT"));

        if (opening === undefined) {
            if (points >= 22) return judgment("2C", `Open the strong hand naturally; ${cause}`);
            if (isBalanced(hand) && points >= 15 && points <= 17) {
                return judgment("1NT", `Open the balanced 15-17 range; ${cause}`);
            }
            if (isBalanced(hand) && points >= 20 && points <= 21) {
                return judgment("2NT", `Open the balanced 20-21 range; ${cause}`);
            }
            if (isBalanced(hand) && points >= 25 && points <= 27) {
                return judgment("3NT", `Open the balanced 25-27 range; ${cause}`);
            }
            if (points >= 6 && points <= 11) {
                const sevenCardSuit = selectNaturalSuit(
                    BID_SUITS.filter((suit) => suitLength(hand, suit) >= 7),
                );
                if (sevenCardSuit !== undefined) {
                    return judgment(
                        bidCall(3, sevenCardSuit),
                        `Open a natural seven-card preempt; ${cause}`,
                    );
                }
                const weakTwoSuit = selectNaturalSuit(
                    (["diamonds", "hearts", "spades"] as const).filter(
                        (suit) => suitLength(hand, suit) >= 6,
                    ),
                );
                if (weakTwoSuit !== undefined) {
                    return judgment(
                        bidCall(2, weakTwoSuit),
                        `Open a natural weak two; ${cause}`,
                    );
                }
            }
            if (points < 12) return judgment("P", `Pass without an opening range; ${cause}`);
            const major = selectNaturalSuit(
                (["hearts", "spades"] as const).filter((suit) => suitLength(hand, suit) >= 5),
            );
            if (major !== undefined) return judgment(bidCall(1, major), `Open the five-card major; ${cause}`);
            const clubs = suitLength(hand, "clubs");
            const diamonds = suitLength(hand, "diamonds");
            const minor: Suit = clubs > diamonds || (clubs === 3 && diamonds === 3)
                ? "clubs"
                : "diamonds";
            return judgment(bidCall(1, minor), `Open the longer minor naturally; ${cause}`);
        }

        const source = context.obligation.source;
        if (context.obligation.kind === "answer" && source !== undefined) {
            const sourceIndex = auction.indexOf(source);
            const teamBids = context.bids.filter(
                (entry) => auction.indexOf(entry) < sourceIndex &&
                    samePartnership(entry.player, player),
            );
            const openingBid = teamBids[0];
            const ask = source.call;

            if (openingBid?.call === "1NT") {
                if (ask === "2S") {
                    if (suitLength(hand, "clubs") >= 4) {
                        return judgment("3C", `Answer minor-suit Stayman with four clubs; ${cause}`);
                    }
                    if (suitLength(hand, "diamonds") >= 4) {
                        return judgment("3D", `Answer minor-suit Stayman with four diamonds; ${cause}`);
                    }
                    return judgment("2NT", `Deny a four-card minor after minor-suit Stayman; ${cause}`);
                }
                if (ask === "4C") {
                    const aces = SUITS.filter((suit) => hand[suit].includes("A"));
                    if (aces.length === 0 || aces.length === 3) {
                        return judgment("4D", `Answer Roman Gerber with the ace count; ${cause}`);
                    }
                    if (aces.length === 1 || aces.length === 4) {
                        return judgment("4H", `Answer Roman Gerber with the ace count; ${cause}`);
                    }
                    const aceIndexes = aces.map((suit) => BID_SUITS.indexOf(suit)).sort((a, b) => a - b);
                    return judgment(
                        aceIndexes[1] !== undefined && aceIndexes[0] !== undefined &&
                            aceIndexes[1] - aceIndexes[0] === 1 ? "4S" : "4NT",
                        `Answer Roman Gerber with the ace locations; ${cause}`,
                    );
                }
                const reply = replyToOneNotrump(hand, ask);
                if (reply.kind === "call" && isLegalCall(player, reply.call, auction)) {
                    return judgment(reply.call, `Complete partner's notrump convention; ${cause}`);
                }
            }

            if (openingBid?.call === "2NT" &&
                (ask === "3C" || ask === "3D" || ask === "3H")) {
                const reply = replyToTwoNotrump(hand, ask);
                if (reply.kind === "call" && isLegalCall(player, reply.call, auction)) {
                    return judgment(reply.call, `Complete partner's notrump convention; ${cause}`);
                }
            }

            const weakTwo = teamBids.find(
                (entry) => Number(entry.call[0]) === 2 &&
                    (suitForCall(entry.call) === "diamonds" ||
                        suitForCall(entry.call) === "hearts" ||
                        suitForCall(entry.call) === "spades"),
            );
            if (ask === "2NT" &&
                weakTwo !== undefined &&
                weakTwo === openingBid &&
                openingBid === context.bids[0] &&
                samePartnership(weakTwo.player, source.player) &&
                weakTwo.player !== source.player) {
                const suit = suitForCall(weakTwo.call);
                if (suit !== null) {
                    const honors = topHonorCount(hand, suit);
                    const response = honors >= 3 ? "3NT" :
                        points >= 9 ? (honors >= 2 ? "3S" : "3H") :
                            honors >= 2 ? "3D" : "3C";
                    return judgment(response, `Give the natural Ogust strength-and-quality response; ${cause}`);
                }
            }

            if (ask === "4NT") {
                const agreedSuit = BID_SUITS.find((suit) => {
                    const callers = new Set(
                        teamBids.filter((entry) => suitForCall(entry.call) === suit)
                            .map((entry) => entry.player),
                    );
                    return callers.size >= 2;
                });
                const texasSuit = teamBids[teamBids.length - 1]?.call === "4H"
                    ? "hearts"
                    : teamBids[teamBids.length - 1]?.call === "4S"
                        ? "spades" : null;
                const trump = agreedSuit ?? texasSuit;
                if (trump !== null) {
                    const keyCards = SUITS.reduce(
                        (count, suit) => count + (hand[suit].includes("A") ? 1 : 0),
                        hand[trump].includes("K") ? 1 : 0,
                    );
                    const response = keyCards === 0 || keyCards === 3 ? "5C" :
                        keyCards === 1 || keyCards === 4 ? "5D" :
                            hand[trump].includes("Q") ? "5S" : "5H";
                    return judgment(response, `Answer the key-card inquiry in ${trump}; ${cause}`);
                }
            }
        }

        if (context.obligation.mustContinue) {
            const partnerSuits = context.bids
                .filter((entry) => samePartnership(entry.player, player) && entry.player !== player)
                .map((entry) => suitForCall(entry.call))
                .filter((suit): suit is Suit => suit !== null)
                .filter((suit) => suitLength(hand, suit) >=
                    (suit === "hearts" || suit === "spades" ? 3 : 4));
            const fit = selectNaturalSuit(partnerSuits);
            const fitBid = fit === undefined ? undefined : suitBid(fit);
            if (fitBid !== undefined) {
                return judgment(
                    fitBid,
                    `Show support for partner's ${fit} while honoring the ${context.obligation.kind} obligation; ${cause}`,
                );
            }

            const opponentsSuits = new Set(
                context.bids.filter((entry) => !samePartnership(entry.player, player))
                    .map((entry) => suitForCall(entry.call))
                    .filter((suit): suit is Suit => suit !== null),
            );
            const naturalSuits = BID_SUITS.filter(
                (suit) => suitLength(hand, suit) >= 4 && !opponentsSuits.has(suit),
            );
            const naturalSuit = selectNaturalSuit(naturalSuits);
            const naturalSuitBid = naturalSuit === undefined ? undefined : suitBid(naturalSuit);
            if (naturalSuit !== undefined && naturalSuitBid !== undefined) {
                return judgment(
                    naturalSuitBid,
                    `Describe the best available natural suit while honoring the ${context.obligation.kind} obligation; ${cause}`,
                );
            }

            const opponentsLastSuit = [...opponentsSuits].pop();
            if (isBalanced(hand) &&
                (opponentsLastSuit === undefined || hasStopper(hand, opponentsLastSuit)) &&
                notrumpBid !== undefined) {
                return judgment(
                    notrumpBid,
                    `Describe the balanced hand naturally while honoring the ${context.obligation.kind} obligation; ${cause}`,
                );
            }
            if (bestContract !== undefined) {
                return judgment(bestContract, `Continue the forcing auction with the cheapest legal call; ${cause}`);
            }
            return judgment("P", `No higher legal contract remains; ${cause}`);
        }

        const latestBid = context.latestBid;
        if (latestBid === undefined) return judgment("P", `Pass after the completed auction context; ${cause}`);
        if (samePartnership(latestBid.player, player)) {
            if (isGameContract(latestBid.call)) {
                return judgment("P", `Pass the reached game contract; ${cause}`);
            }
            const partnerBid = [...context.bids].reverse().find(
                (entry) => samePartnership(entry.player, player) && entry.player !== player,
            );
            const partnerSuit = partnerBid === undefined ? null : suitForCall(partnerBid.call);
            if (partnerSuit !== null &&
                suitLength(hand, partnerSuit) >= (partnerSuit === "hearts" || partnerSuit === "spades" ? 3 : 4) &&
                points >= 13) {
                const game = gameCallForSuit(partnerSuit);
                if (isLegalCall(player, game, auction)) {
                    return judgment(game, `Choose game with a fit and game-going values; ${cause}`);
                }
                const partnerSuitBid = suitBid(partnerSuit);
                if (partnerSuitBid !== undefined) {
                    return judgment(
                        partnerSuitBid,
                        `Show a natural fit with partner; ${cause}`,
                    );
                }
            }
            if (partnerBid?.call === "2NT" && isBalanced(hand) && points >= 16 &&
                isLegalCall(player, "3NT", auction)) {
                return judgment("3NT", `Accept partner's notrump invitation with extra values; ${cause}`);
            }
            return judgment("P", `Pass when no forcing obligation or useful continuation remains; ${cause}`);
        }

        const opponentSuit = suitForCall(latestBid.call);
        if (latestBid.call === "3NT" && points >= 18) {
            const penaltySuit = selectNaturalSuit(
                BID_SUITS.filter((suit) => suitLength(hand, suit) >= 5 && topHonorCount(hand, suit) >= 2),
            );
            if (penaltySuit !== undefined && isLegalCall(player, "X", auction)) {
                return judgment("X", `Make a penalty double of 3NT with a strong long suit; ${cause}`);
            }
        }
        const minimumPoints = latestBid.call.endsWith("NT") ? 12 :
            Number(latestBid.call[0]) <= 1 ? 9 :
                Number(latestBid.call[0]) === 2 ? 12 : 15;
        const overcallSuits = BID_SUITS.filter(
            (suit) => suit !== opponentSuit && suitLength(hand, suit) >= 5,
        );
        const overcallSuit = points >= minimumPoints ? selectNaturalSuit(overcallSuits) : undefined;
        const overcallBid = overcallSuit === undefined ? undefined : suitBid(overcallSuit);
        if (overcallSuit !== undefined && overcallBid !== undefined) {
            return judgment(
                overcallBid,
                `Make a natural ${overcallSuit} continuation with a long suit and constructive values; ${cause}`,
            );
        }
        return judgment("P", `Pass without a safe natural continuation; ${cause}`);
    };

    let unresolved: AuctionDecision | undefined;
    for (const resolveLayer of ruleLayers) {
        const result = resolveLayer();
        if (result.kind === "matched") {
            const candidate = result.decision;
            if (candidate.kind === "call" &&
                isLegalCall(player, candidate.call, auction) &&
                (candidate.call !== "P" || !context.obligation.mustContinue)) {
                return validateCandidateConstraints(applyHcpThreshold(candidate) ?? candidate);
            }
            unresolved ??= candidate;
        }
    }
    const cause = unresolved?.kind === "call"
        ? `The usual continuation was not legal or did not satisfy the auction obligation (${unresolved.call}).`
        : unresolved?.message ?? "No exact handbook continuation applies.";
    const fallback = fallbackDecision(cause);
    return validateCandidateConstraints(applyHcpThreshold(fallback) ?? fallback);
};

const isAuctionState = (
    value: readonly PublicAuctionCall[] | AuctionState,
): value is AuctionState => "nextPlayer" in value && "partnerships" in value;

const replayAuction = (
    player: Direction,
    auction: readonly PublicAuctionCall[],
): AuctionStateResolution => {
    let state = createAuctionState(auction[0]?.player ?? player);
    for (const entry of auction) {
        const transition = advanceAuctionState(state, entry);
        if (transition.kind === "invalid") return transition;
        state = transition.state;
    }
    return { kind: "valid", state };
};

export const suggestNextCall = (
    hand: Readonly<Record<Suit, readonly Rank[]>>,
    player: Direction,
    auctionOrState: readonly PublicAuctionCall[] | AuctionState,
): AuctionDecision => {
    const stateResolution = isAuctionState(auctionOrState)
        ? { kind: "valid" as const, state: auctionOrState }
        : replayAuction(player, auctionOrState);
    if (stateResolution.kind === "invalid") return unsupported(stateResolution.message);
    return suggestNextCallInState(hand, player, stateResolution.state);
};

export const getAuctionContract = (calls: readonly AuctionStep[]): Contract | null => {
    const finalBid = [...calls].reverse().find(
        (step): step is AuctionStep & { readonly call: ContractBid } => isBid(step.call),
    );
    if (finalBid === undefined) return null;

    const strainCode = finalBid.call.slice(1);
    const suit = suitForCall(finalBid.call);
    let strain: Strain;
    if (strainCode === "NT") {
        strain = "no-trump";
    } else if (suit !== null) {
        strain = suit;
    } else {
        return null;
    }
    const finalBidIndex = calls.indexOf(finalBid);
    const doubling = calls.slice(finalBidIndex + 1).reduce<Doubling>(
        (current, step) => step.call === "XX"
            ? "redoubled"
            : step.call === "X"
                ? "doubled"
                : current,
        "undoubled",
    );
    const declarer = calls.find(
        (step) => isBid(step.call) &&
            samePartnership(step.player, finalBid.player) &&
            step.call.slice(1) === strainCode,
    )?.player ?? finalBid.player;

    return {
        level: Number(finalBid.call[0]),
        strain,
        declarer,
        doubling,
    };
};

export const generateAuction = (hands: Hands, dealer: Direction): AuctionResult => {
    const assessment = assessDeal(hands);
    if (!assessment.isValid) {
        throw new Error("Auction generation requires a complete deal with 52 unique cards.");
    }

    const calls: AuctionStep[] = [];
    let state = createAuctionState(dealer);

    for (let index = 0; index < 160; index += 1) {
        const player = state.nextPlayer;
        const decision = suggestNextCall(hands[player], player, state);
        if (decision.kind !== "call") {
            return {
                status: decision.kind,
                dealer,
                calls,
                contract: null,
                message: decision.message,
            };
        }

        const transition = advanceAuctionState(state, {
            player,
            call: decision.call,
        });
        if (transition.kind === "invalid") {
            return {
                status: "unsupported",
                dealer,
                calls,
                contract: null,
                message: `The generated ${decision.call} is not legal: ${transition.message}`,
            };
        }

        calls.push({
            player,
            call: decision.call,
            explanation: decision.explanation,
            basis: decision.basis,
            ...(decision.confidence === undefined ? {} : { confidence: decision.confidence }),
        });
        state = transition.state;

        if (state.status === "complete") {
            const contract = getAuctionContract(calls);
            if (state.hasContract && contract === null) {
                return {
                    status: "unsupported",
                    dealer,
                    calls,
                    contract: null,
                    message: "The completed auction has no final contract to apply.",
                };
            }
            return {
                status: state.hasContract ? "complete" : "passed-out",
                dealer,
                calls,
                contract,
                message: state.hasContract
                    ? state.bids[0] !== undefined &&
                        isCompetitiveAuction(state.calls, state.bids[0])
                        ? "The competitive auction is complete."
                        : "The uncontested auction is complete."
                    : "All four players passed; the board is passed out.",
            };
        }
    }

    return {
        status: "unsupported",
        dealer,
        calls,
        contract: null,
        message: "The auction exceeded the safe generation limit.",
    };
};
