# Premise record: DE1

- Base commit: `2e832004770cd2cff377cbdfde86d2c0d3caafb3`
- MTGJSON `meta.version`: `5.3.0+20261114` (date 2026-11-14); `AtomicCards.json` sha256 `bdf5b64d8d795f5bdd9aa0009d1e4bb71c5edc6db874fa0fb97cba67e3d084e8`
- Coverage file sha256 `bbee562d5e11314d7216c5bc3e5ddaeaea70b16edd326f8231a7ad65a9925f4f` (support flags and gap text only; no claim about the parser is made here)
- Selector: see the cut worker record (results/26, 27, 28) for how the list was selected; list file results/premise/lists/DE1.txt
- Cards: 17

## Cards and all rulings (verbatim)

### Anthem of Rakdos
Oracle text: Whenever a creature you control attacks, it gets +2/+0 until end of turn and this enchantment deals 1 damage to you. / Hellbent — As long as you have no cards in hand, if a source you control would deal damage to a permanent or player, it deals double that damage to that permanent or player instead.
- [2006-05-01] If a source you control would deal damage to multiple creatures and/or players simultaneously, all of that damage is doubled.
- [2006-05-01] If damage that would be dealt to a player or creature is affected by both Anthem of Rakdos and a damage prevention effect, that player or that creature’s controller chooses the order to apply the effects. In most cases that player will want to prevent damage, then double what’s left.
- [2006-05-01] The first ability triggers once for each creature you attack with. If you attack with three creatures, for example, they’ll each get +2/+0 and you’ll be dealt 3 damage.
- [2006-05-01] The hellbent ability doubles the damage dealt to you by Anthem of Rakdos itself.

### Curse of Bloodletting
Oracle text: Enchant player / If a source would deal damage to enchanted player, it deals double that damage to that player instead.
- [2011-01-22] Curse of Bloodletting works with any damage, not just combat damage. It also doesn’t matter who controls the source of the damage that’s being dealt.
- [2011-01-22] If more than one Curse of Bloodletting enchants the same player, damage dealt to that player will double for each one (two of them will end up multiplying the damage by four, three of them by eight, and four of them by sixteen).
- [2011-01-22] If multiple effects modify how damage will be dealt to the enchanted player, that player chooses the order to apply the effects. For example, Mending Hands says, “Prevent the next 4 damage that would be dealt to any target this turn.” Suppose a spell would deal 5 damage to enchanted player and that player has cast Mending Hands targeting themselves. The enchanted player can either (a) prevent 4 damage first and then let Curse of Bloodletting’s effect double the remaining 1 damage, taking 2 damage, or (b) double the damage to 10 and then prevent 4 damage, taking 6 damage.
- [2011-01-22] The source of the damage doesn’t change. A spell that deals damage will specify the source of the damage, often the spell itself. An ability that deals damage will also specify the source of the damage, although the ability itself will never be that source. Often the source of the ability is also the source of the damage.

### Disciples of the Inferno
Not in AtomicCards (digital-only or name mismatch). Text from the coverage data: Prowess (Whenever you cast a noncreature spell, this creature gets +1/+1 until end of turn.)
If a noncreature source you control would deal damage to a creature, battle, or opponent, it deals that much damage plus 2 instead.

### Goldnight Castigator
Oracle text: Flying, haste / If a source would deal damage to you, it deals double that damage to you instead. / If a source would deal damage to this creature, it deals double that damage to this creature instead.
- [2016-04-08] If multiple replacement effects could apply to damage being dealt to you or Goldnight Castigator, you choose the order to apply those effects.
- [2016-04-08] If you control two Goldnight Castigators and a source would deal damage to you, it deals four times that much damage instead. If you control a third Goldnight Castigator, the source deals eight times that much damage to you, and so on. Damage dealt to a Goldnight Castigator is only doubled, regardless of how many are on the battlefield.

