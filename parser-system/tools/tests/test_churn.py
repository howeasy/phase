"""Usage test: python3 -I tools/tests/test_churn.py  (needs git; builds a throwaway repo)."""
import os, subprocess, sys, tempfile

TOOL = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'churn.py')
env = dict(os.environ, GIT_AUTHOR_NAME='t', GIT_AUTHOR_EMAIL='t@t', GIT_COMMITTER_NAME='t', GIT_COMMITTER_EMAIL='t@t')


def git(d, *a):
    subprocess.run(['git', '-C', d, *a], check=True, capture_output=True, env=env)


with tempfile.TemporaryDirectory() as d:
    git(d, 'init', '-q')
    for f, n in (('a.rs', 1), ('a.rs', 2), ('b.rs', 3)):
        open(os.path.join(d, f), 'a').write(f'{n}\n')
        git(d, 'add', '.')
        git(d, 'commit', '-qm', str(n))
    run = lambda *a: subprocess.run([sys.executable, '-I', TOOL, d, *a], capture_output=True, text=True)
    out = run('14', 'a.rs', 'b.rs').stdout
    assert '   2  a.rs' in out and '   1  b.rs' in out and '   3  distinct' in out, out
    assert run('14', 'nope.rs').stdout.startswith('   0  nope.rs')
    bad = subprocess.run([sys.executable, '-I', TOOL, d + '/missing', '14', 'a.rs'], capture_output=True, text=True)
    assert bad.returncode != 0, 'git failure must not look like zero churn'
print('ok')
