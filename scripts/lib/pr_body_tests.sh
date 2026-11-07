#!/usr/bin/env bash
# Fixture seams for scripts/check-pr-body.sh (issue #10461).
#
# The gate calls the repository PR-body audit (`artifact_profile` in `scripts/pr_review.py`)
# for its verdict, so each row here states a body and the verdict that audit gives it —
# except three groups the audit has no verdict for: the rows for the gate's TWO documented
# additions (every template section required and unique, which the audit tolerates; and
# `Method: not-applicable` refused when the changed files are unknown), and the
# instrument rows, which pin the gate's own exit codes. The positive
# fixture is BUILT FROM .github/PULL_REQUEST_TEMPLATE.md, so a section added to the
# template is required and exercised the same day — no second list to drift.
#
# Usage: scripts/lib/pr_body_tests.sh   (exit 0 = all rows pass, 1 = a row failed)
# No cargo, no network, no repo mutation: everything happens in a temp directory.
set -uo pipefail
# A caller may be a pre-commit hook. Never let its git environment redirect the throwaway
# repository's writes (or the gate's `git -C`) to the caller's repository, or let global
# hooks, signing or config touch the fixture commits.
unset GIT_INDEX_FILE GIT_DIR GIT_WORK_TREE GIT_PREFIX GIT_COMMON_DIR
unset GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
unset GIT_CONFIG_PARAMETERS GIT_CONFIG_COUNT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
GATE="$REPO_ROOT/scripts/check-pr-body.sh"
TEMPLATE="$REPO_ROOT/.github/PULL_REQUEST_TEMPLATE.md"

PASS=0
FAIL=0
TMP="$(mktemp -d "${TMPDIR:-/tmp}/pr-body-tests.XXXXXX")" || {
    printf 'FAIL could not create a temp dir\n' >&2
    exit 1
}
trap 'rm -rf "$TMP"' EXIT

HEAD_A="4f12def7a841cd107eadcdc86f5824dda0c136bf"
HEAD_B="bf584d6bd39f254549be49ed9ff2b845e748e32c"
BASE="9b6e15ac7d6e2f0e8a4f0d1c6a7b3e5f2d8c9a10"
LAST_OUT=""

ok() {
    PASS=$((PASS + 1))
    printf 'ok   %s\n' "$1"
}

bad() {
    FAIL=$((FAIL + 1))
    printf 'FAIL %s\n' "$1"
}

# expect <row name> <expected exit> <body file> [head]
expect() {
    local name="$1" want="$2" body="$3" head="${4:-}"
    local rc
    if [ -n "$head" ]; then
        LAST_OUT="$("$GATE" "$body" "$head" 2>&1)"
    else
        LAST_OUT="$("$GATE" "$body" 2>&1)"
    fi
    rc=$?
    if [ "$rc" -eq "$want" ]; then
        ok "$name (exit $rc)"
    else
        bad "$name: expected exit $want, got $rc"
        printf '%s\n' "$LAST_OUT" | sed 's/^/     /'
    fi
}

expect_message() {
    local name="$1" needle="$2"
    if printf '%s' "$LAST_OUT" | grep -qF "$needle"; then
        ok "$name message names: $needle"
    else
        bad "$name: message does not name '$needle'"
        printf '%s\n' "$LAST_OUT" | sed 's/^/     /'
    fi
}

# A correctly filled body: the real template, boxes checked, both head-bound lines
# naming $1, and a real base.
mkbody() {
    local head="$1" out="$2"
    sed \
        -e 's/^- \[ \]/- [x]/' \
        -e "s|^Gate A PASS head=<40-hex-sha> base=<40-hex-sha>$|Gate A PASS head=$head base=$BASE|" \
        -e "s|^Final review-impl PASS head=<40-hex-sha>$|Final review-impl PASS head=$head|" \
        "$TEMPLATE" > "$out"
}

# set_method <file> <replacement Method line>: portable in-place edit (`sed -i` takes a
# backup suffix on BSD/macOS and none on GNU, so write to a temp file and move it).
set_method() {
    sed "s|^Method: /engine-implementer\$|$2|" "$1" > "$1.tmp" && mv "$1.tmp" "$1"
}

