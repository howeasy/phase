# Parser probe of the damage-event unit (ticket 28)

Base: 2e832004770cd2cff377cbdfde86d2c0d3caafb3 (out/BASE_SHA.txt), worktree `/storage/projects/parser-m0/wt/probe` (detached, no edits, no commit).
Host minto-4. Oracle text from MTGJSON 5.3.0+20261102 (see premise file); coverage-data (`out/coverage-data.json`) is from 2026-11-14.

## Commands (all re-runnable)
```
cd /storage/projects/parser-m0/wt/probe
export CARGO_TARGET_DIR=/storage/targets/parser-m0 CARGO_INCREMENTAL=0 PATH=$HOME/.local/bin:$HOME/.cargo/bin:$PATH
nohup cargo build --profile tool --bin oracle-gen --features cli > /storage/projects/parser-m0/out/probe-build.log 2>&1 &   # 6m42s cold
cp /storage/projects/phase/data/mtgjson/{AtomicCards,CardTypes,Meta,SetList}.json data/mtgjson/   # baseline wt had no AtomicCards.json
/storage/targets/parser-m0/tool/oracle-gen data --mtgjson data/mtgjson/AtomicCards.json --filter "$(cat results/28/work/names.txt)" --output results/28/work/probe-ast.json
```
`--filter` is a substring match, so 63 faces were exported (e.g. "Lich" matches many); the 34 named cards were read from `probe-ast.json`
(`results/28/work/probe-compact.txt` is the compact dump). Oracle-gen run time 0.9 s. Method: read each card's `replacements`, `triggers`,
`abilities`, `static_abilities` and compared with the Oracle text; every card also has exactly one coverage gap (all 34 are single-gap in
`out/coverage-data.json`). Judgement by reading the AST fields (`damage_modification`, `damage_source_filter`, `damage_target_filter`,
`combat_scope`, `condition`, `expiry`, `execute`); no runtime test was run (ticket forbids test runs). "Unsupported" analogues were taken from
supported cards' AST in `out/card-data.json`.

