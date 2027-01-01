"""The frozen second-stage design. Budget units are seconds or search counts."""
import json
import random
from engine import HERE, SEED, config

POSITIONS = json.loads((HERE/"positions.json").read_text("utf8"))
MODELS = ["r10","r28","f10","f18","s10","s18","f20"]


def chosen(model):
    # Keep identical parallelism within each match. Short budgets penalize overshoot.
    return config(model, 16, 16)


def trial(cfg, pos, unit, budget, rep=0, **kw):
    return cfg, dict(threads=cfg["threads"],pos=pos,unit=unit,budget=budget,rep=rep,**kw)


def plan(phase):
    if phase=="strength":
        for model in MODELS:
            cases = []
            for p in POSITIONS:
                if p["rule"][0]!=model[0]:
                    continue
                for unit,limit in [("maxTime",.1),("maxTime",.4),("maxVisits",400)]:
                    cases.append(trial(chosen(model),p["id"],unit,limit))
            random.Random(SEED).shuffle(cases)
            yield from cases
    elif phase=="refine":
        for model,threads,batches in [("r10",[32,40,48,56,64],[32,64]),("r28",[20,24,28,32,40],[32]),("f18",[20,24,28,32,40],[32])]:
            for batch in batches:
                cfg = config(model,max(threads),batch)
                for rep,ply in enumerate([10,17,24,32,43]):
                    ns=threads.copy()
                    random.Random(SEED+rep).shuffle(ns)
                    for n in ns:
                        yield cfg,dict(threads=n,pos=f"g1-{ply}",unit="maxVisits",budget=800 if model=="r10" else 240,rep=rep)
    elif phase=="cache":
        for cache,extra in [(14,{}),(18,{}),(22,{}),(18,{"nnRandomize":"true"})]:
            cfg=config("r10",32,32,cache,**extra)
            for rep,ply in enumerate([10,17,24,32]):
                for hot in [False,True]:
                    yield trial(cfg,f"g1-{ply}","maxVisits",800,rep,hot=hot)
                yield trial(cfg,f"g1-{ply}","maxPlayouts",800,rep)
    elif phase=="control":
        # Repeat on the same open positions with background 3D counters.
        for model in ["r10","r28","f18"]:
            for batch in (16,64):
                ns = [16,24,32,48] if model=="r10" else [16,24,32]
                cfg=config(model,max(ns),batch)
                for rep,ply in enumerate([10,17,24]):
                    order=ns.copy()
                    random.Random(SEED+rep+batch).shuffle(order)
                    for n in order:
                        yield cfg,dict(threads=n,pos=f"g1-{ply}",unit="maxVisits",budget=400 if model=="r10" else 160,rep=rep)
    elif phase=="cpu":
        for model in ("r10","r28","f18"):
            for workers in ((4,8,12) if model=="r10" else (1,2,4)):
                cfg=config(model,8,4,18,"cpu",numEigenThreadsPerModel=workers)
                for rep,ply in enumerate([10,17,24]):
                    yield trial(cfg,f"g1-{ply}","maxTime",.5,rep)
    elif phase=="extra":
        for model in ["r10","r28"]:
            cfg=chosen(model)
            for p in json.loads((HERE/"challenge.json").read_text("utf8")):
                for unit,budget in [("maxTime",.1),("maxTime",.4),("maxTime",1),("maxVisits",400),("maxVisits",1200)]:
                    yield trial(cfg,p["id"],unit,budget)
            for rep in range(1,4):
                for p in ["r_opening1","r_middle1","r_vcf9","r_vcf19"]:
                    for t in [.1,.4]:
                        yield trial(cfg,p,"maxTime",t,rep)
    elif phase=="deep":
        for model in ["r10","r28"]:
            cfg=chosen(model)
            for p in ["r_opening1","r_middle1","r_late1","r_vcf9","r_vcf19"]:
                for budget in ([100,1200,4000,10000] if model=="r10" else [100,1200]):
                    yield trial(cfg,p,"maxVisits",budget)
                for t in [1,3]:
                    yield trial(cfg,p,"maxTime",t)
            for t in [10,30]:
                yield trial(cfg,"r_middle1","maxTime",t)
            yield trial(cfg,"r_middle1","maxVisits",50000 if model=="r10" else 4000)
    else:
        raise ValueError(phase)
