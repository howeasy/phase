# N1 phase entry (prototype cut, base 2e83200477) - DRAFT FOR THE USER'S REACTION

> Outside the template body (rules R5/R7 keep counts out of the entry): cut-log.md shows that the one unit below has a
> single-gap yield well under the 15-card floor, and that the roadmap's N1 is four units over four consumer seams.
> The user decides between the options in REPORT.md before this goes into a charter.

Wave: 1
Charter base: 2e832004770cd2cff377cbdfde86d2c0d3caafb3

### N1: Exclusion suffixes on the shared type-phrase reader ("not named", "other than <noun list>")

- **Goal:** type phrases that carry a name exclusion or a type-list exclusion keep that exclusion in the parsed filter,
  wherever the shared type-phrase reader is the consumer.
- **Class:** pool selector id `N1` (`tools/pools.py`).
- **Premise record:** `results/08/premise-N1.md`
- **Scope rule:** where changes may land:
  - `crates/phase-parser/src/parser/oracle_target.rs`
  - `crates/phase-parser/src/parser/oracle_nom/filter.rs`
  - `crates/phase-ast/data/confirmed-misparses.toml`
- **Architecture decisions:**
  1. Reuse `FilterProp::Not` over `FilterProp::Named`, and `TypeFilter::Non`, as the representation; no new field or
     variant, so no enum-variant gate and no compiler-forced sites.
  2. The existing combinator `parse_not_named_suffix` in `oracle_nom/filter.rs` is the single authority for "not named";
     the type-phrase reader in `oracle_target.rs` delegates to it. The private duplicate in `oracle_effect/search.rs`
     is not touched in this phase.
  3. "other than <noun list>" extends `parse_other_than_exclusion` in `oracle_target.rs` (the existing "other than"
     authority) with a type-list leg, instead of adding a second suffix reader.
  4. The census rows of fixed faces are deleted from `confirmed-misparses.toml` in the same change, as its header requires.
- **Evidence promised:** a runtime witness per distinct changed parse shape (at most ten shapes) and the exact card
  list matching the hosted receipt. No yield floor and no acceptance rows here.
- **Addenda file:** `charters/wave-1.addenda/N1.md`
- **Deferrals:**
  - "Enchant <non-X | X you don't control>" keyword line -> lands in phase N1b (proposed, not scheduled)
  - "non-<Subtype>" and "nongreen" in damage, prevention and protection recipients and sources -> lands in phase N6b (roadmap id)
  - "another <type>" as an attach destination ("Attach ... to another creature") -> lands in phase N1c (proposed, not scheduled)
  - "<type> type other than Wall" choice domains -> lands in phase N6d (roadmap id)
  - "from anywhere other than your hand" cast-origin exclusion -> lands in phase N1d (proposed, not scheduled)
- **Needs on main:** none
- **Sequence after:**
  - PR 10752: the shared named-filter terminator seam in `oracle_target.rs` (per ticket 07; not re-checked, no network)
  - PR 10740: the shared zone-suffix seam in `oracle_target.rs` (per ticket 07; not re-checked)
  - PR 10477: the shared zone-qualifier seam in `oracle_target.rs` (per ticket 07; not re-checked)
