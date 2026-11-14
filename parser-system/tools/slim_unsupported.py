import json, re, sys

d = json.load(open(sys.argv[1]))
rows = []
for c in d['cards']:
    if c['supported']:
        continue
    rows.append({
        'name': c['card_name'],
        'gaps': c['gap_count'],
        'oracle': c.get('oracle_text') or '',
        'gap_details': [{'handler': g['handler'], 'text': (g.get('source_text') or '')[:300]} for g in (c.get('gap_details') or [])],
    })
src = open(sys.argv[2], encoding='utf-8').read()
mis = {}
for key, cls, cl in re.findall(r'\{ key = "((?:[^"\\]|\\.)*)", class = "(\w+)", clauses = \[(.*?)\] \}', src):
    mis[key.replace('\\"', '"')] = {'class': cls, 'clauses': [x.replace('\\"', '"') for x in re.findall(r'"((?:[^"\\]|\\.)*)"', cl)]}
for r in rows:
    m = mis.get(r['name'].lower())
    if m:
        r['misparse'] = m
json.dump({'source': 'coverage run lane-1, 2026-11-10; unsupported cards only', 'total_unsupported': len(rows), 'cards': rows}, open(sys.argv[3], 'w'), ensure_ascii=False)
print(len(rows), sum(1 for r in rows if 'misparse' in r))
