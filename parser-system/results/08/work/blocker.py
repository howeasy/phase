"""Heuristic causation probe: is the exclusion phrase of a pool clause already used by SUPPORTED cards?
For each pool clause pick exclusion phrases (qualifier + up to 2 following words, or 'you don't control' preceded by 2 words)
and count supported cards (coverage-data.json) whose oracle text contains the phrase. python3 -I blocker.py coverage-data.json classify.json out.json card-data.json"""
import json,re,sys,collections
cov=json.load(open(sys.argv[1]))['cards']; o=json.load(open(sys.argv[2]))
dd=json.load(open(sys.argv[4]))
sn={c['card_name'] for c in cov if c['supported']}
sup=[(v.get('oracle_text') or '').lower().replace(v['name'].lower(),'~') for v in dd.values() if v['name'] in sn]
P=re.compile(r"(?:another|other than|not named|non-?[a-z]+)(?: [a-z']+){0,2}|(?:[a-z']+ ){1,2}(?:you|they|an opponent) don't control",re.I)
out=[]
for x in o:
    cl=x['clause'].lower()
    phrases=[m.group(0).strip() for m in P.finditer(cl)]
    best=[]
    for p in phrases:
        p2=re.sub(r"\b(this|that|those|their|your|the)\b.*","",p).strip() if False else p
        n=sum(1 for t in sup if p2 in t)
        best.append((p2,n))
    out.append(dict(card=x['card'],cat=x['cat'],phrases=best,min_supported=min((n for _,n in best),default=None)))
json.dump(out,open(sys.argv[3],'w'),indent=1,ensure_ascii=False)
cnt=collections.Counter()
for r in out:
    m=r['min_supported']
    cnt[(r['cat'], 'none' if m is None else ('0' if m==0 else ('1-9' if m<10 else '10+')))]+=1
for k,v in sorted(cnt.items()): print(k,v)
