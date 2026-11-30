import type { Keyword } from "../../adapter/types";
import { KEYWORD_ICON_CLASS, getKeywordDetail } from "../../viewmodel/keywordProps";

export interface KeywordIconSpec {
  /** Existing repository glyph, or an original 24-unit SVG drawing. */
  font?: string;
  path?: string;
  mark?: string;
  concept: string;
}

function font(name: string, mark?: string): KeywordIconSpec {
  return { font: KEYWORD_ICON_CLASS[name], mark, concept: `${name}${mark ? ` + ${mark}` : ""}` };
}
function drawn(concept: string, path: string, mark?: string): KeywordIconSpec {
  return { concept, path, mark };
}

// Original line drawings. No game artwork. Large silhouettes, round 2-unit
// strokes, no texture: these must survive the board's 11px marker floor.
export const QUALIFIER_PATHS: Record<string, string> = {
  White: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2",
  Blue: "M12 2C9 7 5 10 5 15a7 7 0 0 0 14 0c0-5-4-8-7-13Z",
  Black: "M5 14V9a7 7 0 0 1 14 0v5l-3 2v5H8v-5ZM8 10h1m6 0h1M10 18v3m4-3v3",
  Red: "M12 2c2 7 8 8 7 14-1 7-13 7-14 0-1-4 2-7 4-9v6c4-2 3-7 3-11Z",
  Green: "M12 2 4 12h4l-5 6h7v4h4v-4h7l-5-6h4Z",
  Plains: "M3 18h18M5 13l4-3 4 3 6-3M14 4v3m-5-1 2 2m8-2-2 2",
  Island: "M3 18q4-4 9 0 5-4 9 0M7 12l5-8 5 8Z",
  Swamp: "M12 3v15M5 6l7 5 7-5M3 20q4-3 9 0 5-3 9 0",
  Mountain: "M2 20 10 4l4 7 3-4 5 13ZM7 10l3 2 3-2",
  Forest: "M12 2 4 12h4l-5 6h7v4h4v-4h7l-5-6h4Z",
  Snow: "M12 2v20M3 7l18 10M3 17 21 7M8 4l4 4 4-4M8 20l4-4 4 4",
  Artifact: "M12 2 21 8v9l-9 5-9-5V8ZM3 8l9 5 9-5M12 13v9",
  Creature: "M4 13 7 5l5 3 5-3 3 8-3 7H7ZM8 12h1m6 0h1M10 17h4",
  Enchantment: "M12 2 15 9l7 3-7 3-3 7-3-7-7-3 7-3Z",
  Land: "M2 19 9 6l5 8 4-4 4 9ZM3 22h18",
  Instant: "m14 2-9 12h6l-1 8 9-13h-6Z",
  Sorcery: "M6 3h12v18H6ZM9 7h6M9 11h6M9 15h3",
  Planeswalker: "M3 7l4 3 5-7 5 7 4-3-3 14H6Z",
  Battle: "m4 3 16 18M20 3 4 21M2 15l7 7M15 2l7 7",
  Everything: "M12 2v20M2 12h20M5 5l14 14M5 19 19 5",
  Multicolored: "M12 2 22 12 12 22 2 12ZM12 2v20M2 12h20",
  Colorless: "M12 2 22 12 12 22 2 12Z",
  ChosenColor: "M4 12a8 8 0 1 1 8 8M3 21 12 12M3 16v5h5",
  ChosenCardType: "M6 3h12v18H6ZM9 12l2 2 4-5",
  ChosenCardName: "M4 4h16v16H4ZM8 16l4-8 4 8M10 13h4",
  ChosenPlayer: "M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8M4 21v-3a8 6 0 0 1 16 0v3M9 18l2 2 4-5",
  FromPlayer: "M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8M4 21v-3a8 6 0 0 1 16 0v3",
  Filter: "M3 4h18l-7 9v7l-4 2v-9Z",
  EachColor: "M12 2v20M2 12h20M5 5l14 14M5 19 19 5M7 12a5 5 0 1 0 10 0 5 5 0 0 0-10 0",
};

/** Exact wire variant inventory, including off-battlefield and digital keywords.
 * The test compares these keys to the engine's actual Rust enum, not a second
 * manually maintained fixture. Keep related variants on the same base glyph.
 */
