"""Cross-engine transports. Wall clocks and CPU counters include request/response IPC."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

HERE2 = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE2.parent))
os.environ.setdefault("BANBU_RESULTS", str(HERE2.parent / "local" / "cross"))
from engine import (Engine, HERE, HOME, WORK, ROOT, OUT, RULES, SEED, append, read,
                    recording, process, now, digest, weight, ASSETS, CFG, candidates)
from matrix import chosen, POSITIONS
from duel import openings

RDIR = WORK / "rapfi"
EXE = RDIR / "pbrain-rapfi-windows-avx2.exe"
PACK = RDIR / "full.data"
ARCHIVE = "1a3e24024062a153ac079060ee9589a37c6bdd1ecc54fed3908793c519594e05"
SHA = "2fa58b1c9e005a7b39bbddb798097a8f1ff9ceaba4c9339d87ba7d324b9d846d"
ABC = "ABCDEFGHJKLMNOP"
CODE = {"renju":2, "freestyle":0, "standard":1}
CASES = POSITIONS + json.loads((HERE/"challenge.json").read_text("utf8"))
BYID = {p["id"]:p for p in CASES}
BIG = {"r":"r28","f":"f18","s":"s18"}


def vertex(pair):
    x,y=map(int,pair.split(","))
    return ABC[x]+str(y+1) if 0<=x<15 and 0<=y<15 else "invalid"


def props(p,cpu0,start,stamp):
    cpu,rss=process(p._handle)
    return dict(ms=round((stamp-start)*1000,3),cpuMs=round(cpu-cpu0,3),rss=rss)


class Rapfi:
    def __init__(self, rule, threads=8, memory=128):
        self.cfg=dict(model="avx",rule=rule,threads=threads,memoryMiB=memory,depth=96)
        self.rule=rule
        self.p=subprocess.Popen([EXE],cwd=RDIR,stdin=-1,stdout=-1,stderr=-2,text=True,
                                encoding="utf8",creationflags=subprocess.CREATE_NO_WINDOW)
        import queue, threading
        self.lines=queue.Queue()
        self.reader=threading.Thread(target=Engine.pump,args=(self,),daemon=True)
        self.reader.start()
        self.log=[]
        self.last_limit=None
        self.send("ABOUT")
        try:
            while True:
                _,line=self.line(now()+10)
                self.log.append(line)
                if line.startswith("name="):
                    assert "AVX2" in line and any("Evaluator set to mix9svq" in s for s in self.log)
                    break
        except BaseException:
            self.close()
            raise

    send=Engine.send
    line=Engine.line

    def close(self):
        if self.p.poll() is None:
            try:
                self.send("END")
                self.p.wait(timeout=3)
            except (subprocess.TimeoutExpired,OSError):
                self.p.kill()
                self.p.wait()
        self.reader.join(timeout=1)
        self.p.stdin.close()
        self.p.stdout.close()

    def reset(self):
        self.send("YXHASHCLEAR")
        while "Transposition table cleared" not in self.line(now()+10)[1]:
            pass

    def search(self,moves,ms,n=1,steady=False):
        board=" ".join(f"{ABC.index(m[2])},{int(m[3:])-1},{1 if m[0]=='B' else 2}" for m in moves)
        cpu,_=process(self.p._handle)
        ts=time.time()
        start=now()
        setup=[]
        if not steady or self.last_limit is None:
            setup=["START 15",f"INFO RULE {CODE[self.rule]}",f"INFO THREAD_NUM {self.cfg['threads']}",
                   f"INFO MAX_MEMORY {self.cfg['memoryMiB']*1048576}","INFO MAX_DEPTH 96","INFO SHOW_DETAIL 2"]
        if not steady or self.last_limit!=ms:
            setup.append(f"INFO TIMEOUT_TURN {ms}")
        self.last_limit=ms
        self.send(*setup,f"YXBOARD {board} DONE",f"YXNBEST {n}")
        row=dict(ts=ts,limit=ms,frames=[])
        pv={}
        while True:
            stamp,line=self.line(start+ms/1000+8)
            spent=round((stamp-start)*1000,3)
            if line.startswith(("ERROR","UNKNOWN")):
                raise RuntimeError(line)
            if "load weight" in line:
                self.log.append(line)
            if line.startswith("INFO "):
                _,key,val=line.split(" ",2)
                if key=="PV" and val!="DONE":
                    pv={"rank":int(val)}
                elif key in ("DEPTH","TOTALNODES","SPEED","WINRATE","EVAL"):
                    pv[key.lower()]=float(val) if key=="WINRATE" else val
                elif key=="BESTLINE":
                    pv["moves"]=[vertex(x) for x in val.split()[:8] if re.fullmatch(r"\d+,\d+",x)]
                elif key=="PV" and val=="DONE" and pv.get("moves"):
                    row["frames"].append([spent,pv])
            elif line.startswith("MESSAGE Speed"):
                row["final"]=line
            elif re.fullmatch(r"\d+,\d+",line):
                row.update(move=vertex(line),**props(self.p,cpu,start,stamp))
                break
        row["first"]=row["frames"][0][0] if row["frames"] else row["ms"]
        latest={v["rank"]:v for _,v in row["frames"]}
        row["top"]=list(dict.fromkeys([row["move"]]+[latest[k]["moves"][0] for k in sorted(latest)]))[:n]
        row["wr"]=next((v.get("winrate") for _,v in reversed(row["frames"]) if v["moves"][0]==row["move"]),None)
        row["depth"]=latest.get(0,{}).get("depth")
        row["speed"]=int(latest.get(0,{}).get("speed",0))
        return row


def pilot():
    import random,statistics
    from contextlib import closing
    cells=[(t,m) for t,m in [(1,128),(4,128),(8,128),(12,128),(16,128),(8,256)]]
    random.Random(SEED).shuffle(cells)
    with recording("threads"):
        for t,m in cells:
            with closing(Rapfi("renju",t,m)) as a:
                a.search(openings()[0],150)
                rows=[]
                for i in (1,2,3,4,5,6):
                    row=a.search(openings()[i],500)
                    append("threads.jsonl",dict(cfg=a.cfg,log=a.log,index=i,**row))
                    rows.append(row)
                print(t,m,"median speed",statistics.median(x["speed"] for x in rows),
                      "CPU cores",round(sum(x["cpuMs"] for x in rows)/sum(x["ms"] for x in rows),1),
                      "ms",round(statistics.mean(x["ms"] for x in rows)),flush=True)


if __name__=="__main__":
    pilot()
