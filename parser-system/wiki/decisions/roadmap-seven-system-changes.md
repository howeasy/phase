# Roadmap: seven system-level changes

On 2026-11-14 Claude and GPT 6.1 Sol agreed, after four rounds, a ranked list of seven system-level changes to raise the
number of supported cards in phase-rs/phase: referent binding and result publication; one noun-phrase grammar with
composable qualifiers; clause and verb-argument frames with coordination; shared conditions (five enums kept separate as
different evaluation times); quantities; replacement and prevention frames with lifetimes; perpetual composition.
Source: magi card `magi-d0debb51`.

On 2026-11-14 the user ruled that "consume everything or fail" is not a fix (it only turns silent misparses into
failures); it stays a verification check. The user also ruled that engine work is in scope when it unlocks a large class,
never for a one-off.

The phase breakdown (about 40 entries in 8 tracks) was written by Claude and reviewed by Sol over three rounds, ending
AGREED as a roadmap, not as certified phases (magi card `magi-45683ba7`). Canonical text: `docs/ROADMAP.md`. Sol's review
corrected a wrong premise: as of `phase-rs/phase@c66ede515f`, `AssemblyEnv::resolve` in `oracle_effect/assembly.rs`
already binds antecedents; two stale comments had said otherwise.

Evidence base: a coverage run of 2026-11-10 (36,280 cards, 6,937 unsupported, 6,214 single-gap) and a 42-row sample of
confirmed misparses labelled independently by Claude and Sol (four rows differed). Pools are candidates, not forecasts.
