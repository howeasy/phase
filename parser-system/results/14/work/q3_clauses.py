"""Usage (from project root): python3 -I results/14/work/q3_clauses.py <out.json>. Q3 single-gap cards with gap clause."""
import sys,json,importlib.util
spec=importlib.util.spec_from_file_location('pools','tools/pools.py'); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
cards=m.load('out/coverage-data.json','/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml')
_,single,_=m.measure(cards,'Q3')
json.dump(single,open(sys.argv[1],'w'),indent=1,ensure_ascii=False)
print(len(single))
