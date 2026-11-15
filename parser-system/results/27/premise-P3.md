# Premise record P3 (base 2e83200477)

Source of text and rulings: `out/card-data.json` (baseline card data, base 2e83200477). The ticket named `wt/baseline/data/mtgjson/AtomicCards.json`; it does not exist on minto-3 (only `test_fixture.json` there), so that file was not used.

Card list selected: the 80-card P3 pool (`results/04/pools.json`, entry P3; `results/15/work/bucket.json`) filtered by hand to bucket-a cards whose referent is a declared target or the triggering spell/permanent and whose predicate kind is in the unit. Selector is by reading, not a tool: not re-runnable as a query.

## Unit card list (15 cards)

- Reject Imperfection (mv-possessive)
- Carnivorous Canopy (mv-possessive)
- Vindictive Triumph (mv-possessive)
- Sound the Trumpets (mv-possessive)
- Prismari Apprentice (mv-has)
- Herald of Ilharg (mv-has)
- Toph, Hardheaded Teacher (type-subtype-spell)
- Nalfeshnee (type-permanent-spell)
- Tamiyo, Seasoned Scholar (colour-card)
- Success! (subtype-or-keyword)
- Really Epic Punch (subtype-or-keyword)
- Awaken the Sleeper (status-equipped)
- Showstopping Surprise (status-face-down)
- Enshrouding Mist (status-renowned)
- Curator's Ward (status-historic)

Shape key: see `P3-entry.md`/`cut-log.md` section 4.

## Oracle text and rulings (12 cards, verbatim)

### Reject Imperfection
Oracle: Counter target spell. If that spell's mana value was 3 or less, proliferate. (Choose any number of permanents and/or players, then give each another counter of each kind already there.)

- 2023-02-04: An ability that triggers "Whenever you proliferate" triggers even if you chose no permanents or players while doing so.
- 2023-02-04: If a permanent ever has both +1/+1 counters and -1/-1 counters on it at the same time, they're removed in pairs as a state-based action so that the permanent has only one of those kinds of counters on it.
- 2023-02-04: If a player or permanent has more than one kind of counter on it, and you choose for it to get additional counters, it must get one of each kind of counter it already has. You can't have it get just one kind of counter it already has and not the others.
- 2023-02-04: Players can respond to a spell or ability whose effect includes proliferating. Once that spell or ability starts to resolve, however, and its controller chooses which permanents and players will get new counters, it's too late for anyone to respond.
- 2023-02-04: To proliferate, you can choose any permanent that has a counter, including ones controlled by opponents. You can choose any player who has a counter, including opponents. You can't choose cards in any zone other than the battlefield, even if they have counters on them.
- 2023-02-04: You don't have to choose every permanent or player that has a counter, only the ones you want to add another counter to. Since "any number" includes zero, you don't have to choose any permanents at all, and you don't have to choose any players at all.

### Carnivorous Canopy
Oracle: Destroy target artifact, enchantment, or creature with flying. If that permanent's mana value was 3 or less, proliferate. (Choose any number of permanents and/or players, then give each another counter of each kind already there.)

- 2023-02-04: An ability that triggers "Whenever you proliferate" triggers even if you chose no permanents or players while doing so.
- 2023-02-04: If a permanent ever has both +1/+1 counters and -1/-1 counters on it at the same time, they're removed in pairs as a state-based action so that the permanent has only one of those kinds of counters on it.
- 2023-02-04: If a player or permanent has more than one kind of counter on it, and you choose for it to get additional counters, it must get one of each kind of counter it already has. You can't have it get just one kind of counter it already has and not the others.
- 2023-02-04: Players can respond to a spell or ability whose effect includes proliferating. Once that spell or ability starts to resolve, however, and its controller chooses which permanents and players will get new counters, it's too late for anyone to respond.
- 2023-02-04: To proliferate, you can choose any permanent that has a counter, including ones controlled by opponents. You can choose any player who has a counter, including opponents. You can't choose cards in any zone other than the battlefield, even if they have counters on them.
- 2023-02-04: You don't have to choose every permanent or player that has a counter, only the ones you want to add another counter to. Since "any number" includes zero, you don't have to choose any permanents at all, and you don't have to choose any players at all.

### Vindictive Triumph
Oracle: Exile target creature or planeswalker. If that permanent's mana value was 3 or less, return it to the battlefield tapped under your control. Exile it at the beginning of the next end step.

- 2026-08-21: If the permanent had {X} in its mana cost, X is 0 for the purpose of determining its mana value.

### Sound the Trumpets
Oracle: Counter target spell. If that spell's mana value was 2 or less, recruit. (Draw a card, then discard a card. If you discarded a nonland card, create a 1/1 white Human Soldier creature token.)

- 2026-06-29: Once a spell or ability that causes you to recruit begins to resolve, no player may take any other actions until it's done. Any responses made to the spell or ability must be made before you draw, discard, and potentially create a token.

### Prismari Apprentice
Oracle: Magecraft — Whenever you cast or copy an instant or sorcery spell, this creature can't be blocked this turn. If that spell has mana value 5 or greater, put a +1/+1 counter on this creature.

