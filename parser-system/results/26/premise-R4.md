# Premise record: R4 projected-player unit

Base `2e83200477` (out/BASE_SHA.txt). MTGJSON `meta.version` 5.3.0+20261114 (date 2026-11-14), file `/storage/projects/parser-m0/wt/baseline/data/mtgjson/AtomicCards.json`.
Written by worker 26 on minto-1. The charter points here and states none of it (template rule R8).

## Unit card list (28, from `results/11/work/final.json`, consumers K6 (17) + K7 (11))

Selector: the R4 entry of `tools/pools.py` (`h=PLAYER` regex row), single-gap cards, then `results/11/work/{bucket,effect_check,final}.py`; the unit is a manual cut of the final.json rows whose consumer is `K6_that_player_actor_or_recipient` or `K7_shuffle_or_pay_by_projected_player`. Heuristic: not a parser run. Machine-readable copy: `results/26/unit-cards.json`. Marked D = deferred out of the cut (see R4-entry.md).

| # | card | consumer | cut |
|---|---|---|---|
| 1 | Deglamer | K7 | in |
| 2 | Devastating Mastery | K6 | in |
| 3 | Gomazoa | K7 | in |
| 4 | Captivating Glance | K6 | D: gains-control |
| 5 | Unravel the Aether | K7 | in |
| 6 | Ensnared by the Mara | K6 | in |
| 7 | Darksteel Colossus | K7 | in |
| 8 | Ley Line | K6 | in |
| 9 | Curse of Bloodletting | K6 | D: damage-replacement recipient |
| 10 | Bonus Round | K6 | D: copy/cast |
| 11 | Spellshift | K6 | D: copy/cast |
| 12 | Inferno Hellion | K7 | in |
| 13 | Clash of Elements | K6 | in |
| 14 | Dragonsoul Prodigy | K7 | in |
| 15 | Living Library | K7 | in |
| 16 | Perish the Thought | K7 | in |
| 17 | Crashing Boars | K6 | in |
| 18 | Pardic Dragon | K6 | in |
| 19 | Archfiend of Depravity | K6 | in |
| 20 | Wildfire Devils | K6 | in |
| 21 | Stranglehold | K6 | in |
| 22 | Fraying Line | K7 | in |
| 23 | Lavabrink Floodgates | K6 | in |
| 24 | Silver Surfer, Galactus's Herald | K6 | D: attack-requirement |
| 25 | Umbilicus | K7 | in |
| 26 | Gideon's Triumph | K6 | in |
| 27 | Trouble in Pairs | K6 | in |
| 28 | Lembas | K7 | in |

Count: 28; in the cut 23; deferred 5.

## Oracle text and rulings, spread of 12 cards (verbatim from AtomicCards.json)

### Perish the Thought

Oracle text: Target opponent reveals their hand. You choose a card from it. That player shuffles that card into their library.

- (2010-06-15) If the targeted player’s hand is empty, you can’t choose a card for that player to shuffle into their library. No shuffle occurs.

### Gomazoa

Oracle text: Defender, flying / {T}: Put this creature and each creature it's blocking on top of their owners' libraries, then those players shuffle.

- (2009-10-01) Gomazoa’s ability can be activated any time its controller has priority. It doesn’t need to be blocking any creatures.
- (2009-10-01) If Gomazoa isn’t blocking a creature at the time its ability resolves, only Gomazoa is put on top of its owner’s library, and only that player shuffles their library.

### Umbilicus

Oracle text: At the beginning of each player's upkeep, that player may pay 2 life. If they don't, they return a permanent they control to its owner's hand.

- (2022-12-08) The player makes all choices as the triggered ability resolves. They permanent they choose to return to its owner’s hand, if any, isn’t targeted by the ability.

### Archfiend of Depravity

Oracle text: Flying / At the beginning of each opponent's end step, that player chooses up to two creatures they control, then sacrifices the rest.

