Bridge Solver (WIP)

## Run locally

Requires Node.js 22 and pnpm 10.

```powershell
pnpm install --frozen-lockfile
pnpm dev
```

Open `http://localhost:3002/`. The learned model defaults to the bundled `models/belief/manifest.json`. The model is a research pilot; its advice is not a guaranteed playable strategy.

## 2/1 auction suggestions

In the Solver / Challenge workspace, enter a complete deal, choose the dealer and vulnerability,
then select **Generate auction**. The browser simulates a synthetic auction under the LW 2/1
profile; it does not try to reconstruct how an unlabeled historical board was actually bid.

The engine covers the handbook's opening ranges and suit priorities, common constructive
responses and continuations, and selected competitive auctions. Implemented conventions include
Stayman and transfers, Jacoby 2NT, New Minor Forcing, Fourth Suit Forcing, Michaels, Unusual 2NT,
Reverse Cappelletti, Unusual vs Unusual, Lebensohl, Roman Gerber, RKCB with DOPI/DEPO responses,
and Lightner doubles. It also handles natural overcalls, takeout and negative doubles, weak-two
responses, and cue-bid control continuations. Calls based on a general-bridge supplement are
marked **Inferred**.

Game forces and convention inquiries are tracked separately. A fourth-suit or new-minor inquiry is
answered only by its designated partner while pending; after the reply, it is cleared and cannot be
replayed, and it does not replace an already-active game force.

Natural suit-length promises are tracked per bidder: the bidder's first natural call sets the
minimum, and each later natural rebid of that suit adds one card. Partner's support bids and
artificial calls do not advance that count, and inverted-minor sequences are exempt. After
`1C-1H-1NT`, `2H` is a non-forcing sign-off with 6-9 HCP and five or more hearts; `2D` is
artificial New Minor Forcing with 10+ HCP and does not promise diamonds.

Over `1H`, responder bids `1S` directly with four or more spades, except for a qualifying weak
jump shift `2S` (4-8 HCP and six or more spades). Major-suit 2/1 responses are game-forcing with
13+ HCP; they show four or more cards except `1S-2H`, which shows five or more hearts. The
sequence-specific `1D-1M-2C` rebid shows 12-18 HCP with four or more diamonds and clubs and is
non-forcing; `1D-1NT-2C` shows 12-18 HCP with four or more clubs and is non-forcing. After
`1D-2C`, opener's `2D` shows five or more diamonds.

Constructive force tracking distinguishes opener rebids from responder calls: a reverse at the
two level after a one-level response forces one round, while a jump new suit at the three level
forces game. The strong `2C` opening requires a response; after `2C-2D`, opener's new-suit rebid
forces one round and other rebids force game. Competitive force tracking separately distinguishes
the advancer's new-suit response from the original overcaller's rebid: a one-level new suit forces
one round, a new suit at the three level or higher below game is game-forcing, and a two-level new
suit is non-forcing. Rebidding the original overcall suit does not by itself create a game force.

Equal-length natural suit choices bid four-card suits up the line; equal five-card major openings
and responses prefer spades. For other equal five-plus-card choices in major openings/responses,
preempts, transfers, and natural overcalls, a suit with at least 4 more HCP in that suit may
override rank preference; that exception is marked **Inferred**. Competitive natural suit
responses exclude suits already bid by opponents, with cue-bids handled as separate actions.

When an opponent makes a natural suit overcall before responder's first call to a major opening,
the engine prefers an available natural fit or suit response. A five-card new suit at the two level
is treated as an inferred, non-forcing free bid with 8-12 HCP; natural notrump responses require a
balanced hand and a stopper in the overcall suit. Competitive interference does not inherit the
uncontested forcing-1NT or 2/1 game-force meanings. Advancer routing uses the full call history,
including passes; constructive simple raises show 6-10 HCP, while weak jump raises show 0-5 HCP.
The engine passes over partner's game unless a forcing or slam obligation remains.