# ---------------------------------------------------------------- instrument
[ -f "$TEMPLATE" ] || { printf 'FAIL template missing: %s\n' "$TEMPLATE" >&2; exit 1; }
[ -x "$GATE" ] || { printf 'FAIL gate missing or not executable: %s\n' "$GATE" >&2; exit 1; }

TEMPLATE_SECTIONS="$(grep -cE '^## ' "$TEMPLATE")"
if [ "$TEMPLATE_SECTIONS" -ge 10 ]; then
    ok "reach: the template carries $TEMPLATE_SECTIONS sections"
else
    bad "reach: template carries only $TEMPLATE_SECTIONS sections"
fi

mkbody "$HEAD_A" "$TMP/good.md"

# ---------------------------------------------------------------- row 1: --fill
# What `gh pr create --fill` produces: commit subjects and bodies, no sections.
cat > "$TMP/fill.md" <<'EOF'
perf(engine): retire a shortcut repetition's write-only journal payloads

Issue #10475: a taken loop's journal grew with every repetition because each
cycle journals whole stack entries, trigger/LKI context sets and object
snapshots, and nothing dropped them until the turn boundary.

Refs #10475
EOF
expect "--fill body is refused" 1 "$TMP/fill.md" "$HEAD_A"
expect_message "--fill body" "missing template section: ## Summary"
expect_message "--fill body" "missing template section: ## Gate A"

# ---------------------------------------------------------------- row 2: correct
expect "template body with matching head passes" 0 "$TMP/good.md" "$HEAD_A"
expect_message "template body" "PR body PASS head=$HEAD_A"

# The pre-PR authoring case: no head argument yet, lines still required.
expect "template body passes without a head argument" 0 "$TMP/good.md"
expect_message "no-head run" "PR body PASS ("

# ---------------------------------------------------------------- row 3: wrong head
expect "a body bound to another head is refused" 1 "$TMP/good.md" "$HEAD_B"
expect_message "wrong head" "Gate A names head $HEAD_A, but the submitted head is $HEAD_B"

# Final review-impl alone naming another commit is refused: a regression comparing only
# Gate A against the head would otherwise pass every row.
sed "s|^Final review-impl PASS head=.*|Final review-impl PASS head=$HEAD_B|" "$TMP/good.md" > "$TMP/stale-review.md"
expect "a stale Final review-impl beside a current Gate A is refused" 1 "$TMP/stale-review.md" "$HEAD_A"
expect_message "stale review" "Final review-impl names head $HEAD_B, but the submitted head is $HEAD_A"

# ---------------------------------------------------------------- row 4: boxes
# The audit's box rule: each required label exactly once as `- [x] <label>` inside
# `## Verification`, never as `- [ ] <label>`.
python3 - "$TMP/good.md" > "$TMP/unchecked.md" <<'PY'
import sys

sys.stdout.write(open(sys.argv[1], encoding="utf-8").read().replace("- [x]", "- [ ]", 1))
PY
expect "one unchecked box is refused" 1 "$TMP/unchecked.md" "$HEAD_A"
expect_message "unchecked box" "unchecked verification box: Required checks ran clean"

python3 - "$TMP/good.md" > "$TMP/upper-box.md" <<'PY'
import sys

sys.stdout.write(open(sys.argv[1], encoding="utf-8").read().replace("- [x]", "- [X]"))
PY
expect "an uppercase checked box is refused (the artifact audit reads lowercase only)" 1 "$TMP/upper-box.md" "$HEAD_A"
expect_message "uppercase box" "missing checked verification box"

python3 - "$TMP/good.md" > "$TMP/dup-box.md" <<'PY'
import sys

body = open(sys.argv[1], encoding="utf-8").read()
label = "- [x] Both anchors cite existing analogous code at the same seam."
sys.stdout.write(body.replace(label, label + "\n" + label))
PY
expect "a duplicated checked box is refused" 1 "$TMP/dup-box.md" "$HEAD_A"
expect_message "duplicated box" "duplicated checked verification box"

