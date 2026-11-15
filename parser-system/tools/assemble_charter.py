"""Assemble charters/wave-1.md from the three cut entries (results/26, 27, 28). Chief-of-staff tool, run once per charter draft.

Usage: python3 assemble_charter.py <R4-entry.md> <P3-entry.md> <DE1-entry.md> <out charters/wave-1.md>
Applies the chief's corrections to the worker entries (listed in CORRECTIONS) and adds the header, queue and footer.
"""
import re
import sys

HEADER = """# Wave 1 charter

Wave: 1
Charter base: 2e83200477   <!-- provenance only, not a claim about the code -->
Status: draft (not yet reviewed)

## Overview

Three phases that each fix a class of cards through the parser (and, where named, the engine), chosen after the pools were
re-measured against what each really holds: R4 (a player named by an antecedent is the actor or recipient of the following
effect), P3 (a condition about a declared target or the triggering object) and DE1 (damage replacements that carry every qualifier
of their text). Cap: at most two phase PRs open upstream at once. Each phase is an ordinary single-phase run branched from
upstream main (`docs/adr/0001-phases-are-independent-single-phase-runs.md`). The census-release track (rows deleted from
`confirmed-misparses.toml` after two blind readings and runtime witnesses) is outside this charter until a verified batch exists.

`crates/phase-ast/data/confirmed-misparses.toml` is a shared registration file: every phase deletes the rows it fixes, so overlap
on it does not count against the file-disjoint rule.

## Queue

Order and window of two. Two phases may be open together only if their scope rules share no file other than the shared
registration file above (measured at cut time from the scope rules below):
- P3 and DE1 share no other file: they are the first window.
- R4 shares `oracle_trigger.rs` and `oracle_effect/tests.rs` with P3 and `oracle_replacement.rs` and the integration test directory
  with DE1: it opens after both have merged, or after the overlap is re-measured at its start.

1. P3 Referent-predicate grammar on the target or triggering object
2. DE1 Damage replacements carry every qualifier of their text
3. R4 Projected-player subjects and recipients

## Phases
"""

FOOTER = """
## Later phases named as landing phases

These are named so every deferral above names a landing phase; none is part of this charter and none is cut yet: R1, R2, R4b
(follow-on of R4: possessed-zone owner binding, gain-control recipient, copy or cast by the projected player, damage recipient,
attack requirement), R6, P1a, P1b, P5, X1a, A1, DE2 (follow-on of DE1). Each is cut only when it is next.

## Drift rules (copy unchanged)

- Drift that leaves every decision standing: one line in the phase's addenda file.
- Drift that breaks a decision the remaining phases rest on: re-charter only the phases not yet accepted.
- When in doubt, write the addendum. Accepted phases are never reworked in place.
- At each phase's start, re-run the seam-drift check and the pool selector. No time-based expiry.

## Review log

One line per round: `round <n>, <date>, <reviewer>: <n corrections> / <n decisions>`. Certified means a round whose
findings are all corrections. Three rounds without certification: stop and ask the user.
"""

CORRECTIONS = [
    ('P3', '  - `confirmed-misparses.toml`', '  - `crates/phase-ast/data/confirmed-misparses.toml`'),
]


def clean(entry):
    entry = re.sub(r'(?s)^# Charter entry:.*?\n(?=### )', '', entry)
    entry = re.sub(r'(?s)<!--.*?-->\n?', '', entry)
    return entry.strip() + '\n'


def main(r4, p3, de1, out):
    ents = {'R4': clean(open(r4, encoding='utf-8').read()), 'P3': clean(open(p3, encoding='utf-8').read()),
            'DE1': clean(open(de1, encoding='utf-8').read())}
    for pid, old, new in CORRECTIONS:
        ents[pid] = ents[pid].replace(old, new)
    # R4: the sequence-after claim about 10636 and 10637 is replaced by what ticket 07 found
    ents['R4'] = re.sub(r'(?s)- \*\*Sequence after:\*\*.*$',
                        '- **Sequence after:**\n  - P3 and DE1: shared files `oracle_trigger.rs`, `oracle_effect/tests.rs`, `oracle_replacement.rs` '
                        'and the integration test directory (see Queue)\n  - PR 10540: shares `oracle_effect/mod.rs` '
                        '(different functions; textual conflicts only)\n', ents['R4'])
    body = '\n'.join(ents[k] for k in ('P3', 'DE1', 'R4'))
    open(out, 'w', encoding='utf-8', newline='\n').write(HEADER + '\n' + body + FOOTER)


if __name__ == '__main__':
    main(*sys.argv[1:5])