After a natural one-level opening and suit overcall, a negative double promises four or more cards
in at least one unbid major. If both majors are unbid, the promise remains disjunctive rather than
establishing a fit in either one. Natural suit and notrump responses are considered first. The
1H-(2S) negative-double exception shows 10+ HCP even though no major remains unbid, and is used
when no more descriptive natural action is available. In the LW
negative-double continuations, opener's natural two-level major rebids describe opener's own suit
(12-14 HCP and four or more cards), not support for a major responder did not name. After a
two-level overcall, 2NT shows a balanced 13-14 HCP hand with a stopper in the overcalled suit. If
an opponent bids before opener can continue, the engine reports the sequence as unsupported instead
of automatically promoting a low-level rebid to game.

Over a 1NT opening, the engine can skip blocked or artificial responses and still choose a natural
3NT with the system's 10-15 HCP balanced range. Two-level suit calls over 1NT remain Reverse
Cappelletti; a one-suited 2D call forces a 2H response below 10 HCP. With 10+ HCP, advancer may
show a five-card major naturally or double without a direct natural suit response. Three-level
suit calls are treated as natural overcalls.

The shared HCP threshold layer combines the current bidder's HCP with partner's public range to
guide continued game, slam, or grand-slam exploration. A trump fit is considered established at
eight cards using the bidder's actual length and partner's public minimum; when both hands are
known balanced and the fit is exactly eight cards, the engine can prefer notrump. Invitations require both range bounds:
game at lower 22 / upper 24, slam at lower 28 / upper 30, and grand slam at lower 33 / upper 35
HCP. The force thresholds are 24, 30, and 35. With an agreed trump suit, the engine shows
available control cues before asking for key cards, and an invitation-only RKCB ask waits until
both partners have shown control. Without an agreed suit, 4NT remains a quantitative invitation.
When the game-force threshold is met, the engine preserves a legal natural below-game rebid and
uses subsequent public HCP ranges to ensure the auction reaches game instead of jumping there
immediately. The engine does not invent HCP ranges for calls whose meanings are unknown; useful
natural descriptions and active convention responses may be completed before the threshold
continuation.

The shared auction state records each call's public meaning as typed hand constraints: HCP and
suit-length ranges, fit-support-point ranges, balanced-hand facts, and composed positive or negative predicates. A
void adds three fit-support points and a singleton one, without changing actual HCP, and only after
the bidder can establish an eight-card fit from public information. The same
meaning interpreter is used when selecting a configured call, validating a suggestion, and
replaying an auction. It checks the current hand against the exact constraints and projects simple
HCP and shape facts into the existing per-seat summaries; compound constraints remain available
for later decisions. This lets a pass communicate excluded values as well as a bid's positive
meaning. Competitive continuations distinguish the original overcaller, their partner, and an
opponent's raise; unsupported or contradictory histories are reported rather than reinterpreted as
a different convention.

Contextual choice rules match the bidder's role and auction pattern, then select from calls whose
hand predicates fit. Their call meanings are also recorded by the shared interpreter, not by
separate reducer or validator branches. For example, after a direct 2D weak-two opening and a 3D
preemptive raise, opener's 4D invitation means 10-11 HCP; passing means the complementary range
and narrows opener's public HCP summary to 6-9. The rule only applies while its auction pattern
remains intact: an opponent's contract bid interrupts it, while a double alone does not. Once
responder has acted over a weak two, later competitive turns do not replay the initial-response
rules. Likewise, a low-HCP partner of a takeout doubler is not forced above the three-level to
answer.

The rule framework is shared across call selection, public-state updates, and validation, while
handbook conventions not yet expressed as configured choice rules continue through the existing
rule layers and are checked against the same public-meaning state.

