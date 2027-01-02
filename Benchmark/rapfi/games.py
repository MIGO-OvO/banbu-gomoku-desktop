"""Matched continuations from two complex middlegames, using final moves."""
from contextlib import closing
import json
from pathlib import Path
import sys
from run import HERE, Judge, c, engine, positions, setup
sys.path.insert(0, str(HERE/'weights'))
from compare import game, save

PAIRS = [(12,128,12,512), (12,128,12,4096), (12,128,16,128)]

if __name__ == '__main__':
    setup()
    out = Path(sys.argv[1]) if len(sys.argv)>1 else HERE.parent/'local/rapfi/games.jsonl'
    out.parent.mkdir(parents=True,exist_ok=True)
    previous = [json.loads(line) for line in out.read_text('utf8').splitlines()] if out.exists() else []
    done = {g['id'] for g in previous}
    pool = positions()
    with closing(Judge()) as judge:
        for i,key in enumerate(('R0','Q0')):
            for t,m,u,n in PAIRS[::1 if i==0 else -1]:
                a,b = f'{t}t-{m}',f'{u}t-{n}'
                for black in ((a,b) if i==0 else (b,a)):
                    gid = f'{key}/{a}/{b}/{black}'
                    if gid in done:
                        continue
                    with engine('renju',t,m) as left, engine('renju',u,n) as right:
                        row = game({a:left,b:right},'renju',a,b,black,pool[key][1],judge,1000)
                        row.update(id=gid,key=key)
                        save(out,row)
                        print(gid,row['winner'],row['reason'],len(row['history']),flush=True)
