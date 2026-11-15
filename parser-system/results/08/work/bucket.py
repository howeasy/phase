"""Assign each of the 162 N1 single-gap cards to ONE bucket by first matching rule. python3 -I bucket.py classify.json unimpl.json out.json
Rule order matters; it is the order below."""
import json,re,sys,collections
o=json.load(open(sys.argv[1])); u=json.load(open(sys.argv[2]))
R=[
 ('B_cast_origin_other_than_hand', r"from anywhere other than"),
 ('C_creature_type_other_than', r"(creature )?type other than"),
 ('D_attach_to_another', r"\battach\b"),
 ('E_enchant_line_non_or_dont_control', r"^enchant "),
 ('A_choose_verb_frame', r"\bchoose\b|\bchooses\b|from among|\breveal(s)? .*until"),
 ('F_condition_envelope', None),
 ('G_not_named', r"\bnot named\b"),
 ('H_other_than_noun_list', r"\bother than\b"),
]
out=[]
for x in o:
    cl=x['clause'].lower(); b=None
    for n,r in R:
        if n=='F_condition_envelope':
            if x['handler']=='Effect:unparsed_condition': b=n;break
            continue
        if re.search(r,cl): b=n;break
    if b is None:
        if x['cat']=='evidence_present': b='Z_exclusion_already_in_parse'
        elif x['cat']=='unimplemented_or_unrecognized': b='Y_other_verb_frame_unimplemented'
        else: b='X_residual_type_phrase_exclusion'
    out.append(dict(card=x['card'],bucket=b,cat=x['cat'],clause=x['clause']))
json.dump(out,open(sys.argv[3],'w'),indent=1,ensure_ascii=False)
c=collections.Counter(r['bucket'] for r in out)
for k,v in sorted(c.items()): print(k,v)
for r in out:
    if r['bucket'] in ('X_residual_type_phrase_exclusion','G_not_named','H_other_than_noun_list','E_enchant_line_non_or_dont_control'): print(r['bucket'][:2],r['card'],'|',r['clause'][:100])
