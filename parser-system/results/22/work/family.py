"""Usage (project root): python3 -I results/22/work/family.py out/card-data.json results/22/work/n6c_single.json results/22/work/family.json
Tags each single-gap N6c card with a consumer family from its gap clause, and dumps a compact view of the parsed card
(static modes/affected/modifications, replacements' valid_card, mana restrictions) for hand review. Heuristic, no engine run."""
import json,re,sys
d=json.load(open(sys.argv[1])); s=json.load(open(sys.argv[2]))
idx={v['name']:v for v in d.values()}
FAM=[
 ('mana_spend_restriction', r"spend this mana only"),
 ('targeting_restriction',  r"can't be the targets? of"),
 ('cost_modification',      r"costs? .{0,40}(less|more) to (cast|activate)|costs? an additional|cost \{\w+\} (less|more)|cost \{\w+\} more"),
 ('cast_permission',        r"you may (play|cast)|may play lands|players can't cast|cast .* from (anywhere|among)"),
 ('ability_copy_all',       r"has (all )?(the )?(loyalty|activated)? ?abilit|has all (loyalty|activated)|has the (loyalty|activated)"),
 ('enters_replacement',     r"\benters?\b.*(untapped|with|as a copy)|enter the battlefield as"),
 ('continuous_mod',         r"\b(get|gets|have|has)\b [+\-]|\bhave\b|\bhas\b"),
]
def fam(c):
    for k,r in FAM:
        if re.search(r,c): return k
    return 'other'
def compact(c):
    out=[]
    for st in c['static_abilities']:
        m=st['mode']; m=m if isinstance(m,str) else list(m)[0]
        out.append('S:%s aff=%s mods=%s'%(m,json.dumps(st.get('affected'))[:160],[x.get('type') if isinstance(x,dict) else x for x in st['modifications']]))
    for r in c['replacements']:
        out.append('R:%s valid=%s'%(r.get('event'),json.dumps(r.get('valid_card'))[:140]))
    return out
res=[]
for x in s:
    c=idx[x['card']]
    res.append(dict(card=x['card'],handler=x['handler'],family=fam(x['clause'].lower()),clause=x['clause'][:220],parsed=compact(c),
      unimpl=json.dumps(c).count('Unimplemented')))
json.dump(res,open(sys.argv[3],'w'),indent=1,ensure_ascii=False)
import collections;print(collections.Counter(r['family'] for r in res))