### Inquisitor's Flail
Oracle text: If equipped creature would deal combat damage, it deals double that damage instead. / If another creature would deal combat damage to equipped creature, it deals double that damage to equipped creature instead. / Equip {2}
- [2011-09-22] If a creature is equipped with a second Inquisitor’s Flail, combat damage dealt by and dealt to that creature will be multiplied by four. A third Inquisitor’s Flail would multiply the combat damage by eight, and so on.
- [2011-09-22] If you divide the combat damage dealt by the equipped creature, perhaps because the creature has trample or is dealing combat damage to multiple creatures, you’ll divide the original amount and then double the results. For example, if a 5/5 creature with trample is blocked by a 2/2 creature, you can assign 2 damage to the blocker and 3 damage to the defending player. These amounts are then doubled to 4 and 6 damage, respectively. You can’t double the damage to 10 first and then assign 2 to the creature and 8 to the player.

### Jeska, Thrice Reborn
Oracle text: Jeska enters with a loyalty counter on her for each time you've cast a commander from the command zone this game. / [0]: Choose target creature. Until your next turn, if that creature would deal combat damage to one of your opponents, it deals triple that damage to that player instead. / [−X]: Jeska deals X damage to each of up to three targets. / Jeska, Thrice Reborn can be your commander. / Partner
- [2020-11-10] An effect that checks whether you control your commander is satisfied if you control one or both of your two commanders.
- [2020-11-10] Both commanders start in the command zone, and the remaining 98 cards (or 58 cards in a Commander Draft game) of your deck are shuffled to become your library.
- [2020-11-10] For a creature affected by Jeska's second ability, if that creature has trample, only the damage dealt to the defending player is tripled (as long as that player is one of your opponents). For example, say you activate that ability targeting a 5/5 creature with trample, attack one of your opponents with that creature, and that creature is blocked by a 3/3 creature. You could assign 3 damage to the blocking creature and 2 damage to the defending player. If you did, your attacker would deal 3 damage to the blocking creature and 6 damage (2 damage tripled) to the defending player. All of the damage remains combat damage.
- [2020-11-10] If a creature is targeted by Jeska's second ability twice, combat damage it would deal one of your opponents is multiplied by nine. Three abilities multiply the damage by twenty-seven, and so on.
- [2020-11-10] If something refers to your commander while you have two commanders, it refers to one of them of your choice. If you are instructed to perform an action on your commander (e.g. put it from the command zone into your hand due to Command Beacon), you choose one of your commanders at the time the effect happens.
- [2020-11-10] If you cast Jeska, Thrice Reborn and she is your commander, that casting counts for her first ability.
- [2020-11-10] If your Commander deck has two commanders, you can only include cards whose own color identities are also found in your commanders' combined color identities. If Falthis and Kediss are your commanders, your deck may contain cards with black and/or red in their color identity, but not cards with green, white, or blue.
- [2020-11-10] Once the game begins, your two commanders are tracked separately. If you cast one, you won't have to pay an additional {2} the first time you cast the other. A player loses the game after having been dealt 21 damage from any one of them, not from both of them combined.
- [2020-11-10] To have two commanders, both must have the partner ability as the game begins. Losing the ability during the game doesn't cause either to cease to be your commander.
- [2020-11-10] You can choose two commanders with partner that are the same color or colors. In Commander Draft, you can even choose two of the same commander with partner if you drafted them. If you do this, make sure you keep the number of times you've cast each from the command zone clear for "commander tax" purposes.

### Lashknife Barrier
Oracle text: When this enchantment enters, draw a card. / If a source would deal damage to a creature you control, it deals that much damage minus 1 to that creature instead.
Rulings: none.

