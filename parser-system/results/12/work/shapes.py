"""Per-verb argument-shape bucketing of the 112 C5 single-gap cards (hand-written rules, first match wins).
python3 -I shapes.py <bucket.json> <out.json>. Class: a = real verb-frame shape, c:<entry> = another roadmap entry, d = other.
Rules written after reading each clause; this is a heuristic on the clause text, no parser run."""
import json,re,sys,collections
b=json.load(open(sys.argv[1]))
R={ # verb -> [(class, shape, regex on lower clause)]
'spend':[
 ('a','spend-rider: Mana ability, "only to cast <spell predicate>" (watermark/devoid/colorless/commander/not-owned/spells)',r"^spend this mana only to cast "),
 ('a','spend-rider: mana for foretell/morph/disturb/Class level/Un-cost (non-cast special action)',r"^spend this mana only to (foretell|pay|gain)"),
 ('a','spend-rider: "only black/red/white mana on X" (X-cost color restriction, not on Mana)',r"^spend only \w+ mana on x"),
],
'draw':[
 ('a','draw: source "a card from <player\'s> library"',r"draw a card from"),
 ('c:P3/Q-track','draw: quantity "that many / as many / equal to / additional" referent-quantity',r"draw (that many|as many|cards equal|x cards|two additional)"),
 ('d','draw: compound sentence, second verb unparsed (clash/abandon/discard/blight/amass/chaos/etc.)',r"draw (a|two) cards?,? (then|and)|draw (a card|two cards)"),
],
'reveal':[
 ('c:C7','reveal ... until (loop)',r"until"),
 ('a','reveal: from outside the game (Wish)',r"outside the game"),
 ('a','reveal: "that many cards from the top of their library"',r"that many cards from the top"),
 ('a','reveal: whole library / commanders / all of ...',r"reveal (their|the cards in your) library|all of their commanders"),
 ('a','reveal: referent "the chosen card" / X cards from hand',r"reveal the chosen card|reveal x cards from their hand"),
 ('d','reveal: draft-matters',r"as you draft"),
],
'put':[
 ('a','put: "just beneath the top X cards" of library',r"beneath the top x"),
 ('a','put: "back in any order" (rest of a look/reveal)',r"back in any order"),
 ('a','put onto the battlefield under your control all creature cards in all graveyards (put there this turn)',r"all creature cards in all graveyards"),
 ('a','put: counter-on shapes ("another counter of that kind", base power counter, named counter, +1/+1 counters onto, same number of each kind)',r"counter"),
 ('a','put: destination variants (another target player\'s hand, your choice of top or bottom, attached to it, from outside the game)',r"another target player|your choice of|attached to it|outside the game"),
 ('d','put: Un-card physical action',r"your head on the table"),
],
'create':[
 ('c:copy-of','create a copy of <the chosen-name card / this card / card among them / Emrakul>',r"create (a copy|copies)"),
 ('d','create: "N of those tokens" / "one of those tokens" referent to prior token description',r"of those tokens"),
 ('d','create: token described by choice/list ("your choice of", "their choice of", "that\'s a 2/2 Wolf, ...")',r"your choice of|their choice of|that's a [0-9]"),
 ('d','create: token with attachment / copy-token / named override / quoted CDA in a sentence',r"attached to|token that's a|named bling|~'s power and toughness|its power and toughness"),
 ('d','create: named token whose name is not in the registry (known-tokens.toml display_name)',r"."),
],
}
out=[]
for x in b:
    v=x['verb'].rstrip('*'); cl=x['clause'].lower(); cls=sh=None
    for c,s,r in R.get(v,[]):
        if re.search(r,cl): cls,sh=c,s;break
    out.append(dict(card=x['card'],verb=v,verb_not_at_head=x['verb'].endswith('*'),cls=cls or 'd',shape=sh or 'unmatched',clause=x['clause']))
json.dump(out,open(sys.argv[2],'w'),indent=1,ensure_ascii=False)
c=collections.Counter((o['verb'],o['cls'],o['shape']) for o in out)
for k,n in sorted(c.items()): print(n,k)