## Per-card result (RIGHT / WRONG naming the element / UNPARSED)
| Card | Parse of the damage clause | Element at fault |
|---|---|---|
| Lashknife Barrier | WRONG | recipient "creature you control" read as `CreatureOnly` (controller lost) |
| Inquisitor's Flail | sentence 1 RIGHT; sentence 2 WRONG | recipient "equipped creature" dropped (source `Another` creature kept) |
| Goldnight Castigator | sentence 1 RIGHT; sentence 2 WRONG | recipient "this creature" dropped, doubles all damage |
| Curse of Bloodletting | WRONG | recipient "enchanted player" read as any player |
| Disciples of the Inferno | WRONG | recipient "creature, battle, or opponent" read as `CreatureOnly` |
| Rankle and Torbran | WRONG (mode 3) | recipient "player or battle" read as any player (battle lost) |
| Sulfuric Vapors | WRONG | source "red spell" read as any red `Card` (not a spell on the stack) |
| Obosh, the Preypiercer | WRONG | source "you control with an odd mana value" dropped entirely (no source filter) |
| Quest for Pure Flame | WRONG | "any source you control" source filter carries a bogus subtype `Any` (matches nothing); cost parses |
| Anthem of Rakdos | UNPARSED | Hellbent "as long as" gate: replacement dropped, an empty continuous static left |
| Lyzolda, the Blood Witch Avatar | UNPARSED | same |
| Soul-Scar Mage | WRONG | empty `DamageDone` (no execute): "put that many -1/-1 counters on that creature instead" lost |
| Undead Alchemist | WRONG | empty `DamageDone`: "instead that player mills that many cards" lost |
| Szadek, Lord of Secrets | WRONG | empty `DamageDone`: counters on self and mill lost |
| Overblaze | WRONG | "target permanent ... this turn" lost; parsed as a bare permanent doubler with no source filter |
| Lightning, Army of One | WRONG (partly) | `AddTargetReplacement` with no recipient scope ("that player or a permanent that player controls"); duration is on the effect (not verified to run) |
| Jeska, Thrice Reborn | UNPARSED | "until your next turn, if that creature would deal combat damage to one of your opponents, it deals triple" |
| Equal Treatment | UNPARSED | "1 or more damage ... deals 2 damage instead" this turn (`SetTo` exists in the AST) |
| Ghosts of the Innocent | WRONG | empty `DamageDone`; no half-rounded-down modification form |
| Underdark Beholder | UNPARSED | "remove that many eyestalk counters from it instead. If you can't, sacrifice it" (`replacement_structure`) |
| Elderscale Wurm | UNPARSED | "as long as you have 7 or more life, damage that would reduce your life total to less than 7 reduces it to 7" left as an empty static |
| Goblin Bowling Team | WRONG | empty `DamageDone`; "plus the result of a six-sided die roll" |
| Triple Threat | UNPARSED | "they receive triple that amount of commander damage" (`replacement_structure`) |
| Eye for an Eye | WRONG | empty `DamageDone`; "next time a source of your choice ... instead ... deals that much damage to that source's controller" |
| Force Bubble | RIGHT | `DealtDamage` + prevention + `PutCounter` of the event amount: same AST shape as supported Delaying Shield; census row |
| Nefarious Lich | RIGHT (damage sentence) | `DealtDamage` + exile-from-graveyard by event amount + lose-the-game fallback, same shape family as Delaying Shield; census row, not run |
| I Call for Slaughter | damage clause RIGHT | `AddTargetReplacement` `Plus 1`, source `You`, end of turn; the gap is "They gain haste" (a different clause) |
| Conductive Current | damage clause RIGHT | `Plus 2`, noncombat; the gap is the `perpetually gains` wrapper (Track A) |
| Don't Try This at Home | replacement parses; source subtype `Hot` is not a real type | gap is in the activated ability (`unparsed_quantity`), so at least two defects |
| Bitter Feud | WRONG | `Double` with no chosen-player filters; AND "choose two players" is a separate `unknown` effect: two defects |
| Desperate Gambit | WRONG | choose-a-source, coin flip, next-time shield, prevent: a different shape class, not probed further |
| Vuzzle Spaceship | not a damage gap | `Spaceship 6` keyword is `unknown`; the damage text is reminder text |
| The Countdown Is at One | WRONG | recipient any player; and the subgame clause is dropped (engine subgame not present in the AST): not a damage-only gap |
| Lich | not a damage replacement | the gap is a `DamageReceived` trigger plus "if you can't, you lose" |

## Counts (34 probed, all single-gap by census)
- Damage-event gap is the card's gap, parse wrong or unparsed: **24** (Lashknife, Flail, Castigator, Curse, Disciples, Rankle and Torbran,
  Sulfuric Vapors, Obosh, Quest for Pure Flame, Anthem of Rakdos, Lyzolda, Soul-Scar, Undead Alchemist, Szadek, Overblaze, Lightning, Jeska,
  Equal Treatment, Ghosts, Beholder, Elderscale Wurm, Goblin Bowling Team, Triple Threat, Eye for an Eye).
- Parse already right, census row only: 2 (Force Bubble, Nefarious Lich; not run). Damage clause right, gap elsewhere: 3 (I Call for Slaughter, Conductive Current, Don't Try This at Home).
- More than one defect or another class: 5 (Bitter Feud, Desperate Gambit, Vuzzle Spaceship, Countdown, Lich).
- Against ticket 25's buckets: the probe moves Quest for Pure Flame and Elderscale Wurm (its bucket d, 'other') into real damage gaps, and takes Nefarious Lich (its bucket a) and Force Bubble (its b, unsure) out because they parse right; I Call for Slaughter (its d) stays out. Ticket 25's own count was about 21.
- Hidden second defects were checked only as "no other `Unimplemented` node in the AST" for the 17 cut cards: none for 15, and the two with one are Jeska and Equal Treatment (the damage clause itself). Jeska's `[-X]` "each of up to three targets" parses as one `Any` target: a possible second defect, not verified.

## Not verified
Whether each fix makes its card supported (no implementation, no runtime test); whether `AddTargetReplacement` honours the effect-level duration for Lightning; Disciples is an Alchemy card absent from the MTGJSON file used.
