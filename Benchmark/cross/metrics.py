"""Paired opening statistics, decision accuracy, energy and overlap. No engines run here."""
from bisect import bisect_left
import csv
import json
import math
import statistics as st
import numpy as np
from common import HERE, OUT, BYID, SEED, read
from summarize import elo, groups, wilson
from arena import CLOCKS


def mean(xs):
    valid=[x for x in xs if x is not None]
    return round(st.mean(valid),5) if valid else None


def q(xs,p=.5):
    valid=[x for x in xs if x is not None]
    return round(float(np.quantile(valid,p)),4) if valid else None


def write(name,rows):
    if not rows:
        return
    fields=list(dict.fromkeys(k for r in rows for k in r))
    with (OUT/(name+".csv")).open("w",encoding="utf-8-sig",newline="") as f:
        w=csv.DictWriter(f,fieldnames=fields,lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


class Telemetry:
    def __init__(self):
        self.rows=sorted(read("sensors.jsonl"),key=lambda s:s["ts"])
        self.stamps=[s["ts"] for s in self.rows]

    def sample(self,ts,ms):
        s=self.rows[bisect_left(self.stamps,ts):bisect_left(self.stamps,ts+ms/1000)]
        values={k:mean(x.get(k) for x in s) for k in
                ("boardW","gpuPct","hostCpu","gpu0Bytes","hotC","MHz","availMiB")}
        return dict(sensorN=len(s),**values,boardJ=round(values["boardW"]*ms/1000,3) if values["boardW"] is not None else None)


def ci(xs):
    a=np.array(xs,dtype=float)
    if len(a)<2:
        return None,None
    rng=np.random.default_rng(SEED)
    sample=rng.choice(a,size=(20000,len(a))).mean(axis=1)
    return q(sample,.025),q(sample,.975)


def score(g):
    return .5 if g["winner"] is None else float(g["winner"]==g["model"])


def rates(games):
    # Each opening has the same weight, even if the same opening recurs at several clocks.
    clusters=[st.mean(score(g) for g in gs) for gs in groups(games,["index"]).values()]
    p=st.mean(clusters)
    n=len(clusters)
    l,h=ci(clusters)
    # Independent bounded clusters. Descriptive when openings are purposively chosen.
    rad=math.sqrt(math.log(120)/(2*n))
    lb,hb=max(0,p-rad),min(1,p+rad)
    plus=sum(x>.5 for x in clusters)
    minus=sum(x<.5 for x in clusters)
    z=plus+minus
    sign=min(1,2*sum(math.comb(z,i) for i in range(min(plus,minus)+1))/2**z)
    # Continuity correction only for finite plotting/ranking; keep raw Elo separate.
    plotp=(p*n+.5)/(n+1)
    return dict(openings=n,score=round(p,5),elo=elo(p),localElo=round(1500+elo(plotp),1),
                lo=l,hi=h,boundLo=round(lb,5),boundHi=round(hb,5),eloLo=elo(lb),eloHi=elo(hb),
                signP=round(sign,6),positive=plus,negative=minus)


def resources(hands):
    ms=[h["ms"] for h in hands]
    return dict(n=len(hands),meanMs=mean(ms),p50=q(ms),p95=q(ms,.95),p99=q(ms,.99),
                firstP50=q([h.get("first") for h in hands]),speed=q([h.get("speed") for h in hands]),
                cores=round(sum(h["cpuMs"] for h in hands)/sum(ms),4) if ms else None,
                rss=q([h["rss"] for h in hands]),rssPeak=max((h["rss"] for h in hands),default=None),
                sampled=sum(h.get("boardW") is not None for h in hands),
                **{k:mean(r.get(k) for r in hands) for k in ("cpuMs","boardW","boardJ","gpuPct","hostCpu","hotC","gpu0Bytes")})


def arena(sensor):
    rounds=[]
    for pair in groups(read("games.jsonl"),["rap","model","ms","visits","index"]).values():
        if len(pair)==2 and len({g["black"] for g in pair})==2:
            rounds.extend(pair)
    turns,errors,records=[],[],[]
    for g in rounds:
        group="400V" if g["visits"] else str(g["ms"])
        g["group"]=group
        last={}
        for i,h in enumerate(g["history"]):
            final=i+1==len(g["history"])
            m=h["model"]
            wr=h.get("wr")
            actual=.5 if g["winner"] is None else float(g["winner"]==m)
            decline=round(last[m]-wr,5) if m in last and wr is not None else None
            row=dict(game=g["id"],group=group,rule=g["rule"],rap=g["rap"],knet=g["model"],index=g["index"],
                     ply=i+len(g["opening"])+1,**{k:h.get(k) for k in
                     ("model","side","move","ts","ms","cpuMs","rss","first","wr","speed","depth","visits","rows","frameCount")},
                     target=h.get("limit"),over=int(h["ms"]>h["limit"]) if "limit" in h else None,
                     late50=int(h["ms"]>h["limit"]+50) if "limit" in h else None,
                     timeout=int(final and g["reason"]=="timeout"),illegal=int(final and g["reason"]=="illegal"),
                     actual=actual,brier=round((wr-actual)**2,6) if wr is not None else None,
                     decline=decline,**sensor.sample(h["ts"],h["ms"]))
            if wr is not None:
                last[m]=wr
            turns.append(row)
            if row["timeout"] or row["illegal"] or (decline is not None and decline>=.35):
                errors.append(row)
        records.append({k:g[k] for k in ("id","model","rule","rap","ms","group","index","winner","black","reason","gameS")}
                       |dict(score=score(g),plies=len(g["history"]),opening=" ".join(m[2:] for m in g["opening"])))
    keys=["rule","rap","model"]
    pools=groups(rounds,keys+["group"])
    for dims,gs in groups([g for g in rounds if not g["visits"] and 500<=g["ms"]<=5000],keys).items():
        pools[dims+("human",)]=gs
    by_game=groups(turns,["game"])
    tables=[]
    play=[]
    for (rule,rap,model,group),gs in pools.items():
        hands=[t for g in gs for t in by_game[g["id"],]]
        info=dict(rule=rule,rap=rap,model=model,group=group)
        wins=sum(score(g)==1 for g in gs)
        draws=sum(score(g)==.5 for g in gs)
        out=dict(**info,pairs=len(gs)//2,games=len(gs),wins=wins,draws=draws,losses=len(gs)-wins-draws,
                 winRate=round(wins/len(gs),4),drawRate=round(draws/len(gs),4),
                 lossRate=round((len(gs)-wins-draws)/len(gs),4),
                 blackWins=sum(g["black"]==g["winner"] for g in gs),meanGameS=mean(g["gameS"] for g in gs),
                 scoreNoTechnical=mean(score(g) for g in gs if g["reason"] in ("win","draw")),**rates(gs))
        for name,m in (("rap",rap),("kata",model)):
            subset=[h for h in hands if h["model"]==m]
            if not subset:
                continue
            use=resources(subset)
            for field in ["ms","over","late50","timeout","illegal","brier"]:
                out[name+field.title()]=mean(h[field] for h in subset)
            first=[next((h for h in by_game[g["id"],] if h["model"]==m and h["wr"] is not None),None) for g in gs]
            play.append(dict(**info,player=m,**use,over=out[name+"Over"],late50=out[name+"Late50"],
                             timeouts=sum(h["timeout"] for h in subset),illegal=sum(h["illegal"] for h in subset),
                             brier=out[name+"Brier"],firstBrier=mean(h["brier"] for h in first if h),
                             wrN=sum(h["wr"] is not None for h in subset),firstN=sum(h is not None for h in first)))
        if out.get("rapMs") and out.get("kataMs"):
            out["timeRatio"]=round(out["kataMs"]/out["rapMs"],4)
        tables.append(out)
    tables.sort(key=lambda r:(r["rule"],r["rap"],r["group"],-r["localElo"]))
    write("games",records)
    write("moves",turns)
    write("incidents",errors)
    breakdown=[]
    for (rule,rap,model,group,index),gs in groups(rounds,keys+["group","index"]).items():
        row=dict(rule=rule,rap=rap,model=model,group=group,index=index,target=gs[0]["ms"],
                 opening=" ".join(m[2:] for m in gs[0]["opening"]),score=mean(score(g) for g in gs),
                 blackWins=sum(g["black"]==g["winner"] for g in gs))
        for field,name in (("rapMs",rap),("kataMs",model)):
            row[field]=mean(t["ms"] for g in gs for t in by_game[g["id"],] if t["model"]==name)
        if row["rapMs"] and row["kataMs"]:
            row["ratio"]=round(row["kataMs"]/row["rapMs"],4)
            row["within10"]=abs(row["ratio"]-1)<=.10
        breakdown.append(row)
    write("pairs",breakdown)
    write("elo",tables)
    write("resources",play)
    # Pool only operational metrics by clock. Ratings stay within rules and time controls.
    clocks=[]
    native=[g for g in rounds if g["rap"]=="avx" and not g["visits"]]
    for ms in [*CLOCKS,"human"]:
        gs=[g for g in native if (500<=g["ms"]<=5000 if ms=="human" else g["ms"]==ms)]
        if not gs:
            continue
        for rapfi in (True,False):
            per_game=[[h for h in by_game[g["id"],] if (h["model"]=="avx")==rapfi] for g in gs]
            hands=[h for game in per_game for h in game]
            first=[next((h["brier"] for h in game if h["brier"] is not None),None) for game in per_game]
            clocks.append(dict(group=ms,player="avx" if rapfi else "KataGomo",games=len(gs),
                blackWins=sum(g["black"]==g["winner"] for g in gs),**resources(hands),
                late50=sum(h["late50"] for h in hands),timeouts=sum(h["timeout"] for h in hands),
                illegal=sum(h["illegal"] for h in hands),wrN=sum(h["wr"] is not None for h in hands),
                brier=mean(h["brier"] for h in hands),firstN=sum(v is not None for v in first),firstBrier=mean(first)))
    write("clock-cost",clocks)
    return tables,play,clocks


def pilot(sensor):
    rows=[]
    for name in ["threads","web"]:
        for r in read(name+".jsonl"):
            if r["index"]==25:
                continue
            rows.append(r["cfg"] | {k:r[k] for k in ["index","first","ms","cpuMs","rss","move","speed","depth"]}
                        | sensor.sample(r["ts"],r["ms"]))
    out=[]
    for (m,t,b),xs in groups(rows,["model","threads","memoryMiB"]).items():
        out.append(dict(model=m,threads=t,memory=b,**resources(xs),
                        depth=q([float(x["depth"]) for x in xs if x["depth"] is not None])))
    write("threads",out)
    return out


def position_rows(sensor):
    rows=[]
    def add(pos,model,clock,move,top,wr,valid,**metrics):
        p=BYID[pos]
        ans=p["answers"]
        if move and move not in top:
            top=[move]+top
        rows.append(dict(pos=pos,model=model,group=clock,rule=p["rule"],kind=p["kind"],difficulty=p["difficulty"],
                         move=move,top=" ".join(top[:3]),wr=wr,valid=int(valid),answers=" ".join(ans),
                         hit=int(move in ans) if ans else None,top3=int(bool(set(top[:3])&set(ans))) if ans else None,
                         **metrics))
    for r in read("positions.jsonl"):
        add(r["pos"],r["cfg"]["model"],str(r["limit"]),r["move"],r["top"],r["wr"],
            r["verdict"] in ("ok","win","draw"),**{k:r[k] for k in ("ms","first","cpuMs","rss","speed")},
            **sensor.sample(r["ts"],r["ms"]))
    with (HERE/"results/trials.csv").open(encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            if r["model"]=="f20" or r["phase"] not in ("strength","extra") or r["rep"]!="0":
                continue
            if (r["unit"],float(r["budget"])) not in (("maxTime",.4),("maxVisits",400.)):
                continue
            if r["phase"]=="extra" and not r["pos"].startswith("challenge"):
                continue
            add(r["pos"],r["model"],"400V" if r["unit"]=="maxVisits" else "400",r["move"],r["top"].split(),
                float(r["winrate"]) if r["winrate"] else None,not int(float(r["bad"] or 0)),
                **{k:float(r[k]) if r[k] else None for k in
                   ("ms","first","cpuMs","rss","boardW","boardJ","gpuPct","hostCpu","hotC","gpu0Bytes")})
    assert len({(r["model"],r["group"],r["pos"]) for r in rows})==len(rows)
    contested=sorted({(r["pos"],r["move"]) for r in rows if r["hit"]==0 and r["valid"]})
    (OUT/"contested.json").write_text(json.dumps(contested)+"\n","utf8")
    file=OUT/"proofs.json"
    certificates=json.loads(file.read_text("utf8")) if file.exists() else []
    proven={(p["pos"],p["move"]) for p in certificates if p["status"]=="proved"}
    for r in rows:
        r["supported"]=int(bool(r["hit"]) or (r["pos"],r["move"]) in proven) if r["hit"] is not None else None
    aggregate=[]
    for (rule,m,b),xs in groups(rows,["rule","model","group"]).items():
        labeled=[r for r in xs if r["hit"] is not None]
        n=len(labeled)
        hits=sum(r["hit"] for r in labeled)
        lo,hi=wilson(hits,n)
        result=dict(rule=rule,model=m,group=b,scored=n,hits=hits,accuracy=mean(r["hit"] for r in labeled),
                    top3=mean(r["top3"] for r in labeled),lo=lo,hi=hi,illegal=sum(1-r["valid"] for r in xs),
                    supported=sum(r["supported"] for r in labeled),supportedRate=mean(r["supported"] for r in labeled),
                    multi3=mean(int(len(r["top"].split())>=3) for r in xs),**resources(xs))
        for kind in ("win","defense","vcf","vct","challenge"):
            sel=[r for r in labeled if (r["pos"].startswith("challenge") if kind=="challenge" else r["kind"]==kind)]
            result[kind+"N"]=len(sel)
            result[kind+"Hit"]=mean(r["hit"] for r in sel)
        aggregate.append(result)
    for row in aggregate:
        # Same positions only. Pure tactical retrieval frontier, never pooled across rules.
        rivals=[r for r in aggregate if r["rule"]==row["rule"] and r["scored"]==row["scored"] and r is not row]
        row["pareto"]=not any(x["meanMs"]<=row["meanMs"] and x["accuracy"]>=row["accuracy"] and
                              (x["meanMs"]<row["meanMs"] or x["accuracy"]>row["accuracy"]) for x in rivals)
        row["paretoSupported"]=not any(x["meanMs"]<=row["meanMs"] and x["supportedRate"]>=row["supportedRate"] and
                              (x["meanMs"]<row["meanMs"] or x["supportedRate"]>row["supportedRate"]) for x in rivals)
    write("decisions",rows)
    write("accuracy",aggregate)
    write("pareto",[r for r in aggregate if (r["pareto"] or r["paretoSupported"]) and r["group"]!="1500"])
    return aggregate,rows


def parallel(sensor):
    details=[]
    for r in read("parallel.jsonl"):
        k,a=r["kata"],r["rap"]
        start=min(k["ts"],a["ts"])
        overlap=max(0,min(k["ts"]+k["ms"]/1000,a["ts"]+a["ms"]/1000)-max(k["ts"],a["ts"]))
        details.append(dict(model=r["kcfg"]["model"],rap=r["rcfg"]["model"],threads=r["rcfg"]["threads"],
                            pos=r["pos"],rep=r["rep"],parallel=r["overlap"],elapsed=r["ms"],overlapMs=round(overlap*1000,2),
                            kMs=k["ms"],rMs=a["ms"],kCpuMs=k["cpuMs"],rCpuMs=a["cpuMs"],
                            speed=a["speed"],kRss=k["rss"],rRss=a["rss"],kMove=k["move"],rMove=a["move"],
                            agree=int(k["move"]==a["move"]),overlap3=len(set(k["top"][:3])&set(a["top"][:3])),
                            wrGap=round(abs(k["wr"]-a["wr"]),4) if a["wr"] is not None and k["wr"] is not None else None,
                            **sensor.sample(start,r["ms"])))
    results=[]
    for (m,rap,t),matches in groups(details,["model","rap","threads"]).items():
        pairs=[sorted(pair,key=lambda x:x["parallel"]) for pair in groups(matches,["rep"]).values() if len(pair)==2]
        if not pairs:
            continue
        alone,dual=zip(*pairs)
        row=dict(model=m,rap=rap,threads=t,pairs=len(pairs))
        for field in ("elapsed","speed","kMs","rMs","kCpuMs","rCpuMs","boardJ","hostCpu","boardW",
                      "gpuPct","hotC","kRss","rRss","agree","overlap3","wrGap","overlapMs"):
            row["solo_"+field]=mean(x[field] for x in alone)
            row["dual_"+field]=mean(x[field] for x in dual)
        for field in ("elapsed","speed","kMs","boardJ"):
            xs=[b[field]/a[field]-1 for a,b in pairs if a[field] and b[field] is not None]
            row[field+"Change"]=mean(xs)
            row[field+"Lo"],row[field+"Hi"]=ci(xs)
        results.append(row)
    write("concurrency",results)
    write("overlap",details)
    return results


def timeline():
    from wasm import vertex
    rows=[]
    for r in read("clocks.jsonl"):
        m=r["cfg"]["model"]
        changes=[]
        for f in r["frames"]:
            if m=="avx":
                if f[1]["rank"]!=0:
                    continue
                changes.append((f[0],f[1]["moves"][0],f[1].get("winrate")))
            elif m=="full":
                changes.append((f[0],vertex(f[1]),f[2]))
            else:
                changes.append((f[0],f[1][0][0],f[1][0][2]))
        if r["ms"]<=10000:
            changes.append((r["ms"],r["move"],r["wr"]))
        for ms in CLOCKS:
            valid=[x for x in changes if x[0]<=ms]
            top=valid[-1][1] if valid else None
            rows.append(dict(pos=r["pos"],rule=r["cfg"].get("rule",BYID[r["pos"]]["rule"]),model=m,ms=ms,
                             ready=int(bool(valid)),move=top,wr=valid[-1][2] if valid else None,
                             final=r["move"],agree=int(top==r["move"]) if valid else None,
                             flips=sum(a[1]!=b[1] for a,b in zip(valid,valid[1:])),elapsed=r["ms"]))
    write("timeline",rows)
    return rows


def complement(rows):
    result=[]
    for (rule,),xs in groups(rows,["rule"]).items():
        for group in ["400","400V"]:
            for rap in ("avx","full","fallback"):
                rapid={x["pos"]:x for x in xs if x["model"]==rap and x["group"]=="400"}
                for m in sorted({r["model"] for r in xs if r["model"][0]==rule[0] and r["model"][1:].isdigit()}):
                    pair=[(rapid[x["pos"]],x) for x in xs if x["model"]==m and x["group"]==group and x["pos"] in rapid]
                    for kind in ["all","open","tactical","challenge"]:
                        sub=[(a,b) for a,b in pair if kind=="all" or (kind=="open" and a["hit"] is None) or
                             (kind=="tactical" and a["hit"] is not None) or (kind=="challenge" and a["pos"].startswith("challenge"))]
                        if not sub:
                            continue
                        scores=[(a["hit"],b["hit"]) for a,b in sub if a["hit"] is not None]
                        result.append(dict(rule=rule,model=m,group=group,rap=rap,kind=kind,n=len(sub),
                            agree=mean(int(a["move"]==b["move"]) for a,b in sub),
                            shared3=mean(len(set(a["top"].split())&set(b["top"].split())) for a,b in sub),
                            wrGap=mean(abs(a["wr"]-b["wr"]) for a,b in sub if a["wr"] is not None and b["wr"] is not None),
                            scored=len(scores),onlyRap=scores.count((1,0)),onlyKata=scores.count((0,1)),
                            both=scores.count((1,1)),neither=scores.count((0,0))))
    write("complement",result)
    return result


def main():
    from ratings import leaderboard
    s=Telemetry()
    ranks,hardware,cost=arena(s)
    scores,positions=position_rows(s)
    board=leaderboard()
    write("leaderboard",board)
    native=leaderboard(native_only=True)
    write("native-elo",native)
    equal=[]
    for r in read("same-root.jsonl"):
        k,a=r["kata"],r["rap"]
        equal.append(dict(rule=r["cfg"]["rule"],pos=r["pos"],model=r["model"],kataMs=float(k["ms"]),
                          rapMs=a["ms"],ratio=round(a["ms"]/float(k["ms"]),4),kataMove=k["move"],rapMove=a["move"],
                          agree=k["move"]==a["move"],overlap3=len(set(a["top"][:3])&set(k["top"].split()[:3])),
                          kataWr=float(k["winrate"]),rapWr=a["wr"],visits=k["visits"],rapSpeed=a["speed"]))
    write("same-root",equal)
    tables=dict(elo=ranks,leaderboard=board,native=native,sameRoot=equal,resources=hardware,clockCost=cost,accuracy=scores,complement=complement(positions),
                threads=pilot(s),parallel=parallel(s),timeline=timeline())
    (OUT/"summary.json").write_text(json.dumps(tables,ensure_ascii=False,indent=2,allow_nan=False)+"\n","utf8")
    print({k:len(v) for k,v in tables.items()})
    return tables


if __name__=="__main__":
    main()
