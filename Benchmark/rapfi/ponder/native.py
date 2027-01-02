"""Paired native Rapfi automatic pondering with a real TURN transition."""
from contextlib import closing
import json
from pathlib import Path
import random
import re
import sys
import time

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / 'cross'))
import common as c
from monitor_ponder import setup

# Historical plies immediately before Rapfi blocked a four. The follow-up is fixed
# from the game, independently of the current engine's principal variation.
CASES = [('r10/500/22/r10',9), ('r28/500/17/r28',13), ('r10/1000/3/avx',14),
         ('f10/100/0/f10',7), ('f10/500/6/f10',21), ('f10/500/5/f10',23),
         ('s10/250/0/s10',9), ('s18/500/3/s18',23), ('s10/500/22/s10',27)]


def run(game, ply, on):
    all_moves = game['opening'] + [m['side']+' '+m['move'] for m in game['history']]
    moves = all_moves[:ply]
    expected, reply = [m[2:] for m in all_moves[ply:ply+2]]
    with closing(c.Rapfi(game['rule'], 8, 128)) as e:
        e.search(c.openings()[0], 100)
        e.reset()
        e.send(f'INFO PONDERING {on}')
        prev = e.search(moves, 1000, steady=True)
        bg_start = c.now()
        cpu0 = c.process(e.p._handle)[0]
        if prev['move'] != expected:
            raise RuntimeError((game['id'],expected,prev['move']))
        time.sleep(1)
        cpu1 = c.process(e.p._handle)[0]
        start = c.now()
        e.send(f'TURN {c.ABC.index(reply[0])},{int(reply[1:])-1}')
        frames, info, background = [], {}, []
        final = None
        while True:
            stamp, line = e.line(start+6)
            ms = round(1000*(stamp-start),3)
            if line.startswith('MESSAGE [Pondering]') or ms<0:
                background.append([ms,line])
                continue
            if line.startswith(('ERROR','UNKNOWN')):
                raise RuntimeError(line)
            if line.startswith('INFO '):
                _, key, value = line.split(' ',2)
                if key=='PV' and value=='DONE':
                    if info.get('BESTLINE'):
                        frames.append([ms,info])
                    info = {}
                else:
                    info[key] = value
            elif line.startswith('MESSAGE Speed'):
                final = line
            elif re.fullmatch(r'\d+,\d+',line):
                cpu2 = c.process(e.p._handle)[0]
                break
        return dict(game=game['id'], rule=game['rule'],ply=ply,on=on,moves=moves,
                    previous=prev['move'], previousMs=prev['ms'], prevPV=prev['frames'][-1:] or None,
                    reply=reply, waitMs=round((start-bg_start)*1000,3), bgCpuMs=cpu1-cpu0,
                    firstMs=frames[0][0] if frames else None, ms=ms, cpuMs=cpu2-cpu1,
                    move=c.vertex(line), depth=int(frames[-1][1]['DEPTH']) if frames else None,
                    final=final, frames=frames, background=background)


def main(path):
    setup()
    games = {g['id']:g for g in map(json.loads,(c.HERE2/'results/games.jsonl').read_text('utf8').splitlines())}
    rng = random.Random(c.SEED)
    with path.open('x',encoding='utf8') as out:
        for name, ply in rng.sample(CASES,len(CASES)):
            for on in rng.sample([0,1],2):
                row = run(games['avx/'+name],ply,on)
                print(json.dumps(row,separators=(',',':')),file=out,flush=True)
                print(name,on,row['bgCpuMs'],row['ms'],row['depth'],flush=True)


if __name__ == '__main__':
    main(Path(sys.argv[1]) if len(sys.argv)>1 else HERE/'rerun.jsonl')