# A stray unchecked item that is NOT one of the audit's required labels is the author's
# business: the artifact audit (`artifact_profile`) passes it, so the gate must too.
python3 - "$TMP/good.md" > "$TMP/stray-box.md" <<'PY'
import sys

body = open(sys.argv[1], encoding="utf-8").read()
marker = "- [x] Required checks ran clean"
head, _, rest = body.partition(marker)
sys.stdout.write(head + marker + rest.replace("\n", "\n- [ ] follow-up: none, this is a custom item\n", 1))
PY
grep -qF -- "- [ ] follow-up: none, this is a custom item" "$TMP/stray-box.md" \
    && ok "reach: the custom unchecked item is in the fixture" \
    || bad "reach: the custom unchecked item did not reach the fixture"
expect "a custom unchecked item inside ## Verification is not a violation" 0 "$TMP/stray-box.md" "$HEAD_A"

# ---------------------------------------------------------------- row 5: sections
python3 - "$TMP/good.md" > "$TMP/no-section.md" <<'PY'
import sys

body = open(sys.argv[1], encoding="utf-8").read()
sys.stdout.write(body.replace("## Claimed parse impact\n", ""))
PY
expect "a body missing one template section is refused" 1 "$TMP/no-section.md" "$HEAD_A"
expect_message "missing section" "missing template section: ## Claimed parse impact"

python3 - "$TMP/good.md" > "$TMP/dup-section.md" <<'PY'
import sys

sys.stdout.write(open(sys.argv[1], encoding="utf-8").read() + "\n## Summary\n\nagain\n")
PY
expect "a duplicate template section is refused" 1 "$TMP/dup-section.md" "$HEAD_A"
expect_message "duplicate section" "duplicate template section: ## Summary"

# ---------------------------------------------------------------- row 6: head-bound lines
python3 - "$TMP/good.md" > "$TMP/no-final.md" <<'PY'
import sys

body = open(sys.argv[1], encoding="utf-8").read()
sys.stdout.write("\n".join(l for l in body.splitlines() if not l.startswith("Final review-impl PASS head=")))
PY
expect "a body without the Final review-impl line is refused" 1 "$TMP/no-final.md" "$HEAD_A"
expect_message "missing final line" "missing head-bound line in ## final review-impl"

# The audit reads each line from ITS OWN section: a real line parked elsewhere, with the
# template's placeholder left in the section, reads as missing there.
python3 - "$TMP/good.md" > "$TMP/misplaced.md" <<'PY'
import sys

body = open(sys.argv[1], encoding="utf-8").read()
gate = f"Gate A PASS head={body.split('Gate A PASS head=')[1].split()[0]} base={body.split('base=')[1].split()[0]}"
lines = []
for line in body.splitlines():
    if line.startswith("Gate A PASS head="):
        lines.append("Gate A PASS head=<40-hex-sha> base=<40-hex-sha>")
    else:
        lines.append(line)
sys.stdout.write("\n".join(lines) + "\n\n" + gate + "\n")
PY
expect "head-bound lines outside their section are refused" 1 "$TMP/misplaced.md" "$HEAD_A"
expect_message "misplaced lines" "missing head-bound line in ## gate a"

# A duplicated head-bound line naming the submitted head is a second claim: the audit
# refuses it, so the gate must too.
python3 - "$TMP/good.md" > "$TMP/dup-line.md" <<'PY'
import sys

body = open(sys.argv[1], encoding="utf-8").read()
lines = []
for line in body.splitlines():
    lines.append(line)
    if line.startswith("Gate A PASS head="):
        lines.append(line)
sys.stdout.write("\n".join(lines) + "\n")
PY
expect "a duplicated Gate A line is refused" 1 "$TMP/dup-line.md" "$HEAD_A"
expect_message "duplicated line" "duplicated head-bound line in ## gate a"

python3 - "$TMP/good.md" > "$TMP/no-base.md" <<'PY'
import sys

body = open(sys.argv[1], encoding="utf-8").read()
sys.stdout.write(body.replace(" base=" + "9b6e15ac7d6e2f0e8a4f0d1c6a7b3e5f2d8c9a10", ""))
PY
expect "a Gate A line without base is refused" 1 "$TMP/no-base.md" "$HEAD_A"
expect_message "no base" "missing head-bound line in ## gate a"

