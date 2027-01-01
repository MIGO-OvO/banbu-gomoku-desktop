"""Offline integrity and protocol checks, no GPU required."""
import argparse
import json
import subprocess
import tempfile
from pathlib import Path
from unittest.mock import patch
import engine
from engine import HERE, OUT, Engine, candidates, digest, read, weight
from duel import openings
from matrix import POSITIONS, plan
from policy import stable
from run import scan
from summarize import elo, score, wilson


def contracts():
    profiles=json.loads((HERE/"profiles.json").read_text("utf8"))
    assert len({p["name"] for p in profiles["tiers"]})==6
    for p in profiles["tiers"]:
        assert len(p["budget"])==1 and set(p["budget"])<={"maxVisits","maxTime"}
        assert next(iter(p["budget"].values()))>0
        for rule,file in profiles["modelsByProfile"][p["profile"]].items():
            key=rule[0]+("10" if p["profile"]=="own" else "28" if rule=="renju" else "18")
            assert weight(key).name==file
    sample="info move J9 visits 32 winrate 0.6 order 0 pv J9 H8 info move K7 visits 2 winrate 0.4 order 1 pv K7"
    moves=candidates(sample)
    assert moves==[["J9",32,.6,0,["J9","H8"]],["K7",2,.4,1,["K7"]]]
    assert stable(moves,moves) and not stable(moves,moves[::-1])
    case=dict(moves=["B H8"],forbidden=["F8"],answers=["K7","J9"])
    assert score(case,"J9",["K7"])["hit"] and not score(case,"J9",["K7"])["reference"]
    assert all(score(case,x,[])["bad"] for x in ("pass","I9","F8","H8","P16"))
    assert len({tuple(o) for o in openings()})==26
    assert elo(.5)==0 and elo(1) is None and wilson(0,0)==(None,None)
    class Wire:
        def cmd(self,*commands):
            self.commands=commands
    w=Wire()
    Engine.setup(w,["B H8"],"maxTime",.1,True,32)
    assert w.commands[:4]==("clear_cache","clear_board","kata-set-param numSearchThreads 32","play B H8")
    assert "kata-set-param maxTime 0.1" in w.commands
    Engine.setup(w,[],"maxVisits",400,False)
    assert "clear_cache" not in w.commands and "kata-set-param maxVisits 400" in w.commands
    with tempfile.TemporaryDirectory() as temp, patch.object(engine,"OUT",Path(temp)):
        p=Path(temp)/"interrupt.jsonl"
        p.write_bytes(b'{"ok":1}\n{"incompl')
        assert read(p.name,resume=True)==[{"ok":1}]
        assert p.with_suffix(".partial").read_bytes()==b'{"incompl'
        engine.append(p.name,{"ok":2})
        assert len(read(p.name))==2


def check_results(full):
    info=json.loads((OUT/"environment.json").read_text("utf8"))
    assert all(digest(weight(model))==m["sha256"] for model,m in info["models"].items())
    assert all(digest(engine.ASSETS/p)==sha for p,sha in info["verified"].items())
    assert all(digest(engine.WORK/p)==sha for p,(_,sha) in info["external"].items())
    if (OUT/"tuning").is_dir():
        assert all(digest(OUT/"tuning"/f)==sha for f,sha in info["tuning"].items())
    assert digest(engine.CFG)==info["configHash"]
    rows=read("search.jsonl")
    ids={r["id"] for r in rows}
    assert len(rows)==len(ids)
    for r in rows:
        assert r["frames"] and r["first"]<=r["ms"] and r["visits"]>=r["playouts"]>0
        assert r["rows"]>=r["batches"]>=0
        assert all(frame[1][0][3]==0 for frame in r["frames"])
        if r["unit"]=="maxVisits":
            assert r["visits"]>=r["budget"],r["id"]
        if r["unit"]=="maxPlayouts":
            assert r["playouts"]>=r["budget"],r["id"]
    assert len(POSITIONS)==93
    for phase in ["scan","strength","refine","cache","deep","extra","cpu","control"]:
        expected={json.dumps([phase,cfg,tr],sort_keys=True,separators=(",",":"))
                  for cfg,tr in (scan() if phase=="scan" else plan(phase))}
        missing=expected-ids
        print(phase,len(expected)-len(missing),"/",len(expected))
        assert not missing or (not full and len(missing)==len(expected)),list(missing)[:2]
    games=read("games.jsonl")
    assert len({g["id"] for g in games})==len(games)
    subprocess.run(["node",HERE/"rules.mjs","verify"],check=True)
    if full:
        for name,total in [("policy",228),("reuse",30)]:
            items=read(name+".jsonl")
            assert len(items)==len({r["id"] for r in items})==total
        assert {120,600}<={r["seconds"] for r in read("sustained.jsonl") if r["frames"][-1][0]>=r["seconds"]-1}
        assert len(json.loads((OUT/"onnx.json").read_text("utf8"))["cases"])==93
        for name in ("desktop.json","desktop-2.json","desktop-3.json"):
            app=json.loads((OUT/name).read_text("utf8"))
            assert app["events"] and app["refresh"] and app["initial"]["activeModelName"]!=app["switched"]["activeModelName"]
            assert not app["errors"]
            if name!="desktop.json":
                assert len(app["roundTrips"])==30
        assert len(list((OUT/"figures").glob("*.png")))>=8
        for unit,budget,label,counts in [("maxTime",.12,"initial",{8,16,26}),("maxVisits",100,"initial",{8}),
                                         ("maxTime",.25,"initial",{8,12}),("maxTime",.12,"repeat",{8})]:
            block=[g for g in games if g["unit"]==unit and g["budget"]==budget and g.get("block","initial")==label]
            n=len(block)//2
            assert n in counts
            assert {(g["index"],g["black"]) for g in block}=={(i,m) for i in range(n) for m in ("r10","r28")}
            assert all(g["opening"]==openings()[g["index"]] for g in block)
        assert all(g["winner"] in ("r10","r28",None) for g in games)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--results",action="store_true")
    p.add_argument("--full",action="store_true")
    args=p.parse_args()
    contracts()
    if args.results or args.full:
        check_results(args.full)
    print("OK")
