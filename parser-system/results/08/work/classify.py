"""Classify the N1 single-gap pool by exclusion shape, and whether the parsed card carries structural evidence of it.
Usage: classify.py <card-data.json> <n1_single.json> <out.json>  (python3 -I). Heuristic, no engine run."""
import json,re,sys,collections
d=json.load(open(sys.argv[1])); s=json.load(open(sys.argv[2]))
idx={v['name']:v for v in d.values()}
SHAPES=[
 ('not_named', r"\bnot named\b", lambda t:'"Named"' in t),
 ('you_dont_control', r"\b(you|they|an opponent|that player|opponents?) (don't|doesn't|do not) (control|own)\b", lambda t:'"controller": "Opponent"' in t or '"Not"' in t or 'TargetOpponent' in t),
 ('other_than', r"\bother than\b", lambda t:'"Another"' in t or 'OtherThan' in t or '"Not"' in t or '"Non"' in t),
 ('another', r"\banother\b|\bother (target |nonland |creature|permanent)", lambda t:'"Another"' in t or 'OtherThan' in t),
 ('non_prefix', r"\bnon-?[a-z]+\b", lambda t:'"Non"' in t or 'NotColor' in t or 'NonToken' in t or 'NotSupertype' in t or '"Not"' in t),
]
out=[]
for x in s:
    c=idx[x['card']]
    t=json.dumps([c['abilities'],c['triggers'],c['static_abilities'],c['replacements']],ensure_ascii=False)
    cl=x['clause'].lower()
    shapes=[n for n,r,_ in SHAPES if re.search(r,cl)]
    ev={n:f(t) for n,r,f in SHAPES if n in shapes}
    unimpl=('"Unimplemented"' in t) or ('"Unrecognized"' in t)
    if unimpl: cat='unimplemented_or_unrecognized'
    elif shapes and all(ev.values()): cat='evidence_present'
    elif shapes: cat='evidence_missing'
    else: cat='no_shape_matched'
    out.append(dict(card=x['card'],handler=x['handler'],shapes=shapes,evidence=ev,cat=cat,clause=x['clause']))
json.dump(out,open(sys.argv[3],'w'),indent=1,ensure_ascii=False)
print(collections.Counter(o['cat'] for o in out))
print(collections.Counter(sh for o in out for sh in o['shapes']))
