#!/usr/bin/env python3
"""Size a census release by clause signature (ticket 24).

Usage:
  python3 -I census_signatures.py <coverage-data.json> <confirmed-misparses.toml> <outdir> [--seed 20261114] [--n 20]

Writes <outdir>/groups.json (stats, 40 largest groups, all flagged rows) and
<outdir>/sample.json (20 random flagged rows with dossiers, for hand labelling).
No rows are changed. Re-runnable on a later baseline.

Normalisation (stable, version SIG_VERSION):
 clause text  : lower-case, card name and its short name (before the comma) and "this <card type word>" -> "~",
                keep only [a-z0-9{}~].
 locating     : the DEEPEST node of the card's parse_details whose normalised source_text contains the
                normalised clause; ties by shortest source_text, then document order. A top-level node
                without source_text (keywords, costs) is never a locus. Not found = "unlocated".
 node signature: (category, label, details, children) recursively. Dropped: source_text, supported,
                diagnoses, gap. Digits in labels/details -> "#". The card's name / short name in a string -> "~".
                Child order is kept. Rendered as a compact string.
 kind of clause: the located node's top-level category (trigger, ability, static, replacement, cost) is part of the
                signature, so a trigger and an ability never share one.
 clean locus  : a locus whose subtree has any node with supported=false, diagnoses or gap is "dirty"; the row
                is not flagged (the gap is in the clause itself, not a stale row).
 row signature: tuple of its clause signatures in order. A row is FLAGGED when it has no unlocated or dirty
                clause and EVERY clause signature is carried by >= MIN_SUPPORTED (3) supported cards; the row's
                support is the minimum over its clauses. Cards are counted once per signature.
 Supported-side index: for every supported card, every node with source_text (any depth) contributes its
                signature (with its top-level category).
"""
import collections
import json
import random
import re
import sys
import tomllib

SIG_VERSION = 1
MIN_SUPPORTED = 3


def keep(s):
    return re.sub(r'[^a-z0-9{}~]', '', s)


def name_forms(card_name):
    n = card_name.lower()
    forms = {n, n.split(',')[0].strip()}
    return sorted((f for f in forms if len(f) >= 3), key=len, reverse=True)


SELF = re.compile(r'\bthis (creature|permanent|artifact|enchantment|equipment|land|aura|vehicle|spell|'
                  r'planeswalker|saga|class|case|battle|attraction|siege|token|card|object)\b')


def norm_text(s, names):
    s = s.lower()
    for f in names:
        s = s.replace(f, '~')
    s = SELF.sub('~', s)  # the parse's source_text writes the source as "~"; clauses say "this creature"
    return keep(s)


def norm_str(s, names):
    s = str(s).lower()
    for f in names:
        s = s.replace(f, '~')
    return re.sub(r'\d+', '#', s)


def sig(node, names):
    det = node.get('details') or []
    d = ';'.join('%s=%s' % (norm_str(k, names), norm_str(v, names)) for k, v in det)
    ch = ','.join(sig(c, names) for c in node.get('children') or [])
    return '%s:%s[%s]{%s}' % (node['category'], norm_str(node['label'], names), d, ch)


def dirty(node):
    if node.get('supported') is False or node.get('diagnoses') or node.get('gap'):
        return True
    return any(dirty(c) for c in node.get('children') or [])


def nodes_with_text(node, top, names, out):
    st = node.get('source_text')
    if st:
        out.append((node, top, norm_text(st, names)))
    for c in node.get('children') or []:
        nodes_with_text(c, top, names, out)


def card_nodes(card):
    names = name_forms(card['card_name'])
    out = []
    for top in card.get('parse_details') or []:
        nodes_with_text(top, top['category'], names, out)
    return names, out


def locate(clause, names, nodes):
    cn = norm_text(clause, names)
    if not cn:
        return None
    best = None
    for i, (node, top, nt) in enumerate(nodes):
        if cn in nt:
            k = (len(nt), i)  # shortest text = deepest containing node; ties document order
            if best is None or k < best[0]:
                best = (k, node, top)
    return None if best is None else (best[1], best[2])


