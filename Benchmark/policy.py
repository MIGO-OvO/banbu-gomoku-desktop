"""Paired, live test of a stability-based stop rule vs a 400 ms window and 400 Visits."""
from contextlib import closing
import random
import time
from engine import Engine, SEED, append, candidates, now, read, recording, HERE, json
from matrix import chosen, POSITIONS


def stable(prev,curr):
    support=sum(c[1] for c in curr)
    return (prev[0][0]==curr[0][0] and support>=20 and curr[0][1]>=.65*support
            and abs(curr[0][2]-prev[0][2])<=.03)


def stream(e,adaptive):
    start=now()
    e.send("kata-analyze 5")
    frames=[]
    deadline=start+.4
    while now()<deadline:
        try:
            ts,line=e.line(deadline)
        except TimeoutError:
            break
        if line.startswith("info move ") and ts<=deadline:
            top=candidates(line)
            frames.append([round(1000*(ts-start),3),top])
            if adaptive and len(frames)>1 and ts-start>=.15 and stable(frames[-2][1],top):
                break
    t=now()
    e.cmd("stop")
    stop=now()
    return dict(move=frames[-1][1][0][0] if frames else None,ms=round((stop-start)*1000,3),
                stopMs=round((stop-t)*1000,3),frames=frames)


def run():
    positions=[p for p in POSITIONS if p["rule"]=="renju"]+json.loads((HERE/"challenge.json").read_text("utf8"))
    done={r["id"] for r in read("policy.jsonl",resume=True)}
    with recording("policy"):
        for model in ("r10","r28"):
            rng=random.Random(SEED)
            cfg=chosen(model)
            with closing(Engine(cfg,"policy")) as e:
                e.setup(["B H8"],"maxTime",.5)
                e.search()
                for p in positions:
                    order=["adaptive","fixed","visits"]
                    rng.shuffle(order)
                    for mode in order:
                        key=f'{model}/{p["id"]}/{mode}'
                        if key in done:
                            continue
                        e.setup(p["moves"],"maxVisits",400 if mode=="visits" else 100000000)
                        ts=time.time()
                        data=e.search() if mode=="visits" else stream(e,mode=="adaptive")
                        row=dict(id=key,cfg=cfg,mode=mode,pos=p["id"],kind=p["kind"],start=ts,
                                 hit=int(data["move"] in p["answers"]) if p["answers"] else None,**data)
                        append("policy.jsonl",row)
                        print(key,data["move"],data["ms"],flush=True)


if __name__=="__main__":
    run()
