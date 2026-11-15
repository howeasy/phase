# Ticket 23 report: runtime tests for the four census PARSE-RIGHT rows

Base 2e83200477 (worktree `/storage/projects/parser-m0/wt/census-pilot`, one new file, no existing file edited, no commit).
Host: minto host this session ran on (not otherwise identified). Test file: `crates/engine/tests/census_pilot.rs`
(copy: `results/23/tests/census_pilot.rs`). It is a new top-level test target (registering it in `tests/integration/main.rs`
would edit an existing file); upstream's `no_top_level_test_binaries` check would reject it, so it is inspection-only.
Command (all four cards, 6 tests, all pass):
`cd wt/census-pilot && CARGO_TARGET_DIR=/storage/targets/parser-m0 CARGO_INCREMENTAL=0 cargo test -p phase-engine --test census_pilot`
(package is `phase-engine`, not `engine`). Build log: `results/23/build.log` (cold-ish build 2m23s).
Oracle text: verbatim from `/storage/projects/pr10570-readonly-baseline-35048/card-data.json` (another baseline's export; the
repo worktree has no full card data). Cards are built by `from_oracle_text` (live parser at the base commit), not `add_real_card`.

| Card | Cited clause | Tests and assertions | Result |
|---|---|---|---|
| arm with aether | "Until end of turn, creatures you control gain "Whenever this creature deals damage to an opponent, you may return target creature that player controls to its owner's hand."" | `arm_with_aether_accept_returns_victim`, `..._decline_keeps_victim`: cast sorcery, attack unblocked, combat damage; asserts the OptionalEffectChoice prompt for P0, victim still on battlefield before choice, accept puts it in P1's hand, decline leaves it, P1 life 18 (reach guard) | pass |
| entangler | "Enchanted creature can block any number of creatures." | `entangler_lets_enchanted_creature_block_three`: Aura cast through pipeline onto P1 creature (attached asserted); 3 attackers; block capacity None for host vs Some(1) for an unenchanted control; control double-block rejected; host's 3 blocks accepted and all attackers show host as blocker | pass |
| lost days | "The owner of target creature or enchantment puts it into their library second from the top or on the bottom." | `lost_days_second_from_top`, `lost_days_bottom`: target creature controlled by P0 but owned by P1; asserts the TopOrBottomChoice goes to P1 (owner), library[1] or last holds it, it left the battlefield, P0 gets one Clue, ends at Priority with empty stack | pass |
| ral, crackling wit | "You get an emblem with "Instant and sorcery spells you cast have storm."" | `ral_emblem_gives_storm`: loyalty-10 Ral, activate -10 (ability index 2); draws 3, one emblem in Command under P0; then three 1-life spells (instant, instant, sorcery): life gains 1, 2, 3 (storm copies 0, 1, 2) | pass |

Reading: for all four the engine behaves as the Oracle text says on the paths tested, so the readers' PARSE-RIGHT labels are
confirmed at runtime for these four. Census rows for them look like false positives (not verified beyond these tests).

Not verified / limits:
- Tests were not run against a reverted or alternate build; "fails if behaviour is wrong" is by assertion design only.
- Entangler: the builder does not derive the `Enchant creature` keyword from text, so the test adds it by hand, mirroring
  card-data's separate `keywords` entry. Ral: starting loyalty 10 (printed 4) to afford -10; the +1/-3 abilities and the
  noncreature-cast loyalty trigger were not exercised. Lost Days: the creature half only, not the enchantment half, not the
  Clue's own ability. Arm with Aether: creatures entering after the spell resolves were not checked.
- The census clause might have been misparsed in other contexts (e.g. other card data path); only this pipeline was run.
- Wall time well under 90 minutes.

DONE