def main(cov, toml_path, outdir, seed=20261114, n=20):
    d = json.load(open(cov))
    rows = tomllib.load(open(toml_path, 'rb'))['face']
    by = collections.defaultdict(list)
    for c in d['cards']:
        by[c['card_name'].lower()].append(c)

    # supported-side index: signature -> set of card ids
    idx = collections.defaultdict(set)
    for ci, c in enumerate(d['cards']):
        if not c.get('supported'):
            continue
        names, nodes = card_nodes(c)
        for node, top, _ in nodes:
            idx[(top, sig(node, names))].add(ci)

    stats = collections.Counter()
    ex_cache = {}
    flagged = []
    all_sigs = set()
    for r in rows:
        key = r['key']
        base = re.sub(r'\s*\[[0-9a-f-]{36}\]$', '', key)  # hidden-key suffix of split faces
        cards = by.get(key) or by.get(base) or []
        if not cards:
            stats['row_card_not_found'] += 1
            continue
        card = cards[0]
        names, nodes = card_nodes(card)
        sigs, status = [], 'ok'
        for cl in r['clauses']:
            loc = locate(cl, names, nodes)
            if loc is None:
                status = 'unlocated'
                break
            if dirty(loc[0]):
                status = 'dirty'
                break
            sigs.append((loc[1], sig(loc[0], names), cl))
        stats['rows_' + status] += 1
        if status != 'ok':
            continue
        stats['rows_located'] += 1
        for t, s, _ in sigs:
            all_sigs.add((t, s))
        support = min(len(idx.get((t, s), ())) for t, s, _ in sigs)
        rec = {
            'key': key, 'class': r['class'], 'single_gap': card['gap_count'] == 1,
            'gap_count': card['gap_count'], 'support': support,
            'group': ' || '.join(s for _, s, _ in sigs), 'kind': '+'.join(t for t, _, _ in sigs),
            'clauses': r['clauses'], 'card_name': card['card_name'],
        }
        if support >= MIN_SUPPORTED:
            flagged.append(rec)

    groups = collections.defaultdict(list)
    for f in flagged:
        groups[f['group']].append(f)
    glist = []
    for g, fs in groups.items():
        fs.sort(key=lambda f: f['key'])
        glist.append({
            'signature': g, 'kind': fs[0]['kind'], 'rows': len(fs),
            'single_gap_cards': sum(f['single_gap'] for f in fs),
            'supported_sharing': min(f['support'] for f in fs),
            'example_card': fs[0]['card_name'], 'example_clause': fs[0]['clauses'],
            'classes': dict(collections.Counter(f['class'] for f in fs)),
            'keys': [f['key'] for f in fs],
        })
    glist.sort(key=lambda g: (-g['single_gap_cards'], -g['rows'], g['signature']))
    sg_rows = [f for f in flagged if f['single_gap']]
    out = {
        'sig_version': SIG_VERSION, 'min_supported': MIN_SUPPORTED,
        'stats': dict(stats),
        'rows_total': len(rows),
        'flagged_rows': len(flagged), 'flagged_single_gap_cards': len(sg_rows),
        'distinct_signatures_all_located_rows': len(all_sigs),
        'groups_flagged': len(glist),
        'groups_with_ge2_single_gap': sum(g['single_gap_cards'] >= 2 for g in glist),
        'top40': glist[:40],
        'top10_single_gap_cards': sum(g['single_gap_cards'] for g in glist[:10]),
        'top40_single_gap_cards': sum(g['single_gap_cards'] for g in glist[:40]),
        'all_groups_sizes': [(g['rows'], g['single_gap_cards']) for g in glist],
    }
    json.dump(out, open(outdir + '/groups.json', 'w'), indent=1, ensure_ascii=False)

    rnd = random.Random(seed)
    pick = rnd.sample(flagged, min(n, len(flagged)))
    cardmap = {}
    for p in pick:
        key = p['key']
        base = re.sub(r'\s*\[[0-9a-f-]{36}\]$', '', key)
        c = (by.get(key) or by.get(base))[0]
        cardmap[key] = {'oracle_text': c['oracle_text'], 'parse_details': c['parse_details']}
    json.dump([dict(p, **cardmap[p['key']]) for p in pick],
              open(outdir + '/sample.json', 'w'), indent=1, ensure_ascii=False)
    print(json.dumps({k: v for k, v in out.items() if k not in ('top40', 'all_groups_sizes')}, indent=1))


if __name__ == '__main__':
    a = sys.argv[1:]
    seed, n = 20261114, 20
    if '--seed' in a:
        i = a.index('--seed'); seed = int(a[i + 1]); del a[i:i + 2]
    if '--n' in a:
        i = a.index('--n'); n = int(a[i + 1]); del a[i:i + 2]
    main(a[0], a[1], a[2], seed, n)
