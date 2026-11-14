"""Usage test: python3 -I tools/tests/test_fix_order.py  (stdlib only)."""
import json, os, subprocess, sys, tempfile

TOOL = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'fix_order.py')


def card(name, handlers, supported=False):
    return {'card_name': name, 'supported': supported, 'gap_details': [{'handler': h} for h in handlers]}


cards = [card('A', ['h1']), card('A', ['h1']),  # same name, distinct entries: both count
         card('B', ['h1', 'h2']), card('C', ['h2']), card('D', [], True)]
with tempfile.TemporaryDirectory() as d:
    p = os.path.join(d, 'c.json')
    json.dump({'cards': cards}, open(p, 'w'))
    out = subprocess.run([sys.executable, '-I', TOOL, p], capture_output=True, text=True, check=True).stdout
assert 'unsupported cards with gap info: 4' in out, out
assert '+   2 cum     2  h1' in out, out
assert '+   2 cum     4  h2' in out, out  # C and B (B needs h1 and h2)
print('ok')
