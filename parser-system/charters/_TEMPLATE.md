# Wave <N> charter (TEMPLATE: copy to `charters/wave-<N>.md`)

<!-- Rules for the whole file (the review checks these mechanically):
     R1 Every section below is present in every phase entry, in this order, even if the body is "none".
     R2 Scope lists literal file paths or directories. No globs (no `*`, `?`, `{a,b}`, `**`). No file inventory
        and no line numbers: a scope is a rule that says where the work may touch, not a list of what it touches.
     R3 Every deferral names the phase id that lands it. "Later" or "TBD" is not a landing phase.
     R4 `Needs on main` and `Sequence after` are both present; each is `none` or a list.
     R5 No assertions about how the code behaves today (no "currently", "today", "at present", no function-level
        claims about existing behaviour, no counts or yields). Those belong in the phase's own plan.
     R6 Architecture decisions only: what is decided and why, not how it is implemented.
     R7 Facts that age (pools, counts, line numbers) are not written here. Name the pool selector id instead.
     R8 Every phase entry names its premise record: the path of the record that verified the class at the charter
        base (the card list the selector gave, and the rulings read). The charter points at it and states none of its
        contents. A missing premise record is a decision finding. -->

Wave: <N>
Charter base: <commit the charter was cut from>   <!-- provenance only, not a claim about the code -->
Status: draft | in review (round <n> of 3) | certified by <reviewer> on <date>

## Overview

Goal of the wave in two or three sentences. Cap: at most two phase PRs open upstream at once.

## Queue

Ordered list, one line per phase: `<id> <title>`. Window of two. Two phases may be open together only if their
scope rules share no file, measured at cut time.

1. <id> <title>
2. <id> <title>

## Phases

<!-- Copy the block below once per phase. -->

### <id>: <title>

- **Goal:** one sentence naming the class of cards this phase supports. Never a single card.
- **Class:** pool selector id `<id from the selector tool>`. The selector, not this file, defines membership.
- **Premise record:** `<path to the record of the class check at the charter base: selector output and rulings read>`.
  Pointer only; the charter states none of its contents.
- **Scope rule:** where changes may land, as literal paths or directories, no globs:
  - `<path/to/file.rs>`
  - `<path/to/dir/>`
- **Architecture decisions:**
  1. <decision, with the reason>
- **Evidence promised:** a runtime witness per distinct changed parse shape (at most ten shapes) and the exact card
  list matching the hosted receipt. No yield floor and no acceptance rows here.
- **Addenda file:** `charters/wave-<N>.addenda/<id>.md`
- **Deferrals:** each item and the phase that lands it. `none` if nothing is deferred.
  - <deferred item> -> lands in phase <id>
- **Needs on main:** hard dependencies, i.e. phases or upstream PRs that must be merged before this phase can start.
  `none` or:
  - <phase id | PR number>
- **Sequence after:** conflict avoidance only, not a hard dependency (includes the user's open PRs). `none` or:
  - <phase id | PR number>: <the shared seam, named as a rule, not as line numbers>

## Drift rules (copy unchanged)

- Drift that leaves every decision standing: one line in the phase's addenda file.
- Drift that breaks a decision the remaining phases rest on: re-charter only the phases not yet accepted.
- When in doubt, write the addendum. Accepted phases are never reworked in place.
- At each phase's start, re-run the seam-drift check and the pool selector. No time-based expiry.

## Review log

One line per round: `round <n>, <date>, <reviewer>: <n corrections> / <n decisions>`. Certified means a round whose
findings are all corrections. Three rounds without certification: stop and ask the user.
