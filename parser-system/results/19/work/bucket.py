"""Bucket the R2 single-gap pool. python3 -I bucket.py <card-data.json> <r2_single.json> <out.json>
Heuristic, first matching rule wins, no engine run. a_* real referent-binding gap by producer; b parsed card already
binds the consumer (no unbound 'Any' target on a consuming effect); c other roadmap entry; d other."""
import json,re,sys,collections
d=json.load(open(sys.argv[1])); s=json.load(open(sys.argv[2]))
idx={v['name']:v for v in d.values()}
def T(n):
    c=idx[n]; return json.dumps([c['abilities'],c['triggers'],c['static_abilities'],c['replacements']],ensure_ascii=False)
CONS=re.compile(r'"type": "(ChangeZone|PutAtLibraryPosition|Bounce|Sacrifice|PutCounter|Cast\w*|Reveal\w*|Exile\w*)"[^{}]*?(?:\{[^{}]*\}[^{}]*?)?"target": \{"type": "Any"\}')
def unbound(t): return bool(CONS.search(t))
CT={'ChangeZone','PutCounter','PutAtLibraryPosition','Bounce','Sacrifice','Exile','ChangeZoneAll','Cast','CastFromZone','GainControl'}
def lastcons(n):
    c=idx[n]; acc=[]
    def w(o):
        if isinstance(o,dict):
            e=o.get('effect')
            if isinstance(e,dict) and e.get('type') in CT and isinstance(e.get('target'),dict): acc.append(e['target'].get('type'))
            for v in o.values(): w(v)
        elif isinstance(o,list):
            for v in o: w(v)
    w([c['abilities'],c['triggers'],c['replacements']])
    return acc[-1] if acc else None
OUT=[]
for x in s:
    n=x['card']; cl=x['clause']; l=cl.lower(); t=T(n); b=w=None
    if 'perpetual' in l: b,w='c_A1_A2','perpetual'
    elif re.search(r'as though it had flash|costs? \{.*less|was spent to cast|teamwork|if x is \d|if you aren.t the starting|without paying its mana cost if|if you haven.t cast|cast the first creature|you may cast this (spell|creature)|costs \{',l): b,w='d_cast_permission_or_cost','selector false hit: no referent'
    elif re.search(r'would (die|be put into|leave|be destroyed|be countered)|is countered this way|dealt damage (this way|by)',l) and 'instead' in l: b,w='c_X1a_X1b','replacement rider on referent (event referent)'
    elif re.search(r"(that|those|the) (creature|card|spell|permanent|land)'s (power|toughness|mana value)|equal to (that|its)|where x is that|half that card|equal to its|its mana value|that spell.s mana value|loyalty counters on .* equal",l): b,w='c_R3','referent-relative quantity'
    elif re.search(r'^(if|when|whenever).*\b(it.s|that card|that creature) (is|has|shares)|if it.s an|same (mana value|name) as that card|with the same name as that|shares a card type',l): b,w='c_P3_or_N4','referent-state condition / same-name qualifier'
    elif re.search(r'^(and |then )?(you )?(may )?cast (it|that card)|may play it|may cast (it|that card)|and play it|look at and play that|for as long as that card remains exiled|cast that card',l) or 'cast that card' in l or "you may play it this turn" in l: b,w='d_cast_or_play_referent','cast/play permission on the referent (X1a adjacent, not a listed entry)'
    elif re.search(r'(when|whenever) (this|[a-z\' ,]+ ?)(creature|enchantment|aura|equipment|[a-z]+)? ?(dies|deals combat damage to a player|enters|attacks)?.*\b(return|exile|sacrifice) it|^exile this creature, then return it|remove .*counters? from .*: return it|^\{.*\}: .*(perpetually|return it)|if this card is in your graveyard|you may cast it from your graveyard|unattach|when this aura is put|return this card',l) and not re.search(r'search',l): b,w='c_R1_self_referent','referent is the source itself'
    elif re.search(r"its controller may search|equal to 1 plus the sacrificed",l): b,w='c_R4_or_R3','search by the referent\'s controller / referent quantity'
    elif re.search(r'search|put that card on top|shuffle and put that card|and reveal it\.?$|^and put that card|reveal it,|^then shuffle and put',l): b,w='a1_search','search producer'
    elif re.search(r'reveal cards from the top|look at the top|top card of that player|exile the top card|the rest|one of (those|them)|reveal it|reveal them|manifest|seek|draw a card and reveal|from among',l): b,w='a2_dig_reveal_manifest_seek','dig/reveal/choose-from producer'
    elif re.search(r'(return|put|exile|sacrifice|reveal) (it|that card|that creature|this card|them)|that card (to|onto|into)|return that card|then return it|that creature\.|on that creature|onto the battlefield (blocking|attached) that|attached to that creature',l): b,w='a3_changezone_return','change-zone/return/put onto battlefield'
    else: b,w='d_other','no rule'
    # (b): the LAST consuming effect of the parsed card targets ParentTarget/TrackedSet/LastCreated-free binding.
    # Misbound markers (a): target Any, SelfRef or TriggeringSource on a consuming effect (hand-checked: Slimy Aquarium
    # PutCounter->TriggeringSource, Angelic Renewal ChangeZone->SelfRef are wrong; Murmurs ParentTarget is right).
    if b.startswith('a') or (b=='c_R1_self_referent' and False):
        pass
    if b.startswith('a') and '"Unimplemented"' not in t:
        last=lastcons(n)
        if b.startswith('a1') and last in ('Any','Typed'): b,w='b_search_forward_any',w+'; engine forward target Any (put_on_top.rs; 794 supported cards use SearchLibrary->ChangeZone Any)'
        elif last in ('ParentTarget','TrackedSet'): b,w='b_bound_by_marker',w+'; last consumer targets '+last+' (not proven right)'
        elif last is None: b,w='d_other','no consuming effect found in parse'
        else: w+='; last consumer targets '+last
    OUT.append(dict(card=n,bucket=b,why=w,handler=x['handler'],clause=cl))
json.dump(OUT,open(sys.argv[3],'w'),indent=1,ensure_ascii=False)
c=collections.Counter(o['bucket'] for o in OUT)
for k,v in sorted(c.items()): print(k,v)
