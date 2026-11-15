"""For pool cards with Unimplemented/Unrecognized nodes: list node descriptions and whether the exclusion word is inside. python3 -I unimpl.py card-data.json classify.json"""
import json,re,sys
d=json.load(open(sys.argv[1])); o=json.load(open(sys.argv[2]))
idx={v['name']:v for v in d.values()}
def walk(x,acc):
    if isinstance(x,dict):
        if x.get('type')=='Unimplemented': acc.append(('U',x.get('name'),x.get('description')))
        if x.get('type')=='Unrecognized': acc.append(('R',None,x.get('text')))
        for v in x.values(): walk(v,acc)
    elif isinstance(x,list):
        for v in x: walk(v,acc)
W=re.compile(r"\bnot named\b|\bother than\b|\banother\b|\bnon-?[a-z]+|don't control|doesn't control|\bother\b",re.I)
res={}
for x in o:
    if x['cat']!='unimplemented_or_unrecognized': continue
    c=idx[x['card']]; acc=[]; walk([c['abilities'],c['triggers'],c['static_abilities'],c['replacements']],acc)
    inside=any(W.search(a[2] or '') for a in acc)
    res[x['card']]=dict(nodes=acc,exclusion_inside=inside)
    print(('IN ' if inside else 'OUT'),x['card'],'|',[ (a[1] or a[0], (a[2] or '')[:70]) for a in acc][:2])
print(sum(v['exclusion_inside'] for v in res.values()),'of',len(res))
json.dump(res,open('results/08/work/unimpl.json','w'),indent=1,ensure_ascii=False)
