"""Block-randomized GTP experiments. Completed trials are immutable checkpoints."""
import argparse
import random
import json
import time
from engine import HERE, SEED, Engine, append, config, read, recording, sgf_games


def scan():
    for model in ["r10","r28","f18"]:
        for batch in [16,4,64]:
            for rep, ply in enumerate([10,17,24]):
                threads = [8,16,24,32,48] if model=="r10" else [8,16,24,32]
                random.Random(SEED+rep+batch).shuffle(threads)
                for n in threads:
                    yield config(model,48 if model=="r10" else 32,batch), dict(
                        pos=f"g1-{ply}", threads=n, unit="maxVisits", budget=400 if model=="r10" else 160, rep=rep)
    for model in ["r10","r28","f18"]:
        for n in ([4,8,12,16] if model=="r10" else [8,16]):
            for rep, ply in enumerate([10,17,24]):
                yield config(model,n,4,18,"cpu"), dict(pos=f"g1-{ply}",threads=n,unit="maxTime",budget=.5,rep=rep)


def board(pos):
    if pos.startswith("g") and "-" in pos:
        g, ply = pos[1:].split("-")
        return sgf_games()[int(g)-1][:int(ply)]
    source = "challenge.json" if pos.startswith("challenge") else "positions.json"
    return next(p["moves"] for p in json.loads((HERE/source).read_text("utf8")) if p["id"]==pos)


def run(phase, cases):
    todo = {}
    done = {row["id"] for row in read("search.jsonl",resume=True)}
    for cfg, trial in cases:
        key = json.dumps([phase,cfg,trial],sort_keys=True,separators=(",",":"))
        if key not in done:
            todo.setdefault(key, (cfg, trial))
    print(phase,len(todo),"remaining",flush=True)
    engine = None
    failed = 0
    incomplete = set()
    with recording(phase) as monitor:
        try:
            for i,(key,(cfg,trial)) in enumerate(todo.items(),1):
                try:
                    if engine and cfg != engine.cfg:
                        engine.close()
                        engine = None
                    if cfg["backend"]=="cpu" and cfg["model"]=="r28" and not engine:
                        import win32api
                        workers=cfg.get("numEigenThreadsPerModel",cfg["threads"])
                        if win32api.GlobalMemoryStatusEx()["AvailPhys"]/1048576 < workers*1050+2500:
                            append("errors.jsonl",dict(id=key,ts=time.time(),error="insufficient RAM for Eigen b28 workers"))
                            print("SKIP memory",key,flush=True)
                            incomplete.add(key)
                            continue
                    if not engine:
                        engine = Engine(cfg, phase)
                        engine.setup(board("g2-9"),"maxTime",.35)
                        warm = engine.search()
                        append("warmup.jsonl",dict(phase=phase,cfg=cfg,**warm))
                    if monitor.samples and monitor.samples[-1].get("hotC",0)>=95:
                        raise SystemExit("GPU hotspot reached 95 C. Cool before resuming.")
                    setup = engine.setup(board(trial["pos"]),trial["unit"],trial["budget"],
                                         clear=not trial.get("hot"),threads=trial["threads"] if phase in ("scan","refine","control") else None)
                    result = engine.search(timeout=600)
                    row = dict(id=key,phase=phase,cfg=cfg,setupMs=setup,**trial,**result)
                    append("search.jsonl",row)
                    print(f"{i}/{len(todo)} {cfg['model']} {cfg['backend']} t{trial['threads']} b{cfg['batch']} {trial['pos']} {result['move']} {result['visits']} visits {result['ms']} ms", flush=True)
                    failed = 0
                except Exception as e:
                    incomplete.add(key)
                    append("errors.jsonl",dict(id=key,ts=time.time(),error=repr(e)))
                    print("ERROR",key,repr(e),flush=True)
                    if engine:
                        engine.close()
                        engine = None
                    failed += 1
                    if failed>=2:
                        raise
        finally:
            if engine:
                engine.close()
    if incomplete:
        raise SystemExit(f"{phase}: {len(incomplete)} missing trials, see errors.jsonl. Resume with the same command.")


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("phases",nargs="+")
    args = parser.parse_args()
    for phase in args.phases:
        if phase=="scan":
            run(phase,scan())
        else:
            from matrix import plan
            run(phase,plan(phase))