This is not an exhaustive bidding-system interpreter: less common continuations, unresolved
hand-shape ties, and defenses that depend on an opponent's undisclosed agreements may be reported
as unsupported or ambiguous rather than guessed. Vulnerability is retained as board context but
does not yet change the implemented ranges. Each simulated call receives only that bidder's hand
and the public auction so far. The engine validates and derives a shared auction context for each
turn; it recognizes the Ogust 2NT inquiry when an opponent acts next instead of treating that ask
as a natural contract. Interference over other artificial calls remains convention-specific and
may still be reported as unsupported or ambiguous.

## Single-dummy DDS comparison

Pick a bundled example or load a complete validation deal to enable the automatic DDS comparison toggle. When on, DDS refreshes its suggestion at each declarer/dummy decision. DDS uses all four hands, including both defenders' cards; the model still sees only declarer, dummy, and public play. DDS-optimal cards are highlighted separately as a perfect-information benchmark, not as single-dummy advice.

In Solver / Challenge, choose **Copy board to Single-dummy advisor** in **Step 04 · Solve** to transfer the complete deal, contract, dealer, vulnerability, and a generated auction that still matches the contract. Choose the opening lead to load it as a validation board; the defenders' hands remain hidden from the model and are available for DDS comparison or optional reveal.

The advisor's **Samples** field accepts any whole number from 1 to 1000. Press
Enter or leave the field to apply the new count and rerun the analysis.

Expand **Explore DDS estimates by suit split** to inspect any suit; the contract
trump is selected by default (spades for no-trump). Split-share bars summarize
the sampled hidden-hand distribution, and the table compares each candidate's
conditional make/trick estimates without changing the overall ranking. These
are still double-dummy diagnostics: DDS sees each sampled full deal when
evaluating a candidate.

The expanded panel also shows each remaining unseen card's more likely
defender and marginal probability from the sampled deals. On a randomly
selected validation board, **Show actual remaining defender cards** can reveal
the current hidden hands for comparison; it is disabled for manually entered
hands.

Learned-model bundles may optionally include a checksum-verified `stepDecoder.onnx`.
When present, the advisor samples legal hidden deals directly from the model and
uses equal weights; older bundles continue to use a uniform proposal with
importance weights. The bundled `human-pilot-best-v2-4` model includes a
matching step decoder and uses direct model-guided sampling. A step decoder
must come from the same checkpoint as the encoder and decoder and uses
relational tensor schema v2.

The browser runtime supports both the original tensor schema v1 and relational
tensor schema v2. A v2 manifest selects the matching play-relation encoding;
existing v1 bundles remain compatible.

For a validation deal, **Start interactive hybrid play** lets you choose declarer/dummy cards while full-information DDS plays the defenders. **Undo last declarer/dummy decision** removes that choice and the DDS defensive cards that followed. **Restart play** returns to the deal's recorded opening lead. Stop hybrid play to return to manual defender-card entry.

To check or build the project:

```powershell
pnpm typecheck
pnpm test
pnpm build
pnpm preview
```

## Publish to GitHub Pages

Push this project to the `main` branch of a GitHub repository, then set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. The workflow at `.github/workflows/deploy.yml` builds and deploys the site.

Serve the site over HTTPS. DDS uses WebAssembly threads, so `public/coi-serviceworker.js` enables cross-origin isolation on GitHub Pages; the page may reload on the first visit. Browser support and memory limits still apply, especially on mobile.

Mobile browsers automatically use the separate DDS build under `public/dds/mobile/`. It starts with a 64 MiB WASM heap, can grow up to 512 MiB, and pre-spawns two workers instead of the desktop runtime's eight; DDS may allocate more workers on demand. The cap reduces the mobile runtime's maximum WASM heap, but exceptionally demanding deals may still fail with an explicit memory error. The mobile build is derived from the same pinned DDS revision; rebuild it with `scripts/build-mobile-dds.ps1` and Bazelisk. `pnpm verify:dds` checks both runtimes, including the mobile WASM's actual minimum and maximum memory.

Learned-model inference also uses ONNX Runtime Web. Its shared WASM heap is capped at 512 MiB when staging the runtime to avoid the oversized default memory limit on mobile browsers.
