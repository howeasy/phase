#!/usr/bin/env bash
# PR-body gate: a pull request body must be built from the repository's template and
# head-bound — not the output of `gh pr create --fill`.
#
# Why this exists (issue #10461): `/ship-commits` opens its PR with `gh pr create --fill`,
# which builds the body from commit messages. A commit message cannot carry the two lines
# AI-CONTRIBUTOR §5-6 measures (`Gate A PASS head=<sha>`, `Final review-impl PASS
# head=<sha>`), because the SHA is the commit that carries the message. It also cannot
# carry the template's sections or the engine-implementer handoff block. The result was
# a PR body with none of the fields the review loop, artifact audit and triage read.
#
# ONE AUTHORITY, ONE ADDITION. The verdict on the verification boxes, the two head-bound
# lines, the anchors and the `Method:` line is the repository's own PR-body audit,
# `artifact_profile` in `scripts/pr_review.py` (the function the review loop runs on the
# opened PR), called rather than restated: a change to its rules changes this gate the
# same day. This script only translates the audit's failure codes into messages.
#
# The addition is coverage: this gate requires EVERY `## ` section of the template, not
# only the audit's five artifact headings, because "the body is the template" is what
# the issue asks. It checks that sections exist, not that their text is written. It
# therefore refuses two shapes the audit tolerates: a missing non-artifact section, and a
# duplicated one (a heading quoted inside a fence counts as a heading to the audit's own
# parser too, so quote the template without its `## ` prefix). The section list is read
# from the template itself.
#
# Usage:
#   scripts/check-pr-body.sh <body-file> [<head-sha>]
#
#   <body-file>  the file passed to `gh pr create --body-file`.
#   <head-sha>   the PR's submitted head, 40 hex digits. When given, both head-bound
#                lines must name exactly this commit; when omitted, they must still be
#                present and name the same commit as each other. That mode binds the body
#                to no commit, so it cannot tell a body that is stale for the branch
#                from a current one: pass the head whenever it is known.
#
# Exit status:
#   0  PASS              - every template section present and unique, and the audit
#                          (`artifact_profile`) finds no failure: boxes checked, both
#                          head-bound lines present and unique (naming <head-sha> when
#                          given, else each other), two anchors, one `Method:` line.
#   1  VIOLATION         - at least one missing/duplicate section, or any failure the
#                          audit reports for the body.
#   2  INSTRUMENT FAILURE - the template, the body, the audit module or `python3` could
#                          not be read or run, or <head-sha> is not 40 hex digits.
#
# Tests: scripts/lib/pr_body_tests.sh, run by the Tiltfile `pr-body` resource. No CI job
# invokes the gate — wiring it into CI is a separate decision.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TEMPLATE="$REPO_ROOT/.github/PULL_REQUEST_TEMPLATE.md"
AUDIT="$REPO_ROOT/scripts/pr_review.py"

