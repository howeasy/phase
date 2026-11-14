import json, sys

d = json.load(open(sys.argv[1]))
rows = [{'name': c['card_name'], 'oracle': c.get('oracle_text') or ''} for c in d['cards'] if c.get('oracle_text')]
json.dump({'note': 'Oracle text only. Text is stable; do not use any support status from this file.', 'cards': rows}, open(sys.argv[2], 'w'), ensure_ascii=False)
print(len(rows))
