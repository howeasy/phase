"""Candidate pool for every docs/ROADMAP.md entry, measured against one coverage baseline.

Usage:
  python3 pools.py <coverage-data.json> <misparses.toml> <repo> <outdir> [--days N] [--precision precision.json]

  <misparses.toml>  crates/phase-ast/data/confirmed-misparses.toml from the baseline worktree
  <repo>            the hub clone of upstream phase (for seam churn; read-only git)
  <precision.json>  optional hand-judged {entry: {first, final, false_hits}} shown beside the numbers
  <outdir>          receives pools.json (card lists per entry) and pools.md (one table)

A *gap clause* is the text of one gap of an unsupported card: the gap's `source_text` (the "[warning:...] Name - "
prefix of Swallow gaps is stripped), or, for a `Misparse:<class>` gap, the clauses of that card's row of that class in
confirmed-misparses.toml (the coverage data carries no text for those). Each entry has a selector: optional handler
regexes, a clause regex, an optional exclusion regex and optional `verbs` (the diagnoses' verb). A card matches an entry
when ANY of its gap clauses satisfies the selector; it is *single-gap* when it also has exactly one gap (`gap_count`
1). Pools are candidates with a measured precision beside them (precision is judged by hand, see results/04/), not
forecasts. Entries in NO_POOL are behaviour-preserving or measurement entries and get no selector.
"""
import collections
import importlib.util
import json
import os
import re
import sys
import tomllib

THRESHOLD = 15

NO_POOL = {
    'M0': 'measurement phase, no card pool',
    'N7a': 'behaviour-preserving (per ticket 04)',
    'N7b': 'behaviour-preserving, zero-change parse archive',
    'C3': 'behaviour-preserving infrastructure',
    'C6b': 'behaviour-preserving (changes classification, not parses)',
    'Q4': 'behaviour-preserving (legacy fall-through move)',
}

PM = 'parser/'  # prefix of phase-parser/src/parser/ , expanded below
P = 'phase-parser/src/parser/'
SEAMS = {
    'R1': [P + 'oracle_effect/mod.rs', P + 'oracle_target.rs', P + 'oracle_ir/context.rs'],
    'R2': [P + 'oracle_effect/mod.rs', P + 'oracle_effect/assembly.rs', 'engine/src/game/zone_pipeline.rs',
           'engine/src/game/effects/mod.rs'],
    'R3': ['phase-ast/src/types/ability.rs', 'engine/src/game/quantity.rs'],
    'R4': [P + 'oracle_ir/context.rs', P + 'oracle_nom/target.rs'],
    'R5': [P + 'oracle_effect/imperative.rs'],
    'R6': [P + 'oracle_effect/mod.rs'],
    'N1': [P + 'oracle_nom/filter.rs', P + 'oracle_nom/target.rs'],
    'N2': [P + 'oracle_nom/filter.rs', P + 'oracle_nom/target.rs', 'phase-ast/src/types/ability.rs'],
    'N3': [P + 'oracle_nom/target.rs', P + 'oracle_nom/filter.rs'],
    'N4': [P + 'oracle_nom/filter.rs'],
    'N5': [P + 'oracle_nom/filter.rs', P + 'oracle_nom/target.rs'],
    'N6a': [P + 'oracle_trigger.rs'],
    'N6b': [P + 'oracle_nom/prevention.rs'],
    'N6c': [P + 'oracle_static'],
    'N6d': [P + 'oracle_effect/imperative.rs'],
    'C1': [P + 'oracle_static/keyword_grant.rs'],
    'C2': [P + 'oracle_effect/imperative.rs', 'phase-ast/src/types/ability.rs'],
    'C4a': [P + 'oracle_effect/imperative.rs'],
    'C4b': [P + 'oracle_effect/imperative.rs'],
    'C5': [P + 'oracle_effect/imperative.rs'],
    'C6a': [P + 'oracle_effect/subject.rs'],
    'C7': [P + 'oracle_effect/imperative.rs'],
    'P1a': [P + 'oracle_effect/conditions.rs'],
    'P1b': [P + 'oracle_trigger.rs'],
    'P1c': [P + 'oracle_condition.rs'],
    'P2': [P + 'oracle_condition.rs', 'phase-ast/src/types/ability.rs'],
    'P3': [P + 'oracle_effect/conditions.rs'],
    'P4': [P + 'oracle_effect/conditions.rs'],
    'P5': [P + 'oracle_condition.rs', P + 'oracle_trigger.rs'],
    'Q1': ['engine/src/game/quantity.rs', P + 'oracle_nom/quantity.rs'],
    'Q2a': [P + 'oracle_nom/quantity.rs'],
    'Q2b': [P + 'oracle_nom/quantity.rs'],
    'Q2c': [P + 'oracle_nom/quantity.rs'],
    'Q3': [P + 'oracle_effect/lower.rs'],
    'X1a': [P + 'oracle_effect/lower.rs', 'engine/src/game/effects/cast_from_zone.rs'],
    'X1b': ['engine/src/game/effects/add_target_replacement.rs', 'phase-ast/src/types/ability.rs'],
    'X2': ['engine/src/game/effects/add_target_replacement.rs', 'phase-ast/src/types/ability.rs'],
    'X3': [P + 'oracle_nom/prevention.rs'],
    'X4': [P + 'oracle_effect/lower.rs'],
    'A1': [P + 'oracle_effect/mod.rs', 'engine/src/game/effects/perpetual.rs'],
    'A2': ['engine/src/game/effects/perpetual.rs'],
}