- (2014-11-24) The opponent chooses which creatures to spare, if any, as the ability resolves. This choice doesn't target the creatures.
- (2014-11-24) The opponent may choose to spare one or no creatures. If the player doesn't choose any creatures, they will sacrifice all creatures they control.

### Wildfire Devils

Oracle text: When this creature enters and at the beginning of your upkeep, choose a player at random. That player exiles an instant or sorcery card from their graveyard. Copy that card. You may cast the copy without paying its mana cost.

- (2019-08-23) If a spell has {X} in its mana cost, you must choose 0 as the value of X when casting it without paying its mana cost.
- (2019-08-23) If the chosen player has no instant or sorcery cards in their graveyard, Wildfire Devils’s ability does nothing. You don’t pick a different player.
- (2019-08-23) If you cast a card “without paying its mana cost,” you can’t choose to cast it for any alternative costs. You can, however, pay additional costs. If the card has any mandatory additional costs, such as that of Momentous Fall, you must pay those to cast the card.
- (2019-08-23) The chosen player chooses which card to exile from their graveyard.
- (2019-08-23) The copy of the card is created in exile and cast from exile, not from a graveyard.
- (2019-08-23) You can cast the copy during the resolution of the triggered ability if it’s a sorcery, no matter whose turn it is or which phase it is.
- (2019-08-23) You can cast the copy only as the triggered ability resolves. If you don’t want to cast it at that time (or you can’t cast it, perhaps because there are no legal targets available), the copy ceases to exist. You can’t cast it later.
- (2019-08-23) You choose a player at random and they exile a card all while the triggered ability is resolving. No player may take any actions between the two or between exiling the card and you copying and casting it.

### Stranglehold

Oracle text: Your opponents can't search libraries. / If an opponent would begin an extra turn, that player skips that turn instead.

- (2011-09-22) An “extra turn” means a turn created by a spell or ability. It doesn’t refer to a turn taken in a sanctioned tournament after the time limit for the round has expired.
- (2011-09-22) Effects that instruct your opponents to reveal or look at cards from the top of their libraries will still work. Only effects that use the word “search” are affected.
- (2011-09-22) If an effect says “Search your library . . . then shuffle your library,” your opponents shuffle their libraries even though they can’t search.
- (2011-09-22) If an effect says “You may search your library . . . If you do, shuffle your library” or “You may search your library . . . then shuffle your library,” your opponents can’t choose to search, so they won’t shuffle.
- (2011-09-22) If an opponent’s extra turn is created while Stranglehold is on the battlefield, but Stranglehold leaves the battlefield before that turn would begin, that opponent takes the extra turn as normal.

### Gideon's Triumph

Oracle text: Target opponent sacrifices a creature of their choice that attacked or blocked this turn. If you control a Gideon planeswalker, that player sacrifices two of those creatures of their choice instead.

- (2019-05-03) A creature that attacked and was removed from combat (such as by Spires of Orazca) still attacked, so it can be sacrificed.
- (2019-05-03) A creature that was put onto the battlefield attacking didn’t attack, so it can’t be sacrificed.
- (2019-05-03) Controlling more than one planeswalker of the appropriate type won’t have any more of a benefit than just controlling one.
- (2019-05-03) Gideon’s Triumph can be cast after combat damage has been dealt. In this case, the target player chooses one or two creatures that attacked or blocked this turn and have survived combat damage.
- (2019-05-03) Gideon’s Triumph can be cast before combat damage has been dealt. In this case, it can be cast before or after blockers have been chosen.
- (2019-05-03) Gideon’s Triumph targets the player, not the creature or creatures to be sacrificed. A creature with hexproof may be sacrificed this way.
- (2019-05-03) Whether you control an appropriate planeswalker is checked only as the spell resolves.

### Crashing Boars

Oracle text: Whenever this creature attacks, defending player chooses an untapped creature they control. That creature blocks this creature this turn if able.

