# Parser system plan: phases

Status: 2026-11-14, AGREED by Claude and GPT 6.1 Sol as a roadmap to hand to M0. The seven-item list and its order
were agreed on magi card `magi-d0debb51` (four rounds). This phase breakdown was written by Claude and went through
Sol's adversarial review on card `magi-45683ba7` (three rounds: nine required changes, then five, then AGREED).
The agreement covers architecture, seams, ownership and dependencies; it does not certify any phase's yield or
independence, which M0 measures. See "Review state" at the end.

**This is a research roadmap, not yet an executable charter.** It fixes architecture, seams, ownership and
dependency edges. M0 produces the class census and the proposed cuts; the resulting charter (with each phase's
scope rule as literal paths, its attributed deferral list, its addenda path and the recursive phase-fit check, as
`.claude/skills/engine-planner/SKILL.md` "Charter mode" requires) gets charter-mode review
(`.claude/skills/review-engine-plan/SKILL.md:151-160`) before any product phase starts. Claims about today's code,
acceptance rows and step-by-step edits then belong to each phase's own plan.

## 1. Goal and rules

Goal: raise the number of supported cards through changes that each fix a class of cards. No phase exists for one
card.

- **One PR, one phase, green tree.** A phase branches from upstream `main`, merges alone, and never depends on an
  unmerged sibling. "Needs on main" names what must be merged first. Phases that share a file but not a meaning
  are a conflict risk to sequence, not a dependency.
- **One unit per phase.** The phase-fit gate fires on two or more units AND 13 or more counted scope paths
  (`.claude/skills/engine-implementer/SKILL.md`, "Phase-fit gate"). A unit is one coherent behaviour implementable
  by one skill-checklist pass, not one file or one evaluation envelope. The entries below are proposed cuts;
  entries marked **family** are known to hold several units and are cut by M0. No entry is certified as one
  independently mergeable unit until M0 has measured its units and scope paths.
- **Small enough to merge before `main` moves.** Recent merged PRs here took 8 to 33 maintainer review rounds,
  each push waits hours for exact-head CI and the parse comparison, and `main` moves about hourly. A phase changes
  as few parse shapes as its class allows (target: ten or fewer distinct changed shapes) and touches no unrelated
  card. A family too large for that lands as several PRs of the same production, one sub-family each.
- **Avoid workspace-wide literal churn.** A new field on a widely constructed variant forces every literal in the
  workspace to change (`actor` on `ChangeZone`, PR 10619). Prefer a new parameter type or wrapper with a default
  constructor; where a field is unavoidable the phase plan counts the literals first.
- **Priority by measured marginal unlock.** Phases are ordered by the single-gap cards each would flip at the head
  it branches from. A card-facing phase measuring under 15 is not scheduled: it would be a one-off. Infrastructure
  phases that other phases need are exempt (a zero-card infrastructure phase is valid,
  `.claude/skills/engine-planner/SKILL.md:36-38`).
- **Counts are pools, not promises.** Pools overlap. About a fifth of the confirmed-misparse rows in our 42-row
  sample showed no defect in the 2026-11-10 parse, and at least one sampled shape is already fixed on `main`.
- **Failing honestly is not a result.** A phase is measured by cards that newly parse correctly and are supported.
- **Extend the existing authority.** New grammar goes in `crates/phase-parser/src/parser/oracle_nom/`; no parallel
  grammar, no new phrase tables in frozen modules (`oracle_quantity.rs:9`), no whole-sentence literals.

## 2. Evidence base

Coverage run of 2026-11-10 (lane-1 on minto-1): 36,280 cards, 29,343 supported, 6,937 unsupported, 6,214 of those
with exactly one gap. Code read at upstream `main` c66ede515f (2026-11-14).

| Failure class (coverage handler) | Cards |
|---|---|
| `Effect:unrecognized_clause_head` | 805 |
| `Effect:unparsed_verb_arguments` | 709 |
| `Misparse:dropped_qualifier` | 597 |
| `Misparse:missing_effect` | 505 |
| `Misparse:wrong_object` | 479 |
| `Effect:unknown` | 386 |
| `Effect:unparsed_quantity` | 277 |
| `Misparse:target_wrong` | 256 |
| `Effect:unparsed_condition` | 247 |
| `Effect:static_structure` | 224 |
| `Misparse:wrong_count` | 212 |
| `Swallow:Condition_If` | 202 |
| `Misparse:wrong_player` | 198 |
| `Misparse:condition_wrong` | 196 |
| `Effect:unbound_subject` | 163 |
| `Swallow:DynamicQty` | 156 |
| `Misparse:wrong_duration` | 137 |
| `Misparse:cost_wrong` | 117 |
| `Misparse:wrong_zone` | 116 |

