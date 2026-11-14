# parser-system

A programme of system-level changes to the Oracle parser and engine of phase-rs/phase that raises how many Magic cards the engine supports. It exists to replace one-card-at-a-time fixing with changes that each cover a class of cards.

## Language

**Supported card**:
A card the engine handles with no gap in its parsed abilities. The count of supported cards across all formats is the one measure of success; per-format counts are context only.
_Avoid_: Working card, covered card, passing card

**Gap**:
A clause of a card's text the parser fails on or misreads, so the card is not supported.
_Avoid_: Bug, miss, failure

**Single-gap card**:
An unsupported card with exactly one gap, so fixing that gap makes the card supported.
_Avoid_: Near-miss, quick win

**Pool**:
The set of unsupported cards whose gaps belong to one class of text. A pool is a candidate, not a promise of how many cards a fix will support.
_Avoid_: Bucket, backlog

**Phase**:
One independently mergeable change that fixes a class of cards and lands as one pull request. It is never a fix for a single card.
_Avoid_: Task, step, PR

**Unit**:
One coherent behaviour that a single checklist pass can implement. A phase is meant to be one unit.
_Avoid_: Feature, chunk

**Wave**:
A group of phases cut and reviewed together because they are about to start. The map ends at the first wave's charter; later waves are cut only when they are next.
_Avoid_: Batch, milestone, release

**Charter**:
The reviewed statement of a wave's phases: goal, scope as literal file paths, architecture decisions, dependencies and what each phase leaves to a later one.
_Avoid_: Plan, spec, roadmap

**Addendum**:
One line in a phase's addenda file recording drift that leaves every charter decision standing. It names the decision it touches and what drifted.
_Avoid_: Amendment, charter edit

**Re-charter**:
Re-running the charter and its review over the phases not yet accepted, because drift broke a decision the rest of the design rests on. Accepted phases are never reworked in place.
_Avoid_: Replan, restart

**Roadmap**:
The agreed ordered list of system-level changes with their seams. It is research, not a charter: no phase in it is certified until it has been cut and reviewed.
_Avoid_: Plan, charter

**Durable work**:
Work about things that do not change, such as card text and rules text, or tools that can be re-run on fresh data. It can be done ahead of time.
_Avoid_: Early work

**Perishable work**:
Work about the state of the code or of coverage, such as pools, line numbers, file counts and unit cuts. It goes stale as upstream moves, so it is done just in time for the one phase about to start.
_Avoid_: Late work
