"""Instrument the same Windows GTP executables and config used by Tauri."""
from pathlib import Path
import contextlib
import hashlib
import json
import os
import queue
import re
from functools import lru_cache
import subprocess
import threading
import time

from sensors import Monitor, process

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
WORK = ROOT / ".cache/bench"
HOME = WORK / "home"
ASSETS = ROOT / "src-tauri/resources/engines/katago"
CFG = ROOT / "src-tauri/config/kata_desktop.cfg"
OUT = Path(os.getenv("BANBU_RESULTS", HERE / "local")).resolve()
OUT.mkdir(parents=True, exist_ok=True)
HOME.mkdir(parents=True, exist_ok=True)
MODELS = {
    "r10":"b10_renju15x", "f10":"b10_freestyle15x", "s10":"b10_standard15x",
    "r28":"zhizi_renju28b_s1600", "f18":"tworule_20x_b18", "s18":"tworule_20x_b18",
    "f20":"b10_freestyle20x"
}
RULES = dict(r="renju", f="freestyle", s="standard")
SEED = 20270102
now = time.perf_counter


def weight(model):
    return (WORK if model == "f20" else ASSETS / "models") / (MODELS[model] + ".bin.gz")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def append(file, item):
    with (OUT / file).open("a", encoding="utf8") as f:
        print(json.dumps(item, ensure_ascii=False, separators=(",",":"), allow_nan=False), file=f)


def read(file, resume=False):
    path = OUT / file
    if not path.exists():
        return []
    data=path.read_bytes()
    if data and not data.endswith(b"\n"):
        tail=data.rsplit(b"\n",1)[-1]
        try:
            json.loads(tail)
        except ValueError:
            data=data[:-len(tail)]
            if resume:
                path.with_suffix(".partial").write_bytes(tail)
                with path.open("rb+") as stream:
                    stream.truncate(len(data))
        else:
            if resume:
                with path.open("ab") as f:
                    f.write(b"\n")
    return [json.loads(line) for line in data.splitlines()]


def config(model, threads=16, batch=32, cache=18, backend="opencl", **extra):
    return dict(model=model, backend=backend, threads=threads, batch=batch, cache=cache, **extra)


def overrides(model, backend, threads, batch, cache, **extra):
    opts = dict(defaultBoardSize=15, homeDataDir=HOME.as_posix(), numSearchThreads=threads,
                nnMaxBatchSize=batch, nnCacheSizePowerOfTwo=cache, nnRandomize="false",
                searchRandSeed=SEED, nnRandSeed=SEED, chosenMoveTemperatureEarly=0,
                ponderingEnabled="false", logSearchInfo="true", logToStderr="true",
                basicRule=RULES[model[0]].upper())
    if backend == "opencl":
        opts["openclUseFP16"] = "auto"
    return opts | extra


def candidates(line):
    parts = line.split("info move ")[1:]
    result = []
    for part in parts[:5]:
        head, _, pv = part.partition(" pv ")
        a = head.split()
        props = dict(zip(a[1::2], a[2::2]))
        result.append([a[0], int(props["visits"]), float(props["winrate"]), int(props["order"]), pv.split()[:8]])
    return sorted(result, key=lambda m: m[3])


