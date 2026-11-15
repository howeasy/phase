"""Bucket the single-gap N4 pool. Usage (project root): python3 -I results/13/work/bucket.py out/card-data.json results/13/work/n4_single.json results/13/work/bucket.json
Heuristic, no engine run. One bucket per card (first rule). Kinds come from the gap clause; "evidence" = a structural
marker for that kind exists in the parsed card (abilities, triggers, statics, replacements) and no Unimplemented node.
(a) real gap by kind / (b) qualifier already in parse / (c) other roadmap entry / (d) other."""
import json,re,sys,collections
d=json.load(open(sys.argv[1])); s=json.load(open(sys.argv[2]))
idx={v['name']:v for v in d.values()}
KINDS=[ # name, clause regex, parsed-marker
 ('same_name',   r"same name as|with the same name|different name", ('"SameName','"DifferentNameFrom"','SameNameAs','SharesQuality')),
 ('chosen_name', r"chosen (name|word|quality)|with a name (you noted|originally)|name sticker", ('"HasChosenName"','"Named"','ChosenName')),
 ('mv_cmp',      r"mana values? (x|\d+|less|greater)|total mana value|mana value (equal|x plus)|mana value x", ('"Cmc"',)),
 ('pt_cmp',      r"(total )?(power|toughness) (\d+|less|greater)|total power|toughness greater than its power", ('"PtComparison"','"PowerGTSource"','"ToughnessGTPower"')),
 ('counter',     r"counters? on (it|them)|with an? [a-z+/0-9-]+ counter|loyalty counter|for each [a-z]+ counter", ('"Counters"',)),
 ('same_controller', r"with the same controller", ('"SameController"','ControllerMatches')),
 ('keyword',     r"with (flying|toxic|menace|deathtouch|lifelink|first strike|haste|reach|trample|vigilance)\b|with an activated ability", ('"WithKeyword"','"HasKeywordKind"','"HasManaAbility"')),
]
def find(o,acc):
    if isinstance(o,dict):
        if o.get('type') in('Unimplemented','Unrecognized'): acc.append(o.get('name'))
        for v in o.values(): find(v,acc)
    elif isinstance(o,list):
        for v in o: find(v,acc)
# Hand-checked overrides (reason shown in `why`); each was read against the parsed card in out/card-data.json.
OVERRIDE={
 'Scrap Welder':('a','mv_cmp marker is the sacrifice COST (Cmc EQ X); the return target has no Cmc (read by hand)'),
 'Hunting Wilds':('d','false hit: "with haste" is an animation grant, not a filter'),
 'Flame Sweep':('c','N1 "except for" exclusion around the keyword filter'),
 'Lonis, Cryptozoologist':('c','N2 "from among them"'),'Keldon Flamesage':('c','N2 "from among them"'),
 "Kayla's Reconstruction":('c','N2 "from among them"'),
}
out=[]
for x in s:
    c=idx[x['card']]; parts=[c['abilities'],c['triggers'],c['static_abilities'],c['replacements']]
    t=json.dumps(parts,ensure_ascii=False); un=[]; find(parts,un)
    cl=x['clause'].lower(); h=x['handler']
    kinds=[k for k,r,_ in KINDS if re.search(r,cl)]
    ev={k:any(m in t for m in mk) for k,_,mk in KINDS if k in kinds}
    if h=='Effect:unparsed_condition': b,why='c','P-track condition envelope (P3/P1a/P4)'
    elif re.match(r"\s*(choose|have)\b",cl) and h=='Effect:unparsed_verb_arguments': b,why='c','C4a choose frame (or N6d choice domain)'
    elif h=='Effect:unparsed_verb_arguments' and re.match(r"\s*(create|draw|discard)\b",cl) and not re.search(r"same name",cl): b,why='c','C5 verb frame (create/draw)'
    elif h=='Effect:unparsed_verb_arguments' and 'same_name' in kinds and re.match(r"\s*(search|discard)\b",cl): b,why='a','search/discard "cards with the same name" (verb frame owns the args; qualifier is its only odd part)'
    elif h=='Effect:unparsed_verb_arguments': b,why='c','other verb frame (C5 family)'
    elif h=='Misparse:wrong_count': b,why='d','wrong count/quantity or from-among (Q-track / N2)' 
    elif kinds and ev and all(ev.values()) and not un: b,why='b','marker present for every kind'
    elif kinds: b,why='a','qualifier kind with no marker in parse'
    else: b,why='d','no with-kind matched'
    ov=OVERRIDE.get(x['card'])
    if ov: b,why=ov
    out.append(dict(card=x['card'],handler=h,kinds=kinds,evidence=ev,bucket=b,why=why,clause=x['clause'][:200]))
json.dump(out,open(sys.argv[3],'w'),indent=1,ensure_ascii=False)
print(collections.Counter(o['bucket'] for o in out))
print(collections.Counter(o['why'] for o in out))
print(collections.Counter(k for o in out if o['bucket']=='a' for k in o['kinds']))
