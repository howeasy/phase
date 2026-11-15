import json,re,sys
atomic=json.load(open(sys.argv[1]))['data']
cut=["Lashknife Barrier","Inquisitor's Flail","Goldnight Castigator","Curse of Bloodletting","Disciples of the Inferno","Rankle and Torbran","Sulfuric Vapors","Obosh, the Preypiercer","Quest for Pure Flame","Anthem of Rakdos","Lyzolda, the Blood Witch Avatar","Soul-Scar Mage","Undead Alchemist","Szadek, Lord of Secrets","Overblaze","Lightning, Army of One","Jeska, Thrice Reborn"]
deferred=["Equal Treatment","Ghosts of the Innocent","Underdark Beholder","Elderscale Wurm","Goblin Bowling Team","Triple Threat","Eye for an Eye"]
pat=re.compile(r'replace|instead|double|triple|that damage|that much|prevent|combat damage|deal',re.I)
out=[]
out.append("# Premise record: damage-event replacements (ticket 28)\n")
out.append("Measured at base commit 2e832004770cd2cff377cbdfde86d2c0d3caafb3 (out/BASE_SHA.txt). Oracle text and rulings from MTGJSON 5.3.0+20261102 (`/storage/projects/phase/data/mtgjson/AtomicCards.json`, copied to the probe worktree); the baseline worktree on minto-4 has no AtomicCards.json, and the coverage baseline used MTGJSON 5.3.0+20261114. Rulings may differ slightly from the 2026-11-14 file; not verified.\n")
out.append("## Card list at the base (selector: tools/amount_modifier_pool.py, damage-event kind, narrowed by the parser probe in probe.md)\n")
out.append(f"Cut candidates ({len(cut)}): "+"; ".join(cut)+"\n")
out.append(f"Real damage-event gaps held out of the cut by the shape limit or by needing a new engine form ({len(deferred)}): "+"; ".join(deferred)+"\n")
out.append("Oracle text of each cut candidate (AtomicCards `text`; Disciples of the Inferno is an Alchemy card absent from AtomicCards, text from the coverage data):\n")
for n in cut:
    c=atomic.get(n)
    t=c[0]['text'].replace('\n',' / ') if c else "(not in AtomicCards)"
    out.append(f"- **{n}**: {t}")
out.append("\n## Rulings (12, verbatim from AtomicCards `rulings`, first match per card in the order above)\n")
k=0
for n in cut+deferred:
    c=atomic.get(n)
    if not c: continue
    for r in c[0].get('rulings') or []:
        if pat.search(r['text']):
            k+=1
            out.append(f"{k}. **{n}** ({r['date']}): {r['text']}")
            break
    if k==12: break
open(sys.argv[2],'w').write("\n".join(out)+"\n")
print(k)
