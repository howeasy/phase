"""For each classified card, count SUPPORTED cards whose oracle text carries the identical normalised where-X operand.
Usage (project root): python3 -I results/14/work/operand_support.py   -> results/14/work/operand_support.json"""
import json,re,collections
cl=json.load(open('results/14/work/classify.json'))
cov=json.load(open('out/coverage-data.json'))['cards']
def norm(t,name):
    t=t.lower().replace(name.lower(),'~'); t=re.sub(r'\bthis (creature|permanent|enchantment|artifact|spell|land)\b','~',t)
    return re.sub(r'\s+',' ',t)
sup=[(c['card_name'],norm(c.get('oracle_text',''),c['card_name'])) for c in cov if c['supported'] and c.get('oracle_text')]
res={}
for o in cl:
    op=norm(o['operand'],o['card'])
    op=re.sub(r'^x is ','',op)
    hits=[n for n,t in sup if ('where x is '+op) in t or ('x is '+op) in t]
    # head: operand up to first ' you ' / ' in ' for looser view not used; exact only
    res[o['card']]=dict(operand=op,exact_supported=len(hits),examples=hits[:3])
json.dump(res,open('results/14/work/operand_support.json','w'),indent=1,ensure_ascii=False)
for o in cl:
    r=res[o['card']]; print(o['bucket'][:2],o['referent'][:10].ljust(10),r['exact_supported'],o['card'],'|',r['operand'][:60])
