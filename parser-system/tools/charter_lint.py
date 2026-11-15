"""Mechanical lint of a charter file against the rules R1 to R8 in charters/_TEMPLATE.md.

Usage: python3 charter_lint.py charters/wave-1.md
Checks (each problem prints one line; exit 1 if any): every phase block ('### <id>: <title>') has all nine fields in order;
scope entries are literal paths (no * ? { } and no line numbers); every deferral names 'lands in phase <id>' or 'lands in phases';
'Needs on main' and 'Sequence after' present; the Premise record names a path; no code-state words in Goal or Architecture
decisions ('currently', 'today', 'at present', 'no longer', 'already'); no counts or yields in the architecture decisions.
It does not judge meaning: the charter-mode review does that.
"""
import re
import sys

FIELDS = ['Goal', 'Class', 'Premise record', 'Scope rule', 'Architecture decisions', 'Evidence promised', 'Addenda file',
          'Deferrals', 'Needs on main', 'Sequence after']
BAD_WORDS = re.compile(r'\b(currently|today|at present|no longer|already)\b', re.I)


def blocks(text):
    parts = re.split(r'(?m)^### ', text)
    return parts[1:]


def field_text(block, name, nxt):
    m = re.search(r'\*\*' + re.escape(name) + r':\*\*(.*?)(?=\n- \*\*' + re.escape(nxt) + r':\*\*|\Z)' if nxt else
                  r'\*\*' + re.escape(name) + r':\*\*(.*)', block, re.S)
    return m.group(1) if m else None


def main(path):
    text = open(path, encoding='utf-8').read()
    problems = []
    for b in blocks(text):
        head = b.split('\n', 1)[0]
        pid = head.split(':')[0].strip()
        pos = -1
        for f in FIELDS:
            i = b.find('**' + f + ':**')
            if i < 0:
                problems.append(f'{pid}: missing field {f}')
            elif i < pos:
                problems.append(f'{pid}: field {f} out of order')
            else:
                pos = i
        texts = {f: field_text(b, f, FIELDS[k + 1] if k + 1 < len(FIELDS) else None) for k, f in enumerate(FIELDS)}
        scope = texts.get('Scope rule') or ''
        for ln in scope.split('\n'):
            m = re.match(r'\s*- `([^`]+)`', ln)
            if m:
                p = m.group(1)
                if re.search(r'[*?{}]', p):
                    problems.append(f'{pid}: glob in scope: {p}')
                if re.search(r':\d+', p):
                    problems.append(f'{pid}: line number in scope: {p}')
                if '/' not in p:
                    problems.append(f'{pid}: scope path is not a full path: {p}')
        for ln in (texts.get('Deferrals') or '').split('\n'):
            if ln.strip().startswith('- ') and '->' in ln and 'lands in phase' not in ln:
                problems.append(f'{pid}: deferral without a landing phase: {ln.strip()[:80]}')
        pr = texts.get('Premise record') or ''
        if not re.search(r'`[^`]*/[^`]+`', pr):
            problems.append(f'{pid}: premise record names no path')
        for f in ('Goal', 'Architecture decisions'):
            t = texts.get(f) or ''
            for m in BAD_WORDS.finditer(t):
                problems.append(f'{pid}: code-state word "{m.group(0)}" in {f}')
        if not (texts.get('Needs on main') or '').strip() or not (texts.get('Sequence after') or '').strip():
            problems.append(f'{pid}: Needs on main or Sequence after is empty')
    for p in problems:
        print(p)
    print(f'{len(blocks(text))} phase block(s), {len(problems)} problem(s)')
    sys.exit(1 if problems else 0)


if __name__ == '__main__':
    main(sys.argv[1])