MISP = r'Misparse:'
COND = r'Effect:unparsed_condition|Swallow:Condition|Misparse:condition_wrong'
PLAYER = r'Misparse:wrong_(player|zone|object)'
CHAIN = r'Effect:unbound_subject|Misparse:(wrong_object|missing_effect|wrong_zone|target_wrong)'
NP = r'Misparse:(dropped_qualifier|target_wrong|wrong_count)|Effect:unparsed_verb_arguments|Effect:unparsed_condition'

A1_RE = (r'perpetually (gets?|becomes?|gains?|has)\b.*\b(and|,)\s+(gains?|gets?|has|becomes?|[+-]\d)'
         r'|perpetually becomes .* with base power')

# name: dict(h=handler regex or None, p=clause regex, x=exclusion regex or None, v=verb regex or None)
SELECTORS = {
    'R1': dict(h=CHAIN, p=r"\b(this (creature|permanent|artifact|enchantment|land|vehicle|equipment|aura)|~)\b[^.]*[,.] (then )?it\b|^(then )?it\b"),
    'R2': dict(h=CHAIN, p=r"\b(search|look at the top|reveal|exile|return|put|dig|cast|discard|sacrifice)\b.*\b(it|that (card|creature|permanent|land|spell))\b", x=r"\b(on|with|to|from) it\b|from among|\bit deals\b"),
    'R3': dict(h=None, p=r"\b(that|its|the exiled|the sacrificed|the discarded|the revealed|the chosen|their)\b[^.]{0,30}\b(mana value|power|toughness)\b|\bthat much\b|\bthat many\b"),
    'R4': dict(h=PLAYER, p=r"\b(that player'?s?|defending player'?s?|their owners?'?s?|its owner'?s?|"
                           r"owners'|each player'?s)\b"),
    'R5': dict(h=None, p=r'\battach(ed)? (those|them|all|each of those)\b|\bthose equipment\b|\bthose auras\b'),
    'R6': dict(h=COND, p=r"\bif (it|that (card|creature|permanent)|the (chosen|revealed)|you chose)\b"
                         r"[^.]*\b(chosen|choose|chose|picked)\b|\bif (a|the) (chosen|choice)\b"),
    'N1': dict(h=NP, p=r"\bnot named\b|\bother than\b|\banother (target |creature|permanent|player|artifact|land|card)|\bnon-?[a-z]+ (creature|permanent|card|spell|land|token)s?\b|(you|opponents?|they|an opponent) (don't|doesn't|do not) control|\bnonland (permanent|card)\b", x=r"card name|flip"),
    'N2': dict(h=NP, p=r"\b(cards?|permanents?|creatures?) from (a|an|your|their|target|each|that|its owner's)? ?(opponent'?s? )?graveyards?\b|\bfrom among\b|\bput there this turn\b|\bfrom a [a-z]+ source\b|\bin an? (opponent'?s? )?graveyard\b"),
    'N3': dict(h=NP, p=r"\band/or\b|\b(artifact|creature|enchantment|land|planeswalker|instant|sorcery), "
                       r"(artifact|creature|enchantment|land|planeswalker|instant|sorcery|or)\b|"
                       r"\bactivated or triggered\b|\b(artifact|creature|enchantment|land) or "
                       r"(artifact|creature|enchantment|land|planeswalker)\b"),
    'N4': dict(h=NP, p=r"\bwith (a |an |no |one or more )?([a-z+/0-9-]+ )?(counters?)\b|\bwith the (same|chosen)\b|\bwith (power|toughness|mana value|total)\b|\bwith (flying|reach|haste|toxic|trample|deathtouch|lifelink|menace|vigilance)\b|\bwith (the )?(a )?name\b|\bwith an? (activated|triggered)? ?ability\b", x=r"\bcreates? (an?|one|two|three|x) "),
    'N5': dict(h=NP, p=r"\bthat (shares?|isn'?t|aren'?t|has|have|doesn'?t|didn'?t|wasn'?t|was|were|is|are) "
                       r"|\bwho has the initiative\b|\bwho (controls|has|owns)\b"),
    'N6a': dict(h=r"Misparse:trigger_wrong|Effect:unrecognized_clause_head|Trigger:", p=r"^(when|whenever) .*(blocked by|(a|an|one or more) [a-z ,/-]+ (creature|spell|source|permanent)s? (an opponent |you )?(controls?|casts?)|and/or)", x=r"\benters or\b"),
    'N6b': dict(h=None, p=r"\bprevent\b[^.]*\bdamage\b[^.]*\b(dealt to|to) (creatures|each|all|other|permanents|players|you and|up to|target (creature|player|permanent)|any target)"),
    'N6c': dict(h=r"Effect:static_structure|Misparse:(dropped_qualifier|target_wrong|wrong_object)", p=r"\b[a-z]+s? you control (get|gets|have|has|can't|cost|enter)|\bspells (you|your opponents?) cast\b|\b(spells|abilities) (of|from) |\bcost \{?[0-9x]\}? (less|more)\b", x=r"^(whenever|when|at the beginning)\b"),
    'N6d': dict(h=None, p=r"\b(choose|name) an? (nonland|noncreature|creature|artifact|land|instant|sorcery|"
                          r"[a-z]+) card name\b|\bnonland card name\b|\bname a (nonland|noncreature|creature) card\b"),
    'C1': dict(h=r'Misparse:missing_effect|Effect:static_structure|Misparse:extra_effect',
               p=r"\band (can't|can only|can block|can attack|can't be|has|have|gains?|gets?) |\band (it|they|that "
                 r"creature) (can|gains?|has)\b"),
    'C2': dict(h=None, p=r"\b(creature|creatures) blocks? (target|that|another|up to)\b|\bmust block\b|\bcan't block (target|it|that)\b", x=r"able to block"),
    'C4a': dict(h=r"Effect:unparsed_verb_arguments", v=r"^choose$", p=r".", x=r"choose (a )?mode|choose which|choose .* at random"),
    'C4b': dict(h=None, p=r"\bchoose an? (color|creature type|card type|basic land type|type|land type)\b.*"
                          r"\b(of|among|from) (a|an|the|that|each|target)?\s?(permanent|creature|card|spell)"),
    'C5': dict(h=r"Effect:unparsed_verb_arguments", v=r"^(create|reveal|put|spend|draw)$", p=r"^([^:]*: )?(you (may )?|then )?(create|reveal|put|spend|draw)\b"),
    'C6a': dict(h=r"Effect:unrecognized_clause_head", p=r"^(the|a|an|that|those|each|all|another|your|it|they) [a-z' ]{0,30}\b(perpetually |also |then |each |now )?(gains?|gets?|has|have|loses?|becomes?|can|can't|deals?|enters?|targets?|is|are|attacks?)\b"),
    'C7': dict(h=None, p=r"\brepeat this process\b|\buntil you reveal\b|\breveal cards from the top\b.*\buntil\b|"
                         r"\byou may repeat\b|\buntil (you|a player|an opponent)\b.*\b(reveal|exile|mill|put)"),
    'P1a': dict(h=COND, p=r"^(if|as long as|unless|then if)\b|\b(if|as long as) (you|an opponent|a player|it|that|"
                          r"there|your|this|a|an|no|each|the)\b", x=r"^(when|whenever|at the beginning)\b"),
    'P1b': dict(h=COND, p=r"^(when|whenever|at) [^,]+, (if|unless|as long as)\b"),
    'P1c': dict(h=COND, p=r"\b(can't|cannot|may only|only if|activate only|cast .* only)\b.*"
                          r"\b(if|unless|as long as|only)\b|\bactivate (this ability )?only\b"),
    'P2': dict(h=COND + r"|Effect:static_structure", p=r"\bactivate (this ability )?only (if|during .* and only if) .*\b(you|a player|an opponent|~|it|enchanted) (control|controls|own|owns|is|was blocked by|blocked by|has)\b", x=r"only as an"),
    'P3': dict(h=COND, p=r"\bif (it'?s|it is|it was|that (card|creature|permanent|spell)( is| was| has| had)?|"
                         r"a card .* this way|the (exiled|revealed|chosen) card)\b|\bhas the chosen name\b"),
    'P4': dict(h=r'Effect:Unsupported unless clause|Effect:unless_payment|' + COND, p=r"\bunless\b"),
    'P5': dict(h=COND, p=r"\bif (a|an|any|one or more|you|an opponent|a player|no|your opponents?|each)\b.*"
                         r"\b(cast|lost|gained|drew|attacked|died|dealt|sacrificed|put into|activated|played)\b.*"
                         r"\b(last turn|this turn|during (each|your|their|a|that) turn)\b"),
    'Q1': dict(h=None, p=r"\bfor every (\w+ )?(\d+|two|three|four|five|six|seven|ten|x)\b|\bhalf\b.*\brounded\b|\btwice\b|\bplus an additional\b|\bdoubled?\b(?! team| strike|-faced)|\bhalf (of )?(your|their|that|the)\b", x=r"double team|double-faced"),
    'Q2a': dict(h=None, p=r"\bfor each (creature|permanent|player|object|target) (it|this spell|that ability|~) targets\b|\bfor each target\b"),
    'Q2b': dict(h=None, p=r"\bfor each additional\b|\bfor each time (it|this spell|~|that spell) was (kicked|cast)\b|"
                          r"\badditional \{.*\} (you|was|were) paid\b|\bkicked (twice|X times)\b|\bfor each kick"),
    'Q2c': dict(h=None, p=r"\bx can't be (greater|more)\b|\bmaximum x\b|\bx (is|can be) (no )?(more|greater)\b|\bx can't exceed\b"),
    'Q3': dict(h=r'Effect:where_x_binding|Effect:unparsed_quantity|Misparse:wrong_count', p=r"\bwhere x is\b|\bx is (equal to|the)\b"),
    'X1a': dict(h=None, p=r"\bif that spell would be put into\b|\bif (the|that) (spell|card) would (be put|go)\b.*"
                          r"\binstead\b|\bcast\b.*\bwould be put into (a|your|its owner's) graveyard\b"),
    'X1b': dict(h=None, p=r"\bif (that|target|enchanted|equipped|another|this) (creature|permanent|card|land) would "
                          r"(die|be put into|leave)\b.*\binstead\b|\bif it would (die|be put into a graveyard|leave "
                          r"the battlefield)\b.*\binstead\b"),
    'X2': dict(h=None, p=r"\b(for as long as|until) (it|that|enchanted|equipped|this|~)\b.*\b(would|prevent|"
                         r"instead|doesn't untap|can't)\b|\bdoesn't untap\b.*\b(for as long as|while)\b"),
    'X3': dict(h=r'Effect:(prevent_damage_recipient_target_role|prevention_source_scope|prevent_damage_dealt_by_target|'
                 r'bidirectional_prevent_declared_target|blocked_attacker_damage_source)',
               p=r'.'),
    'X4': dict(h=r"Effect:instead_condition|Swallow:Replacement_Instead|Misparse:extra_effect|Misparse:missing_effect", p=r",? instead\b|\binstead,? ", x=r"\bwould\b|\binstead of\b"),
    'A1': dict(h=r'Effect:unbound_subject|Effect:perpetual_modify_pt|Misparse:|Swallow:', p=A1_RE),
    'A2': dict(h=r"Effect:unbound_subject|Effect:unparsed_verb_arguments|Misparse:wrong_object|Misparse:target_wrong|Effect:unrecognized_clause_head|Effect:perpetual", p=r"^(it|that card|those|the duplicate|they|them|that creature|the copy|those creatures|each of them)\b.*\bperpetual|\bperpetually\b.*\b(it|them)\b", x=A1_RE),
}

