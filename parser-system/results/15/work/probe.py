"""Per card of the P3 single-gap pool: the clause, and what the PARSED card carries: condition node types and Unimplemented/Unrecognized text.
Usage: python3 -I probe.py card-data.json p3_single.json out.json   (heuristic, no engine run)"""
import json,sys
d=json.load(open(sys.argv[1])); s=json.load(open(sys.argv[2]))
idx={v['name']:v for v in d.values()}
def walk(x,conds,unimpl,path=''):
    if isinstance(x,dict):
        for k,v in x.items():
            if k in('condition','cast_condition','static_condition','trigger_condition') and isinstance(v,dict) and v.get('type'): conds.append(v['type'])
        if x.get('type')=='Unimplemented': unimpl.append((x.get('name'),(x.get('description') or '')[:90]))
        if x.get('type')=='Unrecognized': unimpl.append(('Unrec',(x.get('text') or '')[:90]))
        for v in x.values(): walk(v,conds,unimpl)
    elif isinstance(x,list):
        for v in x: walk(v,conds,unimpl)
out=[]
for x in s:
    c=idx[x['card']]; conds=[];un=[]
    walk([c['abilities'],c['triggers'],c['static_abilities'],c['replacements']],conds,un)
    out.append(dict(card=x['card'],handler=x['handler'],clause=x['clause'],conds=conds,unimpl=un,warn=c.get('parse_warnings')))
json.dump(out,open(sys.argv[3],'w'),indent=1,ensure_ascii=False)
for o in out: print(o['card'],'|',o['handler'].split(':')[0][:3],'| C=',o['conds'],'| U=',o['unimpl'][:2],'|W',str(o['warn'])[:60] if o['warn'] else '')