export const KEYWORD_ICONS = {
  Flying: font("Flying"),
  FirstStrike: font("First Strike"),
  DoubleStrike: font("Double Strike"),
  Trample: font("Trample"),
  TrampleOverPlaneswalkers: font("Trample", "♛"),
  Deathtouch: font("Deathtouch"),
  Lifelink: font("Lifelink"),
  Vigilance: font("Vigilance"),
  Haste: font("Haste"),
  Reach: font("Reach"),
  Defender: font("Defender"),
  Menace: font("Menace"),
  Indestructible: font("Indestructible"),
  Hexproof: font("Hexproof"),
  HexproofFrom: font("Hexproof", "·"),
  Shroud: font("Shroud"),
  Flash: font("Flash"),
  Fear: font("Fear"),
  Intimidate: font("Intimidate"),
  Skulk: font("Skulk"),
  Shadow: drawn("half-lit silhouette", "M12 2a10 10 0 1 0 0 20ZM12 6a6 6 0 0 1 0 12"),
  Horsemanship: drawn("horse head", "m5 21 2-9-3-2 6-7 2 3 5-2 3 6-3 3v8M10 9h1M8 16h9"),
  Wither: drawn("wilted flower", "M12 22V10Q4 2 3 8q1 5 9 2M12 14q5-8 9-5-1 6-9 5M8 20l4-3"),
  Infect: font("Infect"),
  Afflict: font("Afflict"),
  StartingIntensity: drawn("intensity gauge", "M3 18a10 10 0 1 1 18 0M12 15l5-8M6 18h12"),
  Prowess: font("Prowess"),
  Undying: font("Undying"),
  Persist: drawn("return arrow with minus", "M5 8a8 8 0 1 1-1 9M2 3v6h6M9 13h6"),
  Cascade: drawn("descending cards", "M3 3h8v7H3ZM8 10h8v7H8ZM13 17h8v5h-8"),
  Exalted: font("Exalted"),
  Flanking: drawn("side attack arrows", "M3 3v12h6M21 3v12h-6M6 12l3 3-3 3M18 12l-3 3 3 3M12 6v15"),
  Evolve: font("Evolve"),
  Extort: drawn("hand taking coin", "M3 16h5l4-5 3 2-4 5h7l3 2-7 2H6ZM14 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8"),
  Exploit: font("Exploit"),
  Explore: drawn("compass", "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20M16 7l-3 7-6 3 3-7Z"),
  Ascend: font("Ascend"),
  Storied: drawn("open storybook", "M12 6Q7 2 2 4v16q5-2 10 2 5-4 10-2V4q-5-2-10 2ZM12 6v16M5 8l4 1m6 0 4-1"),
  StartYourEngines: drawn("starting flag", "M5 22V3h15l-4 5 4 5H5M9 3v10m5-10v10M5 8h15"),
  Dredge: drawn("shovel", "M9 2h6v5H9ZM12 7v9M6 16h12l-2 5h-4l-4-2Z"),
  Modular: drawn("linked square modules", "M2 3h8v8H2ZM14 13h8v8h-8M10 7h8v6M6 11v6h8"),
  Renown: drawn("medal", "m5 2 3 7m11-7-3 7M12 8a7 7 0 1 0 0 14 7 7 0 0 0 0-14M9 15l2 2 4-5"),
  Fabricate: font("Fabricate"),
  Annihilator: font("Annihilator"),
  Bushido: drawn("samurai helmet", "M5 3v5l4 2 3-7 3 7 4-2V3M5 10l-3 8h20l-3-8M8 18v4m8-4v4"),
  Frenzy: drawn("claw slashes", "M7 2 3 18l5-4M14 2 9 21l6-5M21 4l-4 18 5-6"),
  Tribute: drawn("offering bowl", "M3 13h18l-4 7H7ZM12 2v8M8 6l4 4 4-4"),
  Soulbond: drawn("linked hearts", "M12 9C6 1 0 8 5 13l7 7 7-7c5-5-1-12-7-4ZM8 12h8"),
  Unearth: font("Unearth"),
  Convoke: font("Convoke"),
  Waterbend: drawn("curling wave", "M2 19h20M3 16c6 0 3-11 11-12 7-1 9 8 2 9 3-5-3-6-4-1-1 5 6 6 10 4"),
  Delve: font("Delve"),
  Devoid: drawn("empty broken circle", "M8 3a10 10 0 0 0 0 18m8 0a10 10 0 0 0 0-18M9 12h6"),
  Changeling: font("Changeling"),
  Phasing: drawn("dashed vanishing doorway", "M5 3h6m5 0h3v6m0 6v6h-6m-6 0H5v-6M5 9V6M10 7h4v10h-4"),
  Battlecry: font("Battle Cry"),
  Decayed: drawn("cracked bone", "M5 3a3 3 0 1 0-2 5l6 7-2 3a3 3 0 1 0 5 3 3 3 0 1 0 5-3l-5-6 3-4a3 3 0 1 0-5-3M10 9l3 2-2 3"),
  Unleash: drawn("broken shackle", "M9 5H5v14h6v-5M15 19h4V5h-6v5M9 8l6 8M7 12l10-1"),
  Riot: font("Riot"),
  Afterlife: font("Afterlife"),
  Enchant: font("Enchant"),
  EtbCounter: drawn("entry arrow and counter", "M2 7h11M9 3l4 4-4 4M16 11a5 5 0 1 0 0 10 5 5 0 0 0 0-10M13 16h6m-3-3v6"),
  Reconfigure: font("Reconfigure"),
  LivingWeapon: drawn("blade sprouting legs", "M12 2v12l-3 4h6l-3-4M7 13l-4 5v4m14-9 4 5v4M8 8h8"),
  JobSelect: drawn("sword and selection tick", "m4 2 9 9-3 3-8-9ZM5 11l6-6M12 19l3 3 7-9"),
  TotemArmor: font("Totem Armor"),
  Bestow: drawn("descending star onto figure", "m12 2 2 4 5 1-4 3 1 5-4-3-4 3 1-5-4-3 5-1ZM4 22q8-10 16 0"),
  Embalm: font("Embalm"),
  Eternalize: font("Eternalize"),
  Fading: font("Fading"),
  Vanishing: drawn("hourglass with exit", "M4 2h12M4 22h12M6 2v5l8 10v5M14 2v5L6 17v5M17 12h6m-3-3 3 3-3 3"),
  Protection: font("Protection"),
  Kicker: font("Kicker"),
  Cycling: font("Cycling"),
  Flashback: drawn("grave return bolt", "M5 21V9a7 7 0 0 1 14 0v12ZM4 21h16M13 6l-5 8h4l-1 5 6-8h-4Z"),
  Ward: font("Ward"),
  Equip: drawn("sword and fastening ring", "m18 2 4 4-9 9-4-4ZM7 9l8 8M10 14l-6 6M4 15a4 4 0 1 0 5 5"),
  Landwalk: drawn("walking boot", "M6 2h7v9l7 4v5H4v-8h2ZM4 16h16"),
  Rampage: drawn("charging horned head", "M3 3v8l5 3M21 3v8l-5 3M7 10h10l-2 11H9ZM10 17h4"),
  Absorb: drawn("inward arrows into sponge", "M8 8h8v8H8ZM1 12h5m-3-3 3 3-3 3M23 12h-5m3-3-3 3 3 3M12 1v5m0 12v5"),
  Crew: font("Crew"),
  Partner: drawn("joined figures", "M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6M1 22v-8h9l2 3 2-3h9v8M8 14v8m8-8v8"),
  Companion: font("Companion"),
  Ninjutsu: font("Ninjutsu"),
  CommanderNinjutsu: font("Ninjutsu", "♛"),
  Prowl: drawn("paw and stealth trail", "M9 13q3-5 6 0l4 5q0 5-7 2-7 3-7-2ZM3 8v2M8 4v3m8-3v3m5 1v2"),
  Morph: font("Morph"),
  Megamorph: font("Morph", "+"),
  Mayhem: drawn("shattered return arrow", "M4 9a8 8 0 1 1 1 10M2 3v7h7M11 6l3 5-4 2 4 5"),
  Madness: drawn("spiral eye", "M2 12q10-14 20 0-10 14-20 0ZM12 8a4 4 0 1 1-4 4h4v-2"),
  Miracle: drawn("radiant card", "M7 6h10v15H7ZM3 2l2 3m7-5v3m9-1-2 3M2 12h2m16 0h2"),
  Dash: drawn("running boot and speed lines", "M10 3h6v8l6 5v4H8v-7h2ZM2 6h5M1 11h5M2 17h3"),
  Emerge: drawn("creature breaking shell", "M3 14l5 2 4-4 4 4 5-2q0 8-9 8t-9-8M8 11V6l4-4 4 4v5"),
  Escape: font("Escape"),
  Harmonize: drawn("joined musical notes", "M8 18V5l12-3v13M8 8l12-3M8 18a3 3 0 1 1-3-3h3M20 15a3 3 0 1 1-3-3h3"),
  Evoke: drawn("dissolving spirit", "M4 18V9a8 8 0 0 1 16 0v7l-4-2-4 4-4-2M7 21h2m4 1h2m4-3h2"),
  Foretell: font("Foretell"),
  Mutate: font("Mutate"),
  Disturb: font("Disturb"),
  Disguise: font("Disguise"),
  Blitz: font("Blitz"),
  Overload: drawn("one bolt branching three ways", "m13 1-7 10h6l-1 5M11 16 3 23m8-7 1 7m-1-7 10 7M1 18l2 5h5m9 0h4v-5"),
  Spectacle: font("Spectacle"),
  Surge: drawn("rising surge", "M2 21q8 0 9-9T22 3M15 3h7v7M2 15q4 0 5-5"),
  Encore: drawn("three stage figures", "M4 4v4m8-6v5m8-3v4M1 21V11h6v10M9 21V10h6v11M17 21V11h6v10"),
  Buyback: drawn("coin and return arrow", "M14 3a6 6 0 1 0 0 12 6 6 0 0 0 0-12M7 12H2v9h13M6 17l-4 4 4 2"),
  Casualty: font("Casualty"),
  Echo: drawn("echoing sound arcs", "M2 8h4l4-5v18l-4-5H2ZM14 7q5 5 0 10M18 3q9 9 0 18"),
  Entwine: drawn("interwoven strands", "M3 2c0 7 18 13 18 20M21 2c0 7-18 13-18 20M8 2h8M8 22h8"),
  Outlast: font("Outlast"),
  Scavenge: drawn("bone and sprout", "M2 17l6-6m-6 0 6 6M14 22V10q-8 0-8-7 8 0 8 7 0-7 8-7 0 7-8 7M10 22h8"),
  Reinforce: drawn("card and reinforcement cross", "M3 2h12v18H3ZM7 6h4M17 12v10m-5-5h10"),
  Fortify: drawn("castle on land", "M3 20V7h4v4h3V5h4v6h3V7h4v13ZM1 23h22"),
  Prototype: font("Prototype"),
  Plot: font("Plot"),
  Craft: font("Craft"),
  Offspring: font("Offspring"),
  Impending: font("Impending"),
  LevelUp: drawn("ascending level steps", "M2 21h6v-6h6V9h7M13 3h8v8M21 3 6 18"),
  Affinity: drawn("magnet and satellite", "M3 4v10a7 7 0 0 0 14 0V4h-4v10a3 3 0 0 1-6 0V4ZM19 1h4v4h-4"),
  CumulativeUpkeep: drawn("clock with stacked payment", "M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16M10 5v5h4M14 18h8m-8 4h8m-2-8v8"),
  Banding: drawn("interlocking chain", "M10 6 7 3 2 8l6 6 4-4M14 18l3 3 5-5-6-6-4 4M8 8l8 8"),
  BandsWithOther: drawn("interlocking chain with other mark", "M10 6 7 3 2 8l6 6 4-4M14 18l3 3 5-5-6-6-4 4M8 8l8 8", "≠"),
  Epic: drawn("sealed monumental scroll", "M5 3h14v14H5ZM8 7h8M8 11h8M9 17v5l3-2 3 2v-5"),
  Fuse: drawn("two cards joining", "M2 3h8v13H2ZM14 3h8v13h-8M6 16v5h12v-5M10 9h4"),
  Gravestorm: drawn("tombstone under storm", "M6 22v-8a6 6 0 0 1 12 0v8ZM2 5h7l3-4 3 4h7M12 10v7m-3-3h6"),
  Haunt: font("Haunt"),
  Hideaway: font("Hideaway"),
  Improvise: font("Improvise"),
  Ingest: font("Ingest"),
  Melee: drawn("three converging blades", "M12 2v14M3 6l9 10 9-10M7 16h10M12 16v6"),
  Mentor: font("Mentor"),
  Myriad: drawn("branching figures", "M12 2v7M3 22v-7h5v7m8 0v-7h5v7M12 9l-7 4m7-4 7 4M9 22V12h6v10"),
  Provoke: drawn("beckoning hook", "M4 21V11a5 5 0 0 1 10 0v3M14 3v11l5-5M14 14l-5-5M4 17h4"),
  Rebound: drawn("bouncing arrow", "M2 4l9 14L20 4M14 4h6v6M2 22h20"),
  Retrace: drawn("footsteps returning to card", "M13 2h9v13h-9M8 21H2v-6M2 21l8-8M6 4v4m-4 1v3m8-4v3"),
  Ripple: drawn("concentric water ripples", "M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0M7 12a5 5 0 1 0 10 0 5 5 0 0 0-10 0M11 12h2"),
  SplitSecond: drawn("split clock", "M9 2a10 10 0 0 0 0 20M15 2a10 10 0 0 1 0 20M12 2v7l-2 3 4 3-2 7M5 12h3m8 0h3"),
  Storm: drawn("storm cloud and rain", "M5 13a4 4 0 0 1 0-8 7 7 0 0 1 13-1 5 5 0 0 1 1 10H5M6 17l-2 4m8-4-2 4m8-4-2 4"),
  Suspend: drawn("hanging hourglass", "M3 2h18M7 2v5l10 10v5M17 2v5L7 17v5M5 22h14M12 9v5"),
  Totem: drawn("carved totem pole", "M7 2h10v20H7ZM3 7h18M3 16h18M10 5h4m-4 7h4m-4 7h4"),
  Warp: drawn("bent portal arrow", "M8 2a10 10 0 0 0 0 20M16 2a10 10 0 0 1 0 20M3 12h18m-6-5 6 5-6 5"),
  Sneak: drawn("boot entering grave", "M2 2h6v8l5 3v5H2ZM14 22V8a4 4 0 0 1 8 0v14M16 12h4"),
  WebSlinging: drawn("radial web and swing", "M12 2v20M2 12h20M5 5l14 14M5 19 19 5M7 7q5 4 10 0-4 5 0 10-5-4-10 0 4-5 0-10Z"),
  Mobilize: drawn("marching banner and recruits", "M12 2v12M12 3h9l-3 4 3 4h-9M2 22v-7h5v7m3 0v-7h5v7m3 0v-7h5v7"),
  Gift: drawn("wrapped gift", "M3 9h18v13H3ZM1 9V5h22v4M12 5v17M12 5C0 5 6-5 12 5c6-10 12 0 0 0Z"),
  Discover: font("Discover"),
  Spree: font("Spree"),
  Tiered: drawn("three choice tiers", "M2 3h7v4H2ZM2 10h13v4H2ZM2 17h20v4H2"),
  Ravenous: drawn("open jaws", "M2 3l5 5 5-5 5 5 5-5-2 18-5-5-3 5-3-5-5 5ZM7 11h10"),
  Daybound: drawn("sun over horizon", "M2 16h20M5 16a7 7 0 0 1 14 0M12 2v3M3 6l3 3m15-3-3 3M5 21h14"),
  Nightbound: drawn("moon over horizon", "M2 17h20M15 2a8 8 0 1 0 6 11A8 8 0 0 1 15 2ZM5 22h14"),
  Enlist: font("Enlist"),
  ReadAhead: font("Read Ahead"),
  Compleated: drawn("divided metal heart", "M12 7C5-3-3 8 4 14l8 8 8-8c7-6-1-17-8-7ZM12 7v15M9 12h6"),
  Conspire: drawn("two whispering profiles", "M3 3h5v8H3l3 4M21 3h-5v8h5l-3 4M7 22l5-6 5 6M10 5h4m-4 4h4"),
  Demonstrate: drawn("teaching easel", "M3 3h18v12H3ZM12 15v7M6 22l6-7 6 7M7 11l3-5 6 5"),
  Dethrone: drawn("falling crown", "M3 3l4 6 5-5 5 5 4-6-2 11H5ZM12 17v6m-4-4 4 4 4-4"),
  DoubleTeam: drawn("paired attack arrows", "M2 3h7v13H2ZM15 3h7v13h-7M6 16v6m12-6v6M3 19l3 3 3-3m6 0 3 3 3-3"),
  LivingMetal: drawn("gear with heartbeat", "M8 2h8v4l4 2 2 8-4 2-2 4H8l-2-4-4-2 2-8 4-2ZM5 12h4l2-4 3 8 2-4h3"),
  Poisonous: drawn("poison bottle", "M9 2h6v5l5 5v9H4v-9l5-5ZM7 14l10 5M7 19l10-5"),
  Bloodthirst: drawn("blood drop with fangs", "M12 2C8 8 4 10 4 15a8 8 0 0 0 16 0c0-5-4-7-8-13ZM8 13l2 5m6-5-2 5"),
  Amplify: drawn("expanding loudspeaker", "M2 9h5l7-6v18l-7-6H2ZM18 7q6 5 0 10M18 2l3 2m-3 18 3-2"),
  Graft: drawn("branch splice", "M12 22V10M12 14 4 6M12 10l8-8M8 3l-7 7m15-9 7 7M7 17h10"),
  Devour: drawn("mouth consuming prey", "M2 11l5 4 5-4 5 4 5-4q0 11-10 11T2 11ZM9 2h6v5H9"),
  Toxic: font("Toxic"),
  Saddle: font("Saddle"),
  Teamwork: drawn("joined hands", "M2 4h6l4 5 4-5h6v10l-6 7-4-4-4 4-6-7ZM8 4v8l8 9M16 4v8L8 21"),
  Soulshift: font("Soulshift"),
  Backup: font("Backup"),
  Squad: drawn("three linked shields", "M2 4h6v9l-3 3-3-3ZM9 8h6v11l-3 3-3-3ZM16 4h6v9l-3 3-3-3"),
  Typecycling: font("Cycling", "T"),
  Firebending: drawn("flame with attack arrow", "M9 2c0 7-6 7-6 13a7 7 0 0 0 14 0c0-4-3-5-3-8M11 16h11m-4-4 4 4-4 4"),
  Splice: drawn("stitched cards", "M2 3h8v18H2ZM14 3h8v18h-8M8 7h8M8 12h8M8 17h8"),
  Bargain: font("Bargain"),
  Sunburst: drawn("five rays and counter", "M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12M12 1v3M2 8l3 1m0 12 2-3m10 0 2 3m0-12 3-1M9 12h6m-3-3v6"),
  Champion: drawn("hero shielding another", "M12 2 22 6v8l-10 8-10-8V6ZM9 7h6v7H9ZM7 18v-4h10v4"),
  Training: font("Training"),
  Assist: drawn("helping hand lifting coin", "M3 21v-6h5l4 3h7l3-4-4-1-4 2M14 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10"),
  Augment: drawn("two creature halves joined", "M2 4h8v16H2ZM14 4h8v16h-8M10 12h4M6 8v8m12-8v8"),
  Aftermath: drawn("split card above grave", "M3 2h18v7H3ZM8 14h8v8H8ZM3 11h18M12 9v5"),
  JumpStart: font("Jumpstart"),
  Cipher: drawn("key encoded on card", "M2 2h20v20H2ZM8 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6M11 10h8m-3 0v4m3-4v3"),
  Transmute: drawn("equal-value card exchange", "M2 3h7v12H2ZM15 9h7v12h-7M11 3h10l-3-3M13 21H3l3 3M10 10h4m-4 4h4"),
  Transfigure: drawn("equal-value creature exchange", "M3 3h7v7H3ZM14 14h7v7h-7M14 3h7v7M3 14v7h7M10 10l4 4M9 12h6"),
  Escalate: drawn("forked climbing steps", "M3 22v-7h6V8h6V2M9 15h12m-4-4 4 4-4 4M11 5l4-3 4 3"),
  Recover: drawn("hand raising gravestone", "M7 13V6a5 5 0 0 1 10 0v7ZM2 22v-6l5 3h10l5-3v6M12 4v6m-3-3h6"),
  Cleave: font("Cleave"),
  Undaunted: drawn("shield facing three arrows", "M8 7h8v10l-4 5-4-5ZM2 2l5 3M12 1v4m10-3-5 3"),
  Paradigm: drawn("repeatable pattern tiles", "M2 2h8v8H2ZM14 2h8v8h-8M2 14h8v8H2ZM14 14h8v8h-8M6 5v2m12-2v2M6 17v2m12-2v2"),
  Station: drawn("docking station", "M3 3h18v6h-5v12H8V9H3ZM1 14h5m12 0h5M11 12h2m-2 4h2"),
  Replicate: drawn("copying cards with plus", "M2 2h12v15H2ZM10 9h12v13H10M14 15h5m-2-3v6"),
  Awaken: drawn("land rising with eyes", "M2 20 8 6l4 6 4-6 6 14ZM6 22h12M8 15h1m6 0h1M12 2v5"),
  ForMirrodin: drawn("rebel banner and blade", "M3 22V2h16l-4 5 4 5H3M12 21l9-9M16 13l5 5"),
  MoreThanMeetsTheEye: drawn("converting eye and cog", "M2 9q10-12 20 0-10 12-20 0ZM12 6v6M6 17l6 5 6-5M12 15v7"),
  Freerunning: drawn("boot vaulting obstacle", "M3 2h6v8l6 3v4H2v-7h1M17 22V9h5M3 22h11"),
  Increment: drawn("rising counter staircase", "M2 22V15h6v7M9 22V9h6v13M16 22V3h6v19M3 5h8m-4-4v8"),
  Specialize: drawn("five-way branching face", "M8 8h8v8H8ZM12 1v5M1 8l5 2m-2 12 4-5m12 5-4-5m7-9-5 2M10 12h4"),
  Offering: drawn("raised offering altar", "M2 13h20M5 13v9m14-9v9M8 9V5l4-3 4 3v4ZM3 22h18"),
  Unknown: drawn("unrecognized keyword question rune", "M6 7a6 6 0 1 1 9 5l-3 2v3M12 21h.01"),
} satisfies Record<string, KeywordIconSpec>;

