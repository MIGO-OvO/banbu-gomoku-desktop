"""Check same-root pairing, legal play and raw pondering evidence, then summarize."""
import json
from pathlib import Path
import re
from statistics import median
import subprocess
import sys

from native import CASES, HERE, c


def verify(path):
    rows = [json.loads(line) for line in path.read_text('utf8').splitlines()]
    assert len(rows) == 2 * len(CASES)
    by_id = {(r['game'], r['on']): r for r in rows}
    pairs, checks = [], []
    for name, ply in CASES:
        off, on = [by_id['avx/'+name, mode] for mode in [0, 1]]
        assert off['ply'] == on['ply'] == ply
        assert all(off[k] == on[k] for k in ('moves','previous','reply','rule'))
        assert not off['background'] and on['bgCpuMs'] > 0
        pv = [text for ms,text in on['background'] if ms<=0 and text.startswith('MESSAGE [Pondering] Depth')]
        assert pv and any('MESSAGE [Pondering] Speed' in text for _,text in on['background'])
        # Rapfi's text coordinates include I. The recorded game uses GTP coordinates.
        raw = pv[-1].split('|')[-1].split()[0]
        predicted = c.ABC[ord(raw[0])-ord('A')] + raw[1:]
        on['hit'] = predicted == on['reply']
        for row in (off,on):
            assert row['firstMs'] == row['frames'][0][0] and 0<=row['firstMs']<=row['ms']
            row['finalDepth'] = int(re.search(r'Depth (\d+)',row['final'])[1])
            row['totalCpuMs'] = row['cpuMs'] + row['bgCpuMs']
            moves = []
            for vertex in [m[2:] for m in row['moves']] + [row['previous'],row['reply'],row['move']]:
                side = 'W' if len(moves)%2 else 'B'
                checks.append(json.dumps(dict(moves=moves,rule=row['rule'],side=side,v=vertex)))
                moves.append(side+' '+vertex)
        pairs.append((off,on))
    judge = subprocess.run(['node',c.HERE/'rules.mjs','judge'],input='\n'.join(checks)+'\n',
                           text=True,capture_output=True,check=True)
    assert judge.stdout.splitlines() == ['ok']*len(checks)
    print('legal plies',len(checks),'prediction hits',sum(b['hit'] for a,b in pairs),
          'same final move',sum(a['move']==b['move'] for a,b in pairs))
    for key in ('bgCpuMs','cpuMs','totalCpuMs','firstMs','ms','finalDepth'):
        delta = sorted(b[key]-a[key] for a,b in pairs)
        print(key,'off/on',*[median(x[i][key] for x in pairs) for i in (0,1)],
              'median delta',round(median(delta),3),'sorted deltas',[round(d,3) for d in delta])


if __name__ == '__main__':
    verify(Path(sys.argv[1]) if len(sys.argv)>1 else HERE/'results.jsonl')
