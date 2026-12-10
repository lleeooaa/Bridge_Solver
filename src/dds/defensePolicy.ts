import { DIRECTIONS, RANKS, SUITS, type Card, type Contract, type Direction, type PlayedCard } from "../bridge";
import { getLegalCards, isDeclarerSide, type PlayState } from "../play";

const cardKey = (card: Card): string => `${card.suit}:${card.rank}`;
const rankValue = (card: Card): number => RANKS.indexOf(card.rank);
const isHonor = (card: Card): boolean => rankValue(card) >= RANKS.indexOf("T");
const isHighHonorLead = (card: Card): boolean => rankValue(card) >= RANKS.indexOf("J");
const isSpotCard = (card: Card): boolean => rankValue(card) < RANKS.indexOf("T");
const isTrump = (card: Card, contract: Readonly<Contract>): boolean =>
    contract.strain !== "no-trump" && card.suit === contract.strain;

const compareByCost = (
    left: Card, right: Card, contract: Readonly<Contract>,
): number =>
    Number(isTrump(left, contract)) - Number(isTrump(right, contract)) ||
    rankValue(left) - rankValue(right) ||
    SUITS.indexOf(left.suit) - SUITS.indexOf(right.suit);

const lowestCard = (cards: readonly Card[], contract: Readonly<Contract>): Card | undefined =>
    [...cards].sort((left, right) => compareByCost(left, right, contract))[0];

const lowestCardByRankThenSuit = (cards: readonly Card[]): Card | undefined =>
    [...cards].sort((left, right) =>
        rankValue(left) - rankValue(right) || SUITS.indexOf(left.suit) - SUITS.indexOf(right.suit))[0];

const highestCardByRankThenSuit = (cards: readonly Card[]): Card | undefined =>
    [...cards].sort((left, right) =>
        rankValue(right) - rankValue(left) || SUITS.indexOf(left.suit) - SUITS.indexOf(right.suit))[0];

const partnerOf = (player: Direction): Direction => {
    const index = DIRECTIONS.indexOf(player);
    const partner = DIRECTIONS[(index + 2) % DIRECTIONS.length];
    if (index < 0 || partner === undefined) throw new Error(`Invalid seat "${String(player)}".`);
    return partner;
};

const cardBeats = (
    challenger: Card, incumbent: Card, ledSuit: Card["suit"], contract: Readonly<Contract>,
): boolean => {
    const challengerIsTrump = isTrump(challenger, contract);
    const incumbentIsTrump = isTrump(incumbent, contract);
    if (challengerIsTrump !== incumbentIsTrump) return challengerIsTrump;
    if (challenger.suit === incumbent.suit) return rankValue(challenger) > rankValue(incumbent);
    return challenger.suit === ledSuit && incumbent.suit !== ledSuit;
};

const getCurrentWinner = (
    trick: readonly PlayedCard[], contract: Readonly<Contract>,
): PlayedCard | undefined => {
    const [lead, ...plays] = trick;
    if (lead === undefined) return undefined;
    return plays.reduce(
        (winner, play) => cardBeats(play.card, winner.card, lead.card.suit, contract) ? play : winner,
        lead,
    );
};

const getRecentDefenderSuits = (state: PlayState, contract: Readonly<Contract>): Set<Card["suit"]> => {
    const lastSuitByDefender = new Map<Direction, Card["suit"]>();
    for (const play of [...state.lastTrick, ...state.currentTrick]) {
        if (!isDeclarerSide(play.player, contract)) {
            lastSuitByDefender.set(play.player, play.card.suit);
        }
    }
    return new Set(lastSuitByDefender.values());
};

/** Tie-breaks use only the defender's own hand and public play, never partner's hidden cards. */
export const chooseHumanLikeDefensiveCard = (
    state: PlayState,
    contract: Readonly<Contract>,
    recommendedCards: readonly Card[],
): Card | undefined => {
    const legalKeys = new Set(getLegalCards(state).map(cardKey));
    const optimalCards = recommendedCards.filter((card) => legalKeys.has(cardKey(card)));
    const firstRecommendation = optimalCards[0];
    if (firstRecommendation === undefined || isDeclarerSide(state.playerToMove, contract)) {
        return firstRecommendation;
    }

    const recentDefenderSuits = getRecentDefenderSuits(state, contract);
    const suitContinuation = optimalCards.find((card) => recentDefenderSuits.has(card.suit));
    const lead = state.currentTrick[0];
    if (lead === undefined) return suitContinuation ?? firstRecommendation;

    if (state.hands[state.playerToMove][lead.card.suit].length === 0) {
        return lowestCardByRankThenSuit(optimalCards) ?? suitContinuation ?? firstRecommendation;
    }

    const partner = partnerOf(state.playerToMove);
    const winner = getCurrentWinner(state.currentTrick, contract);
    const ledSuit = lead.card.suit;

    if (state.currentTrick.length === 1 && isDeclarerSide(lead.player, contract)) {
        const secondHandLow = lowestCard(
            optimalCards.filter((card) => card.suit === ledSuit),
            contract,
        );
        if (secondHandLow !== undefined) return secondHandLow;
    }

    if (winner !== undefined) {
        const winningCards = optimalCards.filter((card) =>
            cardBeats(card, winner.card, ledSuit, contract));
        if (isDeclarerSide(winner.player, contract)) {
            return winningCards.length > 0
                ? lowestCard(winningCards, contract)
                : lowestCard(optimalCards, contract);
        }

        if (winner.player === partner) {
            const secondHandPlay = state.currentTrick[1];
            const isThirdHandAfterLowPlay =
                state.currentTrick.length === 2 &&
                lead.player === partner &&
                secondHandPlay !== undefined &&
                !isHonor(secondHandPlay.card);

            if (isThirdHandAfterLowPlay && isHighHonorLead(lead.card)) {
                return lowestCard(optimalCards, contract) ?? suitContinuation ?? firstRecommendation;
            }

            if (isThirdHandAfterLowPlay && isSpotCard(lead.card)) {
                const recommendedHonors = optimalCards.filter((card) =>
                    card.suit === ledSuit &&
                    isHonor(card) &&
                    cardBeats(card, winner.card, ledSuit, contract));
                const thirdHandHigh = highestCardByRankThenSuit(recommendedHonors);
                if (thirdHandHigh !== undefined) return thirdHandHigh;
            }

            return lowestCard(optimalCards, contract) ?? suitContinuation ?? firstRecommendation;
        }
    }

    return suitContinuation ?? firstRecommendation;
};
