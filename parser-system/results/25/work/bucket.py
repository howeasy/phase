"""Bucket the single-gap cards of results/25/work/pool.json.
Usage: python3 -I results/25/work/bucket.py <pool.json> <out.json>
Step 1 (automatic): in_family = a gap clause shares its first 40 chars (normalised) with a family sentence of the card.
Step 2 (manual, LABELS below, read from card-data.json replacements + engine reading): bucket per in-family card.
Buckets: a (real gap, kind), b (parsed right; census row or handler only), c (other entry), d (other)."""
import json, re, sys
def n(t): return re.sub(r'[^a-z0-9]+', ' ', t.lower()).strip()
# label: (bucket, kind/entry, one-line reason)
L = {
# --- (a) real gaps in reading the arithmetic or its qualifiers
"Soul-Scar Mage": ("a","replace","DamageDone {} no modification; 'put that many -1/-1 counters instead'"),
"Eye for an Eye": ("a","replace","DamageDone {} no modification; reflect damage"),
"Undead Alchemist": ("a","replace","DamageDone {}; 'that player mills that many'"),
"Szadek, Lord of Secrets": ("a","replace","DamageDone {}; counters + mill that many"),
"Goblin Bowling Team": ("a","plus","DamageDone {}; plus a die roll (dynamic addend)"),
"Ghosts of the Innocent": ("a","half","DamageDone {}; DamageModification has no Half variant (engine)"),
"Overblaze": ("a","times","Double kept, source qualifier 'target permanent' dropped"),
"Obosh, the Preypiercer": ("a","times","Double kept, 'odd mana value' qualifier dropped"),
"Bitter Feud": ("a","times","Double kept, chosen-player source/target filters dropped"),
"Curse of Bloodletting": ("a","times","target 'enchanted player' parsed as any player"),
"Goldnight Castigator": ("a","times","second DamageDone Double has no filter ('this creature' dropped)"),
"Inquisitor's Flail": ("a","times","second entry loses 'to equipped creature' target filter"),
"The Countdown Is at One": ("a","times","target 'player who didn't win the subgame' parsed as any player; duration"),
"Sulfuric Vapors": ("a","plus","'red spell' parsed as red Card (not StackSpell)"),
"Disciples of the Inferno": ("a","plus","target 'creature, battle, or opponent' parsed CreatureOnly"),
"Lashknife Barrier": ("a","plus","minus 1: 'creature you control' parsed CreatureOnly, controller lost"),
"Mowu, Loyal Companion": ("a","plus","no valid_card: applies to any permanent, 'Mowu' lost"),
"Pir, Imaginative Rascal": ("a","plus","'your team controls' not carried (no valid_card/player)"),
"Lae'zel, Vlaakith's Champion": ("a","plus","'creature or planeswalker ... or yourself' type scope not carried (unsure)"),
"Winding Constrictor": ("a","plus","2nd sentence (you get counters) is replacement_structure"),
"Zabaz, the Glimmerwasp": ("a","plus","modular-trigger counters: replacement_structure"),
"Lt. Cmdr. Geordi La Forge": ("a","times","no replacement parsed (charge counters on artifact)"),
"Selenia, the Cursed Heart": ("a","times","lose-life half unparsed_replacement ('enchanted player would lose life')"),
"Triple Threat": ("a","times","commander damage triple: replacement_structure"),
"Jeska, Thrice Reborn": ("a","times","'that creature' combat damage triple: unparsed_replacement"),
"Lightning, Army of One": ("a","times","no replacement parsed (until your next turn, double)"),
"Anthem of Rakdos": ("a","times","Hellbent as-long-as gate + double: Swallow Replacement_Instead"),
"Lyzolda, the Blood Witch Avatar": ("a","times","Hellbent as-long-as gate + double: Swallow Replacement_Instead"),
"Kaya, Geist Hunter": ("a","times","until-EOT token doubling via ability: Swallow Duration (parsed as AddTargetReplacement)"),
"Brad Boimler, Eager Ensign": ("a","plus","until-EOT counters plus one granted by trigger: unparsed_replacement"),
"Prairie Dog": ("a","plus","until-EOT counters plus one granted by ability: unparsed_replacement"),
"Probability Flux": ("a","plus","dice 'that many plus one and ignore one': replacement_structure"),
"Bamboozling Beeble": ("a","plus","dice 'that many plus one and ignore one': unparsed_replacement"),
"Ichor Elixir": ("a","plus","planar dice 'that many plus one and ignore one': replacement_structure"),
"Equal Treatment": ("a","replace","'deals 2 damage instead' (set-to) : unparsed_replacement"),
"Flitwing, Lyev Detective": ("a","replace","'create that many Clue tokens instead': Swallow Replacement_Instead"),
"Vuzzle Spaceship": ("a","replace","'remove that many counters instead': Effect:unknown"),
"Underdark Beholder": ("a","replace","'remove that many eyestalk counters instead': replacement_structure"),
"Remnants of Beleren": ("a","replace","'would empower Jace ... that many loyalty counters instead': replacement_structure (new event?)"),
"The Command Zone": ("a","additional","'ability triggers an additional time' (trigger doubling): unrecognized_clause_head"),
"The Valeyard": ("a","additional","'face that choice an additional time': Swallow Optional_YouMay"),
"Nefarious Lich": ("a","replace","'exile that many cards instead' parsed as Prevention All + ChangeZone (unsure)"),
# --- (b) parsed right (modification and qualifiers match the text), gap is a census row
"Dr. Joseph M'Benga": ("b","times","Times 2, valid_player You, Actor"),
"Doc Samson, Super Psychiatrist": ("b","plus","Plus 1, valid_player You, Actor"),
"The Wind Crystal": ("b","times","GainLife Multiply 2 of EventContextAmount, same shape as supported Rhox Faithmender"),
"Alhammarret's Archive": ("b","times","GainLife x2 and Draw x2 except-first both parsed"),
"Leyline of Hope": ("b","plus","GainLife Offset +1, same shape as supported Pest Rescuer"),
"Honor Troll": ("b","plus","same as Leyline of Hope"),
"Heron of Hope": ("b","plus","same as Leyline of Hope"),
"Knight of Dawn's Light": ("b","plus","same as Leyline of Hope"),
"Cleric Class": ("b","plus","same as Leyline of Hope"),
"Bilbo, Birthday Celebrant": ("b","plus","same as Leyline of Hope"),
"Bruvac the Grandiloquent": ("b","times","Mill x2, valid_player Opponent"),
"Rain of Gore": ("b","replace","GainLife -> LoseLife EventContextAmount (engine tests exist for this card)"),
"Force Bubble": ("b","replace","DealtDamage Prevention All + PutCounter EventContextAmount (unsure)"),
"Blind Fury": ("c","clause-head","gap clause is 'All creatures lose trample'; replacement parsed right"),
# --- (c)/(d) the card's gap is not the family sentence
"Solid Ground": ("d","-","gap is 'earthbend 3'; the family sentence parsed right"),
"Jolene, the Plunder Queen": ("d","-","gap is the attack trigger; the family sentence parsed right"),
"Conductive Current": ("d","-","gap is perpetual/choose clauses (A1/A2); inner damage-plus-2 parsed right"),
"Quest for Pure Flame": ("d","-","gap is the cost; replacement carried by AddTargetReplacement"),
"Aether Refinery": ("d","-","gap is 'pay one or more {E}' cost"),
"Twinning Staff": ("d","-","gap is the 'you may choose new targets' clause; CopySpell Plus 1 parsed"),
"Don't Try This at Home": ("d","-","gap is the 'twice the number of hot cards' quantity; replacement parsed right"),
"Lich": ("d","-","gaps are lose-game clauses; GainLife->Draw parsed"),
"I Call for Slaughter": ("d","-","gap 'They gain haste'; the plus-1 sentence is not parsed either (second defect)"),
"Rankle and Torbran": ("d","-","gap is the modal trigger; the plus-2 mode is not parsed either"),
"Desperate Gambit": ("d","-","coin-flip structure, no replacement parsed"),
"Clamilton Estate": ("d","-","other chaos-ensues clauses; trigger-doubling not parsed"),
"Elderscale Wurm": ("d","-","life floor (set-to), not arithmetic: Swallow Replacement_Instead"),
"Mirrormind Crown": ("c","X-track","as-long-as gate + first-time-each-turn token replacement"),
}
def main(pool, out):
    r = json.load(open(pool, encoding='utf-8'))
    res = []; missing = []
    for x in r:
        if not x['single']: continue
        fam = [n(s)[:40] for s in x['sentences']]
        infam = any(n(t)[:40] == f or f in n(t) or n(t)[:40] in n(' '.join(x['sentences'])) for t in x['gap_clauses'] for f in fam)
        lab = L.get(x['name'])
        if not lab: missing.append(x['name']); continue
        res.append(dict(name=x['name'], bucket=lab[0], kind=lab[1], why=lab[2], kinds_auto=x['kinds'], handler=x['handlers'], in_family_auto=infam))
    json.dump(res, open(out, 'w'), indent=1, ensure_ascii=False)
    print('unlabelled:', missing)
    import collections
    print(collections.Counter(a['bucket'] for a in res))
    print(collections.Counter((a['bucket'], a['kind']) for a in res))
main(*sys.argv[1:3])