- (2004-10-04) If the chosen creature is not still untapped at the time blockers are declared, it does not have to block.
- (2004-10-04) The ability is not optional. If there are no untapped creatures to choose, then the ability does nothing.

### Lembas

Oracle text: When this artifact enters, scry 1, then draw a card. / {2}, {T}, Sacrifice this artifact: You gain 3 life. / When this artifact is put into a graveyard from the battlefield, its owner shuffles it into their library.

- (2024-11-08) Food is an artifact type. Even though it appears on some creatures, it's never a creature type.
- (2024-11-08) Whatever you do, don't eat the delicious cards.
- (2024-11-08) You can't sacrifice a Food to pay multiple costs. For example, you can't sacrifice a Food token to activate its own ability and also to activate Maraleaf Rider's ability.

### Inferno Hellion

Oracle text: Trample (This creature can deal excess combat damage to the player or planeswalker it's attacking.) / At the beginning of each end step, if this creature attacked or blocked this turn, its owner shuffles it into their library.

- (2018-07-13) Inferno Hellion’s owner shuffles it into their library only if it’s on the battlefield as its last ability resolves.

### Trouble in Pairs

Oracle text: If an opponent would begin an extra turn, that player skips that turn instead. / Whenever an opponent attacks you with two or more creatures, draws their second card each turn, or casts their second spell each turn, you draw a card.

- (2024-02-02) An "extra turn" is any turn created by a spell or ability. Notably, it doesn't include additional turns taken in tournaments after time expires for a round.
- (2024-02-02) Extra turns can still be created while Trouble in Pairs is on the battlefield. They're not skipped until they would begin, so if Trouble in Pairs leaves the battlefield before that happens, the extra turns will be unaffected.
- (2024-02-02) If an opponent attacks you with two or more creatures more than once in a turn (probably because they've generated extra combat phases), Trouble in Pairs's last ability will trigger each time that happens.
- (2024-02-02) Trouble in Pairs counts spells that were cast even if they didn't resolve. This means it still counts spells that were countered.
- (2024-02-02) Trouble in Pairs doesn't have to be on the battlefield to see the first card an opponent draws in a turn or the first spell they cast in a turn. As long as it's already on the battlefield when they draw their second card or cast their second spell in a turn, its last ability will trigger.
- (2024-02-02) Trouble in Pairs's last ability can trigger multiple times per opponent per turn. For example, if an opponent draws a second card, casts a second spell, and attacks you with two or more creatures in a single turn, Trouble in Pairs's last ability will trigger once when each of those events occurs, for a total of three times.

### Devastating Mastery

Oracle text: You may pay {2}{W}{W} rather than pay this spell's mana cost. / If the {2}{W}{W} cost was paid, an opponent chooses up to two nonland permanents they control and returns them to their owner's hand. / Destroy all nonland permanents.

- (2021-04-16) If an effect increases or decreases the cost of spells you cast, that cost increase or decrease is applied to the alternative cost you chose to pay. In that case, the cost was still paid for the purposes of the effect, even if you paid more or less for it when it was cast.
- (2021-04-16) If you choose to pay one alternative cost, you can’t pay any other alternative costs. For example, if an effect lets you cast a “Mastery” spell “without paying its mana cost,” you can’t also choose to pay its given alternative cost.
- (2021-04-16) If you copy a “Mastery” spell and the alternative cost was paid, the copy will resolve as though the cost was paid.
- (2021-04-16) In a multiplayer game, you choose which opponent takes the prescribed action as the spell resolves.
- (2021-04-16) The mana value of a spell on the stack is determined by its mana cost, not any alternative costs you used to pay for it.

## Cards in the unit with no rulings in the file

Deglamer, Living Library, Fraying Line, Ley Line, Clash of Elements (checked: `rulings` empty). Not read for the spread of 12 beyond this note.

Rulings digests: `corpus/referents/rulings.md` (cited, not copied). Not verified: the other 16 unit cards' rulings were not read here.
