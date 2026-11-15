"""Merge bucket.json + effect.json into final buckets. python3 -I final.py <effect.json> <out.json>
b by effect check 'marker', or owner-move clauses (return/put to owner's zone or control, no shuffle/actor verb): the engine
moves to the owner by default (CR 400.3), so no marker is needed. Remaining 'controller_default' b rows become a-gaps
by consumer. Heuristic."""
import json,re,sys,collections
o=json.load(open(sys.argv[1])); out=[]
for x in o:
    b=x['bucket']; cl=re.sub(r'^.*?deals? (combat )?damage to (a|that) (player|permanent)[^,]*, ','',x['clause'].lower()); cl=re.sub(r'^.*?deals? (combat )?damage to a player, ','',cl); cons=x.get('consumer','')
    if b=='b_projection_present':
        ec=x['effect_check']
        owner_move=re.search(r"(return|put|exile).*(owners?'|owner.s|their owner)",cl) and not re.search(r'shuffle|\bpay\b|loses|deals|chooses|sacrific',cl)
        if ec in('marker','marker_some') : pass
        elif owner_move: x['effect_check']='owner_default_move'
        else:
            if re.search(r'shuffle',cl): b,cons='a5_owner_actor_effect','K7_shuffle_or_pay_by_projected_player'
            elif re.search(r'\bpay\b',cl): b,cons='a5_owner_actor_effect','K7_shuffle_or_pay_by_projected_player'
            elif re.search(r'deals|damage',cl): b,cons='a4_that_player_actor_or_recipient','K8_damage_to_projected_player'
            elif 'controls' in cl: b,cons='a2_controller_of_referent','K5_controller_of_referent'
            else: b,cons='a4_that_player_actor_or_recipient','K6_that_player_actor_or_recipient'
    x['bucket']=b; x['consumer']=cons; out.append(x)
json.dump(out,open(sys.argv[2],'w'),indent=1,ensure_ascii=False)
c=collections.Counter(x['bucket'][0] for x in out); print(c)
print(collections.Counter(x['bucket'] for x in out)); print(collections.Counter(x['consumer'] for x in out if x['consumer']))
