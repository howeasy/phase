Base commit 2e832004770cd2cff377cbdfde86d2c0d3caafb3; churn window 14 days.

Matched = unsupported cards with any gap clause the selector accepts; single-gap = matched cards with exactly one gap. Candidate pools, not forecasts: pools overlap, and precision is by hand (8 clauses spread across the sorted single-gap pool, or all if fewer) for class membership only, not for whether fixing the class supports the card. Churn = distinct commits in the window touching any of the entry's seam files. Below threshold = fewer than 15 single-gap cards.

| Entry | Status | Matched | Single-gap | Distinct wordings | Churn 14d | Precision first selector | Precision final | False hits / note | Seams (crates/) |
|---|---|---|---|---|---|---|---|---|---|
| M0 | no pool | - | - | - | - | - | - | measurement phase, no card pool | - |
| R1 | candidate | 106 | 92 | 76 | 31 | 3/8 | 1/8 verified, 3/8 plausible | 'it' clauses with no source-directed antecedent (static 'it's a creature', spell 'it deals', perpetual 'it gains'); the clause alone cannot show the antecedent | phase-parser/src/parser/oracle_effect/mod.rs, phase-parser/src/parser/oracle_target.rs, phase-parser/src/parser/oracle_ir/context.rs |
| R2 | candidate | 181 | 179 | 158 | 46 | 4/8 | 5/8 | 'on it'/'with it' object uses, replacement 'exile it instead' (event referent), 'from among them' (plural; excluded), referent used for a quantity (R3) | phase-parser/src/parser/oracle_effect/mod.rs, phase-parser/src/parser/oracle_effect/assembly.rs, engine/src/game/zone_pipeline.rs, engine/src/game/effects/mod.rs |
| R3 | candidate | 392 | 352 | 379 | 31 | 7/8 | 7/8 | 'its power' of the source itself (Sif's Spearmaster); 'its mana cost' (first selector; removed). 'that many' counted as in-class | phase-ast/src/types/ability.rs, engine/src/game/quantity.rs |
| R4 | candidate | 147 | 145 | 137 | 8 | 8/8 | 8/8 | none seen | phase-parser/src/parser/oracle_ir/context.rs, phase-parser/src/parser/oracle_nom/target.rs |
| R5 | below threshold | 5 | 4 | 5 | 15 | 3/4 | 3/4 | Solaflora (affect-as-though), Glamer Spinners ('attach all Auras enchanting' is not an anaphor) | phase-parser/src/parser/oracle_effect/imperative.rs |
| R6 | below threshold | 8 | 6 | 8 | 29 | 0/6 | 0/6 | the 6 matches are P3 shapes ('if that card has the chosen name') or a coin flip; no clear untargeted resolution-time-pick condition | phase-parser/src/parser/oracle_effect/mod.rs |
| N1 | candidate | 179 | 162 | 174 | 2 | 4/8 | 4/8 | exclusion words in another qualifier's clause (nonland + 'with mana value', 'that was put there'); card names containing 'another'; copy 'except' (removed) | phase-parser/src/parser/oracle_nom/filter.rs, phase-parser/src/parser/oracle_nom/target.rs |
| N2 | candidate | 129 | 118 | 124 | 29 | 5/8 | 7/8 | plain 'from your graveyard' as a verb's source zone (first selector, dropped); 'cards from your graveyard' with a count gap | phase-parser/src/parser/oracle_nom/filter.rs, phase-parser/src/parser/oracle_nom/target.rs, phase-ast/src/types/ability.rs |
| N3 | candidate | 88 | 84 | 81 | 2 | 7/8 | 7/8 | zone list 'graveyard and/or hand' (Bruna) | phase-parser/src/parser/oracle_nom/target.rs, phase-parser/src/parser/oracle_nom/filter.rs |
| N4 | candidate | 104 | 94 | 102 | 1 | 7/8 | 8/8 | 'create ... token with flying' (token, not a filter; excluded) | phase-parser/src/parser/oracle_nom/filter.rs |
| N5 | candidate | 81 | 70 | 81 | 2 | 8/8 | 8/8 | none seen | phase-parser/src/parser/oracle_nom/filter.rs, phase-parser/src/parser/oracle_nom/target.rs |
| N6a | candidate | 22 | 19 | 22 | 12 | 3/8 | 6/8 | 'and/or' in the effect half, 'enters or specializes' event unions (not participants) | phase-parser/src/parser/oracle_trigger.rs |
| N6b | candidate | 20 | 20 | 18 | 1 | 0/8 | 5/8 | second selector round was needed: the first two matched every prevention clause (X count, source, redirection). Final: Alabaster Potion (X gap), Shieldmage Advocate (source of your choice), Mount Keralia (source gap) are false/doubtful; 20 matches are the whole pool | phase-parser/src/parser/oracle_nom/prevention.rs |
| N6c | candidate | 119 | 106 | 112 | 11 | 5/8 | 7/8 | triggers (excluded), 'spells from among them' (Chandra, Dressed to Kill) | phase-parser/src/parser/oracle_static |
| N6d | candidate | 22 | 22 | 14 | 15 | 8/8 | 8/8 | none seen; 14 wordings are 'choose a [qualifier] card name' variants | phase-parser/src/parser/oracle_effect/imperative.rs |
| N7a | no pool | - | - | - | - | - | - | behaviour-preserving (per ticket 04) | - |
| N7b | no pool | - | - | - | - | - | - | behaviour-preserving, zero-change parse archive | - |
| C1 | candidate | 52 | 49 | 51 | 1 | 7/8 | 7/8 | Across the Multiverse (the gap is the set qualifier, not the coordination); whether the dropped conjunct is the gap is not shown by the clause | phase-parser/src/parser/oracle_static/keyword_grant.rs |
| C2 | below threshold | 2 | 2 | 2 | 33 | 2/8 | 2/8 (all 2 matches) | first two selectors matched 'All creatures able to block target creature this turn do so' (lure, 8 cards, a different shape); final selector keeps only 'Target creature blocks target creature'. Lure is a separate cluster, not measured as an entry | phase-parser/src/parser/oracle_effect/imperative.rs, phase-ast/src/types/ability.rs |
| C3 | no pool | - | - | - | - | - | - | behaviour-preserving infrastructure | - |
| C4a | candidate | 124 | 80 | 118 | 15 | 6/8 | 6/8 | choose a letter, 'choose to put', 'choose which creatures attack', mode at random | phase-parser/src/parser/oracle_effect/imperative.rs |
| C4b | below threshold | 2 | 2 | 2 | 15 | 2/2 | 2/2 | none | phase-parser/src/parser/oracle_effect/imperative.rs |
| C5 | candidate | 187 | 112 | 174 | 15 | 5/8 | 7/8 | verb not at the clause head (draw before amass), 'Reveal this card as you draft it'; pool mixes five verbs, per-verb split is in pools.json | phase-parser/src/parser/oracle_effect/imperative.rs |
| C6a | candidate | 57 | 40 | 49 | 8 | 4/8 | 4/8 | the unrecognised head is a verb the parser lacks ('guesses', 'separates'), not a subject; the clause alone cannot tell them apart | phase-parser/src/parser/oracle_effect/subject.rs |
| C6b | no pool | - | - | - | - | - | - | behaviour-preserving (changes classification, not parses) | - |
| C7 | candidate | 50 | 38 | 41 | 15 | 8/8 | 8/8 | all 8 are loop clauses, but 3 of 8 (Aesthetic Consultation, New Argive, Sacred Guide) are dropped-qualifier or condition gaps on the loop's card test, so the loop itself may already parse; not verified | phase-parser/src/parser/oracle_effect/imperative.rs |
| P1a | candidate | 486 | 429 | 412 | 7 | 8/8 | 8/8 | all in-class but the entry is the whole ability-envelope condition family and overlaps P3 and P5; not a cut | phase-parser/src/parser/oracle_effect/conditions.rs |
| P1b | below threshold | 6 | 5 | 6 | 12 | 2/8 | 5/5 | first selector matched reflexive 'If you do' sentences after a trigger; final keeps only 'When/At ..., if ...' (intervening if) | phase-parser/src/parser/oracle_trigger.rs |
| P1c | candidate | 29 | 23 | 29 | 1 | 7/8 | 7/8 | Scorching Lava ('can't be regenerated ... and if it would die') | phase-parser/src/parser/oracle_condition.rs |
| P2 | below threshold | 5 | 4 | 5 | 28 | 4/8 | 3/4 | first selector matched 'Activate only as an instant', 'unless a spell is on the stack'; final: Shadowheart (player life total) is not a filter source predicate | phase-parser/src/parser/oracle_condition.rs, phase-ast/src/types/ability.rs |
| P3 | candidate | 97 | 80 | 95 | 7 | 8/8 | 8/8 | Antique Collector ('if it's in your graveyard' inside a quoted ability) doubtful | phase-parser/src/parser/oracle_effect/conditions.rs |
| P4 | candidate | 58 | 48 | 57 | 7 | 8/8 | 8/8 | none seen | phase-parser/src/parser/oracle_effect/conditions.rs |
| P5 | candidate | 53 | 52 | 22 | 12 | 8/8 | 8/8 | none; only 22 wordings, 'if a player cast two or more spells last turn' alone covers 4+ cards | phase-parser/src/parser/oracle_condition.rs, phase-parser/src/parser/oracle_trigger.rs |
| Q1 | candidate | 94 | 75 | 90 | 11 | 5/8 | 7/8 | 'double team', 'double-faced' (excluded), 'Double all your spells and abilities' | engine/src/game/quantity.rs, phase-parser/src/parser/oracle_nom/quantity.rs |
| Q2a | below threshold | 3 | 1 | 3 | 7 | 1/8 | 1/1 | first selector matched 'divided as you choose among any number of targets' (a different shape); final keeps only 'for each target' | phase-parser/src/parser/oracle_nom/quantity.rs |
| Q2b | below threshold | 5 | 5 | 5 | 7 | 5/5 | 5/5 | none | phase-parser/src/parser/oracle_nom/quantity.rs |
| Q2c | below threshold | 6 | 4 | 6 | 7 | 4/8 | 4/4 | 'choose a number between' (a number choice, not an X bound; dropped) | phase-parser/src/parser/oracle_nom/quantity.rs |
| Q3 | candidate | 103 | 87 | 99 | 11 | 8/8 | 8/8 | all are 'where X is' clauses; whether the unresolved-reference defect is the gap is not checked | phase-parser/src/parser/oracle_effect/lower.rs |
| Q4 | no pool | - | - | - | - | - | - | behaviour-preserving (legacy fall-through move) | - |
| X1a | candidate | 21 | 19 | 10 | 14 | 8/8 | 8/8 | none; 10 wordings | phase-parser/src/parser/oracle_effect/lower.rs, engine/src/game/effects/cast_from_zone.rs |
| X1b | candidate | 18 | 17 | 8 | 27 | 6/8 | 6/8 | Gloomshrieker (self replacement), Kheru Lich Lord ('instead of putting it anywhere else'); 8 wordings, mostly 'If that creature would die this turn, exile it instead' | engine/src/game/effects/add_target_replacement.rs, phase-ast/src/types/ability.rs |
| X2 | below threshold | 4 | 4 | 4 | 27 | 2/4 | 2/4 | Firestorm Phoenix, Teferi's Reproach (duration text, not a host-bound replacement) | engine/src/game/effects/add_target_replacement.rs, phase-ast/src/types/ability.rs |
| X3 | candidate | 36 | 34 | 30 | 1 | 7/8 | 7/8 | Tormentor's Helm (blocked_attacker_damage_source is not a prevention clause); selected mainly by handler | phase-parser/src/parser/oracle_nom/prevention.rs |
| X4 | candidate | 57 | 44 | 57 | 11 | 5/8 | 8/8 | 'instead of' and 'would ... instead' replacements (excluded) | phase-parser/src/parser/oracle_effect/lower.rs |
| A1 | below threshold | 14 | 11 | 14 | 29 | 8/8 | 8/8 | none | phase-parser/src/parser/oracle_effect/mod.rs, engine/src/game/effects/perpetual.rs |
| A2 | candidate | 63 | 46 | 50 | 1 | 4/8 (binding) | 7/8 | A2 is defined as perpetual clauses with a bare referent subject that A1 does not match; those are subject-binding (R1/R2) gaps, so whether a 'residual target' defect exists is not separable by text | engine/src/game/effects/perpetual.rs |
