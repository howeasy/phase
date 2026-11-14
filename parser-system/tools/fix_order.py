"""Fix-order ceiling: greedy order of gap handlers by cards that would become supported.

A card becomes supported only when ALL its distinct gap handlers are fixed, so two-gap cards count correctly. This is an
UPPER BOUND: it assumes each handler class is fixed completely. Handler names come from the coverage report; the
`Misparse:*` ones come from a model census, not from the parser.

Usage: python3 fix_order.py <coverage-data.json> [top_n]
"""
import collections
import json
import sys


def main(path, top_n=25):
    cards = json.load(open(path, encoding='utf-8'))['cards']
    # Keyed by list index, not card_name: distinct entries can share a name (3 names, 5 entries at 2e83200477) and
    # keying by name silently drops them from the count.
    need = {}
    for i, c in enumerate(cards):
        if c['supported']:
            continue
        hs = frozenset(g['handler'] for g in c.get('gap_details', []))
        if hs:
            need[i] = hs
    fixed, flipped, order = set(), set(), []
    while True:
        cand = collections.Counter()
        for n, hs in need.items():
            if n in flipped:
                continue
            rem = hs - fixed
            if len(rem) == 1:
                cand[next(iter(rem))] += 1
        if not cand:
            break
        h = cand.most_common(1)[0][0]
        fixed.add(h)
        newly = {n for n, hs in need.items() if n not in flipped and hs <= fixed}
        flipped |= newly
        order.append((h, len(newly), len(flipped)))
    print(f'unsupported cards with gap info: {len(need)}')
    for h, g, cum in order[:top_n]:
        print(f'  +{g:4} cum {cum:5}  {h}')
    half = len(need) // 2
    for i, (h, g, cum) in enumerate(order):
        if cum >= half:
            print(f'handler classes needed to flip half of the unsupported cards: {i + 1}')
            break


if __name__ == '__main__':
    main(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 25)
