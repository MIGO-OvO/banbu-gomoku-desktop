"""Audit raw measurements, replay continuations and print comparison tables."""
from collections import Counter
from contextlib import closing
import csv
import json
from pathlib import Path
import re
from statistics import mean, median
import sys
from run import CLOCKS, TABLES, HERE, Judge, positions
from games import PAIRS

folder = Path(sys.argv[1]) if len(sys.argv)>1 else HERE/'results'

def load(name):
    return [json.loads(line) for line in (folder/(name+'.jsonl')).read_text('utf8').splitlines()]

rows = [r for name in ['threads','tables','limits','clock','long','matched'] for r in load(name)]
roots = positions()

def select(**kw):
    return [x for x in rows if all(x[k] == v for k,v in kw.items())]


def verify():
    with (folder/'locality.csv').open(encoding='ascii') as source:
        samples = list(csv.DictReader(source))
    sizes = (8,32,64,80,96,128,256,512)
    assert sorted((int(r['rep']),int(r['mib'])) for r in samples)==[(i,m) for i in range(3) for m in sizes]
    for r in samples:
        count = int(r['mib'])*16384
        assert int(r['loads'])==max(4194304,count)+831 and 0<int(r['checksum'])<count and float(r['nsPerLoad'])>0
    print('locality ns', {m:median(float(r['nsPerLoad']) for r in samples if int(r['mib'])==m) for m in sizes})
    expected = Counter(threads=32,tables=12,reuse=72,reset=60,clock=20,long=8,limits=48,matched=18)
    assert Counter(x['stage'] for x in rows)==expected
    assert len({tuple(x[k] for k in ('stage','key','rep','tt','threads','limit','maxDepth','maxNode')) for x in rows})==len(rows)
    for key in ['R0','Q0']:
        assert sorted(x['limit'] for x in select(stage='clock',key=key))==CLOCKS
        assert sorted(x['tt'] for x in select(stage='tables',key=key))==TABLES
        for m in (128,512,4096):
            assert len(select(stage='matched',tt=m,key=key))==3
            for ms in [10000,30000]:
                assert len(select(stage='clock' if m==128 else 'long',key=key,limit=ms,tt=m))==1
    with closing(Judge()) as judge:
        for x in rows:
            rule,moves=roots[x['key']]
            assert rule==x['rule'] and 0<=x['first']<=x['ms'] and 0<=x['currentGenPct']<=100
            assert x['verdict']==judge(moves,rule,'BW'[len(moves)%2],x['move']) in ('ok','win')
            assert x['depth']==int(re.search(r'Depth (\d+)',x['final'])[1])
            if 'commitMiB' in x:
                assert x['commitMiB'] >= x['tt']
            if x['maxNode']:
                assert x['nodesFloor'] >= x['maxNode']
            if x['maxDepth']<96:
                assert x['depth']==x['maxDepth']
            assert (x['clearMs'] is None)==(x['stage']=='reuse' and x['key'][1]!='0')
        games=load('games')
        expected_ids=set()
        for t,m,u,n in PAIRS:
            a,b=f'{t}t-{m}',f'{u}t-{n}'
            for key in ('R0','Q0'):
                for black in (a,b):
                    expected_ids.add(f'{key}/{a}/{b}/{black}')
        assert len(games)==len(expected_ids)==len({g['id'] for g in games})
        for g in games:
            assert g['id'] in expected_ids and g['rule']=='renju' and g['ms']==1000
            assert g['id']=='/'.join(g[k] for k in ('key','model','rap','black'))
            moves=g['opening'].copy()
            assert moves==roots[g['key']][1] and g['history']
            assert [f"{cfg['threads']}t-{cfg['memoryMiB']}" for cfg in g['configs']]==[g['model'],g['rap']]
            for i,move in enumerate(moves):
                assert move[0]=='BW'[i%2] and judge(moves[:i],g['rule'],move[0],move[2:])=='ok'
            white=next(v for v in (g['model'],g['rap']) if v!=g['black'])
            for i,h in enumerate(g['history']):
                side='BW'[len(moves)%2]
                assert h['side']==side and h['model']==(g['black'] if side=='B' else white)
                result=judge(moves,g['rule'],side,h['move'])
                if i+1<len(g['history']):
                    assert result=='ok'
                else:
                    assert result==g['reason'] in ('win','draw')
                    assert g['winner']==(h['model'] if result=='win' else None)
                moves.append(side+' '+h['move'])
    print('verified',len(rows),'roots,',len(games),'games')
    for a,b in sorted({(g['model'],g['rap']) for g in games}):
        group=[g for g in games if (g['model'],g['rap'])==(a,b)]
        print(a,b,Counter(g['winner'] or 'draw' for g in group))
    turns=[h for g in games for h in g['history']]
    print('plies',len(turns),'over 1s',sum(h['ms']>1000 for h in turns),'over 1050ms',sum(h['ms']>1050 for h in turns))
    print('max ms',max(h['ms'] for h in turns),'under 500ms',sum(h['ms']<500 for h in turns))
    for name in sorted(set(h['model'] for h in turns)):
        seq=[h for h in turns if h['model']==name]
        print(name,len(seq),round(mean(h['ms'] for h in seq),1),round(median(h['ms'] for h in seq),1))


def efficiency(seq):
    return round(sum(x['nodesFloor'] for x in seq)/sum(x['cpuMs'] for x in seq),1)


def summary():
    for t in (4,8,12,16):
        seq=select(threads=t,stage='threads')
        print('threads',t,median(x['nps'] for x in seq),median(x['depth'] for x in seq),
              round(sum(x['cpuMs'] for x in seq)/sum(x['ms'] for x in seq),2),efficiency(seq))
        print('depth/node ms', [round(median(x['ms'] for x in select(threads=t,stage='limits',maxDepth=d,maxNode=k)))
              for d,k in [(8,0),(12,0),(16,0),(96,100000),(96,500000),(96,2000000)]])
    for m in TABLES:
        cold=select(tt=m,stage='tables')
        reset=select(tt=m,stage='reset')
        reuse=[select(tt=m,stage='reuse',key=x['key'])[0] for x in reset]
        d=[x['depth']-y['depth'] for x,y in zip(reuse,reset)]
        print('table',m,*(round(median(x[k] for x in cold),2) for k in ['setupMs','commitMiB','nps','depth','currentGenPct']),
              round(median(x['clearMs'] for x in reset),1),*[mean(x['depth'] for x in seq) for seq in [reuse,reset]],
              sum(i>0 for i in d),sum(i==0 for i in d),sum(i<0 for i in d),efficiency(reuse+reset))
    for m in (128,512,4096):
        seq=select(stage='matched',tt=m)
        assert all(x['threads']==4 and x['maxNode']==5000000 for x in seq)
        print('matched by root',m,[median(x['ms'] for x in seq if x['key']==key) for key in ('R0','Q0')])
        print('matched',m,median(x['ms'] for x in seq),efficiency(seq),median(x['depth'] for x in seq),Counter(x['move'] for x in seq))
    timed=[x for x in rows if x['stage'] not in ('limits','matched')]
    print('timed',len(timed),'over',sum(x['ms']>x['limit'] for x in timed),'max excess',max(x['ms']-x['limit'] for x in timed))
    for key in ('R0','Q0'):
        for x in sorted(select(key=key,stage='clock')+select(key=key,stage='long'),key=lambda r:(r['limit'],r['tt'])):
            print(key,x['limit'],x['tt'],round(x['ms']),x['depth'],x['move'],x['currentGenPct'])


if __name__=='__main__':
    verify()
    summary()
