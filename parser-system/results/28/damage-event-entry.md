# Charter entry: damage-event replacements (ticket 28)

<!-- Written to charters/_TEMPLATE.md rules R1-R8. Phase id `DE1` is provisional: the roadmap has no entry for this class
     (ticket 25), so the chief assigns the final id when the entry is merged into a charter. Not written into charters/. -->

### DE1: Bind source, recipient and gate qualifiers on damage replacements

- **Goal:** Make the damage-event replacements whose arithmetic or replacement effect already has a typed form carry every qualifier
  of their Oracle text (who deals the damage, who or what receives it, when it applies), and parse the "instead, that many" forms that
  replace damage with another effect, so the class of cards with such a replacement is supported.
- **Class:** pool selector id `tools/amount_modifier_pool.py` (damage-event kind), narrowed by the parser probe recorded in the premise record.
  The selector, not this file, defines membership.
- **Premise record:** `results/28/premise-damage-event.md` (card list at the base commit and the twelve rulings read; probe in
  `results/28/probe.md`). Pointer only.
- **Scope rule:** where changes may land, as literal paths:
  - `crates/phase-parser/src/parser/oracle_replacement.rs`
  - `crates/phase-parser/src/parser/oracle_nom/filter.rs`
  - `crates/phase-parser/src/parser/oracle_tests.rs`
  - `crates/phase-ast/src/types/ability.rs`
  - `crates/phase-ast/data/confirmed-misparses.toml`
  - `crates/engine/src/game/replacement.rs`
  - `crates/engine/src/game/effects/add_target_replacement.rs`
  - `crates/engine/src/game/effects/prevent_damage.rs`
  - `crates/engine/tests/integration/`
  - Standing inclusion classes (compiler-forced sites, shared registration files, comment-only edits) are implied.
- **Architecture decisions:**
  1. **One recipient authority.** A damage replacement's recipient is a typed `DamageTargetFilter` value, extended to express a
     host-relative object recipient (this creature, equipped creature, a creature you control), an enchanted-player scope, and a union of
     recipient legs (creature, battle, opponent, player). Reason: `matches_damage_target_filter` is designated the single authority every
     route (stack, combat, prevention shields) evaluates a recipient through, so a new recipient form is added there and nowhere else.
  2. **Source qualifiers use the shared typed-filter grammar.** "A red spell", "with an odd mana value" and the article "any" in "any source
     you control" are bound by the same filter grammar other phrases use, never by damage-specific string cases. Reason: this keeps
     the noun-phrase work of Track N from forking.
  3. **Gates reuse the replacement condition surface.** "As long as <condition>" and ability-word-prefixed gates (Hellbent) on a damage
     replacement lower to `ReplacementCondition`, by extending the existing antecedent reader. Reason: one condition type for replacements.
  4. **"Instead, that many" is a prevention-shield-plus-execute, not a new modification.** A replacement that substitutes another effect
     for damage keeps the established representation (all damage replaced, an execute that reads the event amount), carrying source filter,
     combat scope and recipient filter. Reason: one representation for replacing damage with an effect, so the work is binding the clause, not a second mechanism.
  5. **Riders stay `AddTargetReplacement`.** "This turn" and "until your next turn" damage riders carry the recipient scope on the replacement
     definition and the duration on the effect. Reason: no second install path.
  6. **Fail closed.** A qualifier the grammar cannot bind makes the replacement unparsed (an honest gap) and never a widened replacement.
     Reason: widening silently doubles damage for every source and recipient.
  7. **No change to damage ordering.** Choice among several applicable replacements (CR 616.1) and the combat batch phases are untouched;
     every new form reaches them only through the matcher in decision 1.
- **Evidence promised:** a runtime witness per distinct changed parse shape (at most ten shapes) and the exact card list matching the
  hosted receipt. No yield floor and no acceptance rows here.
- **Addenda file:** `charters/wave-1.addenda/DE1.md`
- **Deferrals:** each item and the phase that lands it.
  - Half-rounded-down damage (a new modification form) -> lands in phase DE2
  - Fixed-amount override with a threshold and "any source" this-turn rider (set damage to 2) -> lands in phase DE2
  - Counter-removal replacement of damage with a failure branch ("if you can't, sacrifice it") -> lands in phase DE2
  - Life-floor replacement gated by "as long as" -> lands in phase DE2
  - Die-roll addend, commander-damage multiplier and next-time chosen-source redirect -> lands in phase DE2
  - Haste granted to created tokens (the other clause of one scheme card) -> lands in phase R1
  - Perpetual wrapper around a damage replacement -> lands in phase A1
  - DE2 is a follow-on of this class, cut only when it is next (wave 2); it does not exist as a charter entry yet.
- **Needs on main:** none
- **Sequence after:**
  - N1: shared typed-filter grammar (`oracle_nom/filter.rs`), if the spell-source and mana-value qualifiers land there
  - 10636, 10637: the anaphor-resolution seam, if the "that creature" / "that player" riders route through it (not verified)
