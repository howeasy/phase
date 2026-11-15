"""Premise record: selector card list for N1 (results/04/pools.json single_gap_cards) and 12 spread rulings from AtomicCards.json.
python3 -I premise.py pools.json AtomicCards.json out.md"""
import json,sys
pj=json.load(open(sys.argv[1])); cards=pj['entries']['N1']['single_gap_cards']
at=json.load(open(sys.argv[2])); ver=at['meta']['version']; data=at['data']
picked=[]
step=len(cards)/40.0
i=0.0
while len(picked)<12 and int(i)<len(cards):
    n=cards[int(i)]
    rs=[r for f in data.get(n,[]) for r in f.get('rulings',[]) ] if n in data else []
    if rs and n not in picked: picked.append(n)
    i+=step if len(picked)<12 else 1
    if i>=len(cards): break
L=[f"# Premise record: N1 at base 2e83200477\n",
f"Selector: `tools/pools.py` entry `N1` (handler `Misparse:(dropped_qualifier|target_wrong|wrong_count)|Effect:unparsed_verb_arguments|Effect:unparsed_condition`; clause regex in tools/pools.py). Source: `results/04/pools.json` (base {pj['base']}). Single-gap cards: **{len(cards)}** (matched incl. multi-gap: {pj['entries']['N1']['matched']}).",
f"MTGJSON AtomicCards version {ver}. Rulings below are verbatim from `wt/baseline/data/mtgjson/AtomicCards.json`; the 12 cards are an evenly spaced pick over the sorted list, skipping cards with no rulings.\n",
"## Rulings (12 cards)\n"]
for n in picked:
    L.append(f"### {n}")
    seen=set()
    for f in data[n]:
        for r in f.get('rulings',[]):
            if r['text'] in seen: continue
            seen.add(r['text']); L.append(f"- ({r['date']}) {r['text']}")
    L.append('')
L.append(f"## Selector card list ({len(cards)} names)\n")
L.append('; '.join(cards))
open(sys.argv[3],'w').write('\n'.join(L)+'\n')
print(len(picked),picked)
