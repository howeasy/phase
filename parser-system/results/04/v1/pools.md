Base commit 2e832004770cd2cff377cbdfde86d2c0d3caafb3; churn window 14 days.

| Entry | Status | Matched | Single-gap | Distinct wordings | Churn | Seams (crates/) |
|---|---|---|---|---|---|---|
| A1 | below threshold | 14 | 11 | 14 | 29 | phase-parser/src/parser/oracle_effect/mod.rs, engine/src/game/effects/perpetual.rs |
| A2 | candidate | 158 | 134 | 141 | 1 | engine/src/game/effects/perpetual.rs |
| C1 | candidate | 52 | 49 | 51 | 1 | phase-parser/src/parser/oracle_static/keyword_grant.rs |
| C2 | below threshold | 10 | 10 | 6 | 33 | phase-parser/src/parser/oracle_effect/imperative.rs, phase-ast/src/types/ability.rs |
| C3 | no pool | - | - | - | - | behaviour-preserving infrastructure |
| C4a | candidate | 151 | 99 | 145 | 15 | phase-parser/src/parser/oracle_effect/imperative.rs |
| C4b | below threshold | 2 | 2 | 2 | 15 | phase-parser/src/parser/oracle_effect/imperative.rs |
| C5 | candidate | 223 | 134 | 210 | 15 | phase-parser/src/parser/oracle_effect/imperative.rs |
| C6a | candidate | 216 | 149 | 197 | 8 | phase-parser/src/parser/oracle_effect/subject.rs |
| C6b | no pool | - | - | - | - | behaviour-preserving (changes classification, not parses) |
| C7 | candidate | 50 | 38 | 41 | 15 | phase-parser/src/parser/oracle_effect/imperative.rs |
| M0 | no pool | - | - | - | - | measurement phase, no card pool |
| N1 | candidate | 247 | 222 | 235 | 2 | phase-parser/src/parser/oracle_nom/filter.rs, phase-parser/src/parser/oracle_nom/target.rs |
| N2 | candidate | 168 | 156 | 163 | 29 | phase-parser/src/parser/oracle_nom/filter.rs, phase-parser/src/parser/oracle_nom/target.rs, phase-ast/src/types/ability.rs |
| N3 | candidate | 88 | 84 | 81 | 2 | phase-parser/src/parser/oracle_nom/target.rs, phase-parser/src/parser/oracle_nom/filter.rs |
| N4 | candidate | 121 | 105 | 117 | 1 | phase-parser/src/parser/oracle_nom/filter.rs |
| N5 | candidate | 81 | 70 | 81 | 2 | phase-parser/src/parser/oracle_nom/filter.rs, phase-parser/src/parser/oracle_nom/target.rs |
| N6a | candidate | 58 | 44 | 58 | 12 | phase-parser/src/parser/oracle_trigger.rs |
| N6b | candidate | 68 | 64 | 61 | 1 | phase-parser/src/parser/oracle_nom/prevention.rs |
| N6c | candidate | 139 | 126 | 132 | 11 | phase-parser/src/parser/oracle_static |
| N6d | candidate | 22 | 22 | 14 | 15 | phase-parser/src/parser/oracle_effect/imperative.rs |
| N7a | no pool | - | - | - | - | behaviour-preserving (per ticket 04) |
| N7b | no pool | - | - | - | - | behaviour-preserving, zero-change parse archive |
| P1a | candidate | 486 | 429 | 412 | 7 | phase-parser/src/parser/oracle_effect/conditions.rs |
| P1b | candidate | 35 | 27 | 35 | 12 | phase-parser/src/parser/oracle_trigger.rs |
| P1c | candidate | 29 | 23 | 29 | 1 | phase-parser/src/parser/oracle_condition.rs |
| P2 | below threshold | 16 | 12 | 16 | 28 | phase-parser/src/parser/oracle_condition.rs, phase-ast/src/types/ability.rs |
| P3 | candidate | 97 | 80 | 95 | 7 | phase-parser/src/parser/oracle_effect/conditions.rs |
| P4 | candidate | 58 | 48 | 57 | 7 | phase-parser/src/parser/oracle_effect/conditions.rs |
| P5 | candidate | 53 | 52 | 22 | 12 | phase-parser/src/parser/oracle_condition.rs, phase-parser/src/parser/oracle_trigger.rs |
| Q1 | candidate | 134 | 113 | 120 | 11 | engine/src/game/quantity.rs, phase-parser/src/parser/oracle_nom/quantity.rs |
| Q2a | below threshold | 11 | 9 | 9 | 7 | phase-parser/src/parser/oracle_nom/quantity.rs |
| Q2b | below threshold | 5 | 5 | 5 | 7 | phase-parser/src/parser/oracle_nom/quantity.rs |
| Q2c | below threshold | 10 | 8 | 10 | 7 | phase-parser/src/parser/oracle_nom/quantity.rs |
| Q3 | candidate | 103 | 87 | 99 | 11 | phase-parser/src/parser/oracle_effect/lower.rs |
| Q4 | no pool | - | - | - | - | behaviour-preserving (legacy fall-through move) |
| R1 | candidate | 242 | 219 | 206 | 31 | phase-parser/src/parser/oracle_effect/mod.rs, phase-parser/src/parser/oracle_target.rs, phase-parser/src/parser/oracle_ir/context.rs |
| R2 | candidate | 304 | 301 | 277 | 46 | phase-parser/src/parser/oracle_effect/mod.rs, phase-parser/src/parser/oracle_effect/assembly.rs, engine/src/game/zone_pipeline.rs, engine/src/game/effects/mod.rs |
| R3 | candidate | 508 | 447 | 492 | 31 | phase-ast/src/types/ability.rs, engine/src/game/quantity.rs |
| R4 | candidate | 147 | 145 | 137 | 8 | phase-parser/src/parser/oracle_ir/context.rs, phase-parser/src/parser/oracle_nom/target.rs |
| R5 | below threshold | 5 | 4 | 5 | 15 | phase-parser/src/parser/oracle_effect/imperative.rs |
| R6 | below threshold | 8 | 6 | 8 | 29 | phase-parser/src/parser/oracle_effect/mod.rs |
| X1a | candidate | 21 | 19 | 10 | 14 | phase-parser/src/parser/oracle_effect/lower.rs, engine/src/game/effects/cast_from_zone.rs |
| X1b | candidate | 18 | 17 | 8 | 27 | engine/src/game/effects/add_target_replacement.rs, phase-ast/src/types/ability.rs |
| X2 | below threshold | 4 | 4 | 4 | 27 | engine/src/game/effects/add_target_replacement.rs, phase-ast/src/types/ability.rs |
| X3 | candidate | 36 | 34 | 30 | 1 | phase-parser/src/parser/oracle_nom/prevention.rs |
| X4 | candidate | 92 | 77 | 89 | 11 | phase-parser/src/parser/oracle_effect/lower.rs |
