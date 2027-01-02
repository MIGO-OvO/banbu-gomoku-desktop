"""Compare official, binary-compatible classical models and the packaged NNUE."""
import argparse
from contextlib import ExitStack, closing
import json
from pathlib import Path
import queue
import re
import subprocess
import sys
import tempfile
import threading
import time

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from run import c, Judge, setup, positions, barrier

REV = '918b757a129258e9e765f77fe17d507c2bb1a60b'
SHA = '834889c21f4ca859d30acdc6864f30fa73c5326714ea7e9bfb44075a7099ce33'
MODES = ('210901', '220723', 'mix9svq')


def prepare(folder):
    setup()
    extra = c.WORK / 'rapfi/weight-compare/model220723.bin'
    if not extra.exists():
        extra.parent.mkdir(parents=True, exist_ok=True)
        url = f'https://raw.githubusercontent.com/dhbloo/rapfi-networks/{REV}/classical/{extra.name}'
        subprocess.run(['curl.exe', '-fLsS', '--retry', '2', url, '-o', extra], check=True)
    if c.digest(extra) != SHA:
        raise ValueError('Unexpected model220723 SHA-256')
    original = (c.RDIR/'config.toml').read_text('utf8')
    base = re.sub(r'(?s)\[model.evaluator\].*?\[search\]', '[search]', original)
    for mode in MODES:
        cwd = folder / mode
        cwd.mkdir()
        config = original if mode == 'mix9svq' else base.replace('model210901.bin', f'model{mode}.bin')
        (cwd/'config.toml').write_text(config, 'utf8', newline='\n')
        if mode == '220723':
            (cwd/extra.name).write_bytes(extra.read_bytes())
    # All other relative weights resolve in Rapfi's executable directory.


class Variant(c.Rapfi):
    def __init__(self, rule, mode, cwd):
        self.rule = rule
        self.cfg = dict(model=mode, rule=rule, threads=4, memoryMiB=128, depth=96, pondering=False)
        self.p = subprocess.Popen([c.EXE], cwd=cwd, stdin=-1, stdout=-1, stderr=-2, text=True,
                                  encoding='utf8', creationflags=subprocess.CREATE_NO_WINDOW)
        self.lines = queue.Queue()
        self.reader = threading.Thread(target=c.Engine.pump, args=(self,), daemon=True)
        self.reader.start()
        self.log, self.last_limit = [], 150
        try:
            self.send('ABOUT', 'START 15', f'INFO RULE {c.CODE[rule]}', 'INFO THREAD_NUM 4',
                      'INFO HASH_SIZE 131072', 'INFO MAX_DEPTH 96', 'INFO SHOW_DETAIL 2',
                      'INFO PONDERING 0', 'INFO TIMEOUT_TURN 150', 'YXHASHCLEAR')
            while True:
                _, line = self.line(c.now()+10)
                if line.startswith(('ERROR','UNKNOWN')) or 'failed' in line.lower():
                    raise RuntimeError(line)
                self.log.append(line)
                if 'Transposition table cleared' in line:
                    break
            assert any('AVX2' in line for line in self.log)
            assert any('Evaluator set to mix9svq' in line for line in self.log) == (mode == 'mix9svq')
        except BaseException:
            self.close()
            raise

    def trace(self):
        self.send('TRACESEARCH', 'ABOUT')
        trace = []
        while True:
            _, line = self.line(c.now()+10)
            if line.startswith('name='):
                break
            if line.startswith(('ERROR', 'UNKNOWN')):
                raise RuntimeError(line)
            if 'Eval[Black]' in line:
                trace.append(line)
        assert any('Static Eval' in x for x in trace), trace
        assert any('Evaluator Eval' in x for x in trace) == (self.cfg['model']=='mix9svq'), trace
        return trace


def search(e, moves, ms):
    row = e.search(moves, ms, steady=True)
    out = {k:row.get(k) for k in ('move','ms','first','cpuMs','rss','depth','wr','final')}
    match = re.search(r'Speed (\d+)([KM]?) ', out['final'] or '')
    out['nps'] = int(match[1]) * {'':1, 'K':1000, 'M':1000000}[match[2]] if match else None
    return out


def game(engines, rule, a, b, black, opening, judge, ms):
    white = b if black == a else a
    moves = opening.copy()
    history = []
    for name in (a, b):
        barrier(engines[name], True)
    while True:
        side = 'BW'[len(moves)%2]
        name = black if side == 'B' else white
        row = search(engines[name], moves, ms)
        verdict = judge(moves, rule, side, row['move'])
        history.append(dict(model=name, side=side, **row))
        if verdict != 'ok':
            winner = None if verdict=='draw' else name if verdict=='win' else (a if name==b else b)
            return dict(id=f'{rule}/{a}/{b}/{black}', rule=rule, model=a, rap=b, visits=False,
                        black=black, ms=ms, opening=opening, history=history, winner=winner, reason=verdict,
                        configs=[engines[x].cfg for x in (a,b)])
        moves.append(side+' '+row['move'])


def save(path, row):
    with path.open('a', encoding='utf8', newline='\n') as f:
        print(json.dumps(row, separators=(',', ':'), allow_nan=False), file=f)


def run(folder, dest, ms):
    starts = time.perf_counter()
    book = json.loads((HERE/'openings.json').read_text('utf8'))['openings']
    pool = positions()
    with closing(Judge()) as judge:
        for i, (rule, item) in enumerate(book.items()):
            with ExitStack() as stack:
                engines = {}
                for mode in MODES[i:]+MODES[:i]:
                    e = engines[mode] = stack.enter_context(closing(Variant(rule, mode, folder/mode)))
                    e.search(c.openings()[25], 150, steady=True)
                    for key in ('R0','Q0','S0','F0'):
                        if pool[key][0] != rule:
                            continue
                        moves = pool[key][1]
                        barrier(e, True)
                        row = search(e, moves, 1000)
                        assert row['nps'] and judge(moves, rule, 'BW'[len(moves)%2], row['move']) in ('ok','win')
                        save(dest/'roots.jsonl', dict(cfg=e.cfg, log=e.log, key=key, moves=moves,
                                                      trace=e.trace(), limit=1000, **row))
                        print(rule, mode, key, row['nps'], flush=True)
                for j, (a,b) in enumerate([('220723','210901'),('mix9svq','210901'),('mix9svq','220723')]):
                    for black in ((a,b) if (i+j)%2==0 else (b,a)):
                        row = game(engines, rule, a, b, black, item['moves'], judge, ms)
                        save(dest/'games.jsonl', row)
                        print(row['id'], row['winner'], row['reason'], len(row['history']),
                              round(time.perf_counter()-starts, 2), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('out', type=Path)
    parser.add_argument('--ms', type=int, default=100)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory() as folder:
        prepare(Path(folder))
        run(Path(folder), args.out, args.ms)
