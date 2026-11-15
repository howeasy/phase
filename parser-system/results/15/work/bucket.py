"""Bucket the 80 P3 single-gap cards. python3 -I bucket.py probe.json out.json
Judgement table: each card's first gap predicate was READ (probe.json = clause + condition node types in the parsed card),
then assigned. Buckets: a=real referent-condition gap (kind), b=condition already in parsed card, c=other entry (named), d=other.
Kinds of a: type, mv, name, ptctr, status, color."""
import json,sys,collections
T={}
def put(b,k,*names):
    for n in names: T[n]=(b,k)
put('a','type',"Tezzeret, Cruel Captain","Tamiyo, Seasoned Scholar","Goblin Savant","Frost Augur","Storm Elemental","Howlpack Piper","Success!","Really Epic Punch","Toph, Hardheaded Teacher","Nalfeshnee","Nivix, Aerie of the Firemind","Chief Montgomery Scott","Semester's End")
put('a','mv',"Rashmi, Eternities Crafter","Yennett, Cryptic Sovereign","Reject Imperfection","Carnivorous Canopy","Vindictive Triumph","Sound the Trumpets","Prismari Apprentice","Herald of Ilharg")
put('a','name',"Denied!","Cursed Scroll","Magus of the Scroll","Diviner's Lockbox","Mise","Petra Sphinx")
put('a','ptctr',"Sigil Captain","Marcus, Mutant Mayor","Jason Bright, Glowing Prophet","Jhoira's Timebug")
put('a','status',"Tetsuo, Imperial Champion","Krond the Dawn-Clad","Warchanter Skald","Awaken the Sleeper","Showstopping Surprise","Enshrouding Mist","Malfegor Avatar","Curator's Ward","Grave Scrabbler","Joint Assault","Mighty Servant of Leuk-o","Rideable Mantis","Snarlfang Vermin","Ouphe Vandals")
put('a','color',"Jenson Carthalion, Druid Exile")
put('b','present',"Summoner's Sending","Savage Swipe","Emperor Apatzec Intli IV","Transmute Artifact","Semblance Scanner","Fisher's Talent","The Flood of Mars")
put('c','X1a replacement ("would be put into graveyard")',"Vohar, Vodalian Desecrator","Jace, Telepath Unbound","Sins of the Past","Quintorius, Loremaster","Wrexial, the Risen Deep")
put('c','P5 event history',"Codespell Cleric","Botanical Brawler","Fyndhorn Druid","Firkraag, Cunning Instigator","Necropotence Avatar")
put('c','P1a game-state condition (phase, life total)',"Merciful Mandate","Great Train Heist","Sokenzan","Zimone's Homework")
put('d','other',"Chic","Ink-Treader Nephilim","Flesh Duplicate","The Zassacre Zirl","Fetching Garden","Decorated Knight","Antique Collector","Scion of Draco","Barrin's Unmaking","Well Done","Very Cryptic Command","Tainted Monkey","Corpse Appraiser")
p=json.load(open(sys.argv[1])); miss=[x['card'] for x in p if x['card'] not in T]; assert not miss,miss
assert len(T)==len(p)==80, (len(T),len(p))
out=[dict(card=x['card'],bucket=T[x['card']][0],kind=T[x['card']][1],handler=x['handler']) for x in p]
json.dump(out,open(sys.argv[2],'w'),indent=1)
c=collections.Counter((o['bucket'],o['kind']) for o in out)
for k,v in sorted(c.items()): print(k,v)
print(collections.Counter(o['bucket'] for o in out))
