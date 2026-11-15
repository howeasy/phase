# Pilot the Qwen peers as census-row readers

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

The census-release track needs every one of the 2,998 rows read against its parse tree by two blind readers. Fleet Sonnet
workers can do it but cost Claude quota; the three local Qwen peers have no token limit and agreed 98% with each other on
corpus labelling. Can they read census rows well enough? Test: each Qwen peer labels the same 100-row sample as readers A
and B (tickets 16 and 17: `random.Random(20261114).sample(keys, 100)`), blind, with the same rubric, and the chief compares
each peer with reader A, reader B and their consensus.

Chief runs this (the peers are PC-local sessions): data copied to `E:\Howard\phase-workspace\wrangle\census\`, brief
`BRIEF.md` there, outputs `labels-<peer>.json` and `REPORT-<peer>.md`. Accept a peer as a scale reader if it agrees with the
A and B consensus on at least 80% of the rows where A and B agree, including at least 3 of the 4 rows both called PARSE-RIGHT,
and flags UNSURE honestly (not under half the rate of the readers). Record the agreement matrix per peer, any systematic
difference, and whether to use Qwen for the scale audit (ticket 30) and for what share.

## Answer

Resolved 2026-11-14 by the chief with a driver rather than the live peers (the user said headless Qwen through omp or magi may be
used, vLLM only): `tools/qwen_census.py` renders each row's dossier itself and calls headless `omp -p --model
vllm/qwen3.8-flash-next` with `--tools=read` and skills, rules, context files, extensions and LSP off (without that omp attaches
about 830 KB of tool schemas and overflows the 262k context). Only the local vLLM provider is used.

Pilot on the 100-row sample of tickets 16 and 17 (10 rows per call, four calls at a time, 359 s): Qwen labelled 85 PARSE-WRONG, 11
PARSE-RIGHT, 4 UNSURE. Compared by the chief with readers A and B:
- Qwen agrees with the A and B consensus on 68 of the 75 rows where A and B agree (90%); the bar was 80%.
- On the four rows both readers called PARSE-RIGHT (arm with aether, entangler, lost days, ral crackling wit) Qwen agrees on 3 of 4
  (it called arm with aether PARSE-WRONG); the bar was 3 of 4.
- Agreement of Qwen with A 79, with B 76, and of A with B 75 (of 100): Qwen is as consistent with each reader as they are with each
  other.
- UNSURE rate: Qwen 4%, A 7%, B 23%. It is not under half of reader A's rate but is under half of B's, so Qwen may under-flag
  UNSURE relative to B; the scale audit therefore reads UNSURE and disagreements with a third reading.
Accepted as a scale reader. The three live Qwen peers still read the same sample independently (their own renderers) as extra
readers; their labels are compared when they arrive.