python3 - "$TMP/good.md" > "$TMP/uppercase.md" <<'PY'
import re
import sys

body = open(sys.argv[1], encoding="utf-8").read()
sys.stdout.write(re.sub(r"(PASS head=)([0-9a-f]{40})", lambda m: m.group(1) + m.group(2).upper(), body))
PY
expect "an uppercase SHA is refused (the audit parses lowercase only)" 1 "$TMP/uppercase.md" "$HEAD_A"
expect_message "uppercase SHA" "missing head-bound line"

# ---------------------------------------------------------------- row 6a: the audit's other rules
# The gate inherits these by calling the audit; a row each proves the call reaches them.
sed -e '/^- path\/to\/existing.rs:456/d' "$TMP/good.md" > "$TMP/one-anchor.md"
expect "fewer than two anchors is refused" 1 "$TMP/one-anchor.md" "$HEAD_A"
expect_message "one anchor" "needs at least two"
sed -e 's|^Method: /engine-implementer$|Method: made it up|' "$TMP/good.md" > "$TMP/bad-method.md"
expect "an invalid Method line is refused" 1 "$TMP/bad-method.md" "$HEAD_A"
expect_message "bad method" "Method:"

# ---------------------------------------------------------------- row 6c: the changed files decide Method
# `Method: not-applicable` is valid only when no engine/server/draft path changed. The gate
# lists `git diff --name-only -z <base>...<head>` in its own repository, so the rows run in
# a throwaway repository that holds a copy of the gate, the audit, the policy and the template.
GIT_REPO="$TMP/gitrepo"
mkdir -p "$GIT_REPO/scripts" "$GIT_REPO/.github" "$GIT_REPO/.agents"
cp "$GATE" "$GIT_REPO/scripts/check-pr-body.sh"
cp "$REPO_ROOT/scripts/pr_review.py" "$REPO_ROOT/scripts/pr_review_dashboard.py" "$GIT_REPO/scripts/"
cp "$TEMPLATE" "$GIT_REPO/.github/PULL_REQUEST_TEMPLATE.md"
cp "$REPO_ROOT/.agents/pr-review-policy.toml" "$GIT_REPO/.agents/"
git_in() {
    git -C "$GIT_REPO" -c user.name=t -c user.email=t@example.invalid \
        -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"
}
git_in init -q && git_in add -A && git_in commit -q --no-verify -m base
GIT_BASE="$(git_in rev-parse HEAD)"
mkdir -p "$GIT_REPO/crates/engine/src"
printf '// engine change\n' > "$GIT_REPO/crates/engine/src/lib.rs"
git_in add -A && git_in commit -q --no-verify -m engine
GIT_ENGINE_HEAD="$(git_in rev-parse HEAD)"
printf 'a note\n' > "$GIT_REPO/NOTES.txt"
git_in add -A && git_in commit -q --no-verify -m notes
GIT_NOTES_HEAD="$(git_in rev-parse HEAD)"
mkbody "$GIT_ENGINE_HEAD" "$TMP/engine-body.md"
set_method "$TMP/engine-body.md" 'Method: not-applicable — scripts only'
grep -qF "Method: not-applicable" "$TMP/engine-body.md" \
    && ok "reach: the engine-PR fixture carries a not-applicable Method line" \
    || bad "reach: the not-applicable Method line did not reach the fixture"