export type KnownKeywordVariant = keyof typeof KEYWORD_ICONS;

export function keywordVariant(keyword: Keyword): string {
  return typeof keyword === "string" ? keyword : Object.keys(keyword)[0];
}

export function keywordIcon(keyword: Keyword): KeywordIconSpec {
  const variant = keywordVariant(keyword);
  return Object.prototype.hasOwnProperty.call(KEYWORD_ICONS, variant)
    ? KEYWORD_ICONS[variant as KnownKeywordVariant]
    : KEYWORD_ICONS.Unknown;
}

/** Display-only qualifier; never resolves a chosen color, filter or cost. */
export function keywordQualifier(keyword: Keyword): { path?: string; text?: string } {
  if (typeof keyword === "string") return {};
  const variant = keywordVariant(keyword);
  const payload: unknown = keyword[variant];
  let quality: unknown;
  if (variant === "Protection") {
    quality = typeof payload === "string" ? payload : payload && typeof payload === "object"
      ? Object.values(payload)[0] : undefined;
    if (payload && typeof payload === "object") {
      const key = Object.keys(payload)[0];
      if (key !== "Color" && key !== "CardType" && key !== "Quality") quality = key;
    }
  } else if (variant === "HexproofFrom" && payload && typeof payload === "object") {
    const filter = payload as { type: string; data?: unknown };
    quality = filter.data ?? filter.type;
  } else if (variant === "Landwalk") {
    quality = payload;
  } else if (variant === "Partner") {
    const data = payload as { type: string; data?: string };
    const marks: Record<string, string> = {
      Generic: "P", With: "=", FriendsForever: "∞", CharacterSelect: "CS",
      DoctorsCompanion: "DC", ChooseABackground: "BG",
    };
    return { text: marks[data.type] };
  } else if (variant === "Typecycling" && payload && typeof payload === "object" && "subtype" in payload) {
    quality = payload.subtype;
  } else if (variant === "Ward") {
    const cost = payload as { type: string };
    const marks: Record<string, string> = { Mana: "M", PayLife: "L", Discard: "D", Sacrifice: "S", Waterbend: "W", Compound: "C" };
    const amount = getKeywordDetail(keyword)?.match(/\d+|X/)?.[0] ?? "";
    const mana = getKeywordDetail(keyword)?.replace(/[{}\s]/g, "") ?? "";
    return { text: cost.type === "Mana" ? mana.slice(0, 3) : `${marks[cost.type] ?? cost.type[0]}${amount}`.slice(0, 3) };
  }
  if (typeof quality === "string") {
    const key = Object.keys(QUALIFIER_PATHS).find((name) => name.toLowerCase() === quality.toLowerCase());
    return key ? { path: QUALIFIER_PATHS[key] } : { text: quality.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2) };
  }
  const detail = getKeywordDetail(keyword);
  if (!detail) return {};
  // Values remain alongside their own base glyph, never replace it. Long costs
  // and filters are named in full in the details, not squeezed across the art.
  return { text: detail.replace(/[{}\s]/g, "").slice(0, 3) };
}
