import importlib.util, json, re, sys, collections

fam = sys.argv[1]
base = 'E:/Howard/phase-workspace/wrangle/'
spec = importlib.util.spec_from_file_location('sel', base + f'corpus/{fam}/selector.py')
sel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sel)

allc = json.load(open(base + 'm0/all-oracle.json', encoding='utf-8'))['cards']
uns = json.load(open(base + 'm0/unsupported-slim.json', encoding='utf-8'))['cards']
for label, cards in (('all', allc), ('unsupported', uns)):
    try:
        res = sel.select(cards)
        c = collections.Counter(r[2] for r in res)
        print(label, 'cards', len(cards), 'matches', len(res), 'distinct cards', len({r[0] for r in res}), 'subfamilies', len(c))
        print('  top', c.most_common(6))
    except Exception as e:
        print(label, 'FAILED', type(e).__name__, e)

gold = json.load(open(base + f'corpus/{fam}/gold.json', encoding='utf-8'))
res = sel.select(allc)
byc = collections.defaultdict(list)
for n, cl, sf in res:
    byc[n].append((cl, sf))


def norm(s):
    return re.sub(r'\s+', ' ', s.lower().replace('\u2019', "'")).strip()


tp = fn = fp = tn = 0
miss = []
falsepos = []
cards_in_data = {c['name'] for c in allc}
bad_card = []
for g in gold:
    if g['card'] not in cards_in_data:
        bad_card.append(g['card'])
        continue
    hit = any(norm(g['clause']) in norm(cl) or norm(cl) in norm(g['clause']) for cl, _ in byc.get(g['card'], []))
    if g['label'] == 'NEG':
        if hit:
            fp += 1; falsepos.append(g)
        else:
            tn += 1
    else:
        if hit:
            tp += 1
        else:
            fn += 1; miss.append(g)
print('gold n', len(gold), 'pos', tp + fn, 'neg', fp + tn, '| TP', tp, 'FN', fn, 'FP', fp, 'TN', tn)
print('gold precision', round(tp / max(1, tp + fp), 3), 'recall', round(tp / max(1, tp + fn), 3))
print('gold cards not in data file:', bad_card[:5], len(bad_card))
# does the quoted clause appear verbatim in the card oracle text?
text = {c['name']: norm(re.sub(r'\([^()]*\)', ' ', c['oracle'])) for c in allc}
notin = [g for g in gold if g['card'] in text and norm(re.sub(r'\([^()]*\)', ' ', g['clause'])).rstrip('.') not in text[g['card']]]
print('gold clauses not found verbatim in card text:', len(notin))
for g in notin[:5]:
    print('   ', g['card'], '|', g['clause'][:100])
print('missed positives:')
for g in miss[:6]:
    print('   ', g['label'], '|', g['card'], '|', g['clause'][:110])
print('false positives:')
for g in falsepos[:6]:
    print('   ', g['card'], '|', g['clause'][:110])

# cr.md rule check
rules = open('E:/Howard/phase-workspace/phase/docs/MagicCompRules.txt', encoding='utf-8', errors='replace').read()
cr = open(base + f'corpus/{fam}/cr.md', encoding='utf-8').read()
nums = sorted(set(re.findall(r'\b(\d{3}\.\d+[a-z]?)\b', cr)))
missing = [n for n in nums if not re.search(r'^' + re.escape(n) + r'[ .]', rules, re.M)]
print('cr.md rule numbers', len(nums), 'not found as a rule line in rules file:', missing[:10])