SWALLOW_PREFIX = re.compile(r'^\[warning:[^\]]*\]\s*\S+\s*—\s*')


def load(cov_path, toml_path):
    cards = json.load(open(cov_path, encoding='utf-8'))['cards']
    rows = collections.defaultdict(dict)
    for r in tomllib.load(open(toml_path, 'rb'))['face']:
        rows[r['key']].setdefault(r['class'], []).extend(r['clauses'])
    out = []
    for i, c in enumerate(cards):
        if c['supported']:
            continue
        gaps = []
        for g in c.get('gap_details', []):
            h = g['handler']
            verbs = [d.get('verb') for d in g.get('diagnoses', []) if d.get('verb')]
            if h.startswith('Misparse:'):
                texts = rows.get(c['card_name'].lower(), {}).get(h.split(':', 1)[1], [])
            else:
                texts = [SWALLOW_PREFIX.sub('', g.get('source_text', ''))]
            gaps.append((h, [t for t in texts if t], verbs))
        out.append(dict(idx=i, name=c['card_name'], gap_count=c['gap_count'], gaps=gaps))
    return out


def match_card(card, sel):
    hits = []
    hre = re.compile(sel['h']) if sel.get('h') else None
    pre = re.compile(sel['p'])
    xre = re.compile(sel['x']) if sel.get('x') else None
    vre = re.compile(sel['v']) if sel.get('v') else None
    for h, texts, verbs in card['gaps']:
        if hre and not hre.search(h):
            continue
        if vre and not any(vre.search(v) for v in verbs):
            continue
        for t in texts or ['']:
            tl = t.lower()
            if pre.search(tl) and not (xre and xre.search(tl)):
                hits.append((h, t))
                break
    return hits