- 2021-04-16: Each magecraft ability has a different effect, although they all have the same trigger condition, whenever you cast or copy an instant or sorcery spell.
- 2021-04-16: For example, if you control Archmage Emeritus and cast an instant or sorcery spell, Archmage Emeritus’s magecraft ability will trigger and you will draw a card.
- 2021-04-16: If an effect creates a copy of an instant or sorcery spell, this will also cause the magecraft ability to trigger.
- 2021-04-16: If an effect creates multiple copies of an instant or sorcery spell, magecraft abilities trigger once for each copy created by the effect.
- 2021-04-16: Some effects instruct you to copy an instant or sorcery card in a zone other than the stack. These copies do not cause magecraft abilities to trigger. However, most effects that do this also allow you to cast the copy, and casting the copy will cause magecraft abilities to trigger.

### Herald of Ilharg
Oracle: Trample
Whenever you cast a creature spell, put two +1/+1 counters on this creature. If that spell has mana value 5 or greater, this creature deals damage equal to the number of counters on it to each opponent.

- 2024-02-02: Herald of Ilharg's last ability resolves before the spell that caused it to trigger. It resolves even if that spell is countered.
- 2024-02-02: If Herald of Ilharg leaves the battlefield before its last ability resolves, use the number of counters that were on Herald of Ilharg as it last existed on the battlefield to determine how much damage to deal.

### Toph, Hardheaded Teacher
Oracle: When Toph enters, you may discard a card. If you do, return target instant or sorcery card from your graveyard to your hand.
Whenever you cast a spell, earthbend 1. If that spell is a Lesson, put an additional +1/+1 counter on that land. (Target land you control becomes a 0/0 creature with haste that's still a land. Put a +1/+1 counter on it. When it dies or is exiled, return it to the battlefield tapped.)

- 2025-10-02: "Earthbend N" means "Target land you control becomes a 0/0 land creature with haste in addition to its other types. Put N +1/+1 counters on it. When it dies or is exiled, return it to the battlefield tapped under your control."
- 2025-10-02: Earthbend doesn't give the land you control a color. As most lands are colorless, in most cases the resulting land creature will also be colorless.
- 2025-10-02: If a land was animated by earthbend and would go to any zone other than the graveyard or exile, it will not be returned to the battlefield by the delayed triggered ability created by earthbend.
- 2025-10-02: If the targeted land becomes an illegal target before the spell or ability that includes earthbend resolves, earthbend does nothing. If the spell or ability didn't have other targets, it won't resolve.
- 2025-10-02: The land will retain any other types, subtypes, or supertypes it previously had. It will also retain any mana abilities it had as a result of those subtypes. For example, a Forest that's turned into a creature this way can still be tapped for {G}.
- 2025-10-02: You may target a land that is already a creature, perhaps because of a previous earthbend ability. The land will get the +1/+1 counters, gain haste, and have its base power and toughness set to 0/0.

### Nalfeshnee
Oracle: Flying
Whenever you cast a spell from exile, copy it. You may choose new targets for the copy. If it's a permanent spell, the copy gains haste and "At the beginning of the end step, sacrifice this permanent." (A copy of a permanent spell becomes a token.)

Rulings: none in the data.


### Tamiyo, Seasoned Scholar
Oracle: [+2]: Until your next turn, whenever a creature attacks you or a planeswalker you control, it gets -1/-0 until end of turn.
[−3]: Return target instant or sorcery card from your graveyard to your hand. If it's a green card, add one mana of any color.
[−7]: Draw cards equal to half the number of cards in your library, rounded up. You get an emblem with "You have no maximum hand size."

Rulings: none in the data.


### Success!
Oracle: Target creature gets +2/+2 until end of turn. If it's a host or has augment, it gains lifelink until end of turn.

Rulings: none in the data.


### Really Epic Punch
Oracle: Target creature you control gets +2/+2 if it's a host or has augment. Then it fights target creature you don't control.

- 2018-01-19: A combined host/augment creature will get +2/+2 because it has augment.
- 2018-01-19: The +2/+2 is permanent. It doesn’t wear off as the turn ends.
- 2018-01-19: You must be able to target a creature you control and a creature you don’t control to cast Really Epic Punch. Note that you can target any creature you control, even if it isn’t a host or doesn’t have augment. It won’t get +2/+2, but it will still fight.

### Awaken the Sleeper
Oracle: Gain control of target creature until end of turn. Untap that creature. It gains haste until end of turn. If it's equipped, you may destroy all Equipment attached to that creature.

Rulings: none in the data.


## Oracle text only (3 cards)

- Showstopping Surprise: Choose target creature you control. Turn it face up if it's face down. Then it deals damage equal to its power to each other creature.
- Enshrouding Mist: Target creature gets +1/+1 until end of turn. Prevent all damage that would be dealt to it this turn. If it's renowned, untap it.
- Curator's Ward: Enchant permanent
Enchanted permanent has hexproof.
When enchanted permanent leaves the battlefield, if it was historic, draw two cards. (Artifacts, legendaries, and Sagas are historic.)