"""Serial scheduling: never share a GPU except during the paired interference experiment."""
import math
import statistics as st
import sys
import time
from common import read, append
from arena import run
from study import webcheck, position_tests, parallel, clocks

MODELS=["r10","r28","f10","f18","s10","s18"]
BASE={"r28":1600,"f18":1100,"s18":1100}


def matched(models=tuple(BASE),limit=4):
    for i,opening in enumerate([3,5,1,9,15,6,22,17][:limit]):
        for model in models:
            games=[g for g in read("games.jsonl") if g["model"]==model and g["visits"] and g["rap"]=="avx"]
            if len([g for g in games if g["index"]==opening])==2:
                continue
            previous=[g for g in games if g["index"]!=opening]
            pair=[g for g in games if g["index"]==opening]
            if i>=4:
                # Checkpoints at 4 and 6 pairs. No stopping based on who leads.
                k=st.mean(h["ms"] for g in previous for h in g["history"] if h["model"]==model)
                r=st.mean(h["ms"] for g in previous for h in g["history"] if h["model"]=="avx")
                if abs(k/r-1)<=.1 and len(previous)>=12:
                    continue
            target=BASE[model]
            if previous:
                k=st.mean(h["ms"] for g in previous for h in g["history"] if h["model"]==model)
                r=st.mean(h["ms"]/g["ms"] for g in previous for h in g["history"] if h["model"]=="avx")
                target=max(300,min(3500,round(k/r/50)*50))
            if pair:
                target=pair[0]["ms"]
            run([(model,target,True,[opening])])


def human():
    # Rule/model-matched opening blocks. Additional samples concentrate on the fastest human clock.
    for ms,indices in [(500,[3,5]),(1000,[3]),(2000,[5]),(3000,[1]),(5000,[3]),(10000,[0])]:
        run([(m,ms,False,indices) for m in MODELS])


def extend(limit=16):
    for model in MODELS:
        for i in [1,6,15,17,22,9,24,12,18,14,23,19,11][:limit-3]:
            games=[g for g in read("games.jsonl") if g["model"]==model and not g["visits"]
                   and g["rap"]=="avx" and g["ms"]==500]
            n=len(games)//2
            if len(games)%2==0 and n in (8,12):
                # Bounded pair score, 3 planned looks per model. Only stop on a conservative signal.
                score=st.mean(.5 if g["winner"] is None else int(g["winner"]==model) for g in games)
                if abs(score-.5)>math.sqrt(math.log(120)/(2*n)):
                    break
            run([(model,500,False,[i])])


def product():
    run([(m,500,False,[3,5]) for m in MODELS],"full")


def returned():
    run([(m,500,False,[3,5]) for m in MODELS],"full-return")


if __name__=="__main__":
    for stage in sys.argv[1:]:
        print("BEGIN",stage,time.ctime(),flush=True)
        try:
            {"short":lambda:run([(m,b,False,[0]) for b in [500,250,100] for m in MODELS]),
             "web":webcheck,"positions":position_tests,"parallel":parallel,"clocks":clocks,
             "calibrate":lambda:matched(limit=1),"matched":matched,"human":human,"product":product,
             "extend":extend,"precision":lambda:extend(8),"returned":returned,
             "match-extra":lambda:matched(limit=8)}[stage]()
        except Exception as exc:
            append("errors.jsonl",dict(id=stage,ts=time.time(),error=repr(exc)))
            raise
        print("END",stage,time.ctime(),flush=True)
