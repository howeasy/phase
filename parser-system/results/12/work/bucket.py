"""Bucket the 112 C5 single-gap cards per verb. python3 -I bucket.py <card-data.json> <c5_single.json> <out.json>
First matching rule wins. (b) = parsed card has NO Unimplemented/Unrecognized node (census row only)."""
import json,re,sys,collections
d=json.load(open(sys.argv[1])); s=json.load(open(sys.argv[2])); idx={v['name']:v for v in d.values()}
def walk(x,acc):
    if isinstance(x,dict):
        if x.get('type')=='Unimplemented': acc.append((x.get('name'),x.get('description') or ''))
        if x.get('type')=='Unrecognized': acc.append(('Unrecognized',x.get('text') or ''))
        for v in x.values(): walk(v,acc)
    elif isinstance(x,list):
        for v in x: walk(v,acc)
VERB=re.compile(r"^([^:]*: )?(you (may )?|then )?(create|reveal|put|spend|draw)\b",re.I)
# (bucket, regex on clause lower); verb-specific
RULES={
'spend':[('c_mana_spend_restriction',r"^spend (this mana )?only|^spend only")],  # mana-spend restriction, not a verb frame
'draw':[('c_compound_draw_then_other_verb',r"\bdraw .*(,| and) (then )?(clash|abandon|discard|blight|amass|another player|creates?|nonland|that opponent|the chosen|chaos|lose)|\band (lose|the chosen)"),
        ('a_draw_quantity_frame',r"draw (that many|as many|cards equal|x cards|two additional)"),
        ('a_draw_from_library',r"draw a card from")],
'create':[('a_create_named_token_card',r"create (a |an |the |four |three |two |ten )?([a-z,'~ -]*)(token cards?|token)\b(?!.*(with|attached))"),],
}
out=[]
for x in s:
    c=idx[x['card']]; acc=[]; walk([c['abilities'],c['triggers'],c['static_abilities'],c['replacements']],acc)
    m=VERB.match(x['clause']); verb=m.group(4).lower() if m else '?'
    if verb=='?':
        # verb not at clause head: find first of the five
        mm=re.search(r"\b(create|reveal|put|spend|draw)\b",x['clause'],re.I); verb=(mm.group(1).lower() if mm else '?')+'*'
    cl=x['clause'].lower(); b=None
    if not acc: b='b_frame_already_parsed(no unimplemented node)'
    else:
        for n,r in RULES.get(verb.rstrip('*'),[]):
            if re.search(r,cl): b=n;break
    out.append(dict(card=x['card'],verb=verb,bucket=b,clause=x['clause'],nodes=[(a[0],a[1][:90]) for a in acc][:3]))
json.dump(out,open(sys.argv[3],'w'),indent=1,ensure_ascii=False)
c=collections.Counter((o['verb'],o['bucket']) for o in out)
for k,v in sorted(c.items(),key=str): print(k,v)
