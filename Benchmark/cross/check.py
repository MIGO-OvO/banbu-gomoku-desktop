"""Reproducibility checks for the second stage. No engine searches or downloads."""
import argparse
import csv
import json
import subprocess
import tempfile
from common import HERE, HERE2, ROOT, OUT, BIG, read, digest, openings
from metrics import main
from arena import CLOCKS, deadline
from ratings import fit
from summarize import groups
import numpy as np


def check(partial=False):
    env=json.loads((OUT/"environment.json").read_text("utf8"))
    for name,expected in env["sha256"].items():
        if not name.startswith((".cache/","src-tauri/resources/")):
            assert digest(ROOT/name)==expected,name
    assert np.allclose(fit(np.array([[1]]),np.array([.5]),np.ones((1,1))),1500)
    assert fit(np.array([[1]]),np.array([1]),np.ones((1,1)))[0,0]>1500
    sample=dict(ms=155,limit=100,move="D4",frames=[[96,dict(rank=0,moves=["D5"])],
                [99,dict(rank=1,moves=["A1"])],[101,dict(rank=0,moves=["A3"])]])
    assert deadline(sample,"avx")["move"]=="D5"
    assert deadline(dict(ms=155,limit=100,move="D4",frames=[]),"avx")["move"] is None
    data=main()
    games=read("games.jsonl")
    pairs=groups(games,["rap","model","ms","visits","index"])
    assert all(g["opening"]==openings()[g["index"]] and g["rule"][0]==g["model"][0] for g in games)
    for g in games:
        for h in g["history"]:
            if h["model"]==g["model"] and g["visits"]:
                assert 400<=h["visits"]<480 and h["rows"]>=0
            if g["visits"] or g["rap"]=="full-return":
                continue
            if h["model"]==g["model"]:
                frame=h.get("atCutoff",h.get("last"))
                if not frame or frame[0]>g["ms"]:
                    assert h["move"] is None
                else:
                    assert h["move"]==frame[1][0][0]
            elif h["ms"]>g["ms"]:
                assert "returned" in h
    assert len(read("threads.jsonl"))==36 and len(read("web.jsonl"))==21
    assert len(read("parallel.jsonl"))==144
    assert len(read("clocks.jsonl"))==36
    assert len(read("positions.jsonl"))==344
    assert len(data["timeline"])==288
    assert len(data["parallel"])==9
    assert all(r["pairs"]==8 and r["dual_overlapMs"]>0 for r in data["parallel"])
    assert len({(r["rule"],r["model"],r["group"]) for r in data["accuracy"]})==27
    proofs=json.loads((OUT/"proofs.json").read_text("utf8"))
    assert sorted([[r["pos"],r["move"]] for r in proofs])==json.loads((OUT/"contested.json").read_text("utf8"))
    if not partial:
        view=json.loads((OUT/"webview.json").read_text("utf8"))
        assert len(view["samples"])==21
        assert all(x["variant"] in (("full","multi") if x["installed"] else ("fallback",)) for x in view["samples"])
        assert len(data["sameRoot"])==18
        assert len(data["clockCost"])==2*(len(CLOCKS)+1)
        strict=[g for g in games if g["rap"]=="avx" and not g["visits"]]
        by_clock=[r for r in data["clockCost"] if r["group"]!="human"]
        assert sum(r["n"] for r in by_clock)==sum(len(g["history"]) for g in strict)
        for reason,field in [("illegal","illegal"),("timeout","timeouts")]:
            assert sum(r[field] for r in by_clock)==sum(g["reason"]==reason for g in strict)
        assert all(len(gs)==2 for gs in pairs.values())
        for model in [*BIG.values(),"r10","s10","f10"]:
            assert {g["ms"] for g in games if g["rap"]=="avx" and g["model"]==model and not g["visits"]}==set(CLOCKS)
            assert all(sum(g["model"]==model and g["rap"]==name for g in games)>=4 for name in ["full","full-return"])
            assert sum(g["model"]==model and g["rap"]=="avx" and g["ms"]==500 and not g["visits"] for g in games)>=16
        for model in BIG.values():
            assert sum(g["model"]==model and g["visits"] for g in games)>=8
    for path in OUT.glob("*.csv"):
        with path.open(encoding="utf-8-sig") as f:
            header=next(csv.reader(f))
            assert len(header)==len(set(k.lower() for k in header)),path
    # The historical verifier intentionally handles only the phase-I Renju file.
    import os
    with tempfile.TemporaryDirectory() as empty:
        subprocess.run(["node",HERE/"rules.mjs","verify"],env={**os.environ,"BANBU_RESULTS":empty},check=True)
    subprocess.run(["node",HERE2/"proofs.mjs","--check"],check=True)
    subprocess.run(["node",HERE2/"verify.mjs",*(["--partial"] if partial else [])],check=True)
    print("Checked",len(games),"games;",len(data["leaderboard"]),"rating rows")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--partial",action="store_true")
    check(parser.parse_args().partial)
