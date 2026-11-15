"""Chief-of-staff tool: add each worker's results/<NN>/map-line.md to the map's 'Decisions so far' if the map does not
already link that ticket.  Usage: python3 merge_map_lines.py <project root>
"""
import glob
import os
import re
import sys


def main(root):
    mp = os.path.join(root, '.scratch/wave1-charter/map.md')
    lines = open(mp, encoding='utf-8').read().split('\n')
    have = set(re.findall(r'\(issues/([^)]+)\)', '\n'.join(lines)))
    pos, on = None, False
    for i, ln in enumerate(lines):
        if ln.startswith('## '):
            on = ln.strip() == '## Decisions so far'
        elif on and ln.startswith('- ['):
            pos = i
    added = []
    for f in sorted(glob.glob(os.path.join(root, 'results/*/map-line.md'))):
        for ln in open(f, encoding='utf-8').read().split('\n'):
            if ln.startswith('- ['):
                m = re.search(r'\(issues/([^)]+)\)', ln)
                if m and m.group(1) not in have:
                    have.add(m.group(1))
                    added.append(ln.rstrip())
    if added:
        lines[pos + 1:pos + 1] = added
        open(mp, 'w', encoding='utf-8', newline='\n').write('\n'.join(lines))
    print(f'added {len(added)} line(s)')


if __name__ == '__main__':
    main(sys.argv[1])
