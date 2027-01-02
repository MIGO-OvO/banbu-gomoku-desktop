"""Single-thread, in-process Rapfi value timing with verification against shipped AVX2."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import re
import shutil
from statistics import median
import subprocess
import tempfile

from compare import HERE, MODES, c, prepare


def run_case(exe, row, cwd):
    mode, rule = row['cfg']['model'], row['cfg']['rule']
    board = ' '.join(f"{c.ABC.index(m[2])},{int(m[3:])-1},{1 if m[0]=='B' else 2}" for m in row['moves'])
    commands = ['ABOUT','START 15', f'INFO RULE {c.CODE[rule]}', 'INFO THREAD_NUM 1', 'INFO PONDERING 0',
                f'YXBOARD {board} DONE', 'TRACESEARCH', 'END']
    reference = subprocess.run([c.EXE], cwd=cwd, input='\n'.join(commands)+'\n', stdout=-1, stderr=-2,
                               creationflags=subprocess.CREATE_NO_WINDOW, timeout=30, text=True, encoding='utf8', check=True)
    official = [x for x in reference.stdout.splitlines() if 'Eval[Black]' in x]
    result = subprocess.run([exe], cwd=cwd, input='\n'.join(commands)+'\n', stdout=-1, stderr=-2,
                            creationflags=subprocess.CREATE_NO_WINDOW, timeout=30, text=True, encoding='utf8')
    lines = result.stdout.splitlines()
    if result.returncode or any(x.startswith(('ERROR','UNKNOWN')) for x in lines):
        raise ValueError(result.stdout)
    samples = []
    for line in lines:
        if line.startswith('MESSAGE MICRO '):
            rep, kind, count, steps, ns, checksum, root = map(int, line.split()[2:])
            samples.append(dict(rep=rep, kind=kind, count=count, steps=steps, ns=ns, checksum=checksum, root=root))
    trace = [x for x in lines if 'Eval[Black]' in x]
    assert trace and len(trace) == len(row['trace']), result.stdout
    def static(text):
        return int(re.search(r'Eval\[Black\]: (-?\d+)',text)[1])
    expected = static(official[0])
    assert static(trace[0]) == expected, (row['key'], trace, official)
    assert len(samples) == (28 if mode=='mix9svq' else 21), result.stdout
    moves = next(x.split()[2:] for x in lines if x.startswith('MESSAGE MICROMOVES '))
    assert all(s['root']==expected*(-1 if len(row['moves'])%2 else 1) for s in samples)
    assert len({s['checksum'] for s in samples if s['kind'] in (1, 2)}) == 1
    assert all(s['checksum']==s['steps']*s['root'] for s in samples if s['kind']==3)
    assert all(s['count']==len(moves) and s['ns']>0 for s in samples)
    return dict(key=row['key'], rule=rule, model=mode, about=next(x for x in lines if x.startswith('name=')),
                candidates=moves, trace=trace, official=official, samples=samples)


def summary(data):
    assert len(data)==12 and len({(row['key'],row['model']) for row in data})==12
    print('Nanoseconds: fixed root, move/undo, move/evaluate/undo, optional move/direct NNUE/undo')
    candidates = {}
    results = defaultdict(list)
    for row in data:
        key = row['key']
        assert row['trace'][0]==row['official'][0]
        assert len({s['checksum'] for s in row['samples'] if s['kind'] in (1,2)})==1
        assert all(s['checksum']==s['steps']*s['root'] for s in row['samples'] if s['kind']==3)
        assert candidates.setdefault(key,row['candidates']) == row['candidates']
        raw = {(s['kind'],s['rep']):s['ns']/s['steps'] for s in row['samples']}
        kinds = (3, 0, 1, 2) if row['model']=='mix9svq' else (3, 0, 1)
        metrics = [median(raw[k,i] for i in range(7)) for k in kinds]
        results[row['model']].append(metrics)
        print(row['model'], key, [round(x,2) for x in metrics])
    table = []
    for mode, groups in results.items():
        assert len(groups)==4
        values = [round(median(x),2) for x in zip(*groups)]
        print(mode, 'median', values)
        table.append('| ' + mode + ' | ' + ' | '.join(f'{v:.2f}' for v in values) + (' | —' if len(values)==3 else '') + ' |')
    return '\n'.join(table)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--exe', type=Path)
    p.add_argument('--out', type=Path, default=HERE/'results/micro.jsonl')
    p.add_argument('--report', action='store_true', help='Refresh the table in README.md from measured rows')
    args = p.parse_args()
    if args.exe:
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            prepare(folder)
            for mode in MODES:
                if mode != '220723':
                    shutil.copy(c.RDIR/'model210901.bin', folder/mode)
                if mode == 'mix9svq':
                    for f in c.RDIR.glob('*.lz4'):
                        shutil.copy(f, folder/mode)
            roots = [json.loads(x) for x in (HERE/'results/roots.jsonl').read_text('utf8').splitlines()]
            data = [run_case(args.exe.resolve(), row, folder/row['cfg']['model']) for row in roots]
            table = summary(data)
            with args.out.open('x', encoding='utf8', newline='\n') as stream:
                for row in data:
                    print(json.dumps(row,separators=(',',':')),file=stream)
    else:
        table = summary([json.loads(x) for x in args.out.read_text('utf8').splitlines()])
    if args.report:
        readme = HERE/'README.md'
        text = readme.read_text('utf8')
        start, end = '<!-- micro-start -->', '<!-- micro-end -->'
        assert text.count(start)==text.count(end)==1
        readme.write_text(text.split(start)[0]+start+'\n\n| 配置 | 固定盘面评估 | 落子撤销 | 落子、评估、撤销 | 落子、直调 NNUE、撤销 |\n| --- | ---: | ---: | ---: | ---: |\n'+table+'\n\n'+end+text.split(end)[1], 'utf8', newline='\n')