Root-cause sample: 42 rows of `crates/phase-ast/data/confirmed-misparses.toml` (seed 7, stratified by class, with
the actual parse trees), labelled independently by Claude and Sol, differing on four rows: referents about 10, noun
phrases about 10, coordination 5 to 6, quantities 3, cost 1 to 2, replacement 1, condition 1, no defect shown about
9. Sample: `phase/triage/raw/misparse-sample-seed7.txt` (gitignored).

Only 1,916 of the 6,937 unsupported cards mention any of 24 mechanic families checked by text match.

## 3. The verification loop (same for every phase)

All builds and tests run on minto-1..4, never on the workstation.

1. **Baseline, pinned.** Pin the card-data input and record the branch-point SHA and its coverage as the initial
   baseline only. It is not final-head evidence.
2. **Phase plan.** `engine-planner` in phase-plan mode from this charter's entry: Step 0 (Oracle text from card
   data), Step 0.5 (the exact card list and every ruling), the Sizing section, the Verification Matrix, and Gate
   B's two analogous existing implementations with `file:line` (`docs/AI-CONTRIBUTOR.md:78-87`). Then
   `review-engine-plan` until clean.
3. **Implementation.** `engine-implementer`. Tests go through the public pipeline with printed cards. Every new or
   changed test is shown to fail with its production change reverted. Hostile cases are required where they apply:
   two producers in one chain, an empty result followed by an independent sibling instruction, a zone change that
   creates a new incarnation, legality of each target in a two-target instruction, and the same condition in each
   evaluation envelope.
4. **Final upstream sync, then checks.** Synchronise with upstream before the final checks and review, not after
   (`.claude/skills/engine-implementer/pr-handoff.md:9-12`). Then, at the final head, each with command and result:
   `cargo fmt --all -- --check`; both clippy commands from `.github/workflows/ci.yml`; full
   `cargo test -p phase-engine`; `phase-parser --lib` and `phase-ast` where touched; every step of the hosted "Rust
   lint" job, including `scripts/check-engine-authorities.sh`; the repo's other ratchets
   (`check-legacy-quantity-callsites.sh`, `check-prelowered-ratchet.sh`, the residue ratchet);
   `node scripts/protocol-versions.mjs check` and
   `node scripts/check-protocol-version.mjs --base "$FETCHED_UPSTREAM_SHA"` when a serialized type changes; `cargo check --workspace --all-targets --features engine/proptest` when a field or variant is added;
   client checks when client files change.
5. **Card accounting, after step 4.** `./scripts/gen-card-data.sh`, `cargo coverage`, `cargo semantic-audit`, and
   a fresh projection of the fetched upstream commit against the final candidate from detached checkouts with the
   pinned input, using `oracle-gen`, `coverage-report` and `coverage-parse-diff` and naming both SHAs
   (`.claude/skills/engine-implementer/executor.md:125-129`). A comparison made before the final sync is never
   reused. Every card whose parse changed goes in exactly one bucket: newly supported; corrected but still
   unsupported (names the remaining gap); supported before and after with a changed tree (each justified);
   regressed (empty, or explained as an honest demotion). `./scripts/snapshot-regression.sh` is used only as an
   any-difference detector: it fails on intended changes too and prints 100 lines
   (`scripts/snapshot-regression.sh:25-33`). Rows fixed in `confirmed-misparses.toml` are deleted in the same
   change and card data regenerated; `docs/parser-misparse-backlog.md` is updated.
6. **Runtime witnesses.** One public-pipeline runtime test per distinct changed shape, plus the exact card list
   under "Claimed parse impact", matching the hosted parse-comparison receipt for the exact head. The maintainer
   reads that receipt for cards the PR did not mean to change: every changed shape needs its own witness (his
   blocker on PR 8828). A behaviour-preserving phase shows a zero-change parse archive on the exact head.
7. **Final review and gates.** GPT 6.1 Sol through `prompts/xreview.sh` (review-engine-impl, PR Review Mode) until
   `VERDICT: PUSHABLE`, with the fresh clean-review cross-check the contributor doc requires
   (`docs/AI-CONTRIBUTOR.md:284`); then Gate A (`./scripts/check-parser-combinators.sh`) on the exact head. The
   body's `Gate A PASS head=` and `Final review-impl PASS head=` lines name that head.
