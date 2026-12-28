import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
    assessDeal, cloneHands, createEmptyHands, DIRECTIONS, RANKS, SUITS, formatHand, parseHandNotation,
    type Card, type Contract, type Direction, type EngineAnalysisSession, type Hand, type Hands,
    type PlayedCard, type Rank, type SolverInput, type Suit,
} from "./bridge";
import { createAdvisorClient, type AdvisorClient } from "./ai/advisorClient";
import { buildBeliefFeatures } from "./ai/belief";
import {
    createValidationHybridHistory, recordValidationHybridDecision, undoValidationHybridDecision,
    type ValidationHybridCheckpoints,
} from "./ai/validationHybridHistory";
import exampleDeals from "./ai/exampleDeals.json";
import {
    VULNERABILITIES, createAdvisorContext, parseAuction, type AdvisorContext, type Vulnerability,
    normalizeAdvisorContext,
} from "./ai/context";
import { defaultBeliefManifestUrl } from "./ai/modelPolicy";
import { buildObservation, getDummy, getObservedPlayableCards } from "./ai/observation";
import type { Advice, AdvisorInput, SuitSplitEstimate } from "./ai/types";
import {
    deriveContract, getValidationDealId, indexValidationDeals, readValidationDeal,
    getRemainingValidationHand, pickRandomExampleDeal, pickRandomIndexedValidationDeal,
    type ValidationDealIndex, type ValidationDealOption, type ValidationFullInformation, type ValidationSelection,
} from "./ai/validationDataset";
import { createBrowserDdsEngine, getDdsRuntimeUrl } from "./dds/browser";
import { cardKey } from "./dds/engine";
import { chooseHumanLikeDefensiveCard } from "./dds/defensePolicy";
import { createDdsAnalysisSession } from "./dds/session";
import { buildPlayState, getTrickWinner, isDeclarerSide, nextPlayer } from "./play";
import { formatCard, formatContract, formatPlayedCard } from "./solverText";

export interface AdvisorBoardTransfer {
    readonly hands: Hands;
    readonly contract: Contract;
    readonly dealer: Direction;
    readonly vulnerability: Vulnerability;
    readonly auction: string | null;
}

const strains = [...SUITS, "no-trump"] as const;
const doublingOptions = ["undoubled", "doubled", "redoubled"] as const;
const messageFor = (error: unknown): string => error instanceof Error ? error.message : "Advisor failed.";
const percent = (value: number): string => `${(value * 100).toFixed(1)}%`;
const ownershipHeatmapStyle = (probability: number) => {
    const intensity = Math.max(0, Math.min(1, (probability - 0.5) * 2));
    const lightness = 96 - intensity * 50;
    return {
        backgroundColor: `hsl(215 68% ${lightness}%)`,
        color: intensity >= 0.9 ? "#fff" : "#08110e",
    };
};
const suitNames: Record<Suit, string> = {
    spades: "Spades", hearts: "Hearts", diamonds: "Diamonds", clubs: "Clubs",
};
const formatSuitSplit = (split: SuitSplitEstimate): string => [
    { seat: split.firstDefender, count: split.firstSuitCards },
    { seat: split.secondDefender, count: split.secondSuitCards },
].sort((left, right) => DIRECTIONS.indexOf(left.seat) - DIRECTIONS.indexOf(right.seat))
    .map(({ seat, count }) => `${seat} ${count}`).join(" / ");
const vulnerabilityLabels: Record<Vulnerability, string> = {
    unknown: "Unknown", none: "Neither side", "north-south": "North / South", "east-west": "East / West", both: "Both sides",
};
const emptyHandDraft = (): Record<Direction, string> => ({
    North: "", East: "", South: "", West: "",
});
const formatHandsDraft = (hands: Hands): Record<Direction, string> => ({
    North: formatHand(hands.North),
    East: formatHand(hands.East),
    South: formatHand(hands.South),
    West: formatHand(hands.West),
});
const parseHandsDraft = (draft: Readonly<Record<Direction, string>>): Hands => {
    const hands = createEmptyHands();
    for (const seat of DIRECTIONS) {
        const parsed = parseHandNotation(draft[seat]);
        if (!parsed.ok) throw new Error(`${seat}: ${parsed.error}`);
        hands[seat] = parsed.hand;
    }
    const assessment = assessDeal(hands);
    if (!assessment.isValid) {
        const incompleteSeat = DIRECTIONS.find((seat) => assessment.counts[seat] !== 13);
        if (incompleteSeat !== undefined) {
            throw new Error(`${incompleteSeat} has ${assessment.counts[incompleteSeat]} cards; each hand must contain exactly 13.`);
        }
        if (assessment.hasDuplicates) throw new Error("A card appears in more than one hand.");
        throw new Error("The edited deal must assign all 52 cards exactly once.");
    }
    return hands;
};
const cardsInHand = (hand: Readonly<Record<Suit, readonly Rank[]>>): Card[] =>
    SUITS.flatMap((suit) => [...RANKS].reverse()
        .filter((rank) => hand[suit].includes(rank))
        .map((rank) => ({ suit, rank })));
const cardOwnerOption = (seat: Direction, card: Card): string => `${seat}|${card.suit}|${card.rank}`;
const parseCardOwnerOption = (value: string): { seat: Direction; suit: Suit; rank: Rank } | null => {
    const [seatValue, suitValue, rankValue] = value.split("|");
    const seat = DIRECTIONS.find((candidate) => candidate === seatValue);
    const suit = SUITS.find((candidate) => candidate === suitValue);
    const rank = RANKS.find((candidate) => candidate === rankValue);
    return seat === undefined || suit === undefined || rank === undefined ? null : { seat, suit, rank };
};
const cardOptionValue = (card: Card): string => `${card.suit}|${card.rank}`;
const validationDealOptionLabel = (option: ValidationDealOption): string =>
    `${formatContract(option.contract)} · ${option.dealId.slice(0, 6)} · ${option.auction.join(" ")} · ` +
    `${option.dealer} dealer · ${vulnerabilityLabels[option.vulnerability]} · ` +
    `${formatPlayedCard(option.openingLead)}`;

const AdvisorContextFields = ({ value, auctionText, onChange, onAuctionChange }: {
    value: AdvisorContext; auctionText: string;
    onChange: (value: AdvisorContext) => void; onAuctionChange: (value: string) => void;
}) => (
    <fieldset className="advisor-context">
        <legend>Auction context (optional)</legend>
        <p className="advisor-help">Learned mode requires the complete auction, dealer and vulnerability. Uniform mode does not weight deals using this context.</p>
        <div className="advisor-fields">
            <label htmlFor="advisor-dealer">Dealer
                <select id="advisor-dealer" value={value.dealer ?? ""} onChange={(event) => {
                    const dealer = DIRECTIONS.find((seat) => seat === event.target.value) ?? null;
                    onChange({ ...value, dealer });
                }}>
                    <option value="">Unknown</option>
                    {DIRECTIONS.map((seat) => <option key={seat}>{seat}</option>)}
                </select>
            </label>
            <label htmlFor="advisor-vulnerability">Vulnerability
                <select id="advisor-vulnerability" value={value.vulnerability} onChange={(event) => {
                    const vulnerability = VULNERABILITIES.find((entry) => entry === event.target.value);
                    if (vulnerability !== undefined) onChange({ ...value, vulnerability });
                }}>
                    {VULNERABILITIES.map((entry) => <option key={entry} value={entry}>{vulnerabilityLabels[entry]}</option>)}
                </select>
            </label>
        </div>
        <label className="advisor-context-field" htmlFor="advisor-auction">Complete auction, starting with dealer
            <textarea id="advisor-auction" value={auctionText} onChange={(event) => onAuctionChange(event.target.value)}
                maxLength={2000} rows={2} placeholder="1C P 1H P 1NT P 3NT P P P" aria-describedby="advisor-auction-help" />
        </label>
        <p id="advisor-auction-help" className="advisor-help">Use P, X, XX and bids 1C through 7NT, separated by spaces. Leave blank if unknown. A supplied auction must be legal, complete and match the selected contract and declarer.</p>
    </fieldset>
);

interface AdvisorView {
    readonly history: readonly PlayedCard[];
    readonly samples: number;
    readonly seed: string;
    readonly beliefKey: string;
    readonly advice?: Advice;
    readonly error?: string;
    readonly pending: boolean;
}

interface ValidationBoardInfo {
    readonly dealId: string;
    readonly sourceDealId: string;
    readonly edited: boolean;
    readonly auction: string;
    readonly contract: Contract;
    readonly openingLead: PlayedCard;
    readonly eligibleDeals: number;
}

interface ValidationDdsSession {
    readonly dealId: string;
    readonly analysis: EngineAnalysisSession;
}

interface DdsAdvisorView {
    readonly history: readonly PlayedCard[];
    readonly recommendedCards: readonly Card[];
    readonly optimalDeclarerTricks: number;
}

interface DdsAdvisorRequest {
    readonly history: readonly PlayedCard[];
    readonly input: AdvisorInput;
    readonly dealId: string;
    readonly controller: AbortController;
}

interface DdsAdvisorSession {
    readonly input: AdvisorInput;
    readonly dealId: string;
    readonly analysis: EngineAnalysisSession;
}