LAST_OUT="$("$GIT_REPO/scripts/check-pr-body.sh" "$TMP/engine-body.md" "$GIT_ENGINE_HEAD" "$GIT_BASE" 2>&1)"; rc=$?
if [ "$rc" -eq 1 ]; then ok "an engine PR cannot claim Method: not-applicable (exit 1)"; else bad "engine PR not-applicable: expected exit 1, got $rc"; fi
expect_message "engine not-applicable" "valid \`Method:\` line"
mkbody "$GIT_NOTES_HEAD" "$TMP/notes-body.md"
set_method "$TMP/notes-body.md" 'Method: not-applicable — a note only'
"$GIT_REPO/scripts/check-pr-body.sh" "$TMP/notes-body.md" "$GIT_NOTES_HEAD" "$GIT_ENGINE_HEAD" >/dev/null 2>&1; rc=$?
if [ "$rc" -eq 0 ]; then ok "a PR whose files hold no engine path may claim Method: not-applicable"; else bad "notes-only not-applicable: expected exit 0, got $rc"; fi
LAST_OUT="$("$GATE" "$TMP/notes-body.md" "$GIT_NOTES_HEAD" 2>&1)"; rc=$?
if [ "$rc" -eq 1 ]; then ok "not-applicable without a base is refused as unverifiable (exit 1)"; else bad "not-applicable, no base: expected exit 1, got $rc"; fi
expect_message "not-applicable no base" "cannot be checked without the PR's changed files"
# An engine path with a non-ASCII name is the case git quotes without -z: it must still be
# classified as engine.
printf '// non-ascii engine file\n' > "$GIT_REPO/crates/engine/src/é.rs"
git_in add -A && git_in commit -q --no-verify -m quoted
GIT_QUOTED_HEAD="$(git_in rev-parse HEAD)"
mkbody "$GIT_QUOTED_HEAD" "$TMP/quoted-body.md"
set_method "$TMP/quoted-body.md" 'Method: not-applicable — a note only'
"$GIT_REPO/scripts/check-pr-body.sh" "$TMP/quoted-body.md" "$GIT_QUOTED_HEAD" "$GIT_NOTES_HEAD" >/dev/null 2>&1; rc=$?
if [ "$rc" -eq 1 ]; then ok "a non-ASCII engine path is still classified as engine (exit 1)"; else bad "quoted engine path not-applicable: expected exit 1, got $rc"; fi
# A range that lists no file is an instrument failure, not permission.
"$GIT_REPO/scripts/check-pr-body.sh" "$TMP/engine-body.md" "$GIT_ENGINE_HEAD" "$GIT_ENGINE_HEAD" >/dev/null 2>&1; rc=$?
if [ "$rc" -eq 2 ]; then ok "an empty file range is an instrument failure"; else bad "empty range: expected exit 2, got $rc"; fi
# A missing review policy would classify nothing as engine: instrument failure.
mv "$GIT_REPO/.agents/pr-review-policy.toml" "$GIT_REPO/.agents/policy.gone"
"$GIT_REPO/scripts/check-pr-body.sh" "$TMP/engine-body.md" "$GIT_ENGINE_HEAD" "$GIT_BASE" >/dev/null 2>&1; rc=$?
mv "$GIT_REPO/.agents/policy.gone" "$GIT_REPO/.agents/pr-review-policy.toml"
if [ "$rc" -eq 2 ]; then ok "a missing review policy is an instrument failure"; else bad "missing policy: expected exit 2, got $rc"; fi
"$GATE" "$TMP/good.md" "$HEAD_A" "short" >/dev/null 2>&1; rc=$?
if [ "$rc" -eq 2 ]; then ok "a malformed base is an instrument failure"; else bad "malformed base: expected exit 2, got $rc"; fi
"$GATE" "$TMP/good.md" "" "$HEAD_B" >/dev/null 2>&1; rc=$?
if [ "$rc" -eq 2 ]; then ok "a base without a head is an instrument failure"; else bad "base without head: expected exit 2, got $rc"; fi
"$GIT_REPO/scripts/check-pr-body.sh" "$TMP/notes-body.md" "$GIT_NOTES_HEAD" "$HEAD_B" >/dev/null 2>&1; rc=$?
if [ "$rc" -eq 2 ]; then ok "an unknown base commit is an instrument failure"; else bad "unknown base: expected exit 2, got $rc"; fi

# ---------------------------------------------------------------- row 6b: heads agree with each other
# With no head argument the two lines must still name one commit.
sed "s|^Final review-impl PASS head=.*|Final review-impl PASS head=$HEAD_B|" "$TMP/good.md" > "$TMP/split-heads.md"
expect "no head given, the two lines name different heads" 1 "$TMP/split-heads.md"
expect_message "split heads" "name different heads"
expect "no head given, the two lines agree" 0 "$TMP/good.md"
# A missing Gate A line is reported as missing, not as a disagreement with a head that
# does not exist.
expect "no head given, a Gate A line without base is refused" 1 "$TMP/no-base.md"
if printf '%s' "$LAST_OUT" | grep -qF "different heads"; then bad "no-base, no head: reported a false head mismatch"; else ok "no-base, no head: no false head mismatch"; fi

