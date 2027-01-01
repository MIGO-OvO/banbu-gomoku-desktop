"""Color-reversed Renju games. Adjudication uses the same rules as the board."""
import argparse
from contextlib import ExitStack, closing
import json
import math
import random
import statistics
import subprocess
import time
from engine import HERE, SEED, Engine, append, candidates, now, read, recording
from matrix import chosen


def openings():
    letters = "ABCDEFGHJKLMNOP"
    pool = []
    for dx in (0,1):
        # Quotient out the reflection that fixes the first two stones.
        for x in range(-2,3):
            for y in range(-2,3):
                if (x,y) in [(0,0),(dx,1)] or (x<0 if dx==0 else x<y):
                    continue
                pool.append(["B H8", "W "+letters[7+dx]+"9", f"B {letters[7+x]}{8+y}"])
    assert len(pool)==26
    random.Random(SEED).shuffle(pool)
    return pool


def timed(engine, seconds):
    start=now()
    engine.send("kata-analyze 2")
    end=start+seconds
    frames=[]
    ack=False
    stopped=False
    while True:
        if not stopped and now()>=end:
            engine.send("stop")
            stopped=True
        try:
            stamp,line=engine.line(start+10 if stopped else end)
        except TimeoutError:
            if stopped:
                raise
            continue
        if line.startswith("="):
            if ack:
                break
            ack=True
        if line.startswith("info move ") and stamp<=end:
            frames.append([round(1000*(stamp-start),3),candidates(line)[:3]])
    return dict(move=frames[-1][1][0][0] if frames else None,ms=round((stamp-start)*1000,3),frames=frames)


def game(agents,judge,opening,black,unit,limit):
    moves=opening.copy()
    history=[]
    start=now()
    for e in agents.values():
        e.setup(moves,unit,limit)
    while True:
        side="B" if len(moves)%2==0 else "W"
        current=black if side=="B" else next(m for m in agents if m!=black)
        e=agents[current]
        if unit=="maxTime":
            row=timed(e,limit)
        else:
            e.cmd("clear_cache")
            row=e.search(timeout=30,interval=50)
        v=row["move"]
        history.append(dict(model=current,side=side,**row))
        if v is None:
            outcome="timeout"
        else:
            print(json.dumps(dict(moves=moves,rule="renju",side=side,v=v)),file=judge.stdin,flush=True)
            outcome=judge.stdout.readline().strip()
            if outcome not in ("ok","draw","win","illegal"):
                raise RuntimeError("referee exited")
        if outcome!="ok":
            winner=None if outcome=="draw" else current if outcome=="win" else next(m for m in agents if m!=current)
            return dict(black=black,winner=winner,reason=outcome,gameS=round(now()-start,3),history=history)
        moves.append(f"{side} {v}")
        for model,agent in agents.items():
            if unit=="maxTime" or model!=current:
                agent.cmd("play "+moves[-1])


def main(pairs,visit_pairs,seconds,visits,block):
    models=("r10","r28")
    schedule=[("maxTime",seconds,pairs),("maxVisits",visits,visit_pairs)]
    completed={g["id"]:g for g in read("games.jsonl",resume=True)}
    with ExitStack() as stack:
        stack.enter_context(recording("duel"))
        judge=stack.enter_context(subprocess.Popen(["node",HERE/"rules.mjs","judge"],stdin=-1,stdout=-1,text=True))
        agents={}
        for model in models:
            agent=stack.enter_context(closing(Engine(chosen(model),"duel")))
            agent.setup(openings()[0],"maxTime",.5)
            agent.search()
            agents[model]=agent
        for unit,limit,target in schedule:
            scores=[]
            for i,opening in enumerate(openings()[:target]):
                pair=[]
                for j in range(2):
                    black=models[(i+j)%2]
                    key=(block+"/" if block else "")+f"{unit}/{limit}/{i}/{black}"
                    if key not in completed:
                        try:
                            result=game(agents,judge,opening,black,unit,limit)
                        except Exception as exc:
                            append("errors.jsonl",dict(id=key,ts=time.time(),error=repr(exc)))
                            raise
                        completed[key]=dict(id=key,ts=time.time(),unit=unit,budget=limit,opening=opening,block=block or "initial",
                                            index=i,configs=[a.cfg for a in agents.values()],**result)
                        append("games.jsonl",completed[key])
                    g=completed[key]
                    print(key,g["winner"],g["reason"],len(g["history"]),g["gameS"],flush=True)
                    pair.append(.5 if g["winner"] is None else float(g["winner"]==models[1]))
                scores.append(statistics.mean(pair))
                # Two planned interim looks and a final look, family alpha <= .05 per protocol.
                if len(scores) in (8,16) and abs(statistics.mean(scores)-.5)>math.sqrt(math.log(120)/(2*len(scores))):
                    break


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--pairs",type=int,choices=range(27),default=26)
    p.add_argument("--visit-pairs",type=int,choices=range(27),default=8)
    p.add_argument("--seconds",type=float,default=.12)
    p.add_argument("--visits",type=int,default=100)
    p.add_argument("--block",default="",help="Name a separate replication without overwriting previous pairs.")
    args=p.parse_args()
    main(args.pairs,args.visit_pairs,args.seconds,args.visits,args.block)
