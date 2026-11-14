"""Seam churn: how many commits touched any of the given files in the last N days.

Usage: python3 churn.py <repo> <days> <file> [<file> ...]
Prints one number per file and the number of distinct commits touching any of them.
"""
import subprocess
import sys


def commits(repo, days, paths):
    r = subprocess.run(['git', '-C', repo, 'log', f'--since={days} days ago', '--format=%H', '--', *paths],
                       capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit(f'git log failed: {r.stderr.strip()}')
    return set(r.stdout.split())


def main(repo, days, files):
    for f in files:
        print(f'{len(commits(repo, days, [f])):4}  {f}')
    print(f'{len(commits(repo, days, files)):4}  distinct commits touching any of them')


if __name__ == '__main__':
    main(sys.argv[1], int(sys.argv[2]), sys.argv[3:])
