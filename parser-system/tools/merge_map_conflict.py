"""Merge the 'Decisions so far' lines of Syncthing conflict copies of map.md back into map.md, then delete the copies.

Usage: python3 merge_map_conflict.py <wave dir>      (the folder holding map.md)
Only lines starting with '- [' inside '## Decisions so far' are merged; a line is added when no line in map.md links the
same ticket file. Conflict copies and Syncthing temp files are removed after a successful merge.
"""
import glob
import os
import re
import sys


def decisions(lines):
    out, on = [], False
    for ln in lines:
        if ln.startswith('## '):
            on = ln.strip() == '## Decisions so far'
            continue
        if on and ln.startswith('- ['):
            out.append(ln.rstrip('\n'))
    return out


def link(ln):
    m = re.search(r'\(issues/([^)]+)\)', ln)
    return m.group(1) if m else ln


def main(d):
    mp = os.path.join(d, 'map.md')
    lines = open(mp, encoding='utf-8').read().split('\n')
    have = {link(x) for x in decisions(lines)}
    added = []
    for cp in sorted(glob.glob(os.path.join(d, 'map.sync-conflict-*.md'))):
        for ln in decisions(open(cp, encoding='utf-8').read().split('\n')):
            if link(ln) not in have:
                have.add(link(ln))
                added.append(ln)
    if added:
        idx = max(i for i, ln in enumerate(lines) if ln.startswith('- [') and i < len(lines))
        # insert after the last Decisions line
        pos = None
        on = False
        for i, ln in enumerate(lines):
            if ln.startswith('## '):
                on = ln.strip() == '## Decisions so far'
            elif on and ln.startswith('- ['):
                pos = i
        lines[pos + 1:pos + 1] = added
        open(mp, 'w', encoding='utf-8', newline='\n').write('\n'.join(lines))
    for f in glob.glob(os.path.join(d, 'map.sync-conflict-*.md')) + glob.glob(os.path.join(d, '.syncthing.map.md.tmp')):
        os.remove(f)
    print(f'merged {len(added)} decision line(s); removed conflict copies')


if __name__ == '__main__':
    main(sys.argv[1])