8. **Push and review.** The orchestrator pushes once. Maintainer findings go through the upstream `address-review`
   skill: fix, narrow or dispute.

Reported per phase: newly supported cards, corrected-not-yet-supported cards, misparse rows deleted, regressions.

## 4. What already exists and must be extended

The first draft of this section was wrong. It read two comments in `oracle_effect/assembly.rs` (lines 183 and 245,
"write-only", "read by nothing") as the current state. They are stale.

- **Assembly-time antecedent binding exists.** `AssemblyEnv::resolve` is "the single authority for antecedent
  binding (U6-C2)" (`parser/oracle_effect/assembly.rs:1176-1202`) and handlers already bind through it by role
  (for example `:2409-2418`, `:2894-2903`). Phases that need assembly binding extend its selectors and stable ids.
  There is no need to wait for the maintainer.
- **Still deferred upstream:** independent identity for nested coordinated sub-clauses
  (`parser/oracle_ir/ast.rs:31-46`). Only C3 touches that.
- **Two identities, not one.** An assembly node id names a parsed instruction. A runtime referent names a game
  object and its incarnation. Track R keeps them apart.
- **Sets exist.** `TargetFilter::TrackedSet` and `TrackedSetFiltered` already encode populations with
  producer-action provenance (`phase-ast/src/types/ability.rs:8582-8619`).
- **Referent quantities exist.** `Anaphoric` and `Demonstrative` quantity scopes are bound at parse time
  (`ability.rs:12036-12070`).
- **Zone-move publication exists.** `engine/src/game/zone_pipeline.rs:593-602`, handed on in
  `engine/src/game/effects/mod.rs:4960-4964`.
- **Possessor and controller grammar exists.** Binder in `parser/oracle_ir/context.rs:100-174`; controller suffix
  grammar in `parser/oracle_nom/target.rs:363-490`.
- **Perpetual persistence, tracked-set and off-battlefield targeting exist.**
  `engine/src/game/effects/perpetual.rs:93-99,134-148,193-225`.

## 5. Phases

Tracks are independent unless "Needs on main" says otherwise. Paths are relative to `crates/`; `parser/` means
`phase-parser/src/parser/`.

Provisional order: **M0, R1, N1, N3, R2, R6, R3**, then whatever M0 measures as the largest marginal single-gap
unlock. Aggregate pools do not rank a phase; for example C1's sampled Spectral Shield shape already has a passing
test on `main` (`parser/oracle_static/tests.rs:3168-3176`).

### Track M: measurement

`main` moves about hourly, so anything measured against code or parse status goes stale within a day. M0 is
therefore split by how fast its output ages:

**M0a. Durable corpus assets (done once, any machine, no build).** Facts about card text and rules, plus
re-runnable tools. They do not depend on `main`:
- Per family (referents, noun-phrase qualifiers, quantities, conditions, clause frames, replacement/prevention,
  perpetual): a **selector script** that takes any coverage file and prints the matching cards, so pools are
  re-measured in seconds at whatever head a phase branches from.
- A **phrase inventory over all cards' Oracle text** (supported ones too): the distinct wordings each family must
  cover, with counts, as input to the grammar production and its tests.
- A **hand-validated gold set** per family (positive and negative clauses with labels): the check for any
  selector's precision, reusable by every later measurement.
- The **Comprehensive Rules sections and exact rule text** each family needs for CR annotations.

**M0b. Just-in-time cut (per phase, at its branch point, fresh `main`).** Verify the cited seams, count scope
paths, cut the phase into units, run the selector on a fresh coverage run, and write that phase's charter entry.
Only the phase about to start is cut. Cuts for later phases are not made early: they would be wrong by the time they
are used. Certification (charter-mode review) is likewise per wave of phases about to start, never for the whole
roadmap.

Also measured in M0b when relevant: what share of `unrecognized_clause_head` is subject or modifier framing, and
how much of the "no defect shown" fifth is already fixed on `main`. One figure used in discussion is corrected: the
residue ledger's 128 obligations are 101 bindings, 18 projections and 9 defaults, and include conservative risks,
not 128 proven losses (`scripts/residue-ratchet.txt:1-13`).

Done when M0a assets exist and are spot-checked; M0b is done again for each phase.

