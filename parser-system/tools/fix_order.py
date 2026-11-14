import json, collections

d = json.load(open('E:/Howard/phase-workspace/wrangle/m0/unsupported-slim.json', encoding='utf-8'))['cards']
# a card flips when ALL of its distinct gap handlers are fixed
need = {}
for c in d:
    hs = frozenset(g['handler'] for g in c['gap_details'])
    if hs:
        need[c['name']] = hs
print('cards with handler info', len(need), 'of', len(d))
fixed = set()
flipped = set()
order = []
handlers = set().union(*need.values())
while True:
    best, bestgain = None, 0
    cand = collections.Counter()
    for n, hs in need.items():
        if n in flipped:
            continue
        rem = hs - fixed
        if len(rem) == 1:
            cand[next(iter(rem))] += 1
    # also pairs: cards needing two handlers unlock together; consider only singles for the ranking
    if not cand:
        break
    h, gain = cand.most_common(1)[0]
    fixed.add(h)
    newly = {n for n, hs in need.items() if n not in flipped and hs <= fixed}
    flipped |= newly
    order.append((h, len(newly), len(flipped)))
    if len(order) >= 400:
        break
print('single-step greedy over', len(handlers), 'handlers; first 25:')
for h, g, cum in order[:25]:
    print(f'  +{g:4} cum {cum:5}  {h[:70]}')
for k in (10, 25, 50, 100, 200, 400):
    if k <= len(order):
        print(f'top {k} handlers fixed -> {order[k-1][2]} cards flip')
# upper bound: if every handler were fixed
print('if all handlers fixed:', len(need))
# how concentrated: handlers needed to flip half
half = len(need) // 2
for i, (h, g, cum) in enumerate(order):
    if cum >= half:
        print('handlers needed to flip half of the unsupported cards:', i + 1)
        break
