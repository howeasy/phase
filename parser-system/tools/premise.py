"""Reproducible premise record (engine-planner Step 0 and 0.5) for one phase unit.

Usage: python3 premise.py <unit id> <card list file, one name per line> <AtomicCards.json> <coverage-data.json> <base sha file> <selector note> <out.md>
Writes: base SHA; MTGJSON meta version and the file's sha256; the coverage file's sha256; the selector note; the card list with
its count; and for EVERY card in the list ALL of its official rulings verbatim (date and text), machine-copied from AtomicCards.
A card absent from AtomicCards (digital-only) is named with the source of its text instead (the coverage data). Deterministic:
the same inputs give a byte-identical file. It states nothing about how the parser behaves.
"""
import hashlib
import json
import sys


def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def main(unit, cards_file, atomic, coverage, base_file, selector, out):
    names = [ln.strip() for ln in open(cards_file, encoding='utf-8') if ln.strip()]
    d = json.load(open(atomic, encoding='utf-8'))
    meta = d.get('meta', {})
    data = d['data']
    lower = {k.lower(): k for k in data}
    cov = {c['card_name'].lower(): c for c in json.load(open(coverage, encoding='utf-8'))['cards']}
    base = open(base_file, encoding='utf-8').read().split()[0]
    lines = [f'# Premise record: {unit}', '',
             f'- Base commit: `{base}`',
             f'- MTGJSON `meta.version`: `{meta.get("version")}` (date {meta.get("date")}); `AtomicCards.json` sha256 `{sha(atomic)}`',
             f'- Coverage file sha256 `{sha(coverage)}` (support flags and gap text only; no claim about the parser is made here)',
             f'- Selector: {selector}',
             f'- Cards: {len(names)}', '', '## Cards and all rulings (verbatim)', '']
    for n in sorted(names, key=str.lower):
        key = lower.get(n.lower())
        lines.append(f'### {n}')
        if key is None:
            c = cov.get(n.lower())
            lines.append(f'Not in AtomicCards (digital-only or name mismatch). Text from the coverage data: '
                         f'{(c or {}).get("oracle_text", "(not found)")}')
            lines.append('')
            continue
        faces = data[key]
        face = faces[0] if isinstance(faces, list) else faces
        lines.append('Oracle text: ' + (face.get('text') or '').replace('\n', ' / '))
        rul = face.get('rulings') or []
        if not rul:
            lines.append('Rulings: none.')
        for r in sorted(rul, key=lambda r: (r.get('date', ''), r.get('text', ''))):
            lines.append(f'- [{r.get("date")}] {r.get("text")}')
        lines.append('')
    open(out, 'w', encoding='utf-8', newline='\n').write('\n'.join(lines))
    print(unit, len(names), 'cards,', sum(len(((data[lower[x.lower()]][0] if isinstance(data[lower[x.lower()]], list) else data[lower[x.lower()]]).get('rulings') or [])) for x in names if x.lower() in lower), 'rulings')


if __name__ == '__main__':
    main(*sys.argv[1:8])
