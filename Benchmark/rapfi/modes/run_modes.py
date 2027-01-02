"""Run native Rapfi search/time-control probes without changing config.toml."""
from contextlib import closing
import json
from pathlib import Path
import re
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / 'cross'))
import common as c
from common import ABC, BYID, Rapfi, digest, now, process, props, vertex
from monitor_ponder import setup as verify_package


def search(engine, pos, turn, left=None, stop=None):
    moves = BYID[pos]['moves']
    board = ' '.join(f"{ABC.index(m[2])},{int(m[3:])-1},{1 if m[0]=='B' else 2}" for m in moves)
    setup = [f'INFO TIMEOUT_TURN {turn}', f'INFO TIMEOUT_MATCH {60000 if left is not None else 0}']
    if left is not None:
        setup.append(f'INFO TIME_LEFT {left}')
    # setTimeControl resets timeLeft whenever either TIMEOUT option changes.
    engine.send(*setup, 'YXHASHCLEAR')
    log = []
    while True:
        _, line = engine.line(now()+10)
        log.append(line)
        if line.startswith(('ERROR', 'UNKNOWN')) or 'Unknown Info' in line:
            raise RuntimeError(line)
        if 'Transposition table cleared' in line:
            break
    cpu, _ = process(engine.p._handle)
    start = now()
    engine.send('YXBOARD '+board+' DONE', 'YXNBEST 1')
    frames, stopped = [], None
    while True:
        deadline = start + (stop if stop and stopped is None else turn+5000)/1000
        try:
            stamp, line = engine.line(deadline)
        except TimeoutError:
            if not stop or stopped is not None:
                raise
            engine.send('STOP')
            stopped = round((now()-start)*1000, 3)
            continue
        if line.startswith(('ERROR','UNKNOWN')) or 'Unknown Info' in line:
            raise RuntimeError(line)
        if re.fullmatch(r'\d+,\d+', line):
            return dict(pos=pos, turn=turn, left=left, requestedStop=stop, stop=stopped, move=vertex(line),
                        **props(engine.p,cpu,start,stamp), commands=setup, log=log, frames=frames)
        frames.append([round((stamp-start)*1000,3),line])


def main():
    verify_package()
    result = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parents[1] / 'local/rapfi-modes.jsonl'
    result.parent.mkdir(exist_ok=True, parents=True)
    with result.open('x', encoding='utf8', newline='\n') as f:
        for mode in ['ALPHABETA', 'MCTS']:
            with closing(Rapfi('renju',8,128)) as engine:
                setup = ['START 15', 'INFO RULE 2', 'INFO SEARCH_TYPE '+mode, 'INFO THREAD_NUM 8',
                         'INFO HASH_SIZE 131072', 'INFO MAX_DEPTH 96', 'INFO SHOW_DETAIL 2']
                engine.send(*setup)
                warm = search(engine, 'r_opening2', 250)
                record = dict(mode=mode, setup=setup, startup=engine.log, warm=warm,
                              sha256={p.name:digest(p) for p in [c.EXE,c.RDIR/'config.toml',*sorted(c.RDIR.glob('*renju*.lz4'))]})
                print(json.dumps(record, separators=(',',':')), file=f, flush=True)
                for turn,left,stop in [(1000,None,None),(1000,12000,None),(3000,None,300),(3000,6000,None),(3000,None,None)]:
                    for pos in ['r_opening1','r_middle2','r_win1','r_defense1']:
                        row=search(engine,pos,turn,left,stop)
                        print(json.dumps(dict(mode=mode,**row),separators=(',',':')),file=f,flush=True)
                        print(mode,turn,left,stop,pos,row['ms'],row['move'],flush=True)


if __name__=='__main__':
    main()
