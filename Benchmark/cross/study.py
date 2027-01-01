"""Independent puzzle, interface and contention measurements; fixed seed, resumable."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import random
import sys
import time
from common import (now, SEED, BIG, RULES, Engine, chosen, BYID, CASES, openings, read, append,
                    recording, Rapfi)
from arena import agent, timed, Judge
from wasm import Wasm


def webcheck():
    for variant in ["full","multi","fallback"]:
        try:
            with closing(Wasm("renju",variant)) as a, recording("webcheck-"+variant):
                for i in [25,1,2,3,4,5,6]:
                    r=a.search(openings()[i],500,1)
                    append("web.jsonl",dict(cfg=a.cfg,index=i,**r))
                    print(variant,i,r["speed"],r["ms"],r["first"],flush=True)
        except Exception as err:
            append("errors.jsonl",dict(id="webcheck/"+variant,ts=time.time(),error=repr(err)))
            if variant!="multi":
                raise


def position_tests():
    ids={r["id"] for r in read("positions.jsonl",True)}
    with closing(Judge()) as judge:
        for variant in ["avx","full","fallback"]:
            for key,rule in RULES.items():
                tasks=[(p,400) for p in CASES if p["rule"]==rule]
                if variant!="fallback":
                    tasks.extend((p,1500) for p in CASES if p["rule"]==rule and
                                 (p["kind"]=="vct" or p["id"].endswith(("_middle1","_middle2","_vcf9","_vcf20"))))
                random.Random(SEED).shuffle(tasks)
                todo=[(p,ms,f"{variant}/{p['id']}/{ms}") for p,ms in tasks if f"{variant}/{p['id']}/{ms}" not in ids]
                if not todo:
                    continue
                with closing(agent(rule,variant)) as a, recording("positions-"+variant+"-"+key):
                    a.search(openings()[25],400,3)
                    for p,ms,gid in todo:
                        if variant=="avx":
                            a.reset()
                            row=a.search(p["moves"],ms,3,steady=True)
                        else:
                            row=a.search(p["moves"],ms,3)
                        verdict=judge(p["moves"],rule,p["side"],row["move"])
                        append("positions.jsonl",dict(id=gid,pos=p["id"],cfg=a.cfg,verdict=verdict,**row))
                        print(gid,row["move"],row["ms"],verdict,flush=True)


def kata400(k):
    row=k.search(interval=10)
    top=row["frames"][-1][1]
    row["top"]=[t[0] for t in top]
    row["wr"]=top[0][2]
    return row


def parallel():
    ids={r["id"] for r in read("parallel.jsonl",True)}
    # Same positions and same engines in paired serial/concurrent runs; counterbalance order.
    with ThreadPoolExecutor(1) as pool:
        for model in ["r28","r10","f18","s18"]:
            key=model[0]
            rule=RULES[key]
            with closing(Engine(chosen(model),"parallel")) as k, recording("parallel-"+model):
                k.setup(openings()[25],"maxVisits",120)
                k.search()
                for variant,threads in [("avx",16),("avx",8),("full",1)]:
                    if model!="r28" and variant=="full":
                        continue
                    with closing(Rapfi(rule,threads) if variant=="avx" else Wasm(rule)) as r:
                        r.search(openings()[25],1000,3)
                        for i in range(8):
                            pos=key+"_"+["opening1","middle1","opening2","middle2","late1","late2","middle1","opening1"][i]
                            moves=BYID[pos]["moves"]
                            for overlap in ([True,False] if i%2 else [False,True]):
                                uid=f"{model}/{variant}/{threads}/{i}/{int(overlap)}"
                                if uid in ids:
                                    continue
                                if variant=="avx":
                                    r.reset()
                                k.setup(moves,"maxVisits",400)
                                start=now()
                                if overlap:
                                    job=pool.submit(kata400,k)
                                a=r.search(moves,1000,3,steady=True) if variant=="avx" else r.search(moves,1000,3)
                                b=job.result() if overlap else kata400(k)
                                dur=round((now()-start)*1000,3)
                                append("parallel.jsonl",dict(id=uid,pos=pos,rep=i,overlap=overlap,ms=dur,
                                                             rcfg=r.cfg,kcfg=k.cfg,rap=a,kata=b))
                                print(uid,pos,dur,a["speed"],b["ms"],flush=True)


def clocks():
    # Dense time series on open and tactical roots, no claims about the result of an open position.
    ids={r["id"] for r in read("clocks.jsonl",True)}
    for key,rule in RULES.items():
        for model in (key+"10",BIG[key],"avx","full"):
            with closing(agent(rule,model) if model in ("avx","full") else Engine(chosen(model),"timeline")) as a, recording("timeline-"+key+"-"+model):
                if model not in ("avx","full"):
                    a.setup(openings()[25],"maxVisits",120)
                    a.search()
                else:
                    a.search(openings()[25],250,3)
                for pos in [key+"_opening1",key+"_middle1",key+"_vcf9"]:
                    uid=f"{model}/{pos}"
                    if uid in ids:
                        continue
                    moves=BYID[pos]["moves"]
                    if model=="avx":
                        a.reset()
                        row=a.search(moves,10000,3,steady=True)
                    elif model=="full":
                        row=a.search(moves,10000,3)
                    else:
                        a.setup(moves,"maxTime",600)
                        row=timed(a,10000)
                    append("clocks.jsonl",dict(id=uid,pos=pos,cfg=a.cfg,**row))
                    print(uid,row["move"],row["ms"],flush=True)


if __name__=="__main__":
    for phase in sys.argv[1:]:
        try:
            {"web":webcheck,"positions":position_tests,"parallel":parallel,"clocks":clocks}[phase]()
        except Exception as exc:
            append("errors.jsonl",dict(id=phase,ts=time.time(),error=repr(exc)))
            raise
