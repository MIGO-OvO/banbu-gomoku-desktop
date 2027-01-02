"""Verify recorded search routes, time controls and final moves offline."""
import json
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
BENCH = HERE.parents[1]
path = Path(sys.argv[1]) if len(sys.argv)>1 else HERE/'runs.jsonl'
records = [json.loads(line) for line in path.read_text('utf8').splitlines()]
rows = [t for t in records if 'pos' in t]
positions = {p['id']:p for p in json.loads((BENCH/'positions.json').read_text('utf8'))}
clocks = [(1000,None,None), (1000,12000,None), (3000,None,300), (3000,6000,None), (3000,None,None)]
modes = ['ALPHABETA','MCTS']
cases = ['r_opening1','r_middle2','r_win1','r_defense1']
assert [(t['mode'],t['turn'],t['left'],t['requestedStop'],t['pos']) for t in rows] == [
    (mode,*clock,p) for mode in modes for clock in clocks for p in cases]
metadata = [r for r in records if 'warm' in r]
assert len(metadata)==2 and metadata[0]['sha256']==metadata[1]['sha256']
for r in metadata:
    assert 'INFO SEARCH_TYPE '+r['mode'] in r['setup']
    assert all(any(name in line for _,line in r['warm']['frames']) for name in r['sha256'] if name.endswith('lz4'))
checks = ''.join(json.dumps(dict(**positions[t['pos']],v=t['move']))+'\n' for t in rows)
verdicts = subprocess.run(['node',BENCH/'rules.mjs','judge'],input=checks,text=True,stdout=subprocess.PIPE,check=True).stdout.splitlines()
for t,v in zip(rows,verdicts,strict=True):
    p=positions[t['pos']]
    assert v==('win' if p['kind']=='win' else 'ok') and (not p['answers'] or t['move'] in p['answers'])
    assert t['commands']==[f"INFO TIMEOUT_TURN {t['turn']}",f"INFO TIMEOUT_MATCH {60000 if t['left'] else 0}"]+([f"INFO TIME_LEFT {t['left']}"] if t['left'] else [])
    if p['kind'] in ('opening','middle'):
        route='| Visit ' if t['mode']=='MCTS' else '| Depth '
        assert any(line.startswith('MESSAGE Speed') and route in line for _,line in t['frames'])
        assert bool(t['requestedStop'])==bool(t['stop'])
    if t['stop'] is not None:
        assert t['requestedStop'] <= t['stop'] <= t['ms']
for i in range(0,len(rows),4):
    group=rows[i:i+4]
    t=group[0]
    print(t['mode'], t['turn'], t['left'], t['requestedStop'], [r['ms'] for r in group])
print('legal',len(rows),'over nominal turn',sum(t['ms']>t['turn'] for t in rows),'external stops',sum(t['stop'] is not None for t in rows))
