"""Generate the machine-readable tables from immutable trial and game logs."""
from collections import defaultdict
import csv
import json
import math
import re
import statistics as st
import numpy as np
from engine import HERE, OUT, SEED, read
from matrix import POSITIONS
from policy import stable


def groups(rows, fields):
    result=defaultdict(list)
    for r in rows:
        result[tuple(r[f] for f in fields)].append(r)
    return result


def save(name, rows):
    if not rows:
        return
    columns=list(dict.fromkeys(k for r in rows for k in r))
    with (OUT/(name+".csv")).open("w",encoding="utf-8-sig",newline="") as f:
        writer=csv.DictWriter(f,columns,lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def avg(xs):
    data=[x for x in xs if x is not None]
    return round(st.mean(data),4) if data else None


def q(xs,p=.5):
    return round(float(np.quantile(xs,p)),3) if len(xs) else None


def ratio(num,den):
    return round(num/den,4) if den else None


def wilson(hits,n):
    if not n:
        return None,None
    z=1.959964
    p=hits/n
    scale=1+z*z/n
    center=(p+z*z/(2*n))/scale
    delta=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/scale
    return round(max(0,center-delta),4),round(min(1,center+delta),4)


def score(p,move,top):
    if not p:
        return {}
    legal=bool(re.fullmatch(r"[A-HJ-P](?:[1-9]|1[0-5])",move)) and move not in p["forbidden"] and all(x[2:]!=move for x in p["moves"])
    answers=p["answers"]
    return dict(bad=int(not legal),reference=int(move==answers[0]) if answers else None,
                hit=int(move in answers) if answers else None,
                top3=int(any(v in answers for v in top[:3])) if answers else None,
                top5=int(any(v in answers for v in top[:5])) if answers else None)


def environment(samples):
    # Integrated board power is meaningful at block scale. Interpolate only inside contiguous monitoring runs.
    ts=np.array([s["ts"] for s in samples])
    def sample_at(r):
        start=r["ts"]
        end=start+r["ms"]/1000
        i,j=np.searchsorted(ts,[start,end])
        block=samples[max(0,i-1):j+1]
        block=[s for s in block if start-.65<s["ts"]<end+.65]
        if not block or block[0]["ts"]>start or block[-1]["ts"]<end:
            return {}
        times=[s["ts"] for s in block]
        if max(np.diff(times))>1:
            return {}
        data={}
        axis=[start,*times[1:-1],end]
        for field in ("boardW","gpuPct","hostCpu","MHz","hotC","gpu0Bytes","availMiB","3D","Compute"):
            if any(field not in s for s in block):
                continue
            values=np.interp(axis,times,[s[field] for s in block])
            total=float(np.sum((values[1:]+values[:-1])*.5*np.diff(axis)))
            data[field]=round(total/(end-start),3)
            if field=="boardW":
                data["boardJ"]=round(total,3)
        return data
    return sample_at


def flatten(raw,positions,samples):
    sample_at=environment(samples)
    table=[]
    adaptive=[]
    for r in raw:
        cfg=r["cfg"]
        p=positions.get(r["pos"])
        last=r["frames"][-1][1]
        top=[m[0] for m in last]
        row={k:v for k,v in r.items() if k not in ("cfg","frames","id")}
        row.update(model=cfg["model"],backend=cfg["backend"],batch=cfg["batch"],cache=cfg["cache"],
                   eigen=cfg.get("numEigenThreadsPerModel",0),random=cfg.get("nnRandomize","false"),hot=r.get("hot",False),top=" ".join(top),
                   kind=p["kind"] if p else "record",difficulty=p["difficulty"] if p else "open",
                   rule=p["rule"] if p else dict(r="renju",s="standard",f="freestyle")[cfg["model"][0]],
                   side=p["side"] if p else None,winrate=last[0][2],nFrames=len(r["frames"]),
                   flips=sum(a[1][0][0]!=b[1][0][0] for a,b in zip(r["frames"],r["frames"][1:])),
                   vps=round(1000*r["visits"]/r["ms"],2),eps=round(1000*r["rows"]/r["ms"],2),
                   actualBatch=ratio(r["rows"],r["batches"]),**score(p,r["move"],top),**sample_at(r))
        table.append(row)
        if r["unit"]=="maxTime" and r["budget"]==.4 and r["phase"] in ("strength","extra"):
            frames=r["frames"]
            pick=None
            for (t0,prev),(t,curr) in zip(frames,frames[1:]):
                if t>=150 and stable(prev,curr):
                    pick=(curr[0][0],t)
                    break
            pred,ms=pick or (r["move"],r["ms"])
            adaptive.append(dict(model=cfg["model"],pos=r["pos"],rep=r["rep"],fixedMs=r["ms"],
                                 estimatedMs=ms,agree=int(pred==r["move"]),fixedHit=row.get("hit"),
                                 estimatedHit=score(p,pred,[pred]).get("hit"),early=int(ms<r["ms"]-5)))
    return table,adaptive


def aggregate(rows,fields):
    result=[]
    cores=json.loads((OUT/"environment.json").read_text("utf8"))["cpu"]["NumberOfLogicalProcessors"]
    for key,block in groups(rows,fields).items():
        ms=[r["ms"] for r in block]
        item=dict(zip(fields,key))
        item.update(n=len(block),p50=q(ms),p95=q(ms,.95),p99=q(ms,.99),meanMs=avg(ms),
                    firstP50=q([r["first"] for r in block]),firstP95=q([r["first"] for r in block],.95),
                    vpsP50=q([r["vps"] for r in block]),vpsQ1=q([r["vps"] for r in block],.25),
                    vpsQ3=q([r["vps"] for r in block],.75),epsP50=q([r["eps"] for r in block]),
                    batchMean=ratio(sum(r["rows"] for r in block),sum(r["batches"] for r in block)),
                    cpuPct=ratio(100*sum(r["cpuMs"] for r in block),sum(ms)*cores),
                    sensorN=sum("boardJ" in r for r in block))
        for name in ["visits","playouts","rows","setupMs","parseMs","bad","rss","boardW","boardJ","gpuPct",
                     "hostCpu","hotC","MHz","gpu0Bytes","3D","Compute","flips","hit","top3","top5","reference","agree","overlap3","rank3"]:
            item[name]=avg(r.get(name) for r in block)
        t=[r for r in block if r.get("hit") is not None]
        item["scored"]=len(t)
        item["correct"]=sum(r["hit"] for r in t)
        item["lo"],item["hi"]=wilson(item["correct"],len(t))
        for k in ["win","defense","vcf","vct"]:
            item[k+"Hit"]=avg(r["hit"] for r in t if r["kind"]==k)
        result.append(item)
    return result


def elo(p):
    return round(400*math.log10(p/(1-p)),1) if 0<p<1 else None


def match(games,samples):
    stats=[]
    turns=[]
    for g in games:
        g.setdefault("block","initial")
    for (unit,budget,block),entries in groups(games,["unit","budget","block"]).items():
        pairs=groups(entries,["index"])
        paired=[p for p in pairs.values() if len(p)==2 and len({g["black"] for g in p})==2]
        games=[g for p in paired for g in p]
        if not games:
            continue
        for g in games:
            last={}
            for ply,r in enumerate(g["history"],4):
                end=ply==3+len(g["history"])
                value=r["frames"][-1][1][0][2] if r["frames"] else None
                before=last.get(r["model"])
                turns.append(dict(id=g["id"],ply=ply,model=r["model"],move=r["move"],ms=r["ms"],
                                  visits=r.get("visits"),top=value,
                                  delta=round(value-before,6) if value is not None and before is not None else None,
                                  terminal=g["reason"] if end else ""))
                last[r["model"]]=value
        wins=sum(g["winner"]=="r28" for g in games)
        draws=sum(g["winner"] is None for g in games)
        scores=[st.mean(.5 if g["winner"] is None else float(g["winner"]=="r28") for g in p) for p in paired]
        n=len(scores)
        point=st.mean(scores)
        boot=np.random.default_rng(SEED).choice(scores,(20000,n),replace=True).mean(axis=1)
        lo,hi=np.quantile(boot,[.025,.975])
        radius=math.sqrt(math.log(120)/(2*n))
        telemetry=[r for r in samples if r["phase"]=="duel" and any(g["ts"]-g["gameS"]<=r["ts"]<=g["ts"] for g in games)]
        item=dict(unit=unit,budget=budget,block=block,pairs=n,games=2*n,wins28=wins,draws=draws,losses28=2*n-wins-draws,
                  median3D=q([r["3D"] for r in telemetry if "3D" in r]),medianBoardW=q([r["boardW"] for r in telemetry if "boardW" in r]),
                  score28=round(point,4),elo28=elo(point),bootLo=round(float(lo),4),bootHi=round(float(hi),4),
                  eloLo=elo(lo),eloHi=elo(hi),boundLo=round(max(0,point-radius),4),boundHi=round(min(1,point+radius),4),
                  gameS=avg(g["gameS"] for g in games),moves=avg(len(g["history"]) for g in games))
        item["passes"]=sum(g["history"][-1]["move"]=="pass" for g in games)
        item["passAsDraw"]=avg(.5 if g["winner"] is None or g["history"][-1]["move"]=="pass"
                               else float(g["winner"]=="r28") for g in games)
        decisive=[x for x in scores if x!=.5]
        small=min(sum(x>.5 for x in decisive),sum(x<.5 for x in decisive))
        item["signP"]=min(1,2*sum(math.comb(len(decisive),i) for i in range(small+1))/2**len(decisive))
        item["fouls"]=sum(g["reason"]=="illegal" and g["history"][-1]["move"]!="pass" for g in games)
        for model in ["r10","r28"]:
            hands=[m for g in games for m in g["history"] if m["model"]==model]
            item[model+"Ms"]=avg(m["ms"] for m in hands)
            item[model+"Visits"]=avg(m.get("visits") for m in hands)
            item[model+"Hands"]=len(hands)
            item[model+"FirstP95"]=q([m["frames"][0][0] for m in hands if m["frames"]],.95)
            for reason in ["timeout","illegal","win"]:
                item[model+reason]=sum(g["reason"]==reason and g["history"][-1]["model"]==model for g in games)
        stats.append(item)
    save("moves",turns)
    return stats


def frontier(rows):
    for r in rows:
        peers=[p for p in rows if p["rule"]==r["rule"]]
        r["pareto"]=not any(p["meanMs"]<=r["meanMs"] and p["hit"]>=r["hit"] and
                            (p["meanMs"]<r["meanMs"] or p["hit"]>r["hit"]) for p in peers)
    return sorted(rows,key=lambda x:(x["rule"],-x["hit"],x["meanMs"]))


def summarize():
    positions={p["id"]:p for p in POSITIONS+json.loads((HERE/"challenge.json").read_text("utf8"))}
    raw=read("search.jsonl")
    assert len({r["id"] for r in raw})==len(raw)
    samples=sorted(read("sensors.jsonl"),key=lambda s:s["ts"])
    rows,adaptive=flatten(raw,positions,samples)
    strength=[r for r in rows if r["phase"]=="strength"]
    deep=[r for r in rows if r["phase"]=="deep"]
    reference={(r["model"],r["pos"]):r for r in deep if r["unit"]=="maxTime" and r["budget"]==3}
    for r in rows:
        ref=reference.get((r["model"],r["pos"]))
        if ref:
            r["agree"]=int(r["move"]==ref["move"])
            top,base=r["top"].split()[:3],ref["top"].split()[:3]
            r["overlap3"]=round(len(set(top)&set(base))/len(base),3)
            r["rank3"]=round(sum(x==y for x,y in zip(top,base))/len(base),3)
    tests=[r for r in rows if r["phase"] in ("scan","cache","refine","control","cpu")]
    performance=aggregate(tests,"phase model backend threads batch cache hot random eigen unit budget".split())
    speed=[]
    for _,g in groups([p for p in performance if p["phase"]!="cache"],
                      ["phase","model","backend","unit","budget"]).items():
        for rank,r in enumerate(sorted(g,key=lambda x:-x["vpsP50"]),1):
            speed.append(dict(rank=rank,**{k:r[k] for k in (
                "phase","model","backend","unit","budget","threads","batch","cache","eigen","n",
                "vpsP50","vpsQ1","vpsQ3","epsP50","batchMean","p50","p95","p99",
                "cpuPct","rss","gpuPct","boardW","boardJ","hotC","3D")}))
    leaderboard=frontier(aggregate(strength,["rule","model","unit","budget"]))
    by_kind=aggregate(strength,["model","unit","budget","kind","difficulty"])
    stability=aggregate([r for r in rows if r["phase"] in ("extra","strength") and r["pos"] in
                        ("r_opening1","r_middle1","r_vcf9","r_vcf19") and r["unit"]=="maxTime"],["model","budget","pos"])
    challenge=aggregate([r for r in rows if r["pos"].startswith("challenge")],["model","unit","budget"])
    curves=aggregate([r for r in strength+deep if "agree" in r],["model","unit","budget"])
    arena=match(read("games.jsonl"),samples)
    official=[]
    for f in sorted(OUT.glob("official-*.txt")):
        for line in f.read_text("utf8",errors="replace").splitlines():
            m=re.search(r"numSearchThreads =\s*(\d+):.*visits/s = ([\d.]+) nnEvals/s = ([\d.]+) nnBatches/s = ([\d.]+) avgBatchSize = ([\d.]+)",line)
            if m:
                official.append(dict(file=f.stem,threads=int(m[1]),vps=float(m[2]),eps=float(m[3]),bps=float(m[4]),batch=float(m[5])))
    tables=dict(performance=performance,speed_rank=speed,leaderboard=leaderboard,by_kind=by_kind,stability=stability,
                challenge=challenge,curves=curves,arena=arena,official=official)
    tables["by_side"]=aggregate(strength,["model","unit","budget","side"])
    live=[]
    trials=[dict(model=r["cfg"]["model"],**r) for r in read("policy.jsonl")]
    fixed={(r["model"],r["pos"]):r for r in trials if r["mode"]=="fixed"}
    for (model,mode),block in groups(trials,["model","mode"]).items():
        hits=[r["hit"] for r in block if r["hit"] is not None]
        pairs=[(r,fixed[model,r["pos"]]) for r in block if (model,r["pos"]) in fixed]
        live.append(dict(model=model,mode=mode,n=len(block),scored=len(hits),correct=sum(hits),
                         meanMs=avg(r["ms"] for r in block),p95=q([r["ms"] for r in block],.95),
                         timeouts=sum(r["move"] is None for r in block),
                         early=sum(r["ms"]-r["stopMs"]<395 for r in block) if mode=="adaptive" else None,
                         agreeWithFixed=avg(int(r["move"]==f["move"]) for r,f in pairs),
                         gained=sum(r["hit"]==1 and f["hit"]==0 for r,f in pairs),
                         lost=sum(r["hit"]==0 and f["hit"]==1 for r,f in pairs)))
    tables["policy"]=live
    reuse=[]
    sample_at=environment(samples)
    for r in read("reuse.jsonl"):
        s=r["second"]
        idle=sample_at(dict(ts=r["idleStart"],ms=(r["idleEnd"]-r["idleStart"])*1000))
        reuse.append(dict(id=r["id"],mode=r["mode"],ponder=r["cfg"]["ponderingEnabled"],
                    idleCpuMs=round(r["idleCpuMs"],3),stopMs=r["stopMs"],setupMs=r["setupMs"],
                    ms=s["ms"],visits=s["visits"],inherited=s["visits"]-s["playouts"],
                    evals=s["rows"],idleW=idle.get("boardW"),idleGpu=idle.get("gpuPct")))
    tables["reuse"]=reuse
    tables["startup"]=aggregate_starts(read("starts.jsonl"))
    tables["sustained"]=sustained_windows(read("sustained.jsonl"),samples)
    tables["desktop"]=desktop_metrics()
    save("trials",rows)
    save("adaptive",adaptive)
    for name,data in tables.items():
        save(name,data)
    (OUT/"summary.json").write_text(json.dumps(tables,ensure_ascii=False,indent=2,allow_nan=False)+"\n","utf8")
    print(len(rows),"searches",len(samples),"telemetry samples",len(adaptive),"adaptive replays")
    return tables,rows


def aggregate_starts(starts):
    rows=[dict(model=r["cfg"]["model"],backend=r["cfg"]["backend"],**r) for r in starts]
    return [dict(model=m,backend=b,n=len(g),**{k+"P50":q([r[k] for r in g if k in r])
                for k in ("init","tuningCache","net","ready","handshake","rss")},
                readyP95=q([r["ready"] for r in g],.95))
            for (m,b),g in groups(rows,["model","backend"]).items()]


def sustained_windows(runs,samples):
    rows=[]
    for run in runs:
        for start in range(0,run["seconds"],30):
            end=min(run["seconds"],start+30)
            frames=[f for f in run["frames"] if start<=f[0]<end]
            s=[v for v in samples if run["ts"]+start<=v["ts"]<run["ts"]+end]
            if frames:
                rows.append(dict(seconds=run["seconds"],start=start,end=end,frames=len(frames),
                                 rssFirst=frames[0][2],rssLast=frames[-1][2],rssPeak=max(f[2] for f in frames),
                                 **{k+"P50":q([v[k] for v in s if k in v]) for k in
                                    ("gpuPct","MHz","hotC","boardW","gpu0Bytes","3D")}))
    return rows


def desktop_metrics():
    rows=[]
    for path in sorted(OUT.glob("desktop*.json")):
        r=json.loads(path.read_text("utf8"))
        t=dict(r["marks"])
        info=[a for a,line in r["events"] if line.startswith("info move")]
        dom=[a for a,line in r["refresh"] if line]
        first=lambda times,k:round(next(a for a in times if a>=t[k])-t[k],2)
        steady=lambda times:np.diff([a for a in times if t["first"]<=a<t["change"]])
        trips=r.get("roundTrips",[])
        row=dict(file=path.name,readyMs=round(r["readyMs"],2),initial=r["initial"]["profile"],
                 switched=r["switched"]["profile"],infoMs=first(info,"request"),candidateMs=first(dom,"request"),
                 resumeMs=first(dom,"resume"),switchMs=first(dom,"switch"),
                 pauseMs=round(t["paused"]-t["stop"],2),errors=len(r["errors"]),roundTrips=len(trips),
                 writeP50=q([v[1] for v in trips]),rttP50=q([v[2] for v in trips]),rttP95=q([v[2] for v in trips],.95))
        cleared=next(a for a,line in r["refresh"] if a>=t["change"] and not line)
        row["changeMs"]=first([a for a in dom if a>cleared],"change")
        row["observedStopAckMs"]=first([a for a,line in r["events"] if line.startswith("=")],"stop")
        for name,series in [("raf",r["frames"]),("info",info),("dom",dom)]:
            diff=steady(series)
            row.update({name+"N":len(diff)+1,name+"P50":q(diff),name+"P95":q(diff,.95),name+"P99":q(diff,.99)})
        rows.append(row)
    return rows


if __name__=="__main__":
    summarize()
