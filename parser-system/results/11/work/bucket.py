"""Bucket the R4 single-gap pool. python3 -I bucket.py <card-data.json> <r4_single.json> <out.json>
Heuristic, no engine run. First matching rule wins; order below. Evidence = structural marker in the PARSED card."""
import json,re,sys,collections
d=json.load(open(sys.argv[1])); s=json.load(open(sys.argv[2]))
idx={v['name']:v for v in d.values()}
CTRL=('"ParentTargetController"','"TriggeringPlayer"','"DefendingPlayer"','"ScopedPlayer"','"DeclaredPlayer"','"TargetPlayer"','"Opponent"','"ChosenPlayer"','"SourceChosenPlayer"')
def T(n):
    c=idx[n]; return json.dumps([c['abilities'],c['triggers'],c['static_abilities'],c['replacements']],ensure_ascii=False)
def zone_gap(t):
    # a zone-scoped Typed filter with no owner/controller binding: the possessor was dropped
    for m in re.finditer(r'\{"type": "Typed"[^{}]*?"controller": (null|"[A-Za-z]+")[^\]]*?\[[^\]]*"InZone", "zone": "(Graveyard|Hand|Library)"',t):
        if m.group(1)=='null' and '"Owned"' not in m.group(0): return True
    return False
OUT=[]
CTRL_=CTRL
for x in s:
    CTRL=CTRL_
    n=x['card']; cl=x['clause'].lower(); t=T(n); b=None; why=''
    CT=tuple(k for k in CTRL if k!='"Opponent"')+(('"Opponent"',) if 'opponent' in idx[n]['oracle_text'].lower() else ())
    CTRL_=CTRL; CTRL=CT
    mark=any(k in t for k in CTRL+('"ParentTargetOwner"','"Owned"'))
    if '"Unimplemented"' in t or '"Unrecognized"' in t: b,why='d_unimplemented_elsewhere','Unimplemented/Unrecognized in parse'
    elif 'perpetually' in cl: b,why='c_A1_A2_alchemy','perpetual'
    elif re.search(r'for each opponent, (you )?(choose|gain control|create)|faces a villainous|\bunless (that player|they)\b|\bif (you win|a player does|there is no monarch|they do|you do|you don.t|this spell was cast|it was a|it.s a)\b|if (it|that card) .*(creature card|shares a card type)',cl):
        b,why='c_per_player_iteration_or_P-track_condition','for-each-opponent choose / unless / referent-state condition'
    elif re.search(r'reveal(s)? cards from the top|revealed this way|those cards|the revealed cards|choose two of those|chooses two of those|chooses artifact, creature|exiled (cards )?with|exiled card',cl):
        b,why='c_R2_continuation_or_C5_verb_frame','tracked-set / revealed-cards continuation'
    elif re.search(r"(that|defending|each|enchanted) player's (graveyard|hand|library)|from that player's|in that player's",cl):
        # card-level markers leak (Nurgle's Conscription, Thieving Amalgam checked by hand: Owned is from another clause), so no b for zones
        b,why='a1_possessed_zone_binding','possessed-zone clause; card-level evidence is unreliable, all kept as gaps'
    elif re.search(r"owners?'|owner.s",cl):
        b,why=('b_projection_present','owner marker') if ('"ParentTargetOwner"' in t or '"enters_under"' not in t) else ('a3_owner_projection','owner control but enters_under set')
    elif re.search(r'that player controls|that player or a',cl):
        b,why=('b_projection_present','controller marker') if any(k in t for k in CTRL) else ('a2_controller_of_referent','no controller marker')
    elif re.search(r'that player|defending player|enchanted player',cl):
        b,why=('b_projection_present','player marker') if any(k in t for k in CTRL) else ('a4_that_player_actor_or_recipient','no player marker')
    elif re.search(r"\bits owner\b|\bthey\b|\btheir\b",cl): b,why=('b_projection_present','marker') if mark else ('a3_owner_projection','no marker')
    else: b,why='d_other','no rule'
    CTRL=CTRL_
    OUT.append(dict(card=n,bucket=b,why=why,handler=x['handler'],clause=x['clause']))
def cons(o):
    cl=o['clause'].lower(); b=o['bucket']
    if not b.startswith('a'): return ''
    if re.search(r'discards (that|those) card|discards those cards',cl): return 'K1_discard_after_reveal_choose'
    if re.search(r'number of|\bwhere x is',cl): return 'K3_quantity_in_possessed_zone'
    if re.search(r'search|look at|exile that player.s graveyard|manifest|put the rest back',cl): return 'K2_zone_scan_or_top_card'
    if re.search(r'target .*from that player|from that player.s graveyard|artifact card from',cl): return 'K4_target_card_in_possessed_zone'
    if b.startswith('a2'): return 'K5_controller_of_referent'
    return 'K6_that_player_actor_or_recipient'
for o in OUT: o['consumer']=cons(o)
json.dump(OUT,open(sys.argv[3],'w'),indent=1,ensure_ascii=False)
c=collections.Counter(o['bucket'] for o in OUT)
for k,v in sorted(c.items()): print(k,v)

print(collections.Counter(o['consumer'] for o in OUT if o['consumer']))
