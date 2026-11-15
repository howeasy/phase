"""Final buckets and unit table for Q3. python3 -I results/14/work/buckets.py  (reads classify.json, operand_support.json)
Rule order = first match. Heuristic on operand text and parsed card; no parser run."""
import json,re,collections
cl=json.load(open('results/14/work/classify.json'))
def fam(o):
    t=o['operand'].lower()
    R=[('rand',r'at random'),
     ('same_name_spell',r'same name as that spell'),
     ('mutated',r'has mutated'),
     ('resolved_or_cast_hist',r'has resolved|been cast from'),
     ('tracked_this_way',r'this way|exiled card|you exiled|sacrificed|discarded card|revealed card|those (creatures|cards)|result|total of those|goaded'),
     ('event_damage_life',r'damage|excess|life (your opponents )?(lost|paid)|life paid|life you gained'),
     ('anaphor_that',r"\bthat (creature|commander|player)|its controller|those (players|opponents)|colors that creature"),
     ('cast_time_snapshot',r'as you cast|as this ability resolves|at that time|you controlled as'),
     ('turn_history',r"this turn|this combat|since the beginning|being attacked|you attacked|visited|planar die"),
     ('commander_tax',r'commander'),
     ('doors',r'door')]
    for n,r in R:
        if re.search(r,t): return n
    return 'static_count_vocab'
rows=[]
for o in cl:
    if o['bucket']=='b_census_only_or_bound': b='b'
    elif o['bucket']=='a_binding_lost_in_parse': b='a_site' # Variable X survives or Remove-counters count Fixed 0
    elif o['handler']=='Effect:unparsed_quantity': b='c_diagnosed_operand_miss'
    else: b='ac_where_x_unimplemented'
    rows.append(dict(card=o['card'],bucket=b,family=fam(o),handler=o['handler']))
json.dump(rows,open('results/14/work/buckets.json','w'),indent=1)
print(collections.Counter(r['bucket'] for r in rows))
t=collections.defaultdict(collections.Counter)
for r in rows:
    if r['bucket']!='b': t[r['family']][r['bucket']]+=1
for f,c in sorted(t.items(),key=lambda kv:-sum(kv[1].values())): print(f.ljust(24),sum(c.values()),dict(c))
for r in rows:
    if r['bucket'] in('b','a_site'): print(r['bucket'],r['card'],r['family'])
