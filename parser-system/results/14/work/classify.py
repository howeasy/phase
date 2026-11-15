"""Bucket the Q3 single-gap pool. Usage (project root): python3 -I results/14/work/classify.py
inputs: results/14/work/q3_single.json, out/card-data.json, out/coverage-data.json. output: results/14/work/classify.json
Heuristic, no parser run. Referent = what the X operand refers to (regex on the operand text)."""
import json,re,collections
d=json.load(open('out/card-data.json')); idx={v['name']:v for v in d.values()}
cov={c['card_name']:c for c in json.load(open('out/coverage-data.json'))['cards']}
s=json.load(open('results/14/work/q3_single.json'))
REF=[
 ('random',        r'chosen at random|at random|number from \d+ to \d+'),
 ('this_way_obj',  r'this way|you exiled|exiled card|the sacrificed|sacrificed creatures|discarded card|card returned|card you|revealed card|those creatures|those cards|those results|that result|the result|total of those'),
 ('event_damage_life', r'damage (it |~ )?dealt|damage dealt|excess damage|amount of damage|amount of life|life (your opponents )?(lost|paid|you gained)|life you gained'),
 ('anaphor_obj_stat', r"\bthat (creature|permanent|player|card|spell|commander)(?:'s)?\b|\bits (controller|owner)|their |those (players|opponents)"),
 ('self_counter_hist', r'times (~|this ability|it)|has mutated|has resolved|been cast from'),
 ('turn_history',  r'this turn|this combat|since the beginning|attacked|visited|rolled|spells cast|cast this'),
 ('same_name_spell', r'same name as that spell'),
 ('commander',     r'commander'),
 ('cast_time_lki', r'as you cast|as this ability resolves|you controlled'),
 ('static_count',  r'^the (total )?(number|power|amount|greatest|toughness|mana value)|^(twice|half|one plus|\d+ plus)'),
]
def operand(c):
    m=re.search(r'where x is (.*)$',c,re.I|re.S)
    if m: return re.split(r'\.\s',m.group(1).strip())[0].rstrip('.')
    m=re.match(r'x is (.*)$',c,re.I|re.S); return m.group(1).strip().rstrip('.') if m else c
def ref(op):
    o=op.lower()
    for n,r in REF:
        if re.search(r,o): return n
    return 'other'
def walk(x,f):
    if isinstance(x,dict):
        f(x)
        for v in x.values(): walk(v,f)
    elif isinstance(x,list):
        for v in x: walk(v,f)
out=[]
for x in s:
    c=idx[x['card']]; parts=[c['abilities'],c['triggers'],c['static_abilities'],c['replacements']]
    st=dict(unimpl=[],varX=0,fixed0=0)
    def f(n):
        if n.get('type')=='Unimplemented': st['unimpl'].append((n.get('name'),(n.get('description') or '')[:80]))
        if n.get('type')=='Variable' or (n.get('type')=='Ref' and (n.get('qty') or {}).get('type')=='Variable'): st['varX']+=1
        if n.get('count')=={'type':'Fixed','value':0} : st['fixed0']+=1
    walk(parts,f)
    op=operand(x['clause']); r=ref(op)
    whereX_unimpl=any(('where x' in (u[1] or '').lower() or u[0] in('where_x_binding','unparsed_quantity')) for u in st['unimpl'])
    if x['handler'].startswith('Misparse'):
        b = 'b_census_only_or_bound' if not st['unimpl'] and not st['fixed0'] and not st['varX'] else 'a_binding_lost_in_parse'
    elif x['handler']=='Effect:unparsed_quantity': b='c_operand_unrecognised'
    else: b='where_x_unimplemented'
    out.append(dict(card=x['card'],handler=x['handler'],operand=op,referent=r,bucket=b,unimpl=st['unimpl'][:3],varX=st['varX'],fixed0=st['fixed0'],otext=c.get('oracle_text','')[:0]))
json.dump(out,open('results/14/work/classify.json','w'),indent=1,ensure_ascii=False)
print(collections.Counter((o['bucket']) for o in out))
print(collections.Counter((o['bucket'],o['referent']) for o in out))
