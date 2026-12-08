import { RANKS, SUITS, type PlayedCard, type Suit } from "../bridge";
import { analysisAborted, cardKey, type DdsEngine } from "../dds/engine";
import { isDeclarerSide } from "../play";
import {
    buildBeliefFeatures, validateBeliefScores, type BeliefCandidate, type BeliefModel,
} from "./belief";
import { buildObservation, getHiddenAllocation, getObservedPlayableCards } from "./observation";
import { createRandom, positionFromCandidate, samplePosition } from "./sampling";
import type { Advice, AdvisorInput, AdvisorOptions } from "./types";

const samplingInterval = (makes: number, samples: number): readonly [number, number] => {
    const p = makes / samples;
    const z2 = 1.96 ** 2;
    const denominator = 1 + z2 / samples;
    const centre = (p + z2 / (2 * samples)) / denominator;
    const radius = 1.96 * Math.sqrt(p * (1 - p) / samples + z2 / (4 * samples * samples)) / denominator;
    return [Math.max(0, centre - radius), Math.min(1, centre + radius)];
};

export const analyzeAdvisor = async (
    input: AdvisorInput, history: readonly PlayedCard[], options: AdvisorOptions,
    engine: DdsEngine, signal: AbortSignal, progress?: (advice: Advice) => void,
    belief?: BeliefModel & { readonly notice?: string },
): Promise<Advice> => {
    if (signal.aborted) throw analysisAborted();
    if (!Number.isInteger(options.samples) || options.samples < 1 || options.samples > 1000) {
        throw new Error("Sample count must be an integer between 1 and 1000.");
    }
    const learned = options.belief?.type === "learned";
    if (learned && belief === undefined) throw new Error("Learned mode requested but no belief model is loaded.");
    const random = createRandom(options.seed);
    const observation = buildObservation(input, history);
    if (observation.isComplete || !isDeclarerSide(observation.playerToMove, input.contract)) {
        throw new Error("Advice is available only on declarer or dummy turns, after the opening lead.");
    }
    const hiddenAllocation = getHiddenAllocation(observation, input.contract);
    const started = performance.now();
    const cards = getObservedPlayableCards(observation, input.contract);
    const results: number[][] = cards.map(() => []);
    let positions: ReturnType<typeof samplePosition>[] = [];
    let directCandidates: readonly BeliefCandidate[] | undefined;
    let direct = false;
    let logWeights: readonly (number | null)[] = [];
    if (learned && belief !== undefined) {
        const features = buildBeliefFeatures(input, history);
        if (belief.sampleDeals !== undefined) {
            directCandidates = await belief.sampleDeals(features, options.samples, random, signal);
            if (signal.aborted) throw analysisAborted();
            if (directCandidates.length !== options.samples) {
                throw new Error("Belief model returned a sample count that does not match the request.");
            }
            positions = directCandidates.map((candidate) =>
                positionFromCandidate(observation, input.contract, features.hiddenSeats[0], candidate.firstDefenderCards));
            logWeights = directCandidates.map(() => 0);
            direct = true;
        } else {
            positions = Array.from({ length: options.samples }, () => samplePosition(observation, input.contract, random));
            const first = features.hiddenSeats[0];
            const candidates = positions.map((position) => ({
                firstDefenderCards: SUITS.flatMap((suit) => position.hands[first][suit]
                    .map((rank) => SUITS.indexOf(suit) * 13 + RANKS.indexOf(rank))).sort((a, b) => a - b),
            }));
            const scores = await belief.scoreDeals(features, candidates, signal);
            logWeights = validateBeliefScores(scores, belief.manifest, positions.length).logWeights;
        }
    } else {
        positions = Array.from({ length: options.samples }, () => samplePosition(observation, input.contract, random));
        logWeights = positions.map(() => 0);
    }
    const suitSplits = positions.map((position) => SUITS.map((suit) => ({
        suit,
        firstSuitCards: position.hands[hiddenAllocation.first][suit].length,
        secondSuitCards: position.hands[hiddenAllocation.second][suit].length,
    })));
    const evaluatedDeals = new Map<string, ReadonlyMap<string, number>>();
    const snapshot = (samples: number): Advice | undefined => {
        const logs = logWeights.slice(0, samples);
        const finite = logs.filter((value): value is number => value !== null);
        if (finite.length === 0) return undefined;
        const maximum = Math.max(...finite);
        const weights = logs.map((value) => value === null ? 0 : Math.exp(value - maximum));
        const sum = weights.reduce((total, weight) => total + weight, 0);
        const squareSum = weights.reduce((total, weight) => total + weight ** 2, 0);
        const ess = sum ** 2 / squareSum;
        const threshold = input.contract.level + 6;
        const lowEss = learned && !direct && ess < Math.max(20, samples / 10);
        const cardOwnershipEstimates = observation.unseenCards.map((card) => {
            let firstWeight = 0, secondWeight = 0;
            for (let n = 0; n < samples; n += 1) {
                const position = positions[n];
                const weight = weights[n];
                if (position === undefined || weight === undefined) {
                    throw new Error("Missing sampled deal or importance weight for card ownership estimate.");
                }
                const firstOwns = position.hands[hiddenAllocation.first][card.suit].includes(card.rank);
                const secondOwns = position.hands[hiddenAllocation.second][card.suit].includes(card.rank);
                if (firstOwns === secondOwns) {
                    throw new Error("Each unseen card must be allocated to exactly one defender in every sampled deal.");
                }
                if (firstOwns) firstWeight += weight;
                else secondWeight += weight;
            }
            return {
                card,
                mostLikelyDefender: firstWeight === secondWeight
                    ? null : firstWeight > secondWeight ? hiddenAllocation.first : hiddenAllocation.second,
                probability: Math.max(firstWeight, secondWeight) / sum,
            };
        });
        return {
            candidates: cards.map((card, index) => {
                const values = results[index];
                if (values === undefined || values.length !== samples) throw new Error("Incomplete advisor totals.");
                let tricks = 0, makes = 0;
                values.forEach((value, n) => {
                    const weight = weights[n];
                    if (weight === undefined) throw new Error("Missing importance weight.");
                    tricks += weight * value;
                    makes += weight * Number(value >= threshold);
                });
                const splitTotals = new Map<string, {
                    suit: Suit; firstSuitCards: number; secondSuitCards: number; sampleCount: number;
                    weight: number; squareWeight: number; makes: number; tricks: number;
                }>();
                values.forEach((value, n) => {
                    const splits = suitSplits[n];
                    const weight = weights[n];
                    if (splits === undefined || weight === undefined) throw new Error("Missing suit split or importance weight.");
                    for (const split of splits) {
                        const key = `${split.suit}:${split.firstSuitCards}:${split.secondSuitCards}`;
                        const total = splitTotals.get(key) ?? {
                            ...split, sampleCount: 0, weight: 0, squareWeight: 0, makes: 0, tricks: 0,
                        };
                        total.sampleCount += 1;
                        total.weight += weight;
                        total.squareWeight += weight ** 2;
                        total.makes += weight * Number(value >= threshold);
                        total.tricks += weight * value;
                        splitTotals.set(key, total);
                    }
                });
                const suitSplitEstimates = [...splitTotals.values()]
                    .filter((split) => split.weight > 0)
                    .sort((left, right) => SUITS.indexOf(left.suit) - SUITS.indexOf(right.suit) ||
                        left.firstSuitCards - right.firstSuitCards || left.secondSuitCards - right.secondSuitCards)
                    .map((split) => ({
                        suit: split.suit,
                        firstDefender: hiddenAllocation.first,
                        firstSuitCards: split.firstSuitCards,
                        secondDefender: hiddenAllocation.second,
                        secondSuitCards: split.secondSuitCards,
                        sampleCount: split.sampleCount,
                        weightShare: split.weight / sum,
                        effectiveSampleSize: split.weight ** 2 / split.squareWeight,
                        makeProbability: split.makes / split.weight,
                        expectedTricks: split.tricks / split.weight,
                    }));
                const probability = makes / sum;
                let interval: readonly [number, number] = samplingInterval(makes, samples);
                if (learned && !direct) {
                    let variance = 0;
                    values.forEach((value, n) => {
                        const weight = weights[n];
                        if (weight === undefined) throw new Error("Missing importance weight.");
                        variance += (weight / sum) ** 2 * (Number(value >= threshold) - probability) ** 2;
                    });
                    const radius = 1.96 * Math.sqrt(variance * samples / Math.max(1, samples - 1));
                    interval = lowEss || variance === 0 ? [0, 1] :
                        [Math.max(0, probability - radius), Math.min(1, probability + radius)];
                }
                return {
                    card, makeProbability: probability, expectedTricks: tricks / sum,
                    samplingInterval: interval, suitSplitEstimates,
                };
            }).sort((left, right) => right.makeProbability - left.makeProbability ||
                right.expectedTricks - left.expectedTricks || cardKey(left.card).localeCompare(cardKey(right.card))),
            cardOwnershipEstimates,
            samples, requestedSamples: options.samples, seed: options.seed,
            elapsedMilliseconds: performance.now() - started,
            model: learned ? "learned-joint" : "uniform-hard-constraints",
            samplingMethod: !learned ? "uniform" : direct ? "learned-direct" : "learned-importance",
            intervalKind: !learned || direct ? "wilson" : "importance-asymptotic",
            ...(learned && belief !== undefined ? {
                modelId: belief.manifest.id, modelVersion: belief.manifest.version, modelNotice: belief.notice,
                effectiveSampleSize: direct ? samples : ess,
                ...(lowEss ? { warning: "Low effective sample size: learned estimates are unstable. Increase samples or explicitly select uniform mode." } : {}),
            } : {}),
            complete: samples === options.samples,
        };
    };
    for (const [index, position] of positions.entries()) {
        if (signal.aborted) throw analysisAborted();
        const allocation = directCandidates?.[index];
        const allocationKey = direct && allocation !== undefined
            ? [...allocation.firstDefenderCards].sort((left, right) => left - right).join(",")
            : undefined;
        if (direct && allocationKey === undefined) throw new Error("Missing model-guided deal allocation.");
        let byCard = allocationKey === undefined ? undefined : evaluatedDeals.get(allocationKey);
        if (byCard === undefined) {
            const values = await engine.evaluate(position, input.contract, signal);
            if (signal.aborted) throw analysisAborted();
            byCard = new Map(values.map((value) => [cardKey(value.card), value.declarerTricks]));
            if (byCard.size !== cards.length) throw new Error("DDS returned an incomplete candidate evaluation.");
            for (const tricks of byCard.values()) {
                if (!Number.isInteger(tricks) || tricks < 0 || tricks > 13) throw new Error("DDS returned invalid tricks.");
            }
            if (allocationKey !== undefined) evaluatedDeals.set(allocationKey, byCard);
        }
        cards.forEach((card, candidate) => {
            const tricks = byCard?.get(cardKey(card));
            const totals = results[candidate];
            if (tricks === undefined || totals === undefined) throw new Error("DDS omitted an advisor candidate.");
            totals.push(tricks);
        });
        const completed = index + 1;
        if (completed === 1 || completed % 10 === 0 || completed === options.samples) {
            const advice = snapshot(completed);
            if (advice !== undefined) progress?.(advice);
        }
    }
    const advice = snapshot(options.samples);
    if (advice === undefined) throw new Error("Belief model assigned zero mass to every candidate.");
    return advice;
};