# ---------------------------------------------------------------- row 7: instrument failures
expect "a missing body file is an instrument failure" 2 "$TMP/absent.md" "$HEAD_A"
"$GATE" "$TMP/good.md" "" >/dev/null 2>&1
rc=$?
if [ "$rc" -eq 2 ]; then ok "an explicitly empty head is an instrument failure"; else bad "empty head: expected exit 2, got $rc"; fi
"$GATE" "$TMP/good.md" "$HEAD_A"$'\n'"junk" >/dev/null 2>&1
rc=$?
if [ "$rc" -eq 2 ]; then ok "a multi-line head is an instrument failure"; else bad "multi-line head: expected exit 2, got $rc"; fi
"$GATE" "$TMP/good.md" "4f12def" >/dev/null 2>&1
rc=$?
if [ "$rc" -eq 2 ]; then ok "a short head is an instrument failure"; else bad "short head: expected exit 2, got $rc"; fi
"$GATE" >/dev/null 2>&1
rc=$?
if [ "$rc" -eq 2 ]; then ok "no arguments exits 2"; else bad "no arguments: expected exit 2, got $rc"; fi

# Under $TMP, whose allocation is checked above and which the EXIT trap removes: an
# unchecked second `mktemp` would leave the variable empty and aim the writes at `/`.
NO_PY="$TMP/nopy"
mkdir -p "$NO_PY"
for tool in bash grep mktemp tr cat dirname sed awk; do
    p="$(command -v "$tool" 2>/dev/null)" && ln -sf "$p" "$NO_PY/$tool"
done
nopy_out="$(PATH="$NO_PY" /bin/bash "$GATE" "$TMP/good.md" "$HEAD_A" 2>&1)"
rc=$?
if [ "$rc" -eq 2 ] && printf '%s' "$nopy_out" | grep -qF "could not run the body check"; then
    ok "a missing python3 is an instrument failure"
else
    bad "missing python3: expected exit 2 from the runner, got $rc"
    printf '%s\n' "$nopy_out" | sed 's/^/     /'
fi
rm -rf "$NO_PY"

# ---------------------------------------------------------------- row 9: missing audit module
# The gate's rules come from `scripts/pr_review.py`; without it there is no verdict to
# give, so the run is an instrument failure rather than a body violation.
NO_AUDIT="$TMP/noaudit"
mkdir -p "$NO_AUDIT/scripts/lib" "$NO_AUDIT/.github" "$NO_AUDIT/.agents"
cp "$REPO_ROOT/.agents/pr-review-policy.toml" "$NO_AUDIT/.agents/"
cp "$GATE" "$NO_AUDIT/scripts/check-pr-body.sh"
cp "$TEMPLATE" "$NO_AUDIT/.github/PULL_REQUEST_TEMPLATE.md"
"$NO_AUDIT/scripts/check-pr-body.sh" "$TMP/good.md" "$HEAD_A" >/dev/null 2>&1
rc=$?
if [ "$rc" -eq 2 ]; then ok "a missing audit module is an instrument failure"; else bad "missing audit: expected exit 2, got $rc"; fi
# A present audit that fails to import takes the PYTHON-level handler, not the bash
# pre-flight: a regression that reports an audit fault as a body violation must fail here.
printf 'raise ImportError("unimportable audit fixture")\n' > "$NO_AUDIT/scripts/pr_review.py"
LAST_OUT="$("$NO_AUDIT/scripts/check-pr-body.sh" "$TMP/good.md" "$HEAD_A" 2>&1)"
rc=$?
if [ "$rc" -eq 2 ]; then ok "an unimportable audit module is an instrument failure"; else bad "unimportable audit: expected exit 2, got $rc"; fi
expect_message "unimportable audit" "could not load the PR-body audit"
rm -rf "$NO_AUDIT"

printf '\n%s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ] || exit 1
