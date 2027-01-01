"""Observe thinking between moves and stop latency on the same GTP process."""
from contextlib import closing
import argparse
import win32api
import time
from engine import Engine, config, recording, process, sgf_games, append, read, now, candidates


def paired():
    done={r["id"] for r in read("reuse.jsonl",resume=True)}
    for pondering in ("false","true"):
        cfg=config("r10",16,16,18,ponderingEnabled=pondering,maxTimePondering=1)
        todo=[(i,mode,f"{pondering}-{i}-{mode}") for i in range(5)
              for mode in ("incremental","rebuild","reset") if f"{pondering}-{i}-{mode}" not in done]
        if not todo:
            continue
        with closing(Engine(cfg,"reuse")) as e:
            for i,mode,key in todo:
                moves=sgf_games()[0][:10+i]
                e.setup(moves,"maxVisits",400)
                first=e.search()
                cpu,rss=process(e.p._handle)
                ts=time.time()
                time.sleep(.8)
                t=now()
                e.cmd("stop")
                stop=round((now()-t)*1000,3)
                idle=process(e.p._handle)[0]-cpu
                end=time.time()
                setup=0
                if mode!="incremental":
                    setup=e.setup(moves+[("W " if len(moves)%2 else "B ")+first["move"]],"maxVisits",400,clear=mode=="reset")
                second=e.search()
                e.cmd("stop")
                append("reuse.jsonl",dict(id=key,cfg=cfg,mode=mode,idleStart=ts,idleEnd=end,idleCpuMs=idle,
                                        stopMs=stop,setupMs=setup,first=first,second=second))
                print(key,first["move"],second["visits"],second["playouts"],second["ms"],flush=True)


def sustained(seconds,monitor):
    cfg=config("r10",32,32)
    if any(row["seconds"]==seconds for row in read("sustained.jsonl",resume=True)):
        return
    with closing(Engine(cfg,"sustained")) as e:
        e.setup(sgf_games()[0][:12],"maxTime",seconds+10)
        ts=time.time()
        start=now()
        e.send("kata-analyze 10")
        frames=[]
        while now()-start<seconds:
            stamp,line=e.line(now()+10)
            if line.startswith("info move "):
                top=candidates(line)
                cpu,rss=process(e.p._handle)
                frames.append([round(stamp-start,4),top[0][:3],rss,cpu])
                if len(frames)%50==0:
                    if (monitor.samples and monitor.samples[-1].get("hotC",0)>=95
                            or win32api.GlobalMemoryStatusEx()["AvailPhys"] < 2048*1048576):
                        e.cmd("stop")
                        append("errors.jsonl",dict(ts=time.time(),phase="sustained",error="temperature or memory limit"))
                        raise SystemExit("Stopped on temperature or memory limit")
                    print(round(stamp-start,1),"s",rss,"MiB",flush=True)
        t=now()
        e.cmd("stop")
        stop=(now()-t)*1000
        setup=e.setup(sgf_games()[1][:11],"maxVisits",400,clear=False)
        next_result=e.search()
        e.cmd("clear_cache","clear_board")
        time.sleep(1)
        append("sustained.jsonl",dict(ts=ts,cfg=cfg,seconds=seconds,stopMs=stop,frames=frames,
                                      switchSetupMs=setup,next=next_result,afterClearMiB=process(e.p._handle)[1]))
        print(len(frames),"frames, stop ms",stop,flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--seconds",type=int,default=120)
    args=parser.parse_args()
    with recording("interaction") as monitor:
        paired()
        sustained(args.seconds,monitor)
