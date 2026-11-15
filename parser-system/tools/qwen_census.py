"""Label census rows with headless omp on the local vLLM model (vllm/qwen3.8-flash-next), nothing else.

The driver renders each row's dossier itself (so every reader sees the same, complete tree) and asks the model only for labels,
through `omp -p`. omp is started with `--tools=read` and with skills, rules, context files, extensions and LSP off: without that
it attaches about 830 KB of tool schemas to every request and overflows the model's context. Only the vllm provider is used.

Usage (from anywhere):
  python qwen_census.py --census <dir with coverage-data.json and confirmed-misparses.toml> --out <dir> --tag q1 \
      --rows sample|all|<start>:<end> [--batch 10] [--workers 6] [--thinking low|medium] [--shuffle-seed N]
Outputs: <out>/labels-<tag>-<first index of batch>.json per batch (resumable; existing files are skipped) and <out>/LOG-<tag>.txt.
"""
import argparse
import concurrent.futures as cf
import json
import os
import random
import re
import subprocess
import sys
import time
import tomllib

MODEL = 'qwen3.8-flash-next'

RUBRIC = """You check whether a parsed rules-text tree matches a card's Oracle text, for specific cited clauses only.
For each row you get: the card's Oracle text, a census class and the cited clauses, and the parsed tree of the card
(one item per line: category:label, details in brackets, children indented, the source text it came from in <<>>).
Judge ONLY the cited clauses, using this rubric:
- PARSE-RIGHT: the parsed tree carries every element the cited clause states (subject, object, qualifiers, counts, player scope,
  duration, condition) and nothing contradicting it.
- PARSE-WRONG: at least one element the clause states is missing or wrong in the parsed tree. Name the element.
- UNSURE: the tree does not show enough to tell (for example a field is not rendered). Say what would settle it.
Judge the tree against the Oracle text, not against how the census described the error. A detail absent from the tree is missing.
Keep one constant standard across all rows. Answer with ONLY a JSON array, one object per row in the given order:
[{"key": "<key>", "label": "PARSE-RIGHT|PARSE-WRONG|UNSURE", "element": "<element or empty>", "reason": "<at most 20 words>"}]"""


def render(nodes, depth=0, out=None):
    out = [] if out is None else out
    for n in nodes:
        if len(out) >= 220:
            break
        det = '; '.join(f'{k}={v}' for k, v in (n.get('details') or []))
        flag = '' if n.get('supported', True) else ' [UNSUPPORTED]'
        src = f" <<{n['source_text']}>>" if n.get('source_text') else ''
        line = '  ' * depth + f"{n.get('category')}:{n.get('label')}{flag} [{det}]{src}"
        out.append(line[:700])
        render(n.get('children') or [], depth + 1, out)
    return out


def load_rows(census):
    src = open(os.path.join(census, 'confirmed-misparses.toml'), 'rb')
    face = tomllib.load(src)['face']
    cards = {}
    for c in json.load(open(os.path.join(census, 'coverage-data.json'), encoding='utf-8'))['cards']:
        cards.setdefault(c['card_name'].lower(), c)
    return face, cards


def dossier(i, row, cards):
    c = cards.get(row['key'])
    if c is None:
        return None
    tree = '\n'.join(render(c.get('parse_details') or []))
    return (f"### ROW {row['key']}\nORACLE: {(c.get('oracle_text') or '')[:1800]}\nCENSUS CLASS: {row['class']}\n"
            f"CITED CLAUSES: {' | '.join(row['clauses'])[:900]}\nPARSED TREE:\n{tree}\n")


