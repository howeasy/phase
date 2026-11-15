# R4 projected-player unit: distinct parse shapes (base 2e83200477; by reading + `out/card-data.json` parse export, no parser run)

In the cut (10 shapes; the evidence bar is at most ten, so there is zero slack):
1. "its owner shuffles it into their library" (owner of the moved object is the shuffle actor): Deglamer, Unravel the Aether, Living Library, Lembas, Inferno Hellion.
2. "shuffle it into its owner's library" imperative, owner's library: Dragonsoul Prodigy, Darksteel Colossus. (Export shows `Shuffle` target `Owner` already; the census gap may be elsewhere. Probe first.)
3. "that player shuffles that card into their library" (revealed-hand player): Perish the Thought.
4. "... on top of their owners' libraries, then those players shuffle" (plural owners): Gomazoa.
5. "that player may pay {2}" / "pay 2 life" (phase-scoped player pays): Fraying Line, Umbilicus.
6. "that player may put a counter on ..." (scoped or triggering player places a counter): Ley Line, Lavabrink Floodgates, Pardic Dragon.
7. "that player exiles ... from their graveyard/library" (projected exile actor): Ensnared by the Mara, Wildfire Devils.
8. "that player / defending player / an opponent chooses ... they control, then sacrifices / returns": Archfiend of Depravity, Crashing Boars, Gideon's Triumph, Devastating Mastery. Four wordings in one shape by my grouping; the planner may split it, which would break the bar.
9. "that player skips that turn" (replacement event player): Stranglehold, Trouble in Pairs.
10. "its owner may put it on top of their library": Clash of Elements.

Cards in the cut: 5+2+1+1+2+3+2+4+2+1 = 23. Deferred out of the cut (would be shapes 11 to 14): gain-control recipient (Captivating Glance), copy/cast by projected player (Bonus Round, Spellshift), damage to/doubled for projected player (Curse of Bloodletting), attack-requirement player (Silver Surfer).
Not verified: shape membership is from clause wording; several cards may fail for a second reason (ticket 11), so the supported yield is at most 23 and the 15 floor holds only if 15 of the 23 have no other gap.