### Track R: referent binding and result publication (agreed item 1)

Class: "it", "that card / creature / permanent / player", "those", "them", "the chosen ...", "this way", and
player or owner projections of those, bound to a default instead of what the preceding clause established. Pool:
about a quarter of the sample; `wrong_object` 479, `wrong_player` 198, `wrong_zone` 116.

**R1. One precedence rule for bare object pronouns, two typed fallbacks kept.**
- `resolve_it_pronoun` (`parser/oracle_effect/mod.rs:627-653`) and `resolve_pronoun_target`
  (`parser/oracle_target.rs:112-145`) share one precedence: explicit pin, nearest referent established earlier in
  this chain, trigger-condition antecedent, then **the caller's typed fallback**. The two callers deliberately end
  in different defaults (source versus inherited parent target); that difference is preserved, not merged.
- Adds to `ParseContext` (`parser/oracle_ir/context.rs`) a typed record of what each clause established: a
  source-directed instruction establishes self; the cost-paid object stays excluded for bare pronouns (documented
  at `mod.rs:632`).
- Card effect: a source-directed clause followed by "it" under a trigger with a typed subject (sample #32).
- Engine: none. Needs on main: nothing. Sequence after PRs 10636 and 10637, which mention the same functions.

**R2. Selected or moved object as the continuation referent.**
- After Dig, SearchLibrary, ChangeZone, Return and "put ... onto the battlefield", a following "it / that card /
  that creature" denotes the object that instruction selected or moved, with its new incarnation after a zone
  change (CR 400.7), not the trigger source (sample #35, #17).
- Parser: producers register a result identity in the R1 record; consumers keep it through lowering.
- Engine: extend the existing zone-publication seam and its handoff (section 4) to producers that do not publish.
  On an empty publication **only the consumers that depend on that referent do nothing; independent later
  instructions still resolve.**
- One PR per producer family. Needs on main: R1.

**R3. Referent-relative quantities.**
- "that card's mana value", "its power", "the exiled card's mana value", "that much" read the R1/R2 referent, by
  extending the existing `Anaphoric` / `Demonstrative` scopes and their rebind, not by adding a quantity source
  (sample #37, #3).
- Needs on main: R2. R3 does not proceed while R2 is blocked.

**R4. Player and owner projections of referents.**
- "that player's graveyard", "defending player's graveyard", "target creature that player controls", "under their
  owner's control", "each player's library" derive the player from the identified referent or iteration scope
  (sample #8, #15, #18, #39, #40). Pool: `wrong_player` 198, `wrong_zone` 116.
- Extends the existing binder and controller grammar (section 4). This phase owns the possessor production; N2
  uses it.
- Engine: per-object owner resolution for mass zone changes where missing. Needs on main: R1.

**R5. Producer binding for plural attachment anaphors.**
- Narrow, as the code states it: "Attach those Equipment to it" and bare plural attachment operands are refused
  because the producing instruction (`GainControlAll`, conjure) is not bound to the tracked set
  (`parser/oracle_effect/imperative.rs:8276-8290`). Extend `TrackedSet` publication to those producers and bind
  the consumer; keep producer identity distinct from the existing `caused_by`.
- Pool to be measured by M0; scheduled only if it clears the threshold. Needs on main: R2.

**R6. Resolution-time picks visible to conditions.**
- A condition about "it" after an untargeted resolution-time choice reads that choice. Today
  `TargetMatchesFilter` reads only declared targets and falls through to the trigger source
  (`parser/oracle_effect/mod.rs:1420-1444`).
- Engine: publish the pick; the condition evaluator reads it. Feeds P3. Needs on main: R2.

### Track N: one noun-phrase grammar with composable qualifiers (agreed item 2)

Class: a type phrase with qualifiers, wherever it appears. Pool: about a quarter of the sample;
`dropped_qualifier` 597, `target_wrong` 256. Structural cause: two readers of one slot with different reach and
failure behaviour (`parser/oracle_nom/target.rs:43` strict; `parser/oracle_target.rs:2835` wide and infallible).

Routing boundary: **N1 to N5 each extend the shared reader and its existing delegates with one qualifier family.
N6a to N6d migrate the consumer classes that do not yet call the shared reader.** No N1 to N5 phase re-routes
consumers.

**N1. Exclusion family.** "not named X", "other than X", "another", "non-X", "you don't control", "except".
Extends existing combinators (`parser/oracle_nom/filter.rs:48-60`). Pool: 158 rows. Sample #6, #13.
Engine: none expected. Needs on main: nothing.

**N2. Zone and source qualifiers.** "from a graveyard", "in an opponent's graveyard", "from among them", "that was
put there this turn", "from a colorless source". Pool: 174 rows plus 25 past-history clauses. Engine: zone-history
predicates where missing (`phase-ast/src/types/ability.rs:7539`). Needs on main: R4 for possessed zones; the
unpossessed forms need nothing.

**N3. Lists and disjunction.** "blue and/or black creatures", "artifact, creature, or enchantment", "activated or
triggered ability". The strict reader's list limit is real (`parser/oracle_nom/target.rs:69-70`). Pool: 109 rows;
backlog "disjunctive collapsed to first branch" 225. Sample #11, #13. Needs on main: nothing.

**N4. "With" family.** Keyword without parameter ("with toxic"), counters, names, shared qualities, stat
comparisons. Extends `parser/oracle_nom/filter.rs:116-135`. Pool: 146 rows. Sample #7. Needs on main: nothing.

**N5. Present relative clauses.** "that shares a color with it", "that isn't a ...", "that has ...", "who has the
initiative". Pool: 84 rows. Sample #12, #36. Needs on main: R1.

**N6a. Trigger participants** use the shared reader ("becomes blocked by one or more blue and/or black
creatures"). Scope: `parser/oracle_trigger.rs`. Sample #11, #12.
**N6b. Prevention and damage recipients** ("to creatures you control"). Scope: `parser/oracle_nom/prevention.rs`.
Sample #33. N6b owns prevention-recipient grammar routing; X3 builds on it.
**N6c. Static affected sets and restriction sources** ("Samurai you control", "of spells"). Scope:
`parser/oracle_static/`. Sample #34.
**N6d. Choice domains** ("a nonland card name"). Scope: `parser/oracle_effect/imperative.rs`. Sample #10.
Each needs on main the N phases whose families its cards use (M0 lists them).

**N7a. Residual reach (family, cut by M0).** Move the infallible reader's remaining reach into the shared reader:
ownership, token and combat relations (`parser/oracle_nom/quantity.rs:3290-3323`) are separate qualifier families
and land as one unit each. Needs on main: N1 to N5, R4.
**N7b. Retire the infallible reader.** `parse_type_phrase_folding` delegates to the shared reader and the reach
matrix is deleted. Zero-change parse archive. Needs on main: N7a. Sequence after PRs 10636 and 10637.

### Track C: clause frames, verb argument frames and coordination (agreed item 3)

Class: clauses whose subject, operands, target roles or conjoined parts are lost or mis-assembled. Pool: about an
eighth of the sample; `missing_effect` 505, `extra_effect` 71, `unparsed_verb_arguments` 709,
`unrecognized_clause_head` 805, `effect_structure` 116.

**C1. Coordinated predicates on one subject, residual.** Extend the existing coordination
(`parser/oracle_static/keyword_grant.rs:1628-1633`) to conjuncts it still drops ("and can only attack alone",
a second subject after "and": sample #16, #34). The "can't be the target of spells" shape is already done. Sized
by M0 before scheduling. Needs on main: nothing.

**C2. Second target operand for forced blocks and like instructions.** "Target creature blocks target creature
this turn if able" loses the attacker: `parse_force_block_ast` emits `attacker: None`
(`parser/oracle_effect/imperative.rs:18311-18319`) and `ForceBlockAttackerRef` has only `Source` and
`EventSource` (`phase-ast/src/types/ability.rs:4640-4645`). Add the targeted-attacker reference, its target
declaration and validation, and force-block execution; replace the test that pins the lossy reading
(`parser/oracle_effect/tests.rs:28960-28970`). The list splitter is not the seam: it already handles independent
same-verb legs (`parser/oracle_effect/multi_target_list.rs:103-220`). M0 lists the other two-operand verbs with
the same gap; one PR per verb family. Needs on main: nothing.

**C3. Independent identity for nested coordinated sub-clauses.** Replace the pre-lowered
`sub_ability: Option<Box<AbilityDefinition>>` on `ParsedEffectClause` (`parser/oracle_ir/ast.rs:31-46`) with child
clauses that have their own id and source extent, and remove verb reconstruction for continuations
(`parser/oracle_effect/mod.rs:23401`). Infrastructure, zero-change parse archive. This is the residual upstream
deferred; raise it with the maintainer before starting (section 7).

**C4a. Choose frame.** Replace the ordered ladder in `parse_choose_ast`
(`parser/oracle_effect/imperative.rs:5027-5280`) with one frame: quantifier, domain noun phrase, source zone,
constraints, chooser. Behaviour-preserving for shapes already supported; new shapes listed. Pool: 112 cards with
"choose" as the unparsed verb. Needs on main: N1, N3, N4 for the domain phrase.
**C4b. State-restricted choice domains.** "choose a color of a permanent you control": a domain `ChoiceType`
cannot express (`imperative.rs:5032-5042`). Engine and interactive work; its own unit. Needs on main: C4a.

**C5. Verb argument frames by measured yield.** Next verbs by pool: create 51, reveal 31, put 27, spend 25,
draw 23. One verb family per PR, each sized by M0. A verb whose failures are unrelated shapes is not a phase.

**C6a. Subject admission through the noun-phrase reader.** Replace the prefix list in
`starts_with_subject_prefix` (`parser/oracle_effect/subject.rs:9128-9167`). Needs on main: N7b.
**C6b. Diagnostic verb vocabulary derived from the dispatcher** instead of mirrored by hand
(`parser/oracle_effect/gap_diagnosis.rs:812-823`). Changes classification, not parses. Needs on main: nothing.

**C7. Process repetition and until-loops.** "repeat this process", "reveal cards ... until ..." as a typed loop
with a bound and a fixed point (sample #19, #27). Engine: bounded loop execution. Sized by M0.

### Track P: shared conditions (agreed item 4)

Pool: `unparsed_condition` 247, `Swallow:Condition_If` 202, `condition_wrong` 196. The five condition enums stay
separate: they are different evaluation times.

**P1a / P1b / P1c. Bridge measured vocabulary gaps (families, cut by M0).** Grouped by evaluation envelope, but
the unit is one measured predicate family, so each envelope lands as several PRs: static to ability
(`parser/oracle_effect/conditions.rs:6961`), static to trigger (`parser/oracle_trigger.rs:7190`), static to
restriction (`parser/oracle_condition.rs:226`). Only gaps that real cards reach are bridged. Deliberate
exclusions stay: some rejections are intentionally static-, duration- or recipient-scoped
(`conditions.rs:7255-7315`). Example of a real gap: the player axis `AbilityCondition` lacks for scoped
predicates (`conditions.rs:7009-7020`).

**P2. Filter-carrying source predicates for restrictions.** `ParsedCondition` models source predicates as fixed
leaves and cannot hold a filter (`phase-ast/src/types/ability.rs:18342-18380`), which forces duplicate
recognition (`parser/oracle_condition.rs:149-159`). Add the carrier, delete the duplicate. P2 owns this; P1c does
not.

**P3. Referent-state conditions.** "if it's a creature card", "if that card has the chosen name", "if a card ...
was ... this way". Needs on main: R2, R6.

**P4. "Unless" as a clause frame.** Pool: `Effect:Unsupported unless clause` 43 plus misparses such as sample
#25. Engine: opponent-choice alternatives beyond payment where missing.

**P5. Event-history predicates.** "if a player cast two or more spells last turn", "if an opponent lost life last
turn", composed from actor, event, count and window. Engine: history queries for windows not yet tracked.

### Track Q: quantities (agreed item 5)

Pool: `unparsed_quantity` 277, `Swallow:DynamicQty` 156, `wrong_count` 212, `where_x_binding` 58.

**Q1. Grouped and scaled counts.** "for every seven cards", "half ... rounded up", "twice", "plus an additional N
for each" (sample #29). Engine: grouping in `engine/src/game/quantity.rs`.
**Q2a. Counts of the spell's or ability's own targets.** "for each creature it targets" (sample #28).
**Q2b. Counts of additional payments.** "for each additional {1}{G} you paid", "for each time it was kicked".
**Q2c. Announcement-time bounds on X.** "X can't be greater than ..." (sample #4).
**Q3. "Where X is" bindings.** Extend the existing where-X authority
(`parser/oracle_effect/lower.rs:12054-12108`) so an unresolved reference stays typed until its enclosing
condition, event or choice is known, and none survives lowering unresolved.
**Q4. Close the legacy fall-through.** Move each family still recognised after the nom attempt
(`parser/oracle_quantity.rs:145-250`, `:3499-3560`) into `oracle_nom/quantity.rs`, one family per PR, each listing
the cards it changes. Needs on main: Q1 to Q3 for the families they cover.

### Track X: replacement and prevention (agreed item 6)

Pool: 334 unsupported cards containing "would ... instead" (299 single-gap), 197 containing "prevent" (191
single-gap); `unparsed_replacement` 59, `replacement_structure` 51, `Swallow:Replacement_Instead` 35.

**X1a. Spell riders on cast permissions.** "If that spell would be put into your graveyard, exile it instead"
after a cast-from-zone is destination metadata on the cast, an existing deliberate representation
(`parser/oracle_effect/lower.rs:1007-1062`, `engine/src/game/effects/cast_from_zone.rs:2776-2784`). Extend that
metadata to the wordings it misses. Whether Sins of the Past is wrong at runtime is not verified; M0 checks.
**X1b. Permanent riders.** "If that creature would die this turn, exile it instead" extends
`AddTargetReplacement`. Needs on main: R1.
**X2. Host-bound lifetimes.** The shared classification refuses every host-bound shape except bare untap
prevention (`phase-ast/src/types/ability.rs:43399-43425`, mirrored at
`engine/src/game/effects/add_target_replacement.rs:48-63`). Add the typed host lifetime in the shared authority so
parser honesty and engine stay in step.
**X3. Prevention source and recipient role assembly.** The role slots that remain once recipients are read by the
shared reader ("that would be dealt to and dealt by the creature"). Needs on main: N6b. If M0 finds the two
inseparable they merge into one named unit.
**X4. Conditional "instead" overrides.** "If <condition>, instead <effect>" as a typed override keeping the
preceding instruction's targets (sample #17). Pool: `instead_condition` 31, `Swallow:Replacement_Instead` 35.

### Track A: perpetual composition (agreed item 7)

Pool: 212 unsupported cards containing "perpetual"; `unbound_subject` 163; `perpetual_modify_pt` 40.

**A1. Mixed perpetual modifications on any bound subject.** The parser gates mixed riders on particular bindings
(`parser/oracle_effect/mod.rs:13742-13765`). Needs on main: R1.
**A2. Residual perpetual targets.** Tracked-set and off-battlefield targeting already exist (section 4). M0
measures what is left; scheduled only if it clears the threshold.

## 6. What is deliberately not here

- The long tail of clause heads: 204 heads on two cards or fewer, 237 cards. Per-mechanic work.
- A parser rewrite, a second grammar layer, or merging the five condition enums.
- "Consume everything or fail" as a phase. It is a check in loop step 5.
- Conjure, seek and spellbook (120 / 57 / 39 unsupported cards by text match): large enough for a mechanic track,
  not part of the list agreed with Sol.
- Cost grammar (`cost_wrong` 117): one or two sample rows; M0 sizes it before it earns a track.

## 7. Open questions

1. **C3 (maintainer).** Nested sub-clause identity is his deferred residual. Ask before starting. Nothing else in
   this plan waits on him.
2. **Witness bar for a diff that really moves 50 to 300 cards.** Not seen merged in the last two weeks. The
   PR-completion session expects a witness per shape plus the exact card list; that is an expectation, not an
   observed ruling. Phases stay under ten shapes until the first N phase establishes it.

Answered by the "OMP threads PR completion" session on 2026-11-14 (`wrangle/parser-plan-answers.md`):

- Zero-card infrastructure PRs do merge. Evidence asked for: zero-change parse archive on the exact head, hosted
  Rust and card-data jobs green on that head, base fixture rows preserved, a revert-failing public-path test for
  engine moves.
- AST and protocol changes were in 4 of 9 merged PRs and were not seen to slow review by themselves.
- In flight on the same seams: PRs 10636 and 10637 (ours, open); community PR 8828 (shared grammar); 10740, 10752,
  10540, 10477, 10473 (open typed-parser fixes, not checked file by file). The fleet loop is paused (queue item
  331).

## Review state

- Agreed with Sol: the seven items, their order, and that every slice is a system change.
- Sol's review of draft 1: nine required changes, all checked against source and applied in this draft.
- Sol's review of draft 2: seams accepted; five further edits (roadmap versus charter, Q2/N7a/P1 cuts, N6b/X3
  ownership, projection timing, protocol command), all applied.
- Not measured: every pool at current head, every entry's units and scope-path count. Until M0 produces these and
  the resulting charter passes charter-mode review, no entry is certified independently mergeable.
