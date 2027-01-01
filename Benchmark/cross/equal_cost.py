"""Cross-check the aggregate 400 V comparison on identical independent positions."""
import csv
from contextlib import closing
import random

from common import (HERE, SEED, BIG, RULES, Rapfi, BYID, read, append, recording, openings)


def run():
    done={row["pos"] for row in read("same-root.jsonl",True)}
    with (HERE/"results/trials.csv").open(encoding="utf-8-sig") as f:
        cases=[r for r in csv.DictReader(f) if r["phase"]=="strength" and r["model"] in BIG.values()
               and r["unit"]=="maxVisits" and r["budget"]=="400" and r["kind"] in ("opening","middle","late")]
    assert len(cases)==18
    random.Random(SEED).shuffle(cases)
    for rule in RULES.values():
        with closing(Rapfi(rule,16)) as a, recording("same-root-"+rule):
            a.search(openings()[25],400,3)
            for p in cases:
                if p["rule"]!=rule or p["pos"] in done:
                    continue
                # Calibration uses only frozen stage-I timing; never search twice to pick a closer run.
                ms=round(float(p["ms"]))
                a.reset()
                row=a.search(BYID[p["pos"]]["moves"],ms,3,steady=True)
                append("same-root.jsonl",dict(pos=p["pos"],model=p["model"],cfg=a.cfg,
                                              kata={k:p[k] for k in ("move","top","winrate","ms","visits","cpuMs","rss")},
                                              rap=row))
                print(p["pos"],p["move"],ms,row["move"],row["ms"],flush=True)


if __name__=="__main__":
    run()
