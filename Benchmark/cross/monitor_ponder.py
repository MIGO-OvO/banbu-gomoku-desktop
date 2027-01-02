"""Paired latency, depth and tactics trials on the packaged Windows engine."""
import argparse
from contextlib import closing
import csv
import json
import random
from statistics import median
import win32process
import common as c


def replay():
    """Check the second PV move against the next played move, without rerunning engines."""
    source = c.HERE2 / 'results/games.jsonl'
    with (c.OUT / 'monitor-replay.csv').open('w', encoding='utf8', newline='') as stream:
        writer = csv.writer(stream, lineterminator='\n')
        writer.writerow(['game', 'rule', 'ms', 'ply', 'played', 'prediction', 'actual', 'hit'])
        for line in source.read_text('utf8').splitlines():
            game = json.loads(line)
            if (game['rap'] != 'avx' or game['visits'] or game['reason'] != 'win'
                    or not 500 <= game['ms'] <= 5000):
                continue
            history = game['history']
            for ply, (turn, reply) in enumerate(zip(history, history[1:]), len(game['opening']) + 1):
                if turn['model'] != 'avx':
                    continue
                last = turn.get('last')
                pv = last[1].get('moves', []) if last else []
                prediction = pv[1] if len(pv) > 1 and pv[0] == turn['move'] else ''
                writer.writerow([game['id'], game['rule'], game['ms'], ply, turn['move'],
                                 prediction, reply['move'], int(prediction == reply['move'])])


def setup():
    c.RDIR = c.ROOT / 'src-tauri/resources/engines/rapfi'
    c.EXE = c.RDIR / c.EXE.name
    files = json.loads((c.ROOT / 'scripts/desktop-engines.manifest.json').read_text('utf8'))['rapfi']['outputs']
    for name, sha in files.items():
        if c.digest(c.RDIR / name) != sha:
            raise ValueError(f'Rapfi checksum mismatch: {name}')


def turn(engine, moves, ms, background=False):
    if background:
        win32process.SetPriorityClass(engine.p._handle, win32process.BELOW_NORMAL_PRIORITY_CLASS)
    try:
        engine.send('START 15')
        return engine.search(moves, ms, steady=True)
    finally:
        if background:
            win32process.SetPriorityClass(engine.p._handle, win32process.NORMAL_PRIORITY_CLASS)


def tactics():
    """Isolate the effect of a correct prediction on the existing reference positions."""
    proofs = json.loads((c.HERE2 / 'results/proofs.json').read_text('utf8'))
    rng = random.Random(c.SEED)
    with (c.OUT / 'monitor-tactics.csv').open('w', encoding='utf8', newline='') as stream:
        writer = csv.writer(stream, lineterminator='\n')
        writer.writerow(['rule', 'pos', 'kind', 'mode', 'bgMove', 'bgMs', 'bgCpuMs', 'move',
                         'ms', 'cpuMs', 'depth', 'hit', 'withProof'])
        for rule in c.CODE:
            with closing(c.Rapfi(rule, 12, 128)) as engine:
                engine.search(c.openings()[-1], 500)
                for p in c.CASES:
                    if p['rule'] != rule or not p['answers']:
                        continue
                    extra = {r['move'] for r in proofs if r['pos'] == p['id'] and r['status'] == 'proved'}
                    for mode in rng.sample(['off', 'same'], 2):
                        engine.reset()
                        bg = turn(engine, p['moves'], 1000, True) if mode == 'same' else {}
                        fg = turn(engine, p['moves'], 500)
                        hit = fg['move'] in p['answers']
                        writer.writerow([rule, p['id'], p['kind'], mode, bg.get('move'), bg.get('ms', 0),
                                         bg.get('cpuMs', 0), fg['move'], fg['ms'], fg['cpuMs'], fg['depth'],
                                         int(hit), int(hit or fg['move'] in extra)])
                    print(rule, p['id'], flush=True)


def run():
    rng = random.Random(c.SEED)
    rows = []
    for rule in c.CODE:
        with closing(c.Rapfi(rule, 8, 128)) as engine:
            engine.search(c.openings()[-1], 500)
            for index, opening in enumerate(c.openings()[:8]):
                turn_order = ['off', 'same', 'other']
                rng.shuffle(turn_order)
                # Pair the same three-stone position with a different third move from the pool.
                parent = opening[:2]
                alternate = next(x for x in c.openings() if x[:2] == parent and x != opening)
                for mode in turn_order:
                    engine.reset()
                    prev = turn(engine, parent, 500)
                    bg = turn(engine, opening if mode == 'same' else alternate, 1000, True) if mode != 'off' else {}
                    fg = turn(engine, opening, 500)
                    rows.append(dict(rule=rule, index=index, mode=mode, moves=' '.join(opening),
                                     alternate=alternate[-1], prev=prev['move'], bgMove=bg.get('move'),
                                     bgCpuMs=bg.get('cpuMs', 0), bgMs=bg.get('ms', 0), bgDepth=bg.get('depth'),
                                     **{k: fg[k] for k in ('move', 'depth', 'first', 'ms', 'cpuMs', 'rss', 'speed')}))
                    print(rule, index, mode, fg['depth'], fg['first'], flush=True)
    path = c.OUT / 'monitor-ponder.csv'
    with path.open('w', encoding='utf8', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=rows[0], lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)
    for mode in ['off', 'same', 'other']:
        print(mode, {key: median(float(r[key]) for r in rows if r['mode'] == mode)
                     for key in ['first', 'ms', 'depth', 'cpuMs', 'bgCpuMs', 'bgMs', 'rss']})
    print(path)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--replay', action='store_true', help=replay.__doc__)
    modes.add_argument('--tactics', action='store_true', help=tactics.__doc__)
    args = parser.parse_args()
    if args.replay:
        replay()
    else:
        setup()
        if args.tactics:
            tactics()
        else:
            run()
