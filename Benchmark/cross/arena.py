"""Paired games. Only candidates available at the cutoff can score in timed pools."""
import argparse
from contextlib import ExitStack, closing
import json
import subprocess
import time
from common import (Rapfi, Engine, HERE, RULES, chosen, openings, now, candidates,
                    process, props, append, read, recording)

CLOCKS=(100,250,500,1000,2000,3000,5000,10000)


class Judge:
    def __init__(self):
        self.p=subprocess.Popen(["node",HERE/"rules.mjs","judge"],stdin=-1,stdout=-1,text=True)

    def close(self):
        self.p.stdin.close()
        self.p.wait(timeout=10)
        self.p.stdout.close()

    def __call__(self,moves,rule,side,move):
        if not move:
            return "timeout"
        if move.lower() in ("pass","resign","invalid"):
            return "illegal"
        print(json.dumps(dict(moves=moves,rule=rule,side=side,v=move)),file=self.p.stdin,flush=True)
        verdict=self.p.stdout.readline().strip()
        if verdict not in ("ok","win","draw","illegal"):
            raise RuntimeError("lost referee")
        return verdict


def timed(e,ms):
    cpu,_=process(e.p._handle)
    ts=time.time()
    start=now()
    end=start+ms/1000
    e.send("kata-analyze 2")
    frames=[]
    ack=False
    stopped=False
    while True:
        if not stopped and now()>=end:
            e.send("stop")
            stopped=True
        try:
            stamp,line=e.line(end+8 if stopped else end)
        except TimeoutError:
            if stopped:
                raise
            continue
        if line.startswith("="):
            if ack:
                break
            ack=True
        if line.startswith("info move "):
            frames.append([round((stamp-start)*1000,3),candidates(line)])
    valid=[f for f in frames if f[0]<=ms]
    top=valid[-1][1] if valid else []
    return dict(ts=ts,limit=ms,move=top[0][0] if top else None,wr=top[0][2] if top else None,
                top=[p[0] for p in top],first=frames[0][0] if frames else None,frames=frames,
                **props(e.p,cpu,start,stamp))


def deadline(row,variant):
    if row["ms"]<=row["limit"]:
        return row
    if variant=="avx":
        frames=[(t,pv["moves"][0],pv.get("winrate")) for t,pv in row["frames"] if pv["rank"]==0]
    else:
        from wasm import vertex
        frames=[(t,vertex(v),wr) for t,v,wr,_ in row["frames"]]
    valid=[f for f in frames if f[0]<=row["limit"]]
    row["returned"]=row["move"]
    row["move"],row["wr"]=valid[-1][1:] if valid else (None,None)
    return row


def compact(row):
    # Retain decision, timings and the last legal-to-use and final reports per move.
    frames=row.pop("frames")
    row["frameCount"]=len(frames)
    if frames:
        row["last"]=frames[-1]
        good=[v for v in frames if v[0]<=row.get("limit",float("inf"))]
        if good and good[-1]!=frames[-1]:
            row["atCutoff"]=good[-1]
    row.pop("result",None)
    return row


def game(k,r,judge,opening,black,ms,visits):
    model=k.cfg["model"]
    rap=r.cfg["model"]
    white=rap if model==black else model
    moves=opening.copy()
    history=[]
    r.reset()
    use_final=rap=="full-return"
    k.setup(moves,"maxVisits" if visits else "maxTime",400 if visits else ms/1000 if use_final else 600)
    ts=time.time()
    start=now()
    while True:
        side="W" if len(moves)%2 else "B"
        engine=black if side=="B" else white
        if engine==rap:
            if rap=="avx":
                row=r.search(moves,ms,steady=True)
            else:
                row=r.search(moves,ms)
            if not visits and not use_final:
                row=deadline(row,rap)
        elif visits or use_final:
            if visits:
                k.cmd("clear_cache")
            row=k.search(timeout=60,interval=10)
            if use_final:
                row["limit"]=ms
            row["wr"]=row["frames"][-1][1][0][2]
        else:
            row=timed(k,ms)
        verdict=judge(moves,k.rule,side,row["move"])
        history.append(dict(side=side,model=engine,**compact(row)))
        if verdict!="ok":
            winner=None if verdict=="draw" else engine if verdict=="win" else white if engine==black else black
            return dict(ts=ts,rule=k.rule,model=model,rap=rap,ms=ms,visits=visits,black=black,opening=opening,
                        history=history,winner=winner,reason=verdict,gameS=round(now()-start,3),configs=[k.cfg,r.cfg])
        moves.append(side+" "+row["move"])
        if not (visits or use_final) or engine==rap:
            k.cmd("play "+moves[-1])


def agent(rule,variant):
    if variant=="avx":
        return Rapfi(rule,16)
    from wasm import Wasm
    w=Wasm(rule,"full" if variant=="full-return" else variant)
    w.cfg["model"]=variant
    return w


def run(plan,variant="avx"):
    done={g["id"]:g for g in read("games.jsonl",resume=True)}
    with ExitStack() as stack:
        judge=stack.enter_context(closing(Judge()))
        for model,ms,visits,indices in plan:
            rule=RULES[model[0]]
            key=f"{variant}/{model}/"+("400V-" if visits else "")+str(ms)
            todo=[(i,b,f"{key}/{i}/{b}") for i in indices for b in ((model,variant) if i%2==0 else (variant,model))
                  if f"{key}/{i}/{b}" not in done]
            if not todo:
                continue
            with ExitStack() as group:
                group.enter_context(recording(key))
                k=group.enter_context(closing(Engine(chosen(model),"cross")))
                r=group.enter_context(closing(agent(rule,variant)))
                k.setup(openings()[25],"maxVisits",60)
                k.search()
                r.search(openings()[25],ms if ms<=500 else 250)
                append("ready.jsonl",dict(key=key,cfg=r.cfg,log=getattr(r,"log",[]),ts=time.time()))
                for i,black,gid in todo:
                    try:
                        opening=openings()[i]
                        out=game(k,r,judge,opening,black,ms,visits)
                    except BaseException as err:
                        append("errors.jsonl",dict(id=gid,ts=time.time(),error=repr(err)))
                        raise
                    done[gid]=dict(id=gid,index=i,**out)
                    append("games.jsonl",done[gid])
                    print(gid,out["winner"],out["reason"],len(out["history"]),out["gameS"],flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--models",nargs="+",default=["r10","r28","f10","f18","s10","s18"])
    parser.add_argument("--ms",type=int,nargs="+",default=[500])
    parser.add_argument("--pairs",type=int,default=1)
    parser.add_argument("--start",type=int,default=0)
    parser.add_argument("--visits",action="store_true")
    parser.add_argument("--variant",choices=["avx","full","fallback","full-return"],default="avx")
    a=parser.parse_args()
    run([(m,ms,a.visits,range(a.start,a.start+a.pairs)) for ms in a.ms for m in a.models],a.variant)
