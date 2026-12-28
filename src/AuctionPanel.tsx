import { useEffect, useState } from "react";
import {
    DIRECTIONS,
    type Contract,
    type Direction,
    type Hands,
} from "./bridge";
import {
    VULNERABILITIES,
    type Vulnerability,
} from "./ai/context";
import type { AuctionCallValue } from "./ai/context";
import { generateAuction, type AuctionResult } from "./auction";

const VULNERABILITY_LABELS: Record<Vulnerability, string> = {
    unknown: "Unknown",
    none: "Neither side",
    "north-south": "North / South",
    "east-west": "East / West",
    both: "Both sides",
};

const SUIT_SYMBOLS: Record<"C" | "D" | "H" | "S", string> = {
    C: "♣",
    D: "♦",
    H: "♥",
    S: "♠",
};

const formatCall = (value: AuctionCallValue): string => {
    if (value === "P") return "Pass";
    if (value === "X") return "Double";
    if (value === "XX") return "Redouble";
    const strain = value.slice(1);
    if (strain === "NT") return value;
    const suit = (["C", "D", "H", "S"] as const).find((code) => code === strain);
    return suit === undefined ? value : `${value[0]}${SUIT_SYMBOLS[suit]}`;
};

const statusLabel = (result: AuctionResult): string => {
    switch (result.status) {
        case "complete":
            return "Auction complete";
        case "passed-out":
            return "Passed out";
        case "ambiguous":
            return "Ambiguous hand";
        case "unsupported":
            return "Unsupported continuation";
    }
};

const errorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : "Auction generation failed.";

export interface AuctionPanelSnapshot {
    readonly hands: Hands | null;
    readonly dealer: Direction;
    readonly vulnerability: Vulnerability;
    readonly auction: string | null;
    readonly auctionContract: Contract | null;
}

interface AuctionPanelProps {
    readonly hands: Hands;
    readonly isReady: boolean;
    readonly onApplyContract: (contract: Contract) => void;
    readonly onSnapshotChange: (snapshot: AuctionPanelSnapshot) => void;
}

const AuctionPanel = ({
    hands, isReady, onApplyContract, onSnapshotChange,
}: AuctionPanelProps) => {
    const [dealer, setDealer] = useState<Direction>("North");
    const [vulnerability, setVulnerability] = useState<Vulnerability>("unknown");
    const [result, setResult] = useState<AuctionResult | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [contractApplied, setContractApplied] = useState(false);

    useEffect(() => {
        setResult(null);
        setError(null);
        setContractApplied(false);
        onSnapshotChange({ hands, dealer, vulnerability, auction: null, auctionContract: null });
    }, [hands, dealer, vulnerability, onSnapshotChange]);

    const handleGenerate = (): void => {
        setError(null);
        let generated: AuctionResult;
        try {
            generated = generateAuction(hands, dealer);
        } catch (generationError) {
            setResult(null);
            setContractApplied(false);
            onSnapshotChange({
                hands, dealer, vulnerability, auction: null, auctionContract: null,
            });
            setError(errorMessage(generationError));
            return;
        }

        setResult(generated);
        const generatedContract = generated.contract;
        onSnapshotChange({
            hands,
            dealer,
            vulnerability,
            auction: generatedContract === null
                ? null : generated.calls.map((step) => step.call).join(" "),
            auctionContract: generatedContract,
        });
        if (generatedContract === null) {
            setContractApplied(false);
            if (generated.status === "complete") {
                setError("The completed auction has no final contract to apply.");
            }
            return;
        }
        onApplyContract(generatedContract);
        setContractApplied(true);
    };

    return (
        <section className="panel auction-panel" aria-labelledby="auction-heading">
            <div className="panel-heading compact-heading">
                <div>
                    <p className="panel-kicker">STEP 02 · AUCTION</p>
                    <h2 id="auction-heading">Suggest an auction</h2>
                    <p className="panel-subtitle">
                        Simulate the LW 2/1 profile from the entered deal.
                    </p>
                </div>
            </div>

            <div className="auction-fields">
                <label className="auction-field" htmlFor="auction-dealer">
                    Dealer
                    <select
                        id="auction-dealer"
                        className="contract-select"
                        value={dealer}
                        onChange={(event) => {
                            const selected = DIRECTIONS.find((seat) => seat === event.target.value);
                            if (selected !== undefined) setDealer(selected);
                        }}
                    >
                        {DIRECTIONS.map((seat) => <option key={seat}>{seat}</option>)}
                    </select>
                </label>
                <label className="auction-field" htmlFor="auction-vulnerability">
                    Vulnerability
                    <select
                        id="auction-vulnerability"
                        className="contract-select"
                        value={vulnerability}
                        onChange={(event) => {
                            const selected = VULNERABILITIES.find((entry) => entry === event.target.value);
                            if (selected !== undefined) setVulnerability(selected);
                        }}
                    >
                        {VULNERABILITIES.map((entry) => (
                            <option key={entry} value={entry}>{VULNERABILITY_LABELS[entry]}</option>
                        ))}
                    </select>
                </label>
            </div>

            <p className="auction-scope-note">
                Covers supported constructive rules and selected competitive auctions. Vulnerability
                is recorded for context; the implemented handbook ranges are not vulnerability-adjusted.
            </p>
            <button
                type="button"
                className="solve-button auction-generate-button"
                disabled={!isReady}
                onClick={handleGenerate}
            >
                <span>Generate auction</span>
                <span aria-hidden="true">→</span>
            </button>
            {!isReady && (
                <p className="auction-help">
                    Complete and validate all four hands before generating an auction.
                </p>
            )}
            {error !== null && <p className="auction-error" role="alert">{error}</p>}

            {result !== null && (
                <section
                    className={`auction-result ${result.status}`}
                    aria-label="Generated auction"
                    aria-live="polite"
                >
                    <div className="auction-result-heading">
                        <strong>{statusLabel(result)}</strong>
                        <span>{dealer} dealer · {VULNERABILITY_LABELS[vulnerability]}</span>
                    </div>
                    <p className="auction-result-message">{result.message}</p>
                    {contractApplied && (
                        <p className="auction-applied-note" role="status">
                            {result.status === "complete"
                                ? "Final contract applied to Step 03 · Contract."
                                : "Available contract applied to Step 03 · Contract."}
                        </p>
                    )}
                    {result.calls.length > 0 && (
                        <ol className="auction-call-list">
                            {result.calls.map((step, index) => (
                                <li
                                    className={`auction-call-item${step.confidence === "judgment" ? " judgment" : ""}`}
                                    key={`${step.player}-${index}`}
                                >
                                    <span className="auction-seat" aria-label={step.player}>
                                        {step.player[0]}
                                    </span>
                                    <strong className="auction-call" aria-label={`${step.player} ${step.call}`}>
                                        {formatCall(step.call)}
                                    </strong>
                                    <span className="auction-explanation">{step.explanation}</span>
                                    <span className="auction-basis">
                                        {step.confidence === "judgment" && "Judgment · "}
                                        {step.basis === "handbook" ? "Handbook" : "Inferred"}
                                    </span>
                                </li>
                            ))}
                        </ol>
                    )}
                </section>
            )}
        </section>
    );
};

export default AuctionPanel;