if [ $# -lt 1 ] || [ $# -gt 2 ]; then
    printf 'usage: %s <body-file> [<head-sha>]\n' "$0" >&2
    exit 2
fi
BODY="$1"
HEAD_SHA="${2:-}"
if [ $# -eq 2 ] && [ -z "$HEAD_SHA" ]; then
    printf '✗ the head argument is empty; pass the 40-hex head or omit it\n' >&2
    exit 2
fi

if [ -n "$HEAD_SHA" ] && ! [[ "$HEAD_SHA" =~ ^[0-9a-fA-F]{40}$ ]]; then
    printf '✗ the head argument must be 40 hex digits, got: %s\n' "$HEAD_SHA" >&2
    exit 2
fi

[ -f "$TEMPLATE" ] || { printf '✗ template not found: %s\n' "$TEMPLATE" >&2; exit 2; }
[ -f "$BODY" ] || { printf '✗ body file not found: %s\n' "$BODY" >&2; exit 2; }
[ -f "$AUDIT" ] || { printf '✗ PR-body audit not found: %s\n' "$AUDIT" >&2; exit 2; }

python3 -I - "$BODY" "$TEMPLATE" "$AUDIT" "$HEAD_SHA" <<'PY_CHECK'
import os
import sys

body_path, template_path, audit_path, head_sha = sys.argv[1:5]

# The audit imports siblings (`pr_review_dashboard`), so its own directory goes on the
# path and it is imported normally — one authority, not a copy of its parsing or rules.
sys.path.insert(0, os.path.dirname(os.path.abspath(audit_path)))
try:
    import pr_review as audit
except Exception as error:  # noqa: BLE001 - any import failure is an instrument fault
    print(f"✗ could not load the PR-body audit: {error}", file=sys.stderr)
    raise SystemExit(2)

try:
    body = open(body_path, encoding="utf-8", errors="replace").read()
    template = open(template_path, encoding="utf-8").read()
except OSError as error:
    print(f"✗ could not read the body or template file: {error}", file=sys.stderr)
    raise SystemExit(2)

failures: list[str] = []

# COVERAGE (this gate's one addition): the required section list is DERIVED from the
# template, never restated here, so a section added there is required the same day.
h2 = audit.H2_HEADING_PATTERN
required: list[str] = []
# Messages name the template's own spelling, not the casefolded key.
display: dict[str, str] = {}
for line in template.splitlines():
    match = h2.match(line.strip())
    if match:
        key = match.group(1).casefold()
        display.setdefault(key, line.strip())
        required.append(key)
if not required:
    print(f"✗ the template holds no `## ` section: {template_path}", file=sys.stderr)
    raise SystemExit(2)

counts: dict[str, int] = {}
for line in body.splitlines():
    match = h2.match(line.strip())
    if match:
        key = match.group(1).casefold()
        counts[key] = counts.get(key, 0) + 1

for heading in required:
    if counts.get(heading, 0) == 0:
        failures.append(f"missing template section: {display.get(heading, heading)}")
    elif counts[heading] > 1:
        failures.append(
            f"duplicate template section: {display.get(heading, heading)}"
            " (each template section must appear once)"
        )

# EVERYTHING ELSE is the audit's own verdict (`artifact_profile`, the function the review
# loop runs on the opened PR), called rather than restated: the verification boxes, the
# two head-bound lines, the anchors and the implementation-method line. The audit binds
# the lines to the PR's head (`headRefOid`); without a head argument the gate binds them
# to Gate A's head, so the two lines must still agree with each other.
def profile_for(head: str) -> dict:
    return audit.artifact_profile({"body": body, "headRefOid": head}, audit.Policy({}))

expected = head_sha.lower()
profile = profile_for(expected)
if not expected:
    profile = profile_for(profile["gate_a_head"] or "")

# The section-heading verdicts are covered above for every template section, a superset
# of the audit's five artifact headings.
SKIPPED_CODES = {"missing_required_h2_headings", "duplicate_required_h2_headings"}
MESSAGES = {
    "missing_gate_a_pass": "missing head-bound line in ## gate a: Gate A PASS head=<40-hex sha> base=<40-hex sha>",
    "duplicate_gate_a_pass": "duplicated head-bound line in ## gate a: Gate A PASS head=",
    "missing_final_review_impl_pass": "missing head-bound line in ## final review-impl: Final review-impl PASS head=<40-hex sha>",
    "duplicate_final_review_impl_pass": "duplicated head-bound line in ## final review-impl: Final review-impl PASS head=",
    "fewer_than_two_anchors": "## Anchored on needs at least two `path:line — note` anchors",
    "invalid_implementation_method": "## Implementation method needs exactly one valid `Method:` line",
}
for code in profile["failures"]:
    if code in SKIPPED_CODES:
        continue
    if code == "stale_gate_a_head":
        submitted = expected or profile["gate_a_head"]
        failures.append(f"Gate A names head {profile['gate_a_head']}, but the submitted head is {submitted}")
    elif code == "stale_final_review_impl_head":
        if expected:
            failures.append(
                f"Final review-impl names head {profile['final_review_head']}, but the submitted head is {expected}"
            )
        else:
            failures.append(
                "Gate A and Final review-impl name different heads: "
                f"{profile['gate_a_head']} vs {profile['final_review_head']}"
            )
    elif code in MESSAGES:
        failures.append(MESSAGES[code])
    elif code in {"unchecked_required_verification", "invalid_required_verification_checkboxes", "missing_or_empty_verification"}:
        pass  # itemised below from the audit's own counts
    else:
        failures.append(f"the PR-body audit refused the body: {code}")

for line in profile["unchecked_required"]:
    failures.append(f"unchecked verification box: {line.removeprefix('- [ ] ')}")
for label, count in profile["required_verification_counts"].items():
    if count == 0 and f"- [ ] {label}" not in profile["unchecked_required"]:
        failures.append(f"missing checked verification box: {label}")
    elif count > 1:
        failures.append(f"duplicated checked verification box: {label}")
if "missing_or_empty_verification" in profile["failures"]:
    failures.append("## Verification is empty")

if failures:
    for failure in failures:
        print(f"✗ {failure}", file=sys.stderr)
    print(
        "\nThe PR body must be built from .github/PULL_REQUEST_TEMPLATE.md. `gh pr create"
        " --fill` builds the body from commit messages and cannot satisfy this gate.",
        file=sys.stderr,
    )
    # 10, not 1: an unexpected exception must not be mistaken for a body violation.
    raise SystemExit(10)

if head_sha:
    print(f"PR body PASS head={expected} ({len(required)} template sections)")
else:
    print(f"PR body PASS ({len(required)} template sections)")
raise SystemExit(0)
PY_CHECK

status=$?
case "$status" in
    0) exit 0 ;;
    10) exit 1 ;;
    2) exit 2 ;;
    *)
        printf '✗ could not run the body check (python3 exit %s)\n' "$status" >&2
        exit 2
        ;;
esac
