"""Effect-level check for bucket b cards: does the effect that carries the clause's verb name the projected player,
or does it default to the controller? python3 -I effect_check.py <card-data.json> <bucket.json> <out.json>. Heuristic."""
import json,re,sys,collections
d=json.load(open(sys.argv[1])); o=json.load(open(sys.argv[2])); idx={v['name']:v for v in d.values()}
GOOD={'ParentTargetController','ParentTargetOwner','TriggeringPlayer','DefendingPlayer','ScopedPlayer','DeclaredPlayer','TargetPlayer','ChosenPlayer','SourceChosenPlayer','TriggeringSpellController','TriggeringSpellOwner'}
VERB=[(r'shuffles|shuffle',['Shuffle'],['target']),(r'loses? (\d+ )?life',['LoseLife'],['target']),(r'gains? (\d+ )?life',['GainLife'],['target','player']),
 (r'discards',['DiscardCard','Discard'],['target']),(r'pay',['PayCost'],['payer']),(r'sacrifices',['Sacrifice','SacrificeAll'],['target','player']),
 (r'mills',['Mill'],['target']),(r'draws',['Draw'],['target']),(r'deals (\d+ )?(x )?damage|deals damage',['DealDamage'],['target']),(r'returns? .*owner|owners?.',['Bounce','ChangeZone','ChangeZoneAll'],['target'])]
def walk(x):
    if isinstance(x,dict):
        yield x
        for v in x.values(): yield from walk(v)
    elif isinstance(x,list):
        for v in x: yield from walk(v)
def good(v):
    if isinstance(v,dict):
        if v.get('type') in GOOD: return True
        if v.get('controller') in GOOD: return True
        if isinstance(v.get('player'),dict): return good(v['player'])
        return any(good(w) for w in v.values() if isinstance(w,(dict,list)))
    if isinstance(v,list): return any(good(w) for w in v)
    return v in GOOD
res=[]
for x in o:
    if x['bucket']!='b_projection_present': res.append({**x,'effect_check':'n/a'}); continue
    cl=x['clause'].lower(); c=idx[x['card']]; tree=[c['abilities'],c['triggers'],c['static_abilities'],c['replacements']]
    verdict='no_verb_rule'
    if re.search(r'controls',cl) and 'that player controls' in cl:
        fs=[n for n in walk(tree) if n.get('type')=='Typed' and 'controller' in n]
        verdict='marker' if any(good(n['controller']) or (n['controller']=='Opponent' and 'opponent' in c['oracle_text'].lower()) for n in fs) else 'controller_default'
    else:
        for rx,types,fields in VERB:
            if re.search(rx,cl):
                effs=[n for n in walk(tree) if n.get('type') in types]
                if not effs: verdict='effect_absent'; break
                ok=[any(good(e.get(f)) for f in fields) for e in effs]
                verdict='marker' if all(ok) else ('marker_some' if any(ok) else 'controller_default'); break
    res.append({**x,'effect_check':verdict})
json.dump(res,open(sys.argv[3],'w'),indent=1,ensure_ascii=False)
print(collections.Counter(r['effect_check'] for r in res if r['bucket']=='b_projection_present'))
