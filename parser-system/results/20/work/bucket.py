"""Bucket the R3 single-gap pool. python3 -I bucket.py <card-data.json> <r3_single.json> <out.json>
Heuristic, no engine run. First matching rule wins. Evidence = structural marker in the PARSED card (a marker proves a
reference exists, not that it is the right one)."""
import json,re,sys,collections
d=json.load(open(sys.argv[1])); s=json.load(open(sys.argv[2]))
idx={v['name']:v for v in d.values()}
def T(n):
    c=idx[n]; return json.dumps([c['abilities'],c['triggers'],c['static_abilities'],c['replacements']],ensure_ascii=False)
CH=r"(?:power|toughness|mana value|converted mana cost|loyalty|total power|total toughness|total mana value|number of counters|colors?)"
A1=re.compile(r"(?:'s|’s|\bits|\btheir|\bhis or her)\s+(?:base\s+)?"+CH+r"\b|\b"+CH+r" of (?:that|the (?:exiled|revealed|sacrificed|discarded|chosen|returned|destroyed|milled)|those|it\b)")
A2=re.compile(r"\bthat much\b|\bthat many\b|\bthat number\b|\bthat amount\b|\bthat damage\b|\bthat life\b|\btwice that\b|\bthe damage (?:dealt|prevented)|\bthe amount of (?:damage|life|mana)|\bthe result\b|\bhalf that\b|\bthe life (?:lost|gained)|\bthe number of (?:cards|counters|creatures|permanents|lands|tokens)[^.,]{0,40}this way|\bnumber of cards (?:discarded|exiled|milled|drawn)")
A3=re.compile(r"\bthe (?:exiled|revealed|sacrificed|discarded|chosen) (?:card|creature|permanent)s?\b|\bthat (?:card|creature|permanent|spell)'s (?:name|color|type|counters)|equal to the (?:number|total)[^.]{0,40}(?:exiled|sacrificed|revealed|discarded|destroyed) (?:this way|with)")
SC=('"Demonstrative"','"EventSource"','"Target"','"ParentTarget"','"CostPaidObject"','"Recipient"','"EventTarget"')
OUT=[]
for x in s:
    n=x['card']; cl=x['clause'].lower().replace('’',"'"); h=x['handler']; t=T(n)
    a1=bool(A1.search(cl)); a2=bool(A2.search(cl)); a3=bool(A3.search(cl))
    unimpl='"Unimplemented"' in t or '"Unrecognized"' in t
    if a1 and a2: kind='a1+a2'
    elif a1: kind='a1'
    elif a2: kind='a2'
    elif a3: kind='a3'
    else: kind='none'
    # evidence
    ev_amount='"EventContextAmount"' in t
    ev_ref=bool(re.search(r'"type": "(Power|Toughness|ObjectManaValue|BasePower)", "scope": \{"type": "(Demonstrative|EventSource|Target|ParentTarget|CostPaidObject|Recipient|EventTarget)"',t))
    wrong_source=bool(re.search(r'"type": "(Power|Toughness|ObjectManaValue)", "scope": \{"type": "Source"',t)) and bool(re.search(r"\bthat (?:creature|card|spell|permanent|artifact)'s\b|\bits (?:power|toughness|mana value)",cl))
    # c: other entry
    c=None
    if re.search(r'perpetual',cl): c='A1/A2 perpetual'
    elif h.startswith('Misparse:wrong_player') or re.search(r"to that player|that player's|its controller|its owner",cl) and h.startswith('Misparse'): c='R4 player projection' if h=='Misparse:wrong_player' else None
    if c is None:
        if h.startswith('Swallow:Condition') or h.startswith('Misparse:condition_wrong') or re.search(r'^if |\bunless\b|\bif (?:it|that)',cl) and h.startswith(('Swallow','Misparse:condition')): c='P-track condition (P3/P4)'
        elif 'unless' in h: c='P4 unless'
        elif h.startswith('Trigger:') or h=='Misparse:trigger_wrong': c='trigger shape (N6a/P5)'
        elif re.search(r'\band\b.*\bthat (?:much|many)',cl) and h.startswith('Effect:unparsed_verb'): c='C1 coordination'
        elif h.startswith('Effect:unrecognized_clause_head') or h=='Effect:unparsed_verb_arguments': c='C5 / clause-head verb frame'
        elif h.startswith(('Effect:static_structure','Effect:unparsed_replacement')): c='static/replacement structure (X-track)'
    OUT.append(dict(card=n,kind=kind,handler=h,c=c,ev_amount=ev_amount,ev_ref=ev_ref,wrong_source=wrong_source,unimpl=unimpl,clause=x['clause']))
json.dump(OUT,open(sys.argv[3],'w'),indent=1,ensure_ascii=False)
print(collections.Counter(o['kind'] for o in OUT))
print(collections.Counter((o['kind'],o['c']) for o in OUT).most_common(40))