const AdvisorBoard = ({
    active, boardToCopy,
}: {
    active: boolean;
    boardToCopy: AdvisorBoardTransfer | null;
}) => {
    const [contract, setContract] = useState<Contract>({
        level: 3, strain: "no-trump", declarer: "South", doubling: "undoubled",
    });
    const [diagnosticSuit, setDiagnosticSuit] = useState<Suit | null>(null);
    const selectedDiagnosticSuit = diagnosticSuit ?? (contract.strain === "no-trump" ? "spades" : contract.strain);
    const [declarerText, setDeclarerText] = useState("");
    const [dummyText, setDummyText] = useState("");
    const [context, setContext] = useState(createAdvisorContext);
    const [auctionText, setAuctionText] = useState("");
    const [input, setInput] = useState<AdvisorInput | null>(null);
    const [history, setHistory] = useState<readonly PlayedCard[]>([]);
    const [samples, setSamples] = useState(200);
    const [samplesInput, setSamplesInput] = useState("200");
    const [samplesInputDirty, setSamplesInputDirty] = useState(false);
    const [samplesInputError, setSamplesInputError] = useState<string | null>(null);
    const [seed, setSeed] = useState("1");
    const [beliefMode, setBeliefMode] = useState<"uniform" | "learned">("uniform");
    const modelUrl = defaultBeliefManifestUrl(window.location.hostname);
    const [error, setError] = useState<string | null>(null);
    const [view, setView] = useState<AdvisorView | null>(null);
    const [paused, setPaused] = useState(false);
    const [retry, setRetry] = useState(0);
    const [validationFiles, setValidationFiles] = useState<readonly File[]>([]);
    const [validationDealIndex, setValidationDealIndex] = useState<ValidationDealIndex | null>(null);
    const [validationDealFilter, setValidationDealFilter] = useState("");
    const [selectedValidationRecordId, setSelectedValidationRecordId] = useState("");
    const [validationBusy, setValidationBusy] = useState(false);
    const [validationStatus, setValidationStatus] = useState(
        `${exampleDeals.records.length} bundled example records are ready; choose a folder to use your own dataset.`,
    );
    const [validationBoard, setValidationBoard] = useState<ValidationBoardInfo | null>(null);
    const [pendingCopiedBoard, setPendingCopiedBoard] = useState<AdvisorBoardTransfer | null>(null);
    const [copiedOpeningLead, setCopiedOpeningLead] = useState("");
    const [showValidationRemainingCards, setShowValidationRemainingCards] = useState(false);
    const [editingValidationBoard, setEditingValidationBoard] = useState(false);
    const [validationEditorHands, setValidationEditorHands] = useState<Record<Direction, string>>(emptyHandDraft);
    const [validationEditorAuction, setValidationEditorAuction] = useState("");
    const [validationEditorLead, setValidationEditorLead] = useState("");
    const [validationEditorError, setValidationEditorError] = useState("");
    const [validationEditorFirstCard, setValidationEditorFirstCard] = useState("");
    const [validationEditorSecondCard, setValidationEditorSecondCard] = useState("");
    const [splitDiagnosticsOpen, setSplitDiagnosticsOpen] = useState(false);
    const [validationHybridActive, setValidationHybridActive] = useState(false);
    const [validationHybridStatus, setValidationHybridStatus] = useState("");
    const [ddsView, setDdsView] = useState<DdsAdvisorView | null>(null);
    const [ddsPendingHistory, setDdsPendingHistory] = useState<readonly PlayedCard[] | null>(null);
    const [ddsError, setDdsError] = useState<{ history: readonly PlayedCard[]; message: string } | null>(null);
    const [ddsAutoEnabled, setDdsAutoEnabled] = useState(false);
    const client = useRef<AdvisorClient | null>(null);
    const validationDirectoryInput = useRef<HTMLInputElement | null>(null);
    const validationFullInformation = useRef<ValidationFullInformation | null>(null);
    const validationDdsSession = useRef<ValidationDdsSession | null>(null);
    const validationDdsController = useRef<AbortController | null>(null);
    const validationHybridDecisionCheckpoints = useRef<ValidationHybridCheckpoints>([]);
    const ddsAdvisorRequest = useRef<DdsAdvisorRequest | null>(null);
    const ddsAdvisorSession = useRef<DdsAdvisorSession | null>(null);
    const commitSamplesInput = (): void => {
        if (!samplesInputDirty) return;
        const value = Number(samplesInput);
        if (samplesInput.trim() === "" || !Number.isInteger(value) || value < 1 || value > 1000) {
            setSamplesInputError("Sample count must be an integer between 1 and 1000.");
            return;
        }
        setSamples(value);
        setSamplesInput(String(value));
        setSamplesInputDirty(false);
        setSamplesInputError(null);
        setPaused(false);
    };
    const cancelValidationDdsTurn = (): void => {
        const controller = validationDdsController.current;
        validationDdsController.current = null;
        controller?.abort();
    };
    const disposeValidationDdsSession = useCallback((): void => {
        const controller = validationDdsController.current;
        validationDdsController.current = null;
        controller?.abort();
        validationHybridDecisionCheckpoints.current = [];
        const current = validationDdsSession.current;
        validationDdsSession.current = null;
        current?.analysis.dispose();
    }, []);

    useEffect(() => {
        if (boardToCopy === null) return;
        const request = ddsAdvisorRequest.current;
        ddsAdvisorRequest.current = null;
        request?.controller.abort();
        const ddsSession = ddsAdvisorSession.current;
        ddsAdvisorSession.current = null;
        ddsSession?.analysis.dispose();
        disposeValidationDdsSession();
        validationFullInformation.current = null;
        setValidationHybridActive(false);
        setValidationHybridStatus("");
        setDdsAutoEnabled(false);
        setDdsError(null);
        setDdsView(null);
        setDdsPendingHistory(null);
        setShowValidationRemainingCards(false);
        setEditingValidationBoard(false);
        setValidationEditorError("");
        setValidationBoard(null);
        setSelectedValidationRecordId("");
        setInput(null);
        setHistory([]);
        setView(null);
        setPaused(false);
        setError(null);
        setPendingCopiedBoard(boardToCopy);
        setCopiedOpeningLead("");
        setValidationStatus("Board copied from Solver / Challenge. Choose the opening lead to test.");
    }, [boardToCopy, disposeValidationDdsSession]);
    const observation = useMemo(() => input === null ? null : buildObservation(input, history), [input, history]);
    const validationEditorHandsResult = useMemo(() => {
        if (!editingValidationBoard) return { hands: null, error: null };
        try {
            return { hands: parseHandsDraft(validationEditorHands), error: null };
        } catch (failure: unknown) {
            return { hands: null, error: messageFor(failure) };
        }
    }, [editingValidationBoard, validationEditorHands]);
    const validationEditorAuctionResult = useMemo(() => {
        if (!editingValidationBoard) return { auction: null, contract: null, error: null };
        try {
            const auction = parseAuction(validationEditorAuction, context.dealer);
            return { auction, contract: deriveContract(auction), error: null };
        } catch (failure: unknown) {
            return { auction: null, contract: null, error: messageFor(failure) };
        }
    }, [context.dealer, editingValidationBoard, validationEditorAuction]);
    const validationEditorOpeningLeader = validationEditorAuctionResult.contract === null
        ? null : nextPlayer(validationEditorAuctionResult.contract.declarer);
    const validationEditorLeadOptions = useMemo(() => {
        const hands = validationEditorHandsResult.hands;
        if (hands === null || validationEditorOpeningLeader === null) return [];
        return cardsInHand(hands[validationEditorOpeningLeader]);
    }, [validationEditorHandsResult.hands, validationEditorOpeningLeader]);
    const matchingValidationDeals = useMemo(() => {
        const options = validationDealIndex?.options ?? [];
        const query = validationDealFilter.trim().toLowerCase();
        const visible: ValidationDealOption[] = [];
        let count = 0;
        let selected: ValidationDealOption | undefined;
        let selectedAfterLimit: ValidationDealOption | undefined;
        for (const option of options) {
            if (option.recordId === selectedValidationRecordId) selected = option;
            if (query !== "" &&
                !`${validationDealOptionLabel(option)} ${option.dealId} ${option.recordId}`.toLowerCase().includes(query)) continue;
            count += 1;
            if (count <= 250) visible.push(option);
            else if (option.recordId === selectedValidationRecordId) selectedAfterLimit = option;
        }
        if (selectedAfterLimit !== undefined) visible.push(selectedAfterLimit);
        return { count, selected, visible };
    }, [selectedValidationRecordId, validationDealFilter, validationDealIndex]);
    const selectedValidationDeal = matchingValidationDeals.selected;
    const visibleValidationDeals = matchingValidationDeals.visible;
    const selectedValidationDealIsVisible = visibleValidationDeals.some((option) =>
        option.recordId === selectedValidationRecordId);
    const copiedBoardOpeningLeader = pendingCopiedBoard === null
        ? null : nextPlayer(pendingCopiedBoard.contract.declarer);
    const copiedBoardLeadOptions = copiedBoardOpeningLeader === null || pendingCopiedBoard === null
        ? [] : cardsInHand(pendingCopiedBoard.hands[copiedBoardOpeningLeader]);
    const trickHistory = useMemo(() => {
        if (input === null) return [];
        return Array.from({ length: Math.ceil(history.length / 4) }, (_, index) => {
            const plays = history.slice(index * 4, index * 4 + 4);
            return {
                number: index + 1,
                plays,
                winner: plays.length === 4 ? getTrickWinner(plays, input.contract) : null,
            };
        });
    }, [history, input]);
    const beliefKey = `${beliefMode}:${beliefMode === "learned" ? modelUrl : ""}`;
    const currentView = view?.history === history && view.samples === samples && view.seed === seed &&
        view.beliefKey === beliefKey ? view : null;
    const advice = currentView?.advice;
    const currentDdsView = ddsView?.history === history ? ddsView : null;
    const currentDdsError = ddsError?.history === history ? ddsError.message : null;
    const ddsPending = ddsPendingHistory === history;
    const controlled = input !== null && observation !== null &&
        isDeclarerSide(observation.playerToMove, input.contract);
    const hasValidationFullInformation = validationBoard !== null && validationFullInformation.current !== null;
    const fullValidationInformation = validationFullInformation.current;
    const validationRemainingHands = showValidationRemainingCards && input !== null && fullValidationInformation !== null
        ? DIRECTIONS.filter((seat) => !isDeclarerSide(seat, input.contract)).map((seat) => ({
            seat, hand: getRemainingValidationHand(fullValidationInformation, seat, history),
        }))
        : [];
    const validationHistoryConflicts = validationRemainingHands.some(({ hand }) => hand === null);
    const canUndo = validationHybridActive
        ? validationHybridDecisionCheckpoints.current.length > 0
        : history.length > 0;
    const canRestart = validationHybridActive
        ? validationBoard !== null && history.length > 1
        : history.length > 0;
    const playable = input === null || observation === null ? [] : getObservedPlayableCards(observation, input.contract);
    const playableKeys = new Set(playable.map(cardKey));
    const top = advice?.candidates[0];
    const recommended = new Set(advice?.candidates.filter((candidate) =>
        candidate.makeProbability === top?.makeProbability && candidate.expectedTricks === top.expectedTricks)
        .map((candidate) => cardKey(candidate.card)));
    const ddsRecommended = new Set(currentDdsView?.recommendedCards.map(cardKey) ?? []);
    const cardOwnershipByKey = new Map(
        advice?.cardOwnershipEstimates.map((estimate) => [cardKey(estimate.card), estimate] as const) ?? [],
    );

    const requestDdsSuggestion = useCallback((): void => {
        if (input === null || validationBoard === null || !controlled || observation?.isComplete !== false) return;
        const fullInformation = validationFullInformation.current;
        if (fullInformation === null) {
            setDdsError({ history, message: "Pick a complete validation deal before requesting a perfect-information DDS suggestion." });
            return;
        }
        const previous = ddsAdvisorRequest.current;
        if (previous?.history === history && previous.input === input && previous.dealId === validationBoard.dealId) return;
        if (previous !== null) {
            ddsAdvisorRequest.current = null;
            previous.controller.abort();
        }

        let currentSession = ddsAdvisorSession.current;
        if (currentSession !== null &&
            (currentSession.dealId !== validationBoard.dealId || currentSession.input !== input)) {
            currentSession.analysis.dispose();
            ddsAdvisorSession.current = null;
            currentSession = null;
        }
        try {
            if (currentSession === null) {
                const engine = createBrowserDdsEngine(getDdsRuntimeUrl());
                let analysis: EngineAnalysisSession;
                try {
                    analysis = createDdsAnalysisSession({ hands: fullInformation.hands, contract: input.contract }, engine);
                } catch (failure: unknown) {
                    engine.dispose();
                    throw failure;
                }
                currentSession = { dealId: validationBoard.dealId, input, analysis };
                ddsAdvisorSession.current = currentSession;
            }
        } catch (failure: unknown) {
            setDdsError({ history, message: messageFor(failure) });
            return;
        }

        const controller = new AbortController();
        const request: DdsAdvisorRequest = {
            history, input, dealId: validationBoard.dealId, controller,
        };
        ddsAdvisorRequest.current = request;
        setDdsView(null);
        setDdsError(null);
        setDdsPendingHistory(history);
        void currentSession.analysis.analyze(history, controller.signal).then((result) => {
            if (controller.signal.aborted || ddsAdvisorRequest.current !== request) return;
            if (result.recommendedCards.length === 0) {
                throw new Error("DDS did not provide an optimal card for the current position.");
            }
            setDdsView({
                history,
                recommendedCards: result.recommendedCards,
                optimalDeclarerTricks: result.optimalDeclarerTricks,
            });
        }).catch((failure: unknown) => {
            if (!controller.signal.aborted && ddsAdvisorRequest.current === request) {
                setDdsError({ history, message: messageFor(failure) });
            }
        }).finally(() => {
            if (ddsAdvisorRequest.current !== request) return;
            ddsAdvisorRequest.current = null;
            setDdsPendingHistory((pending) => pending === history ? null : pending);
        });
    }, [controlled, history, input, observation, validationBoard]);

    useEffect(() => {
        if (!active || input === null) return;
        try {
            const created = createAdvisorClient();
            client.current = created;
            return () => { client.current = null; created.dispose(); };
        } catch (failure: unknown) {
            setView({ history, samples, seed, beliefKey, error: messageFor(failure), pending: false });
        }
    }, [active, input, retry]);

    useEffect(() => {
        if (!active || input === null || observation === null || observation.isComplete || !controlled ||
            paused || samplesInputDirty) return;
        const connection = client.current;
        if (connection === null) return;
        const controller = new AbortController();
        const base = { history, samples, seed, beliefKey };
        if (seed.trim() === "") {
            setView({ ...base, pending: false, error: "Enter an unsigned 32-bit integer seed." });
            return;
        }
        setView({ ...base, pending: true });
        void connection.analyze(input, history, {
            samples, seed: Number(seed), belief: beliefMode === "learned" ?
                { type: "learned", manifestUrl: modelUrl } : { type: "uniform" },
        }, controller.signal, (progress) => {
            if (!controller.signal.aborted) setView({ ...base, pending: true, advice: progress });
        }).then((result) => {
            if (!controller.signal.aborted) {
                setView({ ...base, pending: false, advice: result });
                if (result.model === "learned-joint") {
                    console.info("[Bridge Advisor] Learned model and DDS advice", {
                        modelId: result.modelId,
                        modelVersion: result.modelVersion,
                        samples: result.samples,
                        effectiveSampleSize: result.effectiveSampleSize,
                        candidates: result.candidates.map((candidate) => ({
                            card: formatCard(candidate.card),
                            makeProbability: candidate.makeProbability,
                            expectedTricks: candidate.expectedTricks,
                            samplingInterval: candidate.samplingInterval,
                        })),
                    });
                }
            }
        }, (failure: unknown) => {
            if (!controller.signal.aborted) setView({ ...base, pending: false, error: messageFor(failure) });
        });
        return () => controller.abort();
    }, [active, input, observation, controlled, history, samples, samplesInputDirty,
        seed, paused, retry, beliefMode, modelUrl, beliefKey]);

    useEffect(() => () => {
        const controller = validationDdsController.current;
        validationDdsController.current = null;
        controller?.abort();
        const session = validationDdsSession.current;
        validationDdsSession.current = null;
        session?.analysis.dispose();
    }, []);

    useEffect(() => {
        const request = ddsAdvisorRequest.current;
        if (request === null) return;
        if (active && ddsAutoEnabled && hasValidationFullInformation && controlled &&
            observation?.isComplete === false && request.history === history && request.input === input &&
            request.dealId === validationBoard?.dealId) return;
        ddsAdvisorRequest.current = null;
        request.controller.abort();
        setDdsPendingHistory((pending) => pending === request.history ? null : pending);
    }, [active, controlled, ddsAutoEnabled, hasValidationFullInformation, history, input, observation?.isComplete, validationBoard?.dealId]);

    useEffect(() => {
        const session = ddsAdvisorSession.current;
        if (session === null) return;
        if (active && ddsAutoEnabled && hasValidationFullInformation &&
            session.dealId === validationBoard?.dealId && session.input === input) return;
        ddsAdvisorSession.current = null;
        session.analysis.dispose();
    }, [active, ddsAutoEnabled, hasValidationFullInformation, input, validationBoard?.dealId]);

    useEffect(() => {
        if (!active || !ddsAutoEnabled || !hasValidationFullInformation) return;
        requestDdsSuggestion();
    }, [active, ddsAutoEnabled, hasValidationFullInformation, requestDdsSuggestion]);

    useEffect(() => () => {
        const request = ddsAdvisorRequest.current;
        ddsAdvisorRequest.current = null;
        request?.controller.abort();
        const session = ddsAdvisorSession.current;
        ddsAdvisorSession.current = null;
        session?.analysis.dispose();
    }, []);

    useEffect(() => {
        if (!active || !validationHybridActive || input === null || observation === null ||
            observation.isComplete || controlled) return;
        const current = validationDdsSession.current;
        const fullInformation = validationFullInformation.current;
        if (current === null || fullInformation === null || validationBoard === null ||
            current.dealId !== validationBoard.dealId) {
            const message = "The full-information DDS session is unavailable for this validation deal. Stop and start interactive hybrid play again.";
            setError(message);
            setValidationHybridStatus(`Hybrid play stopped: ${message}`);
            setValidationHybridActive(false);
            disposeValidationDdsSession();
            return;
        }

        const controller = new AbortController();
        validationDdsController.current = controller;
        const player = observation.playerToMove;
        setValidationHybridStatus(`Full-information DDS is choosing ${player}'s defensive card...`);
        void current.analysis.analyze(history, controller.signal).then((result) => {
            if (controller.signal.aborted) return;
            const state = buildPlayState({ hands: fullInformation.hands, contract: input.contract }, history);
            if (state.playerToMove !== player) {
                throw new Error("The recorded play does not match the DDS defender turn.");
            }
            const card = chooseHumanLikeDefensiveCard(state, input.contract, result.recommendedCards);
            if (card === undefined) throw new Error("DDS did not provide an optimal defensive card.");
            const played: PlayedCard = { player, card };
            const next = [...history, played];
            const nextObservation = buildObservation(input, next);
            setError(null);
            setHistory(next);
            console.info("[Bridge Advisor] Validation hybrid DDS defense", {
                dealId: current.dealId,
                card: formatPlayedCard(played),
                cardsPlayed: next.length,
            });
            if (nextObservation.isComplete) {
                const made = nextObservation.declarerTricksWon >= input.contract.level + 6;
                setValidationHybridStatus(
                    `Hybrid play complete: ${nextObservation.declarerTricksWon} declarer tricks; ${made ? "contract made" : "contract set"}. Undo a decision or restart from the recorded opening lead, or stop hybrid play.`,
                );
            } else {
                setValidationHybridStatus(
                    `DDS played ${formatPlayedCard(played)}. The model will analyze the next declarer/dummy decision.`,
                );
            }
        }).catch((failure: unknown) => {
            if (controller.signal.aborted) return;
            const message = messageFor(failure);
            setError(message);
            setValidationHybridStatus(`DDS defender play failed: ${message}`);
            setValidationHybridActive(false);
            disposeValidationDdsSession();
        }).finally(() => {
            if (validationDdsController.current === controller) validationDdsController.current = null;
        });
        return () => {
            controller.abort();
            if (validationDdsController.current === controller) validationDdsController.current = null;
        };
    }, [active, validationHybridActive, input, observation, controlled, history, validationBoard?.dealId]);

    useEffect(() => {
        if (!active || !validationHybridActive || !controlled || advice?.complete !== true) return;
        setValidationHybridStatus("Model advice is ready. Choose a declarer/dummy card to continue.");
    }, [active, validationHybridActive, controlled, advice?.complete]);

    const start = (event: FormEvent): void => {
        event.preventDefault();
        try {
            const declarer = parseHandNotation(declarerText);
            const dummy = parseHandNotation(dummyText);
            if (!declarer.ok) throw new Error(`Declarer: ${declarer.error}`);
            if (!dummy.ok) throw new Error(`Dummy: ${dummy.error}`);
            const next: AdvisorInput = {
                contract: { ...contract }, declarerHand: declarer.hand, dummyHand: dummy.hand,
                context: { ...context, auction: parseAuction(auctionText, context.dealer) },
            };
            const observed = buildObservation(next);
            setError(null);
            setShowValidationRemainingCards(false);
            disposeValidationDdsSession();
            setValidationHybridActive(false);
            setValidationHybridStatus("");
            setHistory([]);
            setView(null);
            setPaused(false);
            setInput({ ...next, context: observed.context });
            validationFullInformation.current = null;
            setValidationBoard(null);
        } catch (failure: unknown) {
            setError(messageFor(failure));
        }
    };

    const chooseValidationFolder = (): void => {
        const picker = validationDirectoryInput.current;
        if (picker === null) return;
        picker.setAttribute("webkitdirectory", "");
        picker.click();
    };

    const createValidationDatasetIndex = async (files: readonly File[]): Promise<ValidationDealIndex> => {
        const index = await indexValidationDeals(files, { onProgress: setValidationStatus });
        setValidationDealIndex(index);
        const firstDeal = index.options[0];
        setSelectedValidationRecordId(firstDeal?.recordId ?? "");
        return index;
    };

    const onValidationFolderChange = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        if (files.length === 0) return;
        setShowValidationRemainingCards(false);
        disposeValidationDdsSession();
        setValidationHybridActive(false);
        setValidationHybridStatus("");
        if (!files.some((file) => file.name.toLowerCase() === "manifest.json")) {
            const message = "Choose the prepared dataset folder containing manifest.json and its validation shards.";
            setValidationFiles([]);
            setValidationDealIndex(null);
            setSelectedValidationRecordId("");
            validationFullInformation.current = null;
            setValidationBoard(null);
            setEditingValidationBoard(false);
            setValidationStatus(message);
            setError(message);
            return;
        }
        setValidationFiles(files);
        setValidationDealIndex(null);
        setSelectedValidationRecordId("");
        setValidationDealFilter("");
        validationFullInformation.current = null;
        setValidationBoard(null);
        setEditingValidationBoard(false);
        setInput(null);
        setHistory([]);
        setView(null);
        setPaused(false);
        setError(null);
        setValidationBusy(true);
        setValidationStatus(`Reading and indexing ${files.length.toLocaleString()} local files...`);
        try {
            const index = await createValidationDatasetIndex(files);
            setValidationStatus(`Selected ${files.length.toLocaleString()} local files; indexed ` +
                `${index.options.length.toLocaleString()} selectable board scenarios across ` +
                `${index.eligibleDeals.toLocaleString()} eligible unique deals. Choose a board or pick one at random.`);
        } catch (failure: unknown) {
            const message = messageFor(failure);
            setError(message);
            setValidationStatus(`Could not index the selected validation dataset: ${message}`);
        } finally {
            setValidationBusy(false);
        }
    };

    const applyValidationSelection = (
        selection: ValidationSelection,
        sourceDealId = selection.sample.dealId,
        edited = false,
        selectedRecordId = selection.sample.dealId,
    ): void => {
        const sample = selection.sample;
        disposeValidationDdsSession();
        setValidationHybridActive(false);
        setValidationHybridStatus("");
        setDdsError(null);
        setDdsView(null);
        setDdsPendingHistory(null);
        setShowValidationRemainingCards(false);
        setEditingValidationBoard(false);
        setValidationEditorError("");
        setSelectedValidationRecordId(selectedRecordId);
        setError(null);
        validationFullInformation.current = selection.fullInformation;
        const nextInput: AdvisorInput = {
            contract: sample.contract,
            declarerHand: sample.declarerHand,
            dummyHand: sample.dummyHand,
            context: sample.context,
        };
        const nextHistory: readonly PlayedCard[] = [sample.openingLead];
        const observed = buildObservation(nextInput, nextHistory);
        setContract(sample.contract);
        setDeclarerText(formatHand(sample.declarerHand));
        setDummyText(formatHand(sample.dummyHand));
        setContext(sample.context);
        setAuctionText(sample.auction.join(" "));
        setHistory(nextHistory);
        setView(null);
        setPaused(false);
        setInput({ ...nextInput, context: observed.context });
        setValidationBoard({
            dealId: sample.dealId,
            sourceDealId,
            edited,
            auction: sample.auction.join(" "),
            contract: sample.contract,
            openingLead: sample.openingLead,
            eligibleDeals: sample.eligibleDeals,
        });
    };

    const loadCopiedBoard = async (): Promise<void> => {
        const copied = pendingCopiedBoard;
        if (copied === null || validationBusy || validationHybridActive) return;

        const openingLeader = nextPlayer(copied.contract.declarer);
        const selectedLead = parseCardOwnerOption(copiedOpeningLead);
        if (selectedLead === null || selectedLead.seat !== openingLeader) {
            setError(`Choose an opening lead held by ${openingLeader}, the declarer's left-hand opponent.`);
            return;
        }
        const openingLeadCard = copiedBoardLeadOptions.find((card) =>
            cardOptionValue(card) === `${selectedLead.suit}|${selectedLead.rank}`);
        if (openingLeadCard === undefined) {
            setError(`The selected opening lead is not held by ${openingLeader}.`);
            return;
        }

        setValidationBusy(true);
        setError(null);
        setValidationStatus("Preparing the copied board for single-dummy testing...");
        try {
            const auction = parseAuction(copied.auction ?? "", copied.dealer);
            const context = normalizeAdvisorContext({
                ...createAdvisorContext(),
                dealer: copied.dealer,
                vulnerability: copied.vulnerability,
                auction,
            }, copied.contract);
            const hands = cloneHands(copied.hands);
            const dealId = `local-${await getValidationDealId(hands)}`;
            const selection: ValidationSelection = {
                sample: {
                    dealId,
                    contract: { ...copied.contract },
                    declarerHand: hands[copied.contract.declarer],
                    dummyHand: hands[getDummy(copied.contract.declarer)],
                    context,
                    auction: auction.map((entry) => entry.call),
                    openingLead: { player: openingLeader, card: openingLeadCard },
                    eligibleDeals: 1,
                },
                fullInformation: { hands },
            };
            applyValidationSelection(selection, dealId, false, `local:${dealId}`);
            setPendingCopiedBoard(null);
            setCopiedOpeningLead("");
            setValidationStatus(
                `Loaded copied ${formatContract(copied.contract)} board after ` +
                `${formatCard(openingLeadCard)}. The advisor receives only declarer/dummy hands and public context.`,
            );
        } catch (failure: unknown) {
            const message = messageFor(failure);
            setError(message);
            setValidationStatus(`Could not load the copied board: ${message}`);
        } finally {
            setValidationBusy(false);
        }
    };

    const loadSelectedValidationDeal = async (): Promise<void> => {
        if (validationBusy || validationHybridActive) return;
        const index = validationDealIndex;
        if (index === null || selectedValidationRecordId === "") return;
        setValidationBusy(true);
        setError(null);
        setValidationStatus("Loading the selected board scenario from the indexed dataset...");
        try {
            const selection = await readValidationDeal(index, selectedValidationRecordId);
            applyValidationSelection(selection, selection.sample.dealId, false, selection.recordId);
            setValidationStatus(`Loaded ${formatContract(selection.sample.contract)} after ` +
                `${formatCard(selection.sample.openingLead.card)}. Auction: ${selection.sample.auction.join(" ")}.`);
        } catch (failure: unknown) {
            const message = messageFor(failure);
            setError(message);
            setValidationStatus(`Could not load the selected validation deal: ${message}`);
        } finally {
            setValidationBusy(false);
        }
    };

    const pickValidationBoard = async (): Promise<void> => {
        if (validationBusy || validationHybridActive) return;
        setValidationBusy(true);
        setValidationStatus(validationFiles.length > 0
            ? "Selecting a random board from the indexed validation dataset..."
            : "Selecting a bundled example record...");
        setError(null);
        try {
            let selection: ValidationSelection;
            let selectedRecordId: string | undefined;
            if (validationFiles.length > 0) {
                const index = validationDealIndex ?? await createValidationDatasetIndex(validationFiles);
                const indexedSelection = await pickRandomIndexedValidationDeal(index);
                selection = indexedSelection;
                selectedRecordId = indexedSelection.recordId;
            } else {
                selection = await pickRandomExampleDeal(exampleDeals.records);
            }
            const sample = selection.sample;
            applyValidationSelection(selection, sample.dealId, false, selectedRecordId);
            const source = validationFiles.length > 0 ? "selected dataset" : "bundled example records";
            setValidationStatus(`Loaded ${formatContract(sample.contract)} after ${formatCard(sample.openingLead.card)}; ` +
                `selected uniformly from ${sample.eligibleDeals.toLocaleString()} eligible unique deals in the ${source}. ` +
                `Auction: ${sample.auction.join(" ")}.`);
        } catch (failure: unknown) {
            const message = messageFor(failure);
            setError(message);
            setValidationStatus(`Could not load a validation board: ${message}`);
        } finally {
            setValidationBusy(false);
        }
    };

    const loadExampleHands = async (): Promise<void> => {
        if (validationBusy || validationHybridActive) return;
        setShowValidationRemainingCards(false);
        setValidationBusy(true);
        setError(null);
        setValidationStatus("Selecting a bundled example record...");
        try {
            const selection = await pickRandomExampleDeal(exampleDeals.records);
            const { sample } = selection;
            setContract(sample.contract);
            setDeclarerText(formatHand(sample.declarerHand));
            setDummyText(formatHand(sample.dummyHand));
            setContext(sample.context);
            setAuctionText(sample.auction.join(" "));
            setHistory([]);
            setView(null);
            setPaused(false);
            setValidationBoard(null);
            validationFullInformation.current = null;
            setValidationStatus(`Loaded a random ${formatContract(sample.contract)} example from ${exampleDeals.records.length} records. ` +
                `Auction: ${sample.auction.join(" ")}. Start the advisor when ready.`);
        } catch (failure: unknown) {
            const message = messageFor(failure);
            setError(message);
            setValidationStatus(`Could not load an example hand: ${message}`);
        } finally {
            setValidationBusy(false);
        }
    };

    const beginValidationBoardEdit = (): void => {
        const fullInformation = validationFullInformation.current;
        if (validationBoard === null || fullInformation === null || validationHybridActive) return;
        setValidationEditorHands(formatHandsDraft(fullInformation.hands));
        setValidationEditorAuction(validationBoard.auction);
        setValidationEditorLead(cardOptionValue(validationBoard.openingLead.card));
        setValidationEditorFirstCard("");
        setValidationEditorSecondCard("");
        setValidationEditorError("");
        setEditingValidationBoard(true);
    };

    const swapValidationEditorCards = (): void => {
        const hands = validationEditorHandsResult.hands;
        const firstCard = parseCardOwnerOption(validationEditorFirstCard);
        const secondCard = parseCardOwnerOption(validationEditorSecondCard);
        if (hands === null || firstCard === null || secondCard === null) {
            setValidationEditorError("Enter a complete, valid deal and choose two cards to exchange.");
            return;
        }
        if (firstCard.seat === secondCard.seat) {
            setValidationEditorError("Choose cards held by two different players.");
            return;
        }

        const nextHands = cloneHands(hands);
        if (!nextHands[firstCard.seat][firstCard.suit].includes(firstCard.rank) ||
            !nextHands[secondCard.seat][secondCard.suit].includes(secondCard.rank)) {
            setValidationEditorError("One of the selected cards is no longer held by that player.");
            return;
        }
        nextHands[firstCard.seat][firstCard.suit] = nextHands[firstCard.seat][firstCard.suit]
            .map((rank) => rank === firstCard.rank ? secondCard.rank : rank);
        nextHands[secondCard.seat][secondCard.suit] = nextHands[secondCard.seat][secondCard.suit]
            .map((rank) => rank === secondCard.rank ? firstCard.rank : rank);
        setValidationEditorHands(formatHandsDraft(nextHands));
        setValidationEditorLead("");
        setValidationEditorFirstCard("");
        setValidationEditorSecondCard("");
        setValidationEditorError("");
    };

    const applyValidationBoardEdits = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
        event.preventDefault();
        if (validationBusy || validationHybridActive || validationBoard === null) return;
        setValidationBusy(true);
        setValidationEditorError("");
        try {
            const hands = parseHandsDraft(validationEditorHands);
            const auction = parseAuction(validationEditorAuction, context.dealer);
            const contract = deriveContract(auction);
            const nextContext = normalizeAdvisorContext({ ...context, auction }, contract);
            const openingLeader = nextPlayer(contract.declarer);
            const openingLeadCard = cardsInHand(hands[openingLeader]).find(
                (card) => cardOptionValue(card) === validationEditorLead);
            if (openingLeadCard === undefined) {
                throw new Error(`Choose an opening lead held by ${openingLeader}, the declarer's left-hand opponent.`);
            }

            const dealId = await getValidationDealId(hands);
            const selection: ValidationSelection = {
                sample: {
                    dealId,
                    contract,
                    declarerHand: hands[contract.declarer],
                    dummyHand: hands[nextPlayer(nextPlayer(contract.declarer))],
                    context: nextContext,
                    auction: auction.map((entry) => entry.call),
                    openingLead: { player: openingLeader, card: openingLeadCard },
                    eligibleDeals: validationBoard.eligibleDeals,
                },
                fullInformation: { hands },
            };
            const sourceDealId = validationBoard.sourceDealId;
            const edited = validationBoard.edited || dealId !== validationBoard.dealId ||
                contract.level !== validationBoard.contract.level ||
                contract.strain !== validationBoard.contract.strain ||
                contract.declarer !== validationBoard.contract.declarer ||
                contract.doubling !== validationBoard.contract.doubling ||
                auction.map((entry) => entry.call).join(" ") !== validationBoard.auction ||
                openingLeader !== validationBoard.openingLead.player ||
                openingLeadCard.suit !== validationBoard.openingLead.card.suit ||
                openingLeadCard.rank !== validationBoard.openingLead.card.rank;
            applyValidationSelection(selection, sourceDealId, edited, selectedValidationRecordId || sourceDealId);
            setValidationStatus(`Applied local edits to ${formatContract(contract)}; play restarted after ` +
                `${formatCard(openingLeadCard)}. The source board is ${sourceDealId.slice(0, 6)}.`);
        } catch (failure: unknown) {
            setValidationEditorError(messageFor(failure));
        } finally {
            setValidationBusy(false);
        }
    };

    const startInteractiveHybridPlay = (): void => {
        const fullInformation = validationFullInformation.current;
        const numericSeed = Number(seed);
        if (input === null || validationBoard === null || fullInformation === null) return;
        if (seed.trim() === "" || !Number.isInteger(numericSeed) || numericSeed < 0 || numericSeed > 0xffffffff) {
            setError("Enter an unsigned 32-bit integer seed before starting interactive hybrid play.");
            return;
        }

        disposeValidationDdsSession();
        setError(null);
        setPaused(false);
        setView(null);
        let ddsEngine: ReturnType<typeof createBrowserDdsEngine> | null = null;
        let ddsSession: EngineAnalysisSession | null = null;
        try {
            ddsEngine = createBrowserDdsEngine(getDdsRuntimeUrl());
            const fullDeal: SolverInput = { hands: fullInformation.hands, contract: input.contract };
            ddsSession = createDdsAnalysisSession(fullDeal, ddsEngine);
            validationDdsSession.current = { dealId: validationBoard.dealId, analysis: ddsSession };
            ddsSession = null;
            ddsEngine = null;
            validationHybridDecisionCheckpoints.current = [];
            setHistory(createValidationHybridHistory(validationBoard.openingLead));
            setValidationHybridStatus(
                `Interactive hybrid play started with the recorded opening lead ${formatPlayedCard(validationBoard.openingLead)}. ` +
                "Choose declarer/dummy cards; full-information DDS will play the defenders.",
            );
            setValidationHybridActive(true);
            console.info("[Bridge Advisor] Interactive validation hybrid started", {
                dealId: validationBoard.dealId,
                contract: formatContract(validationBoard.contract),
                openingLead: formatPlayedCard(validationBoard.openingLead),
                belief: beliefMode,
            });
        } catch (failure: unknown) {
            if (ddsSession !== null) ddsSession.dispose();
            else ddsEngine?.dispose();
            const message = messageFor(failure);
            setError(message);
            setValidationHybridStatus(`Could not start interactive hybrid play: ${message}`);
        }
    };

    const stopInteractiveHybridPlay = (): void => {
        disposeValidationDdsSession();
        setValidationHybridActive(false);
        setValidationHybridStatus("Interactive hybrid play stopped. Defender cards can now be entered manually.");
    };

    const undoPlay = (): void => {
        if (validationHybridActive) {
            const undone = undoValidationHybridDecision(validationHybridDecisionCheckpoints.current);
            if (undone === null) return;
            cancelValidationDdsTurn();
            validationHybridDecisionCheckpoints.current = undone.checkpoints;
            setHistory(undone.history);
            setValidationHybridStatus(
                "Undid the last declarer/dummy decision and all DDS defensive cards that followed.",
            );
        } else {
            setHistory(history.slice(0, -1));
        }
        setError(null);
        setView(null);
        setPaused(false);
    };

    const restartPlay = (): void => {
        setError(null);
        setView(null);
        setPaused(false);
        if (validationHybridActive && validationBoard !== null) {
            cancelValidationDdsTurn();
            validationHybridDecisionCheckpoints.current = [];
            setHistory(createValidationHybridHistory(validationBoard.openingLead));
            setValidationHybridStatus(
                `Hybrid play restarted after the recorded opening lead ${formatPlayedCard(validationBoard.openingLead)}.`,
            );
            return;
        }
        validationHybridDecisionCheckpoints.current = [];
        setHistory([]);
    };

    const play = (card: Card): void => {
        if (input === null || observation === null) return;
        try {
            const next = [...history, { player: observation.playerToMove, card }];
            const nextObservation = buildObservation(input, next);
            if (validationHybridActive && isDeclarerSide(observation.playerToMove, input.contract)) {
                validationHybridDecisionCheckpoints.current = recordValidationHybridDecision(
                    validationHybridDecisionCheckpoints.current, history,
                );
            }
            setError(null);
            setPaused(false);
            setHistory(next);
            if (validationHybridActive) {
                if (nextObservation.isComplete) {
                    const made = nextObservation.declarerTricksWon >= input.contract.level + 6;
                    setValidationHybridStatus(
                        `Hybrid play complete: ${nextObservation.declarerTricksWon} declarer tricks; ${made ? "contract made" : "contract set"}. Undo a decision or restart from the recorded opening lead, or stop hybrid play.`,
                    );
                } else if (isDeclarerSide(nextObservation.playerToMove, input.contract)) {
                    setValidationHybridStatus("Your card was played. The model will analyze the next declarer/dummy decision.");
                } else {
                    setValidationHybridStatus("Your card was played. Full-information DDS will choose the defender's card.");
                }
            }
        } catch (failure: unknown) {
            setError(messageFor(failure));
        }
    };

    const downloadFeatures = (): void => {
        if (input === null) return;
        try {
            const features = buildBeliefFeatures(input, history);
            const url = URL.createObjectURL(new Blob([JSON.stringify(features, null, 2)], { type: "application/json" }));
            const link = document.createElement("a");
            link.href = url;
            link.download = "bridge-belief-features-v1.json";
            try {
                link.click();
            } finally {
                window.setTimeout(() => URL.revokeObjectURL(url), 0);
            }
            setError(null);
        } catch (failure: unknown) {
            setError(messageFor(failure));
        }
    };

    return (
        <section className="advisor-workspace" aria-labelledby="advisor-title">
            <div className="page-heading">
                <div>
                    <p className="eyebrow">IMPERFECT INFORMATION</p>
                    <h1 id="advisor-title">Single-dummy advisor</h1>
                    <p className="page-description">The advisor sees declarer, dummy and public play. Record actual defender cards manually, or use validation hybrid play to let full-information DDS choose the defense.</p>
                </div>
                <div className="page-tag">Library DDS + Monte Carlo</div>
            </div>
            <p className="advisor-disclaimer">
                <strong>Belief inference:</strong> choose uniform hard constraints or the bundled mixed-system auction-and-play model.
                The human-play model is a research pilot; conventions remain probabilistic and mixed systems are ambiguous.
                Estimates assume double-dummy continuation in each sample, not a guaranteed playable strategy.
            </p>
            <section className="panel advisor-setup advisor-validation-picker" aria-labelledby="advisor-validation-title">
                <h2 id="advisor-validation-title">Test with a validation deal</h2>
                <p>Pick from bundled bridge records or choose your own prepared dataset folder. Selected local files stay in your browser and are never uploaded.</p>
                <input
                    ref={validationDirectoryInput}
                    id="advisor-validation-folder"
                    type="file"
                    multiple
                    hidden
                    aria-label="Local prepared validation dataset files"
                    disabled={validationHybridActive || pendingCopiedBoard !== null}
                    onChange={onValidationFolderChange}
                />
                <div className="play-controls">
                    <button type="button" disabled={validationBusy || validationHybridActive || pendingCopiedBoard !== null} onClick={chooseValidationFolder}>Choose prepared dataset folder</button>
                    <button type="button" disabled={validationBusy || validationHybridActive || pendingCopiedBoard !== null}
                        onClick={() => { void pickValidationBoard(); }}>Pick random validation board</button>
                </div>
                {pendingCopiedBoard !== null && copiedBoardOpeningLeader !== null && (
                    <div className="advisor-validation-selection advisor-copied-board">
                        <h3>Copied board ready</h3>
                        <p className="advisor-copied-contract">{formatContract(pendingCopiedBoard.contract)}</p>
                        <p>
                            Declarer {pendingCopiedBoard.contract.declarer} · {pendingCopiedBoard.dealer} dealer ·
                            {" "}{vulnerabilityLabels[pendingCopiedBoard.vulnerability]}
                        </p>
                        <p className="advisor-copied-auction">
                            Auction: <code>{pendingCopiedBoard.auction ?? "No complete matching auction copied."}</code>
                        </p>
                        <p className="advisor-help">
                            Choose the opening lead from {copiedBoardOpeningLeader} to start after the lead.
                            The full deal stays local for validation; the advisor sees only declarer/dummy
                            hands and public context.
                        </p>
                        <label htmlFor="advisor-copied-opening-lead">
                            Opening lead held by {copiedBoardOpeningLeader}
                            <select
                                id="advisor-copied-opening-lead"
                                value={copiedOpeningLead}
                                disabled={validationBusy || validationHybridActive}
                                onChange={(event) => setCopiedOpeningLead(event.currentTarget.value)}
                            >
                                <option value="">Choose the opening lead to test</option>
                                {copiedBoardLeadOptions.map((card) => (
                                    <option
                                        key={cardOwnerOption(copiedBoardOpeningLeader, card)}
                                        value={cardOwnerOption(copiedBoardOpeningLeader, card)}
                                    >
                                        {formatCard(card)}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <div className="play-controls">
                            <button
                                type="button"
                                disabled={validationBusy || validationHybridActive || copiedOpeningLead === ""}
                                onClick={() => { void loadCopiedBoard(); }}
                            >
                                Load copied board
                            </button>
                            <button
                                type="button"
                                disabled={validationBusy || validationHybridActive}
                                onClick={() => setPendingCopiedBoard(null)}
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                )}
                {validationDealIndex !== null && (
                    <div className="advisor-validation-selection">
                        <label className="advisor-validation-search" htmlFor="advisor-validation-search">
                            Search by contract, deal ID, auction, or opening lead
                            <input id="advisor-validation-search" type="search" value={validationDealFilter}
                                disabled={validationBusy || validationHybridActive || pendingCopiedBoard !== null}
                                onChange={(event) => setValidationDealFilter(event.currentTarget.value)}
                                placeholder="For example: 2S, an auction, or a deal ID prefix" autoComplete="off" />
                        </label>
                        <p className="advisor-help">
                            {matchingValidationDeals.count.toLocaleString()} matching board scenarios, sorted by final contract, deal ID, auction, and opening lead.
                            The list shows up to 250 results and keeps the selected scenario visible; search by deal ID, auction, or opening lead.
                        </p>
                        <label className="advisor-validation-select" htmlFor="advisor-validation-deal">
                            Validation board
                            <select id="advisor-validation-deal"
                                value={selectedValidationDealIsVisible ? selectedValidationRecordId : ""}
                                disabled={validationBusy || validationHybridActive || pendingCopiedBoard !== null ||
                                    matchingValidationDeals.count === 0}
                                onChange={(event) => setSelectedValidationRecordId(event.currentTarget.value)}>
                                <option value="">Choose a matching board scenario</option>
                                {visibleValidationDeals.map((option) => (
                                    <option key={option.recordId} value={option.recordId}
                                        title={`Deal ID: ${option.dealId}; auction: ${option.auction.join(" ")}; ` +
                                            `opening lead: ${formatPlayedCard(option.openingLead)}`}>
                                        {validationDealOptionLabel(option)}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <div className="play-controls">
                            <button type="button"
                                disabled={validationBusy || validationHybridActive || pendingCopiedBoard !== null ||
                                    !selectedValidationDealIsVisible}
                                onClick={() => { void loadSelectedValidationDeal(); }}>
                                Load selected board
                            </button>
                        </div>
                        {selectedValidationDeal !== undefined && (
                            <p className="advisor-help">
                                Selected: {validationDealOptionLabel(selectedValidationDeal)}. Full deal ID: {selectedValidationDeal.dealId}.
                            </p>
                        )}
                    </div>
                )}
                <p role="status" aria-live="polite">{validationStatus}</p>
                <label className="advisor-dds-toggle advisor-validation-reveal-toggle">
                    <input id="advisor-reveal-remaining-defender-cards" type="checkbox" role="switch"
                        checked={showValidationRemainingCards} disabled={!hasValidationFullInformation}
                        aria-controls="advisor-validation-reveal"
                        onChange={(event) => setShowValidationRemainingCards(event.currentTarget.checked)} />
                    <span className="advisor-dds-switch" aria-hidden="true" />
                    <span>Show actual remaining defender cards</span>
                </label>
                <p className="advisor-help">
                    Enabled only after loading a validation board; this reveals the deal's remaining hidden cards for comparison.
                </p>
                {validationBoard !== null && <p className="advisor-help">
                    Deal ID: <code>{validationBoard.dealId}</code>
                    {validationBoard.edited && <> (edited from <code>{validationBoard.sourceDealId}</code>)</>}.
                    {formatContract(validationBoard.contract)}; opening lead {formatPlayedCard(validationBoard.openingLead)}.
                    Auction: {validationBoard.auction || "Not provided"}. The advisor receives only declarer/dummy hands and public context; actual defender hands stay separate and are shown only when the validation reveal is enabled.
                </p>}
                {validationBoard !== null && <p className="advisor-help">
                    Interactive hybrid play starts from the recorded opening lead. You choose cards for declarer/dummy using the model's advice; DDS sees the full deal and automatically chooses every defender card. The model still receives only the two visible hands and public play.
                </p>}
                {validationBoard !== null && !editingValidationBoard && (
                    <div className="play-controls">
                        {validationHybridActive
                            ? <button type="button" onClick={stopInteractiveHybridPlay}>Stop interactive hybrid play</button>
                            : <button type="button" disabled={input === null || validationFullInformation.current === null}
                                onClick={startInteractiveHybridPlay}>Start interactive hybrid play</button>}
                        {!validationHybridActive && <button type="button" disabled={validationBusy}
                            onClick={beginValidationBoardEdit}>Edit cards and auction</button>}
                    </div>
                )}
                {validationHybridStatus !== "" && <p role="status" aria-live="polite">{validationHybridStatus}</p>}
                {editingValidationBoard && validationBoard !== null && (
                    <form className="advisor-validation-editor" onSubmit={(event) => { void applyValidationBoardEdits(event); }}>
                        <h3>Edit cards and auction</h3>
                        <p>Changes stay in this browser. You can edit each hand directly or exchange cards between two players. Applying the edits validates a complete 52-card deal, derives the contract from the auction, and restarts play from a lead held by the declarer's left-hand opponent.</p>
                        <div className="advisor-validation-hands">
                            {DIRECTIONS.map((seat) => (
                                <label key={seat} htmlFor={`advisor-validation-hand-${seat.toLowerCase()}`}>
                                    {seat}'s hand
                                    <textarea id={`advisor-validation-hand-${seat.toLowerCase()}`} rows={3}
                                        value={validationEditorHands[seat]}
                                        onChange={(event) => {
                                            const value = event.currentTarget.value;
                                            setValidationEditorHands((current) => ({ ...current, [seat]: value }));
                                            setValidationEditorLead("");
                                            setValidationEditorError("");
                                        }}
                                        placeholder="AKQ.JT9.876.5432" autoComplete="off" spellCheck={false} />
                                </label>
                            ))}
                        </div>
                        {validationEditorHandsResult.error !== null && (
                            <p className="advisor-error" role="alert">{validationEditorHandsResult.error}</p>
                        )}
                        <div className="advisor-validation-editor-fields">
                            <label htmlFor="advisor-validation-auction">
                                Auction
                                <textarea id="advisor-validation-auction" rows={3}
                                    value={validationEditorAuction}
                                    onChange={(event) => {
                                        setValidationEditorAuction(event.currentTarget.value);
                                        setValidationEditorError("");
                                    }}
                                    placeholder="1NT Pass Pass Pass" autoComplete="off" spellCheck={false} />
                            </label>
                            <label htmlFor="advisor-validation-opening-lead">
                                Opening lead{validationEditorOpeningLeader === null ? "" : ` (${validationEditorOpeningLeader})`}
                                <select id="advisor-validation-opening-lead"
                                    value={validationEditorLeadOptions.some((card) =>
                                        cardOptionValue(card) === validationEditorLead) ? validationEditorLead : ""}
                                    disabled={validationEditorLeadOptions.length === 0}
                                    onChange={(event) => {
                                        setValidationEditorLead(event.currentTarget.value);
                                        setValidationEditorError("");
                                    }}>
                                    <option value="">Choose a legal lead</option>
                                    {validationEditorLeadOptions.map((card) => (
                                        <option key={cardOptionValue(card)} value={cardOptionValue(card)}>
                                            {formatCard(card)}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        </div>
                        {validationEditorAuctionResult.error !== null && (
                            <p className="advisor-error" role="alert">{validationEditorAuctionResult.error}</p>
                        )}
                        <div className="advisor-validation-swap">
                            <label htmlFor="advisor-validation-swap-first">
                                First card
                                <select id="advisor-validation-swap-first"
                                    value={validationEditorFirstCard}
                                    disabled={validationEditorHandsResult.hands === null}
                                    onChange={(event) => setValidationEditorFirstCard(event.currentTarget.value)}>
                                    <option value="">Choose a card</option>
                                    {validationEditorHandsResult.hands !== null && DIRECTIONS.map((seat) => (
                                        <optgroup key={seat} label={seat}>
                                            {cardsInHand(validationEditorHandsResult.hands[seat]).map((card) => (
                                                <option key={cardOwnerOption(seat, card)} value={cardOwnerOption(seat, card)}>
                                                    {formatCard(card)}
                                                </option>
                                            ))}
                                        </optgroup>
                                    ))}
                                </select>
                            </label>
                            <label htmlFor="advisor-validation-swap-second">
                                Second card
                                <select id="advisor-validation-swap-second"
                                    value={validationEditorSecondCard}
                                    disabled={validationEditorHandsResult.hands === null}
                                    onChange={(event) => setValidationEditorSecondCard(event.currentTarget.value)}>
                                    <option value="">Choose a card</option>
                                    {validationEditorHandsResult.hands !== null && DIRECTIONS.map((seat) => (
                                        <optgroup key={seat} label={seat}>
                                            {cardsInHand(validationEditorHandsResult.hands[seat]).map((card) => (
                                                <option key={cardOwnerOption(seat, card)} value={cardOwnerOption(seat, card)}>
                                                    {formatCard(card)}
                                                </option>
                                            ))}
                                        </optgroup>
                                    ))}
                                </select>
                            </label>
                            <button type="button"
                                disabled={validationEditorHandsResult.hands === null ||
                                    parseCardOwnerOption(validationEditorFirstCard) === null ||
                                    parseCardOwnerOption(validationEditorSecondCard) === null ||
                                    parseCardOwnerOption(validationEditorFirstCard)?.seat ===
                                        parseCardOwnerOption(validationEditorSecondCard)?.seat}
                                onClick={swapValidationEditorCards}>Swap selected cards</button>
                        </div>
                        {validationEditorError !== "" && <p className="advisor-error" role="alert">{validationEditorError}</p>}
                        <div className="play-controls">
                            <button type="submit"
                                disabled={validationBusy || validationEditorHandsResult.hands === null ||
                                    validationEditorAuctionResult.contract === null ||
                                    !validationEditorLeadOptions.some((card) =>
                                        cardOptionValue(card) === validationEditorLead)}>
                                Apply edits and restart play
                            </button>
                            <button type="button" disabled={validationBusy} onClick={() => {
                                setEditingValidationBoard(false);
                                setValidationEditorError("");
                            }}>Cancel</button>
                        </div>
                    </form>
                )}
            </section>
            {error !== null && <p className="advisor-error" role="alert">{error}</p>}
            {input === null && pendingCopiedBoard === null ? (
                <form className="panel advisor-setup" onSubmit={start}>
                    <h2>Enter the two visible hands</h2>
                    <p>Use Spades.Hearts.Diamonds.Clubs notation, T for ten, and - for a void. Each original hand must contain 13 cards.</p>
                    <div className="advisor-fields">
                        <label htmlFor="advisor-declarer">Declarer
                            <select id="advisor-declarer" value={contract.declarer} onChange={(event) => {
                                const seat = DIRECTIONS.find((value) => value === event.target.value);
                                if (seat !== undefined) setContract({ ...contract, declarer: seat });
                            }}>{DIRECTIONS.map((seat) => <option key={seat}>{seat}</option>)}</select>
                        </label>
                        <label htmlFor="advisor-level">Level
                            <select id="advisor-level" value={contract.level} onChange={(event) => setContract({ ...contract, level: Number(event.target.value) })}>
                                {[1, 2, 3, 4, 5, 6, 7].map((level) => <option key={level}>{level}</option>)}
                            </select>
                        </label>
                        <label htmlFor="advisor-strain">Strain
                            <select id="advisor-strain" value={contract.strain} onChange={(event) => {
                                const strain = strains.find((value) => value === event.target.value);
                                if (strain !== undefined) setContract({ ...contract, strain });
                            }}>{strains.map((strain) => <option key={strain} value={strain}>{strain === "no-trump" ? "No trump" : strain}</option>)}</select>
                        </label>
                        <label htmlFor="advisor-doubling">Doubling
                            <select id="advisor-doubling" value={contract.doubling} onChange={(event) => {
                                const doubling = doublingOptions.find((value) => value === event.target.value);
                                if (doubling !== undefined) setContract({ ...contract, doubling });
                            }}>{doublingOptions.map((doubling) => <option key={doubling}>{doubling}</option>)}</select>
                        </label>
                    </div>
                    <label className="advisor-hand-input" htmlFor="advisor-own-hand">{contract.declarer}'s original hand (declarer)
                        <input id="advisor-own-hand" value={declarerText} onChange={(event) => setDeclarerText(event.target.value)} placeholder="AKQ.JT9.876.5432" autoComplete="off" spellCheck={false} required />
                    </label>
                    <label className="advisor-hand-input" htmlFor="advisor-dummy-hand">{getDummy(contract.declarer)}'s original hand (dummy)
                        <input id="advisor-dummy-hand" value={dummyText} onChange={(event) => setDummyText(event.target.value)} placeholder="JT9.AKQ.5432.876" autoComplete="off" spellCheck={false} required />
                    </label>
                    <AdvisorContextFields value={context} auctionText={auctionText} onChange={setContext} onAuctionChange={setAuctionText} />
                    <div className="play-controls">
                        <button type="submit">Start advisor</button>
                        <button type="button" disabled={validationBusy || validationHybridActive}
                            onClick={() => { void loadExampleHands(); }}>Load example hands</button>
                    </div>
                    <p className="advisor-help">Loads a random bundled deal with its dealer, vulnerability and complete auction. No defender hand is exposed to the advisor.</p>
                </form>
            ) : input === null ? null : observation !== null && (
                <div className="panel advisor-play">
                    <div className="play-heading">
                        <div>
                            <h2>{formatContract(input.contract)}</h2>
                            <p>{observation.isComplete ? "Play complete" : `${observation.playerToMove} to play`} | Declarer {observation.declarerTricksWon}, defenders {observation.defenderTricksWon} | {history.length}/52 cards</p>
                        </div>
                        <div className="play-controls">
                            <button type="button" disabled={!canUndo} onClick={undoPlay}>
                                {validationHybridActive ? "Undo last declarer/dummy decision" : "Undo one card"}
                            </button>
                            <button type="button" disabled={!canRestart} onClick={restartPlay}>Restart play</button>
                            <button type="button" disabled={validationHybridActive} onClick={() => {
                                disposeValidationDdsSession();
                                setValidationHybridStatus("");
                                setInput(null);
                                setError(null);
                                validationFullInformation.current = null;
                                setValidationBoard(null);
                            }}>Edit visible hands</button>
                            <button type="button" disabled={!controlled || observation.isComplete} onClick={downloadFeatures}>Download model features</button>
                        </div>
                    </div>
                    <details className="advisor-context">
                        <summary>Auction context</summary>
                        <p className="advisor-help">{beliefMode === "uniform" ?
                            "Uniform baseline active; this context is recorded but not used to weight deals. No trained model is loaded." :
                            "Learned mode uses the dealer, vulnerability, auction and public play."}</p>
                        <p>Dealer: {observation.context.dealer ?? "Unknown"} | Vulnerability: {vulnerabilityLabels[observation.context.vulnerability]}</p>
                        <p>Auction: {observation.context.auction.map((entry) => `${entry.player}: ${entry.call}`).join(" | ") || "Unknown"}</p>
                    </details>
                    <div className="advisor-visible-hands">
                        {[
                            { seat: input.contract.declarer, hand: observation.declarerHand, role: "Declarer" },
                            { seat: observation.dummy, hand: observation.dummyHand, role: "Dummy" },
                        ].map(({ seat, hand, role }) => (
                            <section key={seat} className={`play-hand ${seat === observation.playerToMove ? "is-active" : ""}`} aria-label={`${seat} ${role} hand`}>
                                <h3>{seat} <span>{role}</span></h3>
                                {SUITS.map((suit) => (
                                    <div key={suit} className="advisor-suit-row"><span>{suit}</span>
                                        {[...RANKS].reverse().filter((rank) => hand[suit].includes(rank)).map((rank) => {
                                            const card = { suit, rank };
                                            const key = cardKey(card);
                                            return <button type="button" key={key} className={[
                                                "advisor-card",
                                                seat === observation.playerToMove && recommended.has(key) ? "is-recommended" : "",
                                                ddsRecommended.has(key) ? "is-dds-recommended" : "",
                                            ].filter(Boolean).join(" ")}
                                                disabled={seat !== observation.playerToMove || !playableKeys.has(key)}
                                                aria-label={`Play ${formatCard(card)} from ${seat}`} onClick={() => play(card)}>{formatCard(card)}</button>;
                                        })}
                                        {hand[suit].length === 0 && <span className="advisor-void">-</span>}
                                    </div>
                                ))}
                            </section>
                        ))}
                    </div>
                    {showValidationRemainingCards && hasValidationFullInformation && input !== null && (
                        <section className="advisor-validation-reveal" id="advisor-validation-reveal"
                            role="region" aria-labelledby="advisor-validation-reveal-title">
                            <h3 id="advisor-validation-reveal-title">Actual remaining defender cards</h3>
                            {validationHistoryConflicts
                                ? <p role="status">The recorded play conflicts with this validation deal, so its remaining defender cards cannot be shown.</p>
                                : <div className="advisor-visible-hands">
                                    {validationRemainingHands.map(({ seat, hand }) => {
                                        if (hand === null) return null;
                                        return <section key={seat} className="play-hand advisor-validation-hand"
                                            aria-label={`${seat} Defender hand`}>
                                            <h3>{seat} <span>Defender</span></h3>
                                            {SUITS.map((suit) => (
                                                <div key={suit} className="advisor-suit-row"><span>{suit}</span>
                                                    {[...RANKS].reverse().filter((rank) => hand[suit].includes(rank)).map((rank) => {
                                                        const card = { suit, rank };
                                                        return <span key={cardKey(card)} className="advisor-card advisor-card-static">
                                                            {formatCard(card)}
                                                        </span>;
                                                    })}
                                                    {hand[suit].length === 0 && <span className="advisor-void">-</span>}
                                                </div>
                                            ))}
                                        </section>;
                                    })}
                                </div>}
                        </section>
                    )}
                    <div className="advisor-public-trick" aria-live="polite">
                        <strong>{observation.currentTrick.length > 0 ? "Current trick" : "Last trick"}:</strong>{" "}
                        {(observation.currentTrick.length > 0 ? observation.currentTrick : observation.lastTrick).map(formatPlayedCard).join(" | ") || "Awaiting the opening lead"}
                    </div>
                    <section className="advisor-play-history" aria-labelledby="advisor-history-title">
                        <div className="advisor-play-history-heading">
                            <h3 id="advisor-history-title">Public play history</h3>
                            <p>{history.length}/52 cards · {observation.declarerTricksWon} declarer tricks · {observation.defenderTricksWon} defender tricks</p>
                        </div>
                        {trickHistory.length === 0
                            ? <p className="advisor-play-history-empty">No cards have been recorded yet.</p>
                            : <ol className="advisor-history-tricks">
                                {trickHistory.map(({ number, plays, winner }) => (
                                    <li key={number} className={`advisor-history-trick ${winner === null ? "is-in-progress" : ""}`}>
                                        <div className="advisor-history-trick-heading">
                                            <strong>Trick {number}</strong>
                                            <span>{winner === null ? `In progress · ${plays.length}/4 cards` : `Taken by ${winner}`}</span>
                                        </div>
                                        <ol className="advisor-history-cards">
                                            {plays.map((entry, index) => (
                                                <li key={`${entry.player}:${cardKey(entry.card)}`}
                                                    className={`advisor-history-card ${index === 0 ? "is-lead" : ""}`}>
                                                    <span className="advisor-history-card-player">{entry.player}</span>
                                                    <strong className="advisor-history-card-value">{formatCard(entry.card)}</strong>
                                                    <span className="advisor-history-card-order">{index === 0 ? "Lead" : `Play ${index + 1}`}</span>
                                                </li>
                                            ))}
                                        </ol>
                                    </li>
                                ))}
                            </ol>}
                    </section>
                    {!controlled && !observation.isComplete && validationHybridActive && (
                        <p className="advisor-help" role="status">
                            Full-information DDS is choosing {observation.playerToMove}'s defensive card. The advisor will receive only the resulting public play.
                        </p>
                    )}
                    {!controlled && !observation.isComplete && !validationHybridActive && (
                        <section className="play-hand advisor-observed-hand is-active"
                            aria-label={`Record ${observation.playerToMove}'s observed ${history.length === 0 ? "opening lead" : "card"}`}>
                            <h3>Record {observation.playerToMove}'s observed {history.length === 0 ? "opening lead" : "card"}
                                <span>{observation.playerToMove} · Defender</span></h3>
                            <p className="advisor-help">
                                Click the card {observation.playerToMove} actually played. Only unseen cards that could still belong to this defender are shown. Follow-suit is not filtered because the hidden hand is unknown; suits this defender has already shown void in are excluded.
                            </p>
                            {SUITS.map((suit) => {
                                const suitCards = playable.filter((card) => card.suit === suit);
                                return (
                                    <div key={suit} className="advisor-suit-row"><span>{suit}</span>
                                        {suitCards.map((card) => (
                                            <button type="button" key={cardKey(card)} className="advisor-card"
                                                aria-label={`Record ${formatCard(card)} played by ${observation.playerToMove}`}
                                                onClick={() => play(card)}>{formatCard(card)}</button>
                                        ))}
                                        {suitCards.length === 0 && <span className="advisor-void">-</span>}
                                    </div>
                                );
                            })}
                        </section>
                    )}
                    {controlled && !observation.isComplete && (
                        <section className="advisor-analysis" aria-labelledby="advisor-analysis-title">
                            <h3 id="advisor-analysis-title">DD-based make estimates</h3>
                            <p className="advisor-help">{beliefMode === "uniform" ?
                                "Belief model: uniform hard constraints. Auction context is not used." :
                                "Belief model: learned joint hidden-card allocations. Missing assets or context cause an explicit error, never a silent uniform fallback."}{" "}
                                Feature downloads contain only visible hands and public information.</p>
                            <p className="advisor-help">The baseline evaluates each sampled deal with full double-dummy continuation. This is a useful benchmark, but it can assume future declarer choices know the hidden cards.</p>
                            <div className="advisor-fields">
                                <label htmlFor="advisor-belief-model">Belief model
                                    <select id="advisor-belief-model" value={beliefMode} onChange={(event) => {
                                        if (event.target.value === "uniform" || event.target.value === "learned") {
                                            setBeliefMode(event.target.value);
                                            setPaused(false);
                                            setSplitDiagnosticsOpen(false);
                                        }
                                    }}>
                                        <option value="uniform">Uniform hard constraints</option>
                                        <option value="learned">Learned mixed-system model</option>
                                    </select>
                                </label>
                                <label htmlFor="advisor-samples">Samples (1-1000)
                                    <input id="advisor-samples" type="number" min={1} max={1000} step={1}
                                        inputMode="numeric" required value={samplesInput}
                                        aria-invalid={samplesInputError !== null}
                                        aria-describedby={samplesInputError !== null ? "advisor-samples-error" : undefined}
                                        onChange={(event) => {
                                            setSamplesInput(event.target.value);
                                            setSamplesInputDirty(true);
                                            setSamplesInputError(null);
                                            setView(null);
                                            setPaused(true);
                                        }}
                                        onBlur={commitSamplesInput}
                                        onKeyDown={(event) => {
                                            if (event.key === "Enter") {
                                                event.preventDefault();
                                                event.currentTarget.blur();
                                            }
                                        }} />
                                </label>
                                {samplesInputError !== null &&
                                    <p id="advisor-samples-error" role="alert" className="advisor-error">{samplesInputError}</p>}
                                <label htmlFor="advisor-seed">Random seed
                                    <input id="advisor-seed" inputMode="numeric" value={seed} onChange={(event) => { setSeed(event.target.value); setPaused(false); }} />
                                </label>
                                <div className="play-controls">
                                    {currentView?.pending && <button type="button" onClick={() => setPaused(true)}>Pause analysis</button>}
                                    {(paused || currentView?.error !== undefined) && <button type="button" onClick={() => { setPaused(false); setRetry(retry + 1); }}>Resume analysis</button>}
                                    <button type="button" disabled={top === undefined} onClick={() => { if (top !== undefined) play(top.card); }}>Play current recommendation</button>
                                </div>
                            </div>
                            <div className="advisor-dds-comparison">
                                <label className="advisor-dds-toggle">
                                    <input type="checkbox" role="switch" checked={ddsAutoEnabled}
                                        disabled={!hasValidationFullInformation}
                                        onChange={(event) => setDdsAutoEnabled(event.currentTarget.checked)} />
                                    <span className="advisor-dds-switch" aria-hidden="true" />
                                    <span>Automatically update DDS perfect-information suggestions</span>
                                </label>
                                <p className="advisor-help">
                                    {hasValidationFullInformation
                                        ? "DDS uses all four hands, including both defenders' hidden cards; this is a perfect-information benchmark. When enabled, it recalculates at each declarer/dummy decision. The model still sees only declarer, dummy and public play. Orange marks the model's recommendation; a blue inset border marks DDS-optimal card(s)."
                                        : "Pick a bundled example or complete local validation deal to enable automatic comparison. Manual hand entry has no hidden defender cards for DDS to use."}
                                </p>
                                {ddsAutoEnabled && ddsPending && <p className="advisor-dds-status" aria-live="polite">
                                    Recalculating this position with full-information DDS...
                                </p>}
                                {currentDdsError !== null && <p className="advisor-error" role="alert">
                                    Could not calculate the perfect-information DDS suggestion: {currentDdsError}
                                </p>}
                                {currentDdsView !== null && <p className="advisor-dds-status" aria-live="polite">
                                    DDS-optimal card{currentDdsView.recommendedCards.length === 1 ? "" : "s"}:{" "}
                                    <strong>{currentDdsView.recommendedCards.map(formatCard).join(", ")}</strong>.{" "}
                                    With both defender hands known, declarer can make {currentDdsView.optimalDeclarerTricks} trick{currentDdsView.optimalDeclarerTricks === 1 ? "" : "s"} total;
                                    {" "}{input.contract.level + 6} are required for {formatContract(input.contract)}.
                                </p>}
                            </div>
                            {currentView?.error !== undefined && <p className="advisor-error" role="alert">{currentView.error}</p>}
                            <p role="status">{paused ? "Analysis paused." : currentView?.error !== undefined ? "Analysis failed." : currentView?.pending ? beliefMode === "learned" ? "Loading model / sampling deals..." : "Analyzing compatible deals..." : advice?.complete ? "Analysis complete." : "Preparing analysis..."}{" "}
                                {advice !== undefined
                                    ? `${advice.samples}/${advice.requestedSamples} samples in ${(advice.elapsedMilliseconds / 1000).toFixed(2)}s.`
                                    : currentView?.pending
                                        ? `0/${samples} DDS samples complete; ${beliefMode === "learned" ? "model loading and deal preparation" : "deal preparation"} happens first.`
                                        : ""}
                            </p>
                            {currentView?.pending && <p className="advisor-help">
                                Playing a card now cancels this position's unfinished estimate. Wait for the sample count to reach {samples}/{samples} to see its recommendation.
                            </p>}
                            <progress max={samples} value={advice?.samples ?? 0} aria-label="Completed Monte Carlo samples" />
                            {advice?.model === "learned-joint" && <p className="advisor-help">
                                Model: {advice.modelId} v{advice.modelVersion}. Sampling: {advice.samplingMethod === "learned-direct"
                                    ? "model-guided draws (equal weights)" : "uniform proposal with importance weights"}.
                                {" "}Effective sample size: {advice.effectiveSampleSize?.toFixed(1)} / {advice.samples}.
                                {" "}{advice.modelNotice}
                            </p>}
                            {advice?.warning !== undefined && <p role="alert" className="advisor-error">{advice.warning}</p>}
                            {advice !== undefined && (
                                <div className="advisor-table-scroll">
                                    <table className="advisor-results">
                                        <caption>All legal cards on the same sampled deals; make probability first, expected tricks second.</caption>
                                        <thead><tr><th>Card</th><th>Make estimate</th><th>Expected tricks</th><th>{advice.intervalKind === "importance-asymptotic" ? "Approx. 95% weighted interval" : "95% sampling interval"}</th></tr></thead>
                                        <tbody>{advice.candidates.map((candidate) => (
                                            <tr key={cardKey(candidate.card)} className={[
                                                recommended.has(cardKey(candidate.card)) ? "is-recommended" : "",
                                                ddsRecommended.has(cardKey(candidate.card)) ? "is-dds-recommended" : "",
                                            ].filter(Boolean).join(" ")}>
                                                <td><button type="button" className="quiet-button" aria-label={`Play evaluated ${formatCard(candidate.card)}`} onClick={() => play(candidate.card)}>{formatCard(candidate.card)}</button></td>
                                                <td>{percent(candidate.makeProbability)}</td><td>{candidate.expectedTricks.toFixed(2)}</td>
                                                <td>{`${percent(candidate.samplingInterval[0])} - ${percent(candidate.samplingInterval[1])}`}</td>
                                            </tr>
                                        ))}</tbody>
                                    </table>
                                </div>
                            )}
                            {advice !== undefined && (
                                <details className="advisor-split-diagnostics" open={splitDiagnosticsOpen}
                                    onToggle={(event) => setSplitDiagnosticsOpen(event.currentTarget.open)}>
                                    <summary>Explore DDS estimates by suit split</summary>
                                    <p className="advisor-help">
                                        Choose any suit; the contract's trump is selected by default, or spades for no-trump. Bars show each split's share of analysis weight
                                        (equal-weight sampling reduces this to sample frequency).{" "}
                                        DDS sees each sampled full deal, so these are diagnostic results and do not change the overall ranking.
                                    </p>
                                    <label className="advisor-split-suit" htmlFor="advisor-split-suit">Suit to inspect
                                        <select id="advisor-split-suit" value={selectedDiagnosticSuit} onChange={(event) => {
                                            const suit = SUITS.find((candidate) => candidate === event.target.value);
                                            if (suit !== undefined) setDiagnosticSuit(suit);
                                        }}>
                                            {SUITS.map((suit) => <option key={suit} value={suit}>{suitNames[suit]}</option>)}
                                        </select>
                                    </label>
                                    <div className="advisor-split-distribution" role="list" aria-label={`${suitNames[selectedDiagnosticSuit]} split distribution`}>
                                        {advice.candidates[0]?.suitSplitEstimates
                                            .filter((split) => split.suit === selectedDiagnosticSuit)
                                            .map((split) => (
                                                <div className="advisor-split-distribution-row" role="listitem"
                                                    key={`${split.firstDefender}-${split.firstSuitCards}-${split.secondSuitCards}`}>
                                                    <span>{formatSuitSplit(split)}</span>
                                                    <progress max={1} value={split.weightShare}
                                                        aria-label={`${formatSuitSplit(split)} analysis weight share`} />
                                                    <strong>{percent(split.weightShare)}</strong>
                                                    <small>{split.sampleCount} samples / {split.effectiveSampleSize.toFixed(1)} ESS</small>
                                                </div>
                                            ))}
                                    </div>
                                    <h4>Most likely holder of each unseen card</h4>
                                    <p className="advisor-help">
                                        Each cell shows the more likely defender (or an even split) and the probability. Lighter shading is 50%; darker shading is 100%.
                                        A dash marks a visible or already-played card. Estimates use the same normalized sample weights and are marginal, not independent.
                                    </p>
                                    <div className="advisor-card-probability-legend" role="img"
                                        aria-label="Heatmap probability scale from 50 percent, light, to 100 percent, dark">
                                        <span>50%</span><span className="advisor-card-probability-gradient" />
                                        <span>100%</span>
                                    </div>
                                    {advice.cardOwnershipEstimates.length === 0
                                        ? <p className="advisor-help">No unseen defender cards remain.</p>
                                        : <div className="advisor-table-scroll">
                                            <table className="advisor-results advisor-card-probabilities">
                                                <caption>More likely defender and ownership probability for each remaining unseen card.</caption>
                                                <thead>
                                                    <tr>
                                                        <th scope="col">Suit</th>
                                                        {[...RANKS].reverse().map((rank) => (
                                                            <th key={rank} scope="col">{rank === "T" ? "10" : rank}</th>
                                                        ))}
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {SUITS.map((suit) => (
                                                        <tr key={suit}>
                                                            <th scope="row">{suitNames[suit]}</th>
                                                            {[...RANKS].reverse().map((rank) => {
                                                                const card = { suit, rank };
                                                                const estimate = cardOwnershipByKey.get(cardKey(card));
                                                                if (estimate === undefined) {
                                                                    return (
                                                                        <td key={rank} className="advisor-card-probability-known"
                                                                            aria-label={`${formatCard(card)} is visible or played; no ownership estimate.`}>
                                                                            —
                                                                        </td>
                                                                    );
                                                                }
                                                                const holder = estimate.mostLikelyDefender ?? "Even";
                                                                const probability = percent(estimate.probability);
                                                                const holderDescription = estimate.mostLikelyDefender === null
                                                                    ? "evenly likely to belong to either defender"
                                                                    : `more likely held by ${estimate.mostLikelyDefender}`;
                                                                return (
                                                                    <td key={rank} className="advisor-card-probability-estimate"
                                                                        style={ownershipHeatmapStyle(estimate.probability)}
                                                                        aria-label={`${formatCard(card)}: ${holderDescription}, ${probability}.`}
                                                                        title={`${formatCard(card)}: ${holderDescription}, ${probability}.`}>
                                                                        <span className="advisor-card-probability-holder">{holder}</span>
                                                                        <span className="advisor-card-probability-value">{probability}</span>
                                                                    </td>
                                                                );
                                                            })}
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>}
                                </details>
                            )}
                            <p className="advisor-help">Intervals measure Monte Carlo sampling uncertainty only. {advice?.intervalKind === "importance-asymptotic"
                                ? "Importance-sampling intervals use weighted variance, not Wilson intervals; [0%, 100%] is shown when ESS or variation is insufficient. "
                                : "Uniform and model-guided equal-weight draws use Wilson intervals. "}
                                They do not cover incorrect beliefs, unmodeled signals, or the advantage of seeing all cards during DDS continuation. Playing during analysis cancels the estimate for this position; another estimate starts only if declarer or dummy is next.</p>
                        </section>
                    )}
                    <div className="advisor-public-facts">
                        {DIRECTIONS.filter((seat) => !isDeclarerSide(seat, input.contract)).map((seat) => (
                            <p key={seat}><strong>{seat}:</strong> {observation.remainingCounts[seat]} cards remaining; shown voids: {observation.voids[seat].join(", ") || "none"}</p>
                        ))}
                    </div>
                </div>
            )}
        </section>
    );
};

export default AdvisorBoard;
