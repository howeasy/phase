"""Split bucket (a) into candidate units. Usage: python3 -I results/13/work/units.py results/13/work/bucket.json"""
import json,re,sys,collections
o=[x for x in json.load(open(sys.argv[1])) if x['bucket']=='a']
def unit(x):
    k=x['kinds'][0]; c=x['clause'].lower()
    if k=='same_name':
        return 'same_name:exiled-by-source' if re.search(r"same name as (the|a) (card )?exiled",c) else 'same_name:that/chosen/other card'
    if k=='pt_cmp':
        if re.search(r"(power|toughness) (less|greater) than [a-z ,.]+('s| its)",c) or 'greater than its power' in c: return 'pt_cmp:referent-relative'
        if 'total power' in c: return 'pt_cmp:total'
        return 'pt_cmp:plain N or less/greater (consumer-side)'
    return k
g=collections.defaultdict(list)
for x in o: g[unit(x)].append(x['card'])
for k,v in sorted(g.items(),key=lambda t:-len(t[1])): print(len(v),k,v)
