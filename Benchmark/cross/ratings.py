"""Connected local pool per rule. Unit of information and resampling is an opening pair."""
import math
import numpy as np
from common import SEED,read
from summarize import groups

UNIT=400/math.log(10)


def fit(design,target,weights):
    # Weak N(0,400^2) relative-rating prior prevents infinite estimates on separation.
    beta=np.zeros((len(weights),design.shape[1]))
    prior=(UNIT/400)**2
    eye=np.eye(design.shape[1])
    for _ in range(18):
        p=1/(1+np.exp(-beta@design.T))
        gradient=(weights*(target-p))@design-prior*beta
        hessian=np.einsum("bi,ij,ik->bjk",weights*p*(1-p),design,design)+prior*eye
        update=np.linalg.solve(hessian,gradient[...,None])[...,0]
        beta+=update
        if np.max(np.abs(update))<1e-8:
            break
    return 1500+UNIT*beta


def leaderboard(native_only=False):
    output=[]
    pairs=[]
    for _,pair in groups(read("games.jsonl"),["rap","model","ms","visits","index"]).items():
        if len(pair)!=2 or len({g["black"] for g in pair})!=2:
            continue
        g=pair[0]
        if g["rap"]=="full-return" or (native_only and g["rap"]!="avx"):
            continue
        score=sum(.5 if x["winner"] is None else int(x["winner"]==g["model"]) for x in pair)/2
        pairs.append(dict(rap=g["rap"],model=g["model"],rule=g["rule"],index=g["index"],
                          group="400V" if g["visits"] else str(g["ms"]),score=score))
    for (rule,clock),rows in groups(pairs,["rule","group"]).items():
        models=sorted({r[k] for r in rows for k in ["model","rap"]}-{"avx"})
        if not any(r["rap"]=="avx" for r in rows):
            continue
        # Do not infer a comparison across disconnected components.
        component={"avx"}
        for _ in range(len(models)):
            for r in rows:
                if r["rap"] in component or r["model"] in component:
                    component.update((r["rap"],r["model"]))
        models=[m for m in models if m in component]
        rows=[r for r in rows if r["rap"] in component]
        design=np.array([[int(r["model"]==m)-int(r["rap"]==m) for m in models] for r in rows])
        target=np.array([r["score"] for r in rows])
        est=fit(design,target,np.ones((1,len(rows))))[0]
        table=[]
        for m,value in zip(["avx"]+models,[1500,*est]):
            matches=[r for r in rows if m in (r["rap"],r["model"])]
            n=len(set(r["index"] for r in matches))
            table.append(dict(rule=rule,group=clock,player=m,localElo=round(float(value),1),
                              pairs=len(matches),openings=n,anchor=m=="avx",low=None,high=None))
        # Resample the complete opening block, preserving the pairing across participants.
        # Skip unstable multi-node bootstrap when the resample can disconnect the graph.
        ids=sorted(set(r["index"] for r in rows))
        same_book=len({tuple(sorted(r["index"] for r in rs)) for rs in groups(rows,["model","rap"]).values()})==1
        if len(ids)>=3 and same_book:
            weights=np.random.default_rng(SEED).multinomial(len(ids),[1/len(ids)]*len(ids),5000)
            boot=fit(design,target,weights[:,[ids.index(r["index"]) for r in rows]])
            for i,row in enumerate(table[1:]):
                row["low"],row["high"]=[round(float(v),1) for v in np.quantile(boot[:,i],[.025,.975])]
        output.extend(sorted(table,key=lambda x:-x["localElo"]))
    return output