### Lightning, Army of One
Oracle text: First strike, trample, lifelink / Stagger — Whenever Lightning deals combat damage to a player, until your next turn, if a source would deal damage to that player or a permanent that player controls, it deals double that damage instead.
- [2025-06-06] If another effect (or effects) modifies how much damage a source you control would deal—by preventing some of it, for example—the player being dealt damage or the controller of the permanent being dealt damage chooses the order in which any such effects (including Lightning's) apply. If all of the damage is prevented, Lightning's effect no longer applies.
- [2025-06-06] If damage dealt by a source you control is being divided or assigned among multiple permanents and/or players, that damage is divided or assigned before doubling. For example, if you attack with a 5/5 creature with trample and it's blocked by a 2/2 creature, you can assign 2 damage to the blocker and 3 damage to the defending player. Those amounts are then doubled to 4 and 6, respectively.
- [2025-06-06] The damage is dealt by the same source as the original source of damage. The doubled damage isn't dealt by Lightning unless it was the original source of damage.

### Lyzolda, the Blood Witch Avatar
Oracle text: Hellbent — As long as you have no cards in hand, if a source you control would deal damage to a permanent or player, it deals double that damage to that permanent or player instead. / Hellbent — At the beginning of your end step, if you have no cards in hand, each of your opponents discards a card.
Rulings: none.

### Obosh, the Preypiercer
Oracle text: Companion — Your starting deck contains only cards with odd mana values and land cards. (If this card is your chosen companion, you may put it into your hand from outside the game for {3} as a sorcery.) / If a source you control with an odd mana value would deal damage to a permanent or player, it deals double that damage to that permanent or player instead.
- [2020-04-17] Before shuffling your deck to become your library, you may reveal one card from outside the game to be your companion if your starting deck meets the requirements of the companion ability. You can't reveal more than one. It remains revealed outside the game as the game begins.
- [2020-04-17] For spells with {X} in their mana costs, use the value chosen for X to determine the spell's mana value. If a permanent or card in any other zone has {X} in its mana cost, X is considered to be 0.
- [2020-04-17] If a card in a player's library has {X} in its mana cost, X is considered to be 0.
- [2020-04-17] If a creature with trample you control would deal combat damage to a blocking creature while you control Obosh, you must assign its unmodified damage. For example, a 3/3 creature with trample blocked by a 2/2 creature can have 1 damage assigned to the defending player. It will then deal 4 damage to the blocking creature and 2 damage to the defending player.
- [2020-04-17] If an effect such as that of Ravenous Gigantotherium asks you to divide damage among targets, you must divide the unmodified damage before doubling it.
- [2020-04-17] If more than one player wishes to reveal a companion, the starting player does so first, and players proceed in turn order. Once a player has chosen not to reveal a companion, that player can't change their mind.
- [2020-04-17] If multiple replacement or prevention effects try to modify damage that would be dealt to a permanent or player, the player or the controller of the permanent chooses the order in which they apply.
- [2020-04-17] If you reveal a companion outside the game, for as long as it remains there, you may pay {3} any time you could cast a sorcery (that is, you have priority during your main phase and the stack is empty). Once you do, you put it into your hand and behaves like any other card you've brought into the game. For example, if it's discard, countered, or destroyed, it's put into your graveyard, remaining in the game. This is a change from previous rules.
- [2020-04-17] Paying {3} to put your companion into your hand is a special action. It doesn't use the stack and players can't respond to it. Once you take this action, you may cast that card if it's legal to do so before any other player can take actions.
- [2020-04-17] The companion ability has no effect if the card is in your starting deck and creates no restriction on putting a card with a companion ability into your starting deck. For example, Zirda may be in your starting deck even if your other permanent cards don't all have activated abilities.
- [2020-04-17] The companion's other abilities apply only if the creature is on the battlefield. They have no effect while the companion is outside the game.
- [2020-04-17] The requirements of the companion ability apply only to your starting deck. They do not apply to your sideboard.
- [2020-04-17] You may have one companion in the Commander variant. Your deck, including your commander, must meet its companion requirement. Your companion is not one of your one hundred cards.
- [2020-04-17] Your companion begins the game outside the game. In tournament play, this means your sideboard. In casual play, it's simply a card you own that's not in your starting deck.
- [2020-06-01] If you reveal a companion outside the game, for as long as it remains there, you may pay {3} any time you could cast a sorcery (that is, you have priority during your main phase and the stack is empty). Once you do, you put it into your hand and behaves like any other card you've brought into the game. For example, if it's discarded, countered, or destroyed, it's put into your graveyard, remaining in the game. This is a change from previous rules.
- [2020-06-01] Once you put your companion into your hand, it behaves like any other card you’ve brought into the game. For example, if it’s countered or destroyed, it’s put into your graveyard, remaining in the game.
- [2020-06-01] Paying {3} to put your companion into your hand is a special action. It doesn't use the stack and players can't respond to it. Once you take this action, you may cast that card if it's legal to do so before any other player can take actions.
- [2020-06-01] Wizards of the Coast has issued functional errata for the Companion mechanic. Instead of casting companions from outside the game: Once per game, any time you could cast a sorcery (during your main phase when the stack is empty), you can pay {3} to put your companion from your sideboard into your hand. This is a special action, not an activated ability. It happens immediately and can’t be responded to. It can’t be countered or stopped by cards like Phyrexian Revoker. For more information please see https://magic.wizards.com/en/articles/archive/news/june-1-2020-banned-and-restricted-announcement
- [2023-04-14] The damage is dealt by the same source as the original source of damage. The doubled damage isn't dealt by Obosh unless it was the original source of damage.

### Overblaze
Oracle text: Each time target permanent would deal damage to a permanent or player this turn, it deals double that damage to that permanent or player instead. / Splice onto Arcane {2}{R}{R} (As you cast an Arcane spell, you may reveal this card from your hand and pay its splice cost. If you do, add this card's effects to that spell.)
- [2013-06-07] A card with a splice ability can’t be spliced onto itself because the spell is on the stack (and not in your hand) when you reveal the cards you want to splice onto it.
- [2013-06-07] If all of the spell’s targets are illegal when the spell tries to resolve, it won’t resolve and none of its effects will happen.
- [2013-06-07] You choose all targets for the spell after revealing cards you want to splice, including any targets required by the text of any of those cards. You may choose a different target for each instance of the word “target” on the resulting spell.
- [2013-06-07] You reveal all cards you intend to splice at the same time. Each individual card can be spliced only once onto any one spell.

### Quest for Pure Flame
Oracle text: Whenever a source you control deals damage to an opponent, you may put a quest counter on this enchantment. / Remove four quest counters from this enchantment and sacrifice it: If any source you control would deal damage to a permanent or player this turn, it deals double that damage to that permanent or player instead.
- [2009-10-01] Both of Quest for Pure Flame’s abilities interact with any kind of damage, not just combat damage.
- [2009-10-01] If a spell causes damage to be dealt, that spell will always identify the source of the damage. In most cases, the source is the spell itself. For example, Lightning Bolt says “Lightning Bolt deals 3 damage to any target.”
- [2009-10-01] If a spell or ability divides damage among multiple recipients (such as Arrow Volley Trap does), the damage is divided before Quest for Pure Fire’s effect doubles it. The same is true for combat damage.
- [2009-10-01] If an ability causes damage to be dealt, that ability will always identify the source of the damage. The ability itself is never the source. However, the source of the ability is often the source of the damage. For example, Prodigal Pyromancer’s ability says “Prodigal Pyromancer deals 1 damage to any target.”
- [2009-10-01] If multiple effects modify how damage will be dealt, the player who would be dealt damage or the controller of the creature that would be dealt damage chooses the order to apply the effects. For example, Mending Hands says, “Prevent the next 4 damage that would be dealt to any target.” Suppose a spell controlled by a player who has activated Quest for Pure Fire’s second ability would deal 5 damage to a player who has cast Mending Hands targeting themselves. The player who would be dealt damage can either (a) prevent 4 damage first and then let Quest for Pure Fire’s effect double the remaining 1 damage, taking 2 damage, or (b) double the damage to 10 and then prevent 4 damage, taking 6 damage.
- [2009-10-01] If the source of the damage is a permanent, Quest for Pure Flame checks whether you control that permanent at the time that damage is dealt. If the permanent has left the battlefield by then, its last known information is used. If the source of the damage is a spell, whether you control it is obvious. If the source of the damage is a card in some other zone (such as a cycled Jund Sojourners), Quest for Pure Flame checks whether you’re the card’s owner, rather than whether you’re its controller.
- [2009-10-01] If you activate the second ability of more than one Quest for Pure Flame in the same turn, the effects are cumulative. Two such effects will cause damage from sources you control to be multiplied by four; three such effects will cause damage from sources you control to be multiplied by eight.
- [2009-10-01] The first ability will trigger multiple times if multiple sources you control deal damage to a single opponent at once, or if a single source you control deals damage to multiple opponents at once.
- [2009-10-01] The second ability affects all sources you control that would deal damage to a permanent or player at any point in the rest of the turn.
- [2009-10-01] The source of combat damage is the creature that dealt it.
- [2009-10-01] When the first ability resolves, you may put just one quest counter on Quest for Pure Flame. It doesn’t matter how much damage the source dealt.

### Rankle and Torbran
Oracle text: Flying, first strike, haste / Whenever Rankle and Torbran deals combat damage to a player or battle, choose any number — / • Each player creates a Treasure token. / • Each player sacrifices a creature of their choice. / • If a source would deal damage to a player or battle this turn, it deals that much damage plus 2 instead.
- [2023-04-14] If another effect modifies how much damage a source would deal, including preventing some of it, the player being dealt damage or the controller of the permanent being dealt damage chooses an order in which to apply those effects. If all of the damage is prevented, Rankle and Torbran’s effect no longer applies.
- [2023-04-14] The additional 2 damage is dealt by the same source as the original source of damage. The damage isn’t dealt by Rankle and Torbran unless Rankle and Torbran is the original source of damage.
- [2023-04-14] To resolve the second mode, starting with you (or, in unusual cases, the player whose turn it is if not you) and proceeding in turn order, each player chooses a creature they control to sacrifice. Then those creatures are sacrificed at the same time.
- [2023-04-14] You may choose none of the modes, some of them, or all of them. Any modes chosen will happen in order.

### Soul-Scar Mage
Oracle text: Prowess / If a source you control would deal noncombat damage to a creature an opponent controls, put that many -1/-1 counters on that creature instead.
- [2017-04-18] If a spell or ability an opponent controls causes a source you control to deal noncombat damage to a creature an opponent controls, that damage will be replaced with -1/-1 counters.
- [2017-04-18] If an effect causes a creature you control to fight a creature an opponent controls, the damage is dealt simultaneously. For instance, if your 2/2 creature fights an opponent’s 4/4 creature, your creature will be dealt 4 damage and your opponent’s creature will have two -1/-1 counters put on it.
- [2017-04-18] If multiple prevention and/or replacement effects are trying to apply to the same damage, the controller of the creature that would be dealt damage chooses the order in which to apply them. As examples, an opponent could choose to apply the effect of Djeru’s Resolve and prevent the damage rather than put -1/-1 counters on it; or an opponent could choose to convert the damage to -1/-1 counters before Insult could double it, and then Insult’s effect won’t apply anymore.
- [2017-04-18] Soul-Scar Mage’s effect isn’t a prevention effect. Damage that can’t be prevented will be replaced with -1/-1 counters.

### Sulfuric Vapors
Oracle text: If a red spell would deal damage to a permanent or player, it deals that much damage plus 1 to that permanent or player instead.
- [2004-10-04] If the red spell damages more than one target, add 1 to each target.
- [2004-10-04] The ability is a replacement effect which is applied when damage would become dealt.

### Szadek, Lord of Secrets
Oracle text: Flying / If Szadek would deal combat damage to a player, instead put that many +1/+1 counters on Szadek and that player mills that many cards.
- [2005-10-01] If another effect would prevent Szadek's combat damage from being dealt to the defending player or replace it with something else, that player chooses which effect applies first. For example, the player can choose to first have Mending Hands prevent 4 of the damage and then apply Szadek's ability so that it gets only one counter.

### Undead Alchemist
Oracle text: If a Zombie you control would deal combat damage to a player, instead that player mills that many cards. / Whenever a creature card is put into an opponent's graveyard from their library, exile that card and create a 2/2 black Zombie creature token.
- [2011-09-22] If you control multiple Undead Alchemists, the multiple replacement abilities will have no added effect. Combat damage dealt to a player by a Zombie you control will be replaced only once with cards being put into that player's graveyard.
- [2011-09-22] Whenever a creature card is put into an opponent's graveyard from their library, the triggered ability of each Undead Alchemist you control will trigger. The first such ability to resolve will exile that creature card and create a Zombie token. Subsequent abilities won't exile the creature card, but each will create another Zombie token.
