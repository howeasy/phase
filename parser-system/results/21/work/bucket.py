"""Bucket the single-gap N2 pool. Usage (project root): python3 -I results/21/work/bucket.py out/card-data.json results/21/work/n2_single.json results/21/work/bucket.json
Heuristic, no engine run. One bucket per card (first rule). (a) real qualifier gap by kind / (b) qualifier marker present in the
parsed card and no Unimplemented node (census row only) / (c) another roadmap entry / (d) other."""
import json,re,sys,collections
d=json.load(open(sys.argv[1])); s=json.load(open(sys.argv[2]))
idx={v['name']:v for v in d.values()}
def find(o,acc):
    if isinstance(o,dict):
        if o.get('type') in('Unimplemented','Unrecognized'): acc.append(o.get('name'))
        for v in o.values(): find(v,acc)
    elif isinstance(o,list):
        for v in o: find(v,acc)
# kind -> (clause regex, parsed markers; any present counts as the qualifier being read)
KINDS=[
 ('put_there_this_turn', r"put there|milled this turn|discarded or put", ('"ZoneChangedThisTurn"',)),
 ('from_among_tracked',  r"from among (them|those cards|the (milled|exiled|revealed) cards|the copies|the cards milled|those colors)|cards milled this way|among those cards", ('"Dig"','"TrackedSet','"RevealTop','"ChooseFromZone"','"RevealFromAmong')),
 ('from_among_exiled_with', r"from among cards (you own )?(in )?(exiled|in exile|outside)|cards exiled with", ('"ExiledBySource"','"ExiledWith','"OutsideGame"')),
 ('possessed_graveyard', r"(from|in) (your|their|its owner's|an opponent's|that player's|a|their owner's)? ?graveyards?\b|from graveyards", ('"InZone"','"InAnyZone"')),
 ('source_qualifier',    r"from an? (colorless|creature|noncreature) source", ('"SourceMatches"','"SourceFilter"','"FromSource"','"source_filter"')),
]
OVERRIDE={ # hand-read against out/card-data.json
}
def kind_of(cl):
    out=[]
    for k,r,_ in KINDS:
        if re.search(r,cl): out.append(k)
    return out
out=[]
for x in s:
    c=idx[x['card']]; parts=[c['abilities'],c['triggers'],c['static_abilities'],c['replacements']]
    t=json.dumps(parts,ensure_ascii=False); un=[]; find(parts,un)
    cl=x['clause'].lower(); h=x['handler']; kinds=kind_of(cl)
    ev={k:any(m in t for m in mk) for k,_,mk in KINDS if k in kinds}
    if h=='Effect:unparsed_condition': b,why='c','P-track condition envelope (zone phrase only inside it)'
    elif re.match(r"\s*(choose|each player chooses|target opponent chooses|an opponent chooses)\b",cl) or 'chooses from among' in cl or re.search(r"choose .* from among",cl): b,why='c','C4a choose frame'
    elif re.search(r"counters from among|at random from among|chosen at random",cl): b,why='d','counter-removal / random-choice frame, not a zone qualifier'
    elif h=='Effect:unparsed_verb_arguments': b,why='c','other verb frame (C5 family)'
    elif not kinds: b,why='d','no zone/source qualifier kind matched'
    elif ev and all(ev.values()) and not un: b,why='b','marker present for every kind, no Unimplemented'
    else: b,why='a','qualifier kind with no marker (or Unimplemented in parse)'
    # A from-among card whose parse has the tracked-set marker is NOT necessarily a zone-qualifier gap: the remaining gap is
    # then a per-type pick count ("a creature card and/or a land card": Dig keep_count 1) or another qualifier on the card.
    if b=='b' and kinds==['from_among_tracked']:
        if re.search(r"and/or|, (enchantment|artifact|land|creature)[a-z ]*, or | or (a )?(land|double-faced)|card and a ",cl): b,why='d','per-type pick count ("X card and/or Y card from among them"): marker present, gap is the pick count (N3 lists / Q-track), not a zone qualifier'
        elif re.search(r"mana value|\bwith |that |total|different|shares|exactly",cl): b,why='d','from-among marker present; another qualifier on the card (mana value, with, shares, total: N4 family)'
    # R4-owned: possessed zone whose referent is a non-You/Opponent possessive or "their"/"its owner's" 
    if b=='a' and kinds==['possessed_graveyard'] and re.search(r"their|its owner's|that player's|owner's",cl): why+=' [R4 possessed-zone owner binding]'
    ov=OVERRIDE.get(x['card'])
    if ov: b,why=ov
    out.append(dict(card=x['card'],handler=h,kinds=kinds,evidence=ev,unimpl=un[:3],bucket=b,why=why,clause=x['clause'][:200]))
json.dump(out,open(sys.argv[3],'w'),indent=1,ensure_ascii=False)
print(collections.Counter(o['bucket'] for o in out))
print(collections.Counter(o['why'] for o in out))
print(collections.Counter(k for o in out if o['bucket']=='a' for k in o['kinds']))
