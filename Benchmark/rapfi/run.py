"""Stage-wise Rapfi AVX2 measurements. Run one search process at a time."""
import argparse
from contextlib import closing, contextmanager
import json
from pathlib import Path
import random
import re
import sys
import win32api
import win32process

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'cross'))
import common as c
from arena import Judge
from monitor_ponder import setup

SOURCES = {'R': ('avx/r28/500/0/r28', 26), 'Q': ('avx/r28/400V-3500/9/avx', 21),
           'S': ('avx/s10/500/5/s10', 22), 'F': ('avx/f18/500/22/f18', 30)}
TABLES = [128, 256, 512, 1024, 2048, 4096]
CLOCKS = [100, 250, 500, 1000, 2000, 3000, 5000, 10000, 15000, 30000]


def positions():
    games = {g['id']: g for g in map(json.loads, (c.HERE2/'results/games.jsonl').read_text('utf8').splitlines())}
    result = {}
    for key, (gid, start) in SOURCES.items():
        game = games[gid]
        history = game['opening'] + [t['side']+' '+t['move'] for t in game['history']]
        for j in range(6 if key in 'RQ' else 1):
            result[key+str(j)] = (game['rule'], history[:len(game['opening'])+start+2*j])
    return result


def available():
    return round(win32api.GlobalMemoryStatusEx()['AvailPhys']/1048576)


def barrier(e, clear=False):
    start = c.now()
    e.send('YXHASHCLEAR' if clear else 'YXSHOWHASHUSAGE')
    while True:
        _, line = e.line(start+60)
        if line.startswith(('ERROR','UNKNOWN')) or 'Unknown Info' in line or 'Failed to allocate' in line:
            raise RuntimeError(line)
        if clear and 'Transposition table cleared' in line:
            return round(1000*(c.now()-start), 2)
        if not clear and 'Transposition table full:' in line:
            return float(line.split()[-1].strip('%'))


@contextmanager
def engine(rule, threads, mib):
    with closing(c.Rapfi(rule, threads, mib)) as e:
        before = available()
        if before < mib+2048:
            raise RuntimeError('Not enough free memory for trial')
        start = c.now()
        e.send('START 15', f'INFO RULE {c.CODE[rule]}', f'INFO THREAD_NUM {threads}',
               f'INFO HASH_SIZE {1024*mib}', 'INFO MAX_DEPTH 96', 'INFO SHOW_DETAIL 2',
               'INFO PONDERING 0', 'INFO TIMEOUT_TURN 200')
        barrier(e)
        e.init = dict(setupMs=round((c.now()-start)*1000,2), availDeltaMiB=before-available())
        e.init['commitMiB'] = round(win32process.GetProcessMemoryInfo(e.p._handle)['PagefileUsage']/1048576,2)
        e.last_limit = 200
        e.search(c.openings()[25], 200, steady=True)
        yield e


def measure(e, key, ms, stage, rep, clear=True, depth=96, nodes=0):
    rule, moves = pool[key]
    assert e.rule == rule
    e.send(f'INFO MAX_DEPTH {depth}', f'INFO MAX_NODE {nodes}', f'INFO TIMEOUT_TURN {ms}')
    e.last_limit = ms
    barrier(e)
    reset = barrier(e, True) if clear else None
    row = e.search(moves, ms, steady=True)
    usage = barrier(e)
    verdict = judge(moves, rule, 'BW'[len(moves)%2], row['move'])
    final = row.get('final','')
    match = re.search(r'Speed (\d+)([KM]?) \| Depth (\d+)-(\d+) .* Node (\d+)([KM]?) ', final)
    if verdict == 'illegal' or not match:
        raise ValueError((key, verdict, final, row['move']))
    def num(i):
        return int(match[i])*{'':1,'K':1000,'M':1000000}[match[i+1]]
    result = dict(stage=stage, rep=rep, key=key, rule=rule, threads=e.cfg['threads'], tt=e.cfg['memoryMiB'],
                  limit=ms, maxDepth=depth, maxNode=nodes, clearMs=reset, currentGenPct=usage,
                  nps=num(1), depth=int(match[3]), selDepth=int(match[4]), nodesFloor=num(5),
                  verdict=verdict, **e.init, **{k:row[k] for k in ('ms','first','move','rss','cpuMs','final','ts')},
                  lastPV=row['frames'][-1] if row['frames'] else None)
    with output.open('a',encoding='utf8') as f:
        print(json.dumps(result,separators=(',',':')),file=f)
    print(stage, rep, key, result['threads'], result['tt'], ms, result['depth'], result['nps'], usage, flush=True)
    return result


def run(stage, t):
    rng = random.Random(c.SEED)
    if stage == 'threads':
        for rep in range(2):
            for key in ('R0','Q0','S0','F0'):
                for threads in rng.sample([4,8,12,16],4):
                    with engine(pool[key][0],threads,128) as e:
                        measure(e,key,1000,stage,rep)
    elif stage == 'tables':
        for rep, key in enumerate('RQ'):
            for mib in rng.sample(TABLES,6):
                if (key,mib) in completed:
                    continue
                with engine('renju',t,mib) as e:
                    measure(e,key+'0',3000,stage,rep)
                    # Same side every two plies. The historical continuation is fixed for all sizes.
                    for mode in (['reuse','reset'] if rep == 0 else ['reset','reuse']):
                        for j in range(1 if mode == 'reset' else 0,6):
                            measure(e,key+str(j),1000,mode,rep,clear=mode=='reset' or j==0)
    elif stage == 'matched':
        # Control for host contention with a fixed node target and balanced order.
        sizes = [128,512,4096]
        for rep in range(3):
            for mib in sizes[rep:]+sizes[:rep]:
                with engine('renju',4,mib) as e:
                    for key in ('R0','Q0'):
                        measure(e,key,30000,stage,rep,nodes=5000000)
    elif stage == 'clock':
        for key in ('R0','Q0'):
            with engine('renju',t,128) as e:
                for ms in rng.sample(CLOCKS,len(CLOCKS)):
                    measure(e,key,ms,stage,0)
    elif stage == 'long':
        for key in ('Q0','R0'):
            for mib in ([4096,512] if key=='Q0' else [512,4096]):
                with engine('renju',t,mib) as e:
                    for ms in (10000,30000):
                        measure(e,key,ms,stage,0)
    elif stage == 'limits':
        for threads in (4,8,12,16):
            with engine('renju',threads,128) as e:
                for key in ('R0','Q0'):
                    for depth, nodes in [(8,0),(12,0),(16,0),(96,100000),(96,500000),(96,2000000)]:
                        measure(e,key,10000,stage,0,depth=depth,nodes=nodes)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('stage', choices=['threads','tables','clock','long','limits','matched'])
    p.add_argument('--threads',type=int,choices=[4,8,12,16],default=12)
    p.add_argument('--out',type=Path,default=HERE.parent/'local'/'rapfi')
    args = p.parse_args()
    setup()
    pool = positions()
    args.out.mkdir(parents=True,exist_ok=True)
    output = args.out/(args.stage+'.jsonl')
    completed = set()
    if output.exists() and args.stage == 'tables':
        from collections import Counter
        previous = [json.loads(line) for line in output.read_text('utf8').splitlines()]
        groups = Counter((r['key'][0],r['tt']) for r in previous)
        if any(n != 12 for n in groups.values()) or any(r['threads'] != args.threads for r in previous):
            p.error('Incomplete cell or incompatible threads, use a fresh directory')
        completed = set(groups)
    elif output.exists():
        p.error(f'{output} already exists')
    with closing(Judge()) as judge:
        run(args.stage,args.threads)
