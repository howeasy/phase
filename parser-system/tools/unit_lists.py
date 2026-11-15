"""Extract the three wave-1 unit card lists from the cut workers' premise files into plain name lists (one per line).

Usage: python3 unit_lists.py <results dir> <out dir>
R4: rows of results/26/premise-R4.md table whose last column is 'in'. P3: bullets under 'Unit card list' of premise-P3.md
(name before ' ('). DE1: the 'Cut candidates (N):' line of premise-damage-event.md, semicolon separated.
"""
import os
import re
import sys


def r4(path):
    out = []
    for ln in open(path, encoding='utf-8'):
        m = re.match(r'\|\s*\d+\s*\|\s*([^|]+?)\s*\|[^|]*\|\s*in\s*\|', ln)
        if m:
            out.append(m.group(1))
    return out


def p3(path):
    out, on = [], False
    for ln in open(path, encoding='utf-8'):
        if ln.startswith('## Unit card list'):
            on = True
            continue
        if on and ln.startswith('## '):
            break
        m = re.match(r'- (.+?) \(', ln)
        if on and m:
            out.append(m.group(1))
    return out


def de1(path):
    for ln in open(path, encoding='utf-8'):
        m = re.match(r'Cut candidates \(\d+\):\s*(.*?)\.?\s*$', ln)
        if m:
            return [x.strip() for x in m.group(1).split(';') if x.strip()]
    return []


def main(res, out):
    os.makedirs(out, exist_ok=True)
    for unit, names in (('R4', r4(res + '/26/premise-R4.md')), ('P3', p3(res + '/27/premise-P3.md')),
                        ('DE1', de1(res + '/28/premise-damage-event.md'))):
        open(os.path.join(out, unit + '.txt'), 'w', encoding='utf-8').write('\n'.join(names) + '\n')
        print(unit, len(names))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
