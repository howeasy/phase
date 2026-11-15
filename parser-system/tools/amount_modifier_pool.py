"""Select the replacement amount-modifier family from one coverage baseline.

Usage: python3 -I tools/amount_modifier_pool.py <coverage-data.json> <misparses.toml> <out.json>

Family: a SENTENCE of an unsupported card's oracle text that is a replacement ("would ... instead" or "if/as ... would")
AND carries amount arithmetic on the replaced event: plus N / that many|much plus|minus|... / twice|double|three times
that many|much / an additional / N more|fewer / half that many|much / "that many ... plus one" etc.
Kinds (first match wins per sentence, a card may have several): plus, times, additional, half, other.
Output per card: name, gap_count, handlers, kinds, sentences, single (gap_count==1), gap clause texts (pools.load).
"""
import importlib.util, json, os, re, sys

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('pools', os.path.join(here, 'pools.py'))
pools = importlib.util.module_from_spec(spec); spec.loader.exec_module(pools)

REPL = re.compile(r'\bwould\b[^.]*\binstead\b|\binstead\b[^.]*\bwould\b|\bwould\b[^.]*,\s*(?:it|that|they|you|each|those)\b[^.]*\b(?:that many|that much|twice|an additional|plus|more|fewer)\b')
KINDS = [
    ('times', re.compile(r'\b(?:twice|double|triple|three times|four times)\b[^.]*\b(?:that|as)\b|\b(?:twice|three times) that (?:many|much)\b')),
    ('half', re.compile(r'\bhalf (?:that|of that|as)\b[^.]*\b(?:many|much)\b|\bhalf that\b')),
    ('plus', re.compile(r'\bthat (?:many|much)\b[^.]*\b(?:plus|minus)\b|\bplus (?:one|two|three|\d+|x)\b[^.]*\binstead\b|\b(?:one|two|\d+) (?:more|fewer|less)\b[^.]*\binstead\b|\b(?:one|two|\d+) (?:additional|extra)\b')),
    ('additional', re.compile(r'\b(?:an|one) additional\b|\badditional\b[^.]*\b(?:counter|token|card|damage|life|mana)\b|\bextra\b')),
]
ARITH = re.compile(r'that many|that much|twice|double|triple|times that|plus|additional|more|fewer|half')

def sentences(text):
    return [s.strip() for s in re.split(r'(?<=[.!?])\s+|\n', text) if s.strip()]

def kinds_of(s):
    sl = s.lower()
    if not REPL.search(sl) or not ARITH.search(sl):
        return []
    ks = [k for k, r in KINDS if r.search(sl)]
    return ks or ['other']

def main(cov, toml_path, out):
    cards = json.load(open(cov, encoding='utf-8'))['cards']
    loaded = {c['name']: c for c in pools.load(cov, toml_path)} if False else {c['idx']: c for c in pools.load(cov, toml_path)}
    res = []
    for i, c in enumerate(cards):
        if c['supported']:
            continue
        ss = [(s, kinds_of(s)) for s in sentences(c['oracle_text'])]
        ss = [(s, k) for s, k in ss if k]
        if not ss:
            continue
        L = loaded[i]
        res.append(dict(name=c['card_name'], gap_count=c['gap_count'], single=c['gap_count'] == 1,
                        handlers=[g[0] for g in L['gaps']], gap_clauses=[t for g in L['gaps'] for t in g[1]],
                        kinds=sorted({k for _, ks in ss for k in ks}), sentences=[s for s, _ in ss]))
    json.dump(res, open(out, 'w'), indent=1, ensure_ascii=False)
    print(len(res), 'cards,', sum(r['single'] for r in res), 'single-gap')

if __name__ == '__main__':
    main(*sys.argv[1:4])