class Engine:
    def __init__(self, cfg, phase):
        self.cfg = cfg
        self.phase = phase
        self.rule = RULES[cfg["model"][0]]
        exe = ASSETS / cfg["backend"] / ("katago-" + cfg["backend"] + ".exe")
        opts = overrides(**cfg)
        args = [exe, "gtp", "-config", CFG, "-model", weight(cfg["model"]),
                "-override-config", ",".join(f"{k}={v}" for k,v in opts.items())]
        self.lines = queue.Queue()
        self.born = now()
        self.p = subprocess.Popen(args, cwd=WORK, stdin=-1, stdout=-1, stderr=-2,
                                  text=True, encoding="utf8", errors="replace", creationflags=subprocess.CREATE_NO_WINDOW)
        self.reader = threading.Thread(target=self.pump, daemon=True)
        self.reader.start()
        details = {}
        try:
            deadline = now()+900
            while True:
                stamp, line = self.line(deadline)
                for phrase, key in [("Initializing neural net buffer","init"), ("Loaded tuning parameters","tuningCache"),
                                    ("Loaded neural net","net"), ("GTP ready","ready")]:
                    if phrase in line:
                        details.setdefault(key, round((stamp-self.born)*1000, 2))
                if "GTP ready" in line:
                    break
            self.cmd("boardsize 15", "kata-set-rule basicrule "+self.rule)
            append("starts.jsonl", dict(ts=time.time(), phase=phase, cfg=cfg, **details,
                                         handshake=round((now()-self.born)*1000,2), rss=process(self.p._handle)[1]))
        except BaseException:
            self.close()
            raise

    def pump(self):
        for line in self.p.stdout:
            self.lines.put((now(), line.strip()))
        self.lines.put((now(), None))

    def line(self, deadline):
        try:
            stamp, line = self.lines.get(timeout=max(0,deadline-now()))
        except queue.Empty:
            raise TimeoutError("GTP deadline exceeded") from None
        if line is None:
            raise RuntimeError(f"engine exited {self.p.poll()} {getattr(self,'last','')}")
        if line.startswith("?") or "Uncaught exception" in line or "FATAL ERROR" in line:
            raise RuntimeError(line)
        if line:
            self.last = line
        return stamp, line

    def send(self, *commands):
        self.p.stdin.write("\n".join(commands)+"\n")
        self.p.stdin.flush()

    def cmd(self, *commands):
        deadline = now()+30
        self.send(*commands)
        for _ in commands:
            while True:
                stamp, line = self.line(deadline)
                if line.startswith("="):
                    break
        return stamp

    def setup(self, moves, unit, budget, clear=True, threads=None):
        commands = (["clear_cache"] if clear else []) + ["clear_board"]
        if threads is not None:
            commands.append(f"kata-set-param numSearchThreads {threads}")
        commands.extend("play "+m for m in moves)
        limits = dict(maxVisits=100000000, maxPlayouts=100000000, maxTime=600)
        limits[unit] = budget
        commands.extend(f"kata-set-param {k} {v}" for k,v in limits.items())
        t = now()
        self.cmd(*commands)
        return round((now()-t)*1000, 3)

    def search(self, timeout=180, interval=10):
        cpu, _ = process(self.p._handle)
        ts = time.time()
        start = now()
        self.send(f"kata-genmove_analyze {interval}")
        stats, frames, parse = {}, [], 0
        fields = {"Root visits":"visits", "New playouts":"playouts", "NN rows":"rows",
                  "NN batches":"batches", "Time taken":"engineS"}
        while True:
            stamp, line = self.line(start+timeout)
            if line.startswith("info move "):
                t = now()
                top = candidates(line)
                parse += now()-t
                frames.append([round((stamp-start)*1000,3), top])
            elif line.startswith("play "):
                move = line.split()[1]
                break
            else:
                k, _, value = line.partition(": ")
                if k in fields:
                    stats[fields[k]] = float(value) if k=="Time taken" else int(value)
        cpu2, rss = process(self.p._handle)
        if not frames or len(stats)!=len(fields):
            raise ValueError(f"incomplete search {move} {stats} frames={len(frames)}")
        return dict(ts=ts, ms=round((stamp-start)*1000,3), cpuMs=round(cpu2-cpu,3), rss=rss,
                    parseMs=round(1000*parse,4), move=move, first=frames[0][0],
                    frames=frames, **stats)

    def close(self):
        if self.p.poll() is None:
            try:
                self.send("quit")
                self.p.wait(timeout=5)
            except (subprocess.TimeoutExpired, OSError):
                self.p.kill()
                self.p.wait()
        self.reader.join(timeout=2)
        self.p.stdin.close()
        self.p.stdout.close()


@contextlib.contextmanager
def recording(phase):
    monitor = Monitor()
    try:
        yield monitor
    finally:
        monitor.close()
        with (OUT/"sensors.jsonl").open("a",encoding="utf8") as f:
            for s in monitor.samples:
                print(json.dumps(dict(phase=phase, **s), separators=(",",":")), file=f)


@lru_cache(maxsize=1)
def sgf_games():
    source = next((ROOT/"public/records").glob("*人机大战五局.sgf"))
    return [[f"{side} {'ABCDEFGHJKLMNOP'[ord(x)-97]}{112-ord(y)}"
             for side,x,y in re.findall(r"([BW])\[([a-o])([a-o])\]", game)]
            for game in source.read_text("utf8").split("(;")[1:]]
