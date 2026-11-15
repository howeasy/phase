"""Usage (project root): python3 -I results/22/work/bucket.py results/22/work/family.json results/22/work/bucket.json
Hand-adjudicated buckets for the single-gap N6c pool (base 2e83200477). Every verdict was made by reading the parsed card
(out/card-data.json, shown in family.json 'parsed') against the gap clause; the table below IS the judgement, the script
only checks that every pool card is covered once and totals by bucket, consumer and needed qualifier family.
Bucket: a real gap in affected set / restriction source; b qualifier already in the parse (census row only);
c another roadmap entry (named); d other. Need: N1..N5 family the clause's qualifier needs, or 'none'."""
import json,sys,collections
fam=json.load(open(sys.argv[1]))
# card -> (bucket, consumer, need, note)
T={}
def add(b,cons,need,note,*cards):
    for c in cards: T[c]=(b,cons,need,note)
MS='mana_spend_restriction'; TR='targeting_restriction'; CM='cost_modification'; KG='keyword_grant'; CO='continuous_modification'; OT='other_consumer'; RC='replacement_enters_as_copy'
add('a',MS,'none',"parsed ActivateOnly: 'of <type> sources' qualifier dropped (oracle_effect/mana.rs)",'Soldevi Machinist','Sunken Citadel','Shang-Chi, Master of Kung Fu','Steelswarm Operator','Eumidian Lifeseed')
add('a',TR,'N2/P2 (source qualifier; none of N1-5 strictly)',"parsed CantBeTargeted with no source filter at all (unit variant)",'Mercenary Informer',"Gaea's Revenge",'Thrun, Breaker of Silence','Spellbane Centaur','Rebel Informer','Artifact Ward',"Suq'Ata Firewalker")
add('a',CM,'none (cast-origin)',"ModifyCost spell_filter null: 'from anywhere other than your hand'",
    "Fortune Teller's Talent",'Savvy Trader','Advanced Reconstruction','Sage of the Beyond')
add('a',CM,'N4 (with power)',"spell_filter null",'Goreclaw, Terror of Qal Sisma')
add('a',CM,'N5 (that target ...; nearest)',"spell_filter null",'Monastery Siege','Infectious Curse')
add('a',CM,'N1 (you do not own)',"spell_filter null",'Gonti, Canny Acquisitor')
add('a',CM,'N4 (same name)',"spell_filter null",'Locket of Yesterdays')
add('a',CM,'none',"spell_filter null: 'refer to artifacts in rules text'",'Kindly Cognician')
add('a',CM,'none (enchanted player binder)',"HasChosenName kept; 'enchanted player casts' lost",'Curse of Silence')
add('a',KG,'N3',"affected = Creature+Subtype 'Instant' OR Sorcery: 'instant and sorcery spells' misread",'Heartflame Duelist','Cast Through Time','Pestilent Spirit','Samut, Tyrant of Naktamun')
add('a',KG,'N5 (nearest)',"keyword parameter / 'that weren't' lost",'Memnarchitect')
add('a',KG,'N5 (nearest)',"no static parsed: 'Auras attached to permanents you control'",'Umbra Mystic')
add('a',CO,'N3',"'snow and Zombie' read as Zombie AND snow",'Narfi, Betrayer King')
add('a',CO,'N3',"compound subject '~ and Samurai you control': only SelfRef parsed",'Mothers Yamazaki')
add('a',CO,'N3',"no static parsed: 'Merfolk and playtest creatures' (also unknown keyword townwalk)",'Lord of Atlanta')
add('a',CO,'none',"subtype 'Equipped Warrior' invented",'Kor Blademaster')
add('a',CO,'none',"subtype 'Each Equipment' invented",'Ekthi, Contaminator Priest')
add('a',CO,'none',"[Artifact, Food] without Creature",'Cinnamon, Seasoned Steed')
add('a',CO,'none',"[Artifact, Spacecraft] without Creature ('Spacecraft creatures')",'Captain Kirk, Boldly Going')
add('a',CO,'none',"'During your end step' + token subtype: only SelfRef Other parsed",'Zurgo, Thunder\'s Decree')
add('a',OT,'none',"'can't transform' restriction on non-Human Werewolves: only SelfRef Other parsed",'Immerwolf')
add('a',OT,'N3',"DoubleTriggers affected = Permanent: 'land or Bird' lost",'Traveling Chocobo')
add('a',OT,'N3',"cast restriction on 'graveyards or exile' (zone list); parsed other statics only",'Soulless Jailer')
add('a',OT,'none',"TopOfLibraryCastPermission affected = Card: 'common' rarity lost",'Lila, Hospitality Hostess')
add('a',RC,'none',"no replacement parsed: 'enters as a copy of' for a subject set (replacement, not oracle_static)",'Thunderbond Vanguard','The Inspector Inspector','Essence of the Wild')
add('b','-','-',"parsed card carries the qualifier; gap is the census row",'Vampirism','Archon of the Wild Rose','Dungeon Delver','Tale of Katara and Toph','Dionus, Elvish Archdruid','The Master, Multiplied','Clement, the Worrywort','Squadron Carrier','Rona, Disciple of Gix',
    'Gond Gate','The Wandering Minstrel','Gorma, the Gullet',"Oona's Blackguard",'Bramblewood Paragon','Slinza, the Spiked Stampede','Bloodspore Thrinax','Arwen, Weaver of Hope')