def call(prompt, thinking, workdir, retries=3):
    pf = os.path.join(workdir, f'prompt-{os.getpid()}-{random.randrange(10**9)}.txt')
    open(pf, 'w', encoding='utf-8').write(prompt)
    last = None
    try:
        for a in range(retries):
            try:
                r = subprocess.run(
                    ['omp', '-p', '--no-session', '--tools=read', '--no-skills', '--no-rules', '--no-context-files',
                     '--no-extensions', '--no-lsp', '--model', 'vllm/' + MODEL, '--thinking', thinking,
                     '--system-prompt', RUBRIC, '@' + pf],
                    capture_output=True, text=True, timeout=1500, encoding='utf-8', errors='replace')
                txt = r.stdout
                m = re.search(r'\[\s*\{.*\}\s*\]', txt, re.S)
                if not m:
                    raise ValueError('no JSON array; stdout tail: ' + txt[-200:].replace('\n', ' ') + ' stderr: ' + r.stderr[-200:])
                return json.loads(m.group(0))
            except Exception as e:  # retry on any transport or parse failure
                last = e
                time.sleep(3 * (a + 1))
        raise RuntimeError(f'failed after {retries}: {last}')
    finally:
        try:
            os.remove(pf)
        except OSError:
            pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--census', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--tag', required=True)
    ap.add_argument('--rows', default='sample')
    ap.add_argument('--batch', type=int, default=10)
    ap.add_argument('--workers', type=int, default=6)
    ap.add_argument('--thinking', default='medium')
    ap.add_argument('--shuffle-seed', type=int, default=None)
    a = ap.parse_args()
    face, cards = load_rows(a.census)
    n = len(face)
    if a.rows == 'sample':
        idx = sorted(random.Random(20261114).sample(range(n), 100))
        # same sample as tickets 16/17: keys sampled in file order
        keys = [r['key'] for r in face]
        pick = random.Random(20261114).sample(keys, 100)
        pos = {k: i for i, k in enumerate(keys)}
        idx = [pos[k] for k in pick]
    elif a.rows == 'all':
        idx = list(range(n))
    else:
        s, e = a.rows.split(':')
        idx = list(range(int(s), int(e)))
    if a.shuffle_seed is not None:
        random.Random(a.shuffle_seed).shuffle(idx)
    os.makedirs(a.out, exist_ok=True)
    log = open(os.path.join(a.out, f'LOG-{a.tag}.txt'), 'a', encoding='utf-8')
    batches = [idx[i:i + a.batch] for i in range(0, len(idx), a.batch)]

    def work(b):
        path = os.path.join(a.out, f'labels-{a.tag}-{b[0]}.json')
        if os.path.exists(path):
            return 'skip'
        docs, keep = [], []
        for i in b:
            d = dossier(i, face[i], cards)
            if d is None:
                keep.append({'i': i, 'key': face[i]['key'], 'label': 'SKIP', 'element': '', 'reason': 'no card for key'})
            else:
                docs.append((i, d))
        res = []
        if docs:
            ans = call('\n'.join(d for _, d in docs), a.thinking, a.out)
            byk = {x.get('key'): x for x in ans if isinstance(x, dict)}
            for i, _ in docs:
                x = byk.get(face[i]['key'])
                if not x or x.get('label') not in ('PARSE-RIGHT', 'PARSE-WRONG', 'UNSURE'):
                    res.append({'i': i, 'key': face[i]['key'], 'label': 'MISSING', 'element': '', 'reason': 'no valid answer'})
                else:
                    res.append({'i': i, 'key': face[i]['key'], 'class': face[i]['class'], 'label': x['label'],
                                'element': x.get('element', ''), 'reason': x.get('reason', '')})
        json.dump(keep + res, open(path, 'w', encoding='utf-8'), ensure_ascii=False)
        return f'ok {len(res)}'

    t0 = time.time()
    done = 0
    with cf.ThreadPoolExecutor(a.workers) as ex:
        futs = {ex.submit(work, b): b for b in batches}
        for f in cf.as_completed(futs):
            b = futs[f]
            try:
                r = f.result()
            except Exception as e:
                r = f'FAIL {e}'
            done += 1
            log.write(f'{time.strftime("%H:%M:%S")} batch {b[0]} {r} ({done}/{len(batches)}, {int(time.time() - t0)}s)\n')
            log.flush()
    print('finished', done, 'batches in', int(time.time() - t0), 's')


if __name__ == '__main__':
    main()
