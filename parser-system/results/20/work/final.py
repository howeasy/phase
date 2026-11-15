"""Final R3 buckets. python3 -I final.py <bucket.json> <out.json>. One bucket per card, first match wins. Heuristic, no engine run."""
import json,re,sys,collections
b=json.load(open(sys.argv[1]))
def cls(o):
    cl=o['clause'].lower().replace('’',"'"); h=o['handler']; k=o['kind']
    if o['c'] and o['c'] not in('C5 / clause-head verb frame',): return 'c',o['c']
    if re.search(r'reflexive|tracked_set|per_opponent_choice|reveal_this_way|unbound_referent',h) or re.search(r'\bthis way\b',cl) and k!='a2': return 'c','R2 selected/moved-object referent (reflexive, tracked set)'
    if h in('Effect:unparsed_condition','Effect:target_has_unknown_keyword_condition','Effect:as_long_as_gate') or h.startswith('Misparse:condition'): return 'c','P-track condition'
    if o['c']: return 'c',o['c']
    if k=='none': return 'd','no quantity phrase matched (regex)'
    if k in('a2',):
        if re.search(r'would .*(instead|rather)|\bthat (?:many|much) plus|\bthat (?:many|much)[^.]*minus|twice that many|half that many|that many plus|instead[^.]*that many',cl) or h in('Effect:replacement_structure','Swallow:Replacement_Instead'):
            return 'd','replacement amount modifier ("would ... instead", that many plus/minus/twice)'
        if h in('Misparse:target_wrong','ParseWarning:target-fallback') or re.search(r'that (?:much|many)[^.]*to (?:any target that|target (?:opponent|player|creature|planeswalker)[^.]* or )',cl): return 'c','target phrase (N3/N5 restricted or coordinated target)'
        if o['ev_amount']: return 'b','event amount already EventContextAmount (marker only)'
        return 'a2','event/result amount unbound'
    if k=='a3': return 'a3','other referent quantity'
    # a1 or a1+a2
    if o['wrong_source']: return 'a1','parsed with Source scope where the referent is another object (rebind site)'
    if o['ev_ref']: return 'b','referent scope marker present (Demonstrative/EventSource/Target/CostPaid/Recipient)'
    if h=='Effect:unparsed_quantity': return 'a1','quantity text unparsed'
    if h in('Misparse:target_wrong','Misparse:wrong_object') and re.search(r'\b(?:it|each creature[^.]*) deals? damage equal to (?:its|their) power',cl): return 'c','R1 pronoun / deal source (it deals damage equal to its power)'
    return 'a1','referent characteristic, no marker'
R=collections.defaultdict(list)
for o in b:
    k,w=cls(o); o['bucket']=k; o['why']=w; R[(k,w)].append(o['card'])
json.dump(b,open(sys.argv[2],'w'),indent=1,ensure_ascii=False)
for (k,w),v in sorted(R.items()): print(k,len(v),w)
print(collections.Counter(o['bucket'] for o in b))