add('c','Q1','-',"'for every seven Foods' grouped count",'Meatsqueak, Hoard Lord')
add('c','N6a','-',"trigger participants",'Fear of Sleep Paralysis')
add('c','N2 (from among)','-',"cast permission 'from among them / cards exiled with ~'",'Eye of Duskmantle','Dawnhand Dissident','Chandra, Dressed to Kill','Shadow of the Enemy','Haldan, Avid Arcanist','Intellect Devourer','Laughing Jasper Flint','Shared Fate')
add('c','X1a','-',"cast permission with spend/pay rider",'Yawgmoth\'s Day Planner')
add('d','ability_borrow','-',"'has all (activated|loyalty) abilities of ...': new static, no qualifier gap per se",'Kasmina, Enigma Sage','Nicol Bolas, Dragon-God','Vazal, the Compleat','Drana and Linvala','Rex, Cyber-Hound','Clandestine Chameleon','Mairsil, the Pretender')
add('d','this_turn_cost_effect','-',"'this turn cost {N} less' as a chapter/loyalty effect: no ModifyCost parsed, effect-level",'The Pieces Are Coming Together','Armor Wars','Ballad of the Black Flag','Urza, Planeswalker')
add('d','unset_or_unknown_quality','-',"Un-set/playtest quality, flavor keyword or unknown keyword",'Keeper of the Secret Lair','Super Secret Tech','Metagamer','Rinta, Cousin of Sitka','Sliver of Hope','Treacherous Trapezist','Phyrexian Cytoshaper','Wicker Picker','Exiled Doomsayer')
add('d','misc','-',"other: not a static affected set or restriction source",'High Troller','Brutal Suppression','Phyrexian Adapter','The Curve Keeper','Bicycle Rack','Darksteel Angel',"In Oketra's Name",'Determined','Jiffy, Vehicle Repairer','Ninja Teen','Bösium Strip','Spawnsire of Ulamog')
cards=sorted({x['card'] for x in fam})
miss=[c for c in cards if c not in T]; extra=[c for c in T if c not in cards]
print('unique cards',len(cards),'missing',miss,'extra',extra)
out=[dict(card=c,bucket=T[c][0],consumer=T[c][1],need=T[c][2],note=T[c][3]) for c in cards if c in T]
json.dump(out,open(sys.argv[2],'w'),indent=1,ensure_ascii=False)
print(collections.Counter(o['bucket'] for o in out))
a=[o for o in out if o['bucket']=='a']
print('(a) by consumer',collections.Counter(o['consumer'] for o in a))
print('(a) by need',collections.Counter(o['need'] for o in a))
print('(c) by entry',collections.Counter(o['consumer'] for o in out if o['bucket']=='c'))
print('(d) by group',collections.Counter(o['consumer'] for o in out if o['bucket']=='d'))
