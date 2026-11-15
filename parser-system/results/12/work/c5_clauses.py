"""python3 -I c5_clauses.py <out.json>; run from project root. Single-gap C5 pool with clauses+verb."""
import sys,json,re,importlib.util
spec=importlib.util.spec_from_file_location('pools','tools/pools.py'); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
cards=m.load('out/coverage-data.json','/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml')
_,single,_=m.measure(cards,'C5')
json.dump(single,open(sys.argv[1],'w'),indent=1,ensure_ascii=False)
print(len(single)); print(single[0])