def norm(t):
    t = t.lower()
    t = re.sub(r'\{[^}]*\}', '{}', t)
    t = re.sub(r'\d+', 'N', t)
    return re.sub(r'\s+', ' ', t).strip()


def churn(repo, days, files):
    spec = importlib.util.spec_from_file_location('churn', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'churn.py'))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return len(m.commits(repo, days, ['crates/' + f for f in files]))


def measure(cards, name):
    sel = SELECTORS[name]
    matched, single = [], []
    wordings = collections.Counter()
    for c in cards:
        hits = match_card(c, sel)
        if not hits:
            continue
        matched.append(c['name'])
        if c['gap_count'] == 1:
            single.append(dict(card=c['name'], handler=hits[0][0], clause=hits[0][1]))
        for _, t in hits[:1]:
            wordings[norm(t)] += 1
    return matched, single, wordings


def main(cov, toml_path, repo, outdir, days=14, precision=None):
    prec = json.load(open(precision)) if precision else {}
    cards = load(cov, toml_path)
    base = os.popen(f'git -C {repo} rev-parse HEAD').read().strip()
    base_file = os.path.join(os.path.dirname(os.path.abspath(cov)), 'BASE_SHA.txt')
    if os.path.exists(base_file):
        base = open(base_file).read().split()[0]
    entries = list(SEAMS) + [k for k in NO_POOL if k not in SEAMS]
    res, rows = {}, []
    for name in sorted(entries, key=lambda n: ('MRNCPQXA'.index(n[0]), int(re.sub(r'\D', '', n) or 0), n)):
        if name in NO_POOL:
            res[name] = dict(status='no pool', note=NO_POOL[name])
            rows.append((name, 'no pool', '-', '-', '-', '-', '-', '-', NO_POOL[name], '-'))
            continue
        matched, single, wordings = measure(cards, name)
        ch = churn(repo, days, SEAMS[name])
        status = 'below threshold' if len(single) < THRESHOLD else 'candidate'
        res[name] = dict(status=status, matched=len(matched), single_gap=len(single), distinct_wordings=len(wordings),
                         top_wordings=wordings.most_common(5), churn_14d=ch, seams=SEAMS[name],
                         matched_cards=sorted(matched), single_gap_cards=sorted(s['card'] for s in single))
        p = prec.get(name, {})
        res[name]['precision'] = p
        rows.append((name, status, len(matched), len(single), len(wordings), ch, p.get('first', 'n/a'),
                     p.get('final', 'n/a'), p.get('false_hits', ''), ', '.join(SEAMS[name])))
    json.dump(dict(base=base, days=days, entries=res), open(os.path.join(outdir, 'pools.json'), 'w'), indent=1,
              ensure_ascii=False)
    with open(os.path.join(outdir, 'pools.md'), 'w') as f:
        f.write(f'Base commit {base}; churn window {days} days.\n\n')
        f.write('Matched = unsupported cards with any gap clause the selector accepts; single-gap = matched cards with '
                'exactly one gap. Candidate pools, not forecasts: pools overlap, and precision is by hand (8 clauses '
                'spread across the sorted single-gap pool, or all if fewer) for class membership only, not for '
                'whether fixing the class supports the card. Churn = distinct commits in the window touching any of '
                'the entry\'s seam files. Below threshold = fewer than 15 single-gap cards.\n\n')
        f.write('| Entry | Status | Matched | Single-gap | Distinct wordings | Churn 14d | Precision first selector | Precision final | False hits / note | Seams (crates/) |\n|---|---|---|---|---|---|---|---|---|---|\n')
        for r in rows:
            f.write('| ' + ' | '.join(str(x) for x in r) + ' |\n')
    return res


if __name__ == '__main__':
    a = sys.argv[1:]
    d = 14
    if '--days' in a:
        i = a.index('--days')
        d = int(a[i + 1])
        del a[i:i + 2]
    pr = None
    if '--precision' in a:
        i = a.index('--precision')
        pr = a[i + 1]
        del a[i:i + 2]
    main(a[0], a[1], a[2], a[3], d, pr)
