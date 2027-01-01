"""Exercise the repository's actual browser worker with local, hash-checked assets."""
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import threading
import time
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from common import ROOT, PACK, SHA, ABC, digest, now, append
import win32api
from sensors import process

START = """() => {
 window.benchWorker?.terminate();
 const w = window.benchWorker = new Worker('/rapfi/rapfi-worker.js');
 let seq=0;
 window.ask = ({moves,rule,ms,n,variant})=>new Promise((ok,fail)=>{
   const requestId='test'+(++seq), t=performance.now();
   const timer=setTimeout(()=>fail(Error('WASM search timeout')),ms+30000);
   const frames=[];
   w.onerror=e=>fail(Error(e.message));
   w.onmessage=({data:d})=>{
     if(d.requestId && d.requestId!==requestId) return;
     if(d.type==='error') fail(Error(d.message));
     if(d.type==='progress' && d.candidates?.length)
        frames.push([performance.now()-t,d.candidates[0].move,d.winRate,d.nodes]);
     if(d.type==='result') {
        clearTimeout(timer);
        ok({variant:d.variant,elapsed:performance.now()-t,result:d.result,frames});
     }
   };
   w.postMessage({type:'analyze',requestId,engine:variant,moves,rule,
     player:moves.length%2?'white':'black',size:15,topN:n,multi:variant==='multi',threads:8,
     dataUrl:variant==='fallback'?undefined:location.origin+'/full.data',
     maxMemoryMb:128,maxDepth:96,timeMs:ms,finishOnBareMove:true,stopOnProvenWin:true});
 });
 return {isolated:crossOriginIsolated,cores:navigator.hardwareConcurrency};
}"""


def vertex(p):
    return ABC[p["col"]]+str(15-p["row"]) if p else None


class Wasm:
    def __init__(self,rule,variant="full"):
        assert variant=="fallback" or digest(PACK)==SHA
        self.rule=rule
        self.play=sync_playwright().start()
        self.browser=self.play.chromium.launch(channel="msedge",headless=True)
        self.page=self.browser.new_page()
        self.variant=variant
        self.handles=[]
        class Handler(BaseHTTPRequestHandler):
            def log_message(self,*args):
                pass

            def do_GET(self):
                path=urlparse(self.path).path
                if path=="/":
                    data=b"<!doctype html><title>Rapfi</title>"
                    kind="text/html"
                else:
                    file=PACK if path=="/full.data" else ROOT/"public"/path[1:]
                    if (file!=PACK and not file.resolve().is_relative_to((ROOT/"public/rapfi").resolve())) or not file.is_file():
                        return self.send_error(404)
                    data=file.read_bytes()
                    kind={".wasm":"application/wasm",".js":"text/javascript"}.get(file.suffix,"application/octet-stream")
                self.send_response(200)
                self.send_header("Content-Type",kind)
                self.send_header("Content-Length",str(len(data)))
                if variant=="multi":
                    self.send_header("Cross-Origin-Opener-Policy","same-origin")
                    self.send_header("Cross-Origin-Embedder-Policy","require-corp")
                self.end_headers()
                self.wfile.write(data)
        # Some Windows ports allocated by bind(0), including 1719, are blocked by Chromium.
        for port in range(48120,48220):
            try:
                self.server=ThreadingHTTPServer(("127.0.0.1",port),Handler)
                break
            except OSError as exc:
                if exc.winerror not in (10013,10048):
                    raise
        else:
            self.browser.close()
            self.play.stop()
            raise RuntimeError("No available local HTTP port")
        threading.Thread(target=self.server.serve_forever,daemon=True).start()
        try:
            self.page.goto(f"http://127.0.0.1:{self.server.server_port}/")
            info=self.page.evaluate(START)
            self.cfg=dict(model=variant,rule=rule,threads=8 if variant=="multi" else 1,
                          memoryMiB=128,depth=96,edge=self.browser.version,**info)
            session=self.browser.new_browser_cdp_session()
            for p in session.send("SystemInfo.getProcessInfo")["processInfo"]:
                if p["type"]=="renderer":
                    self.handles.append(win32api.OpenProcess(0x410,False,p["id"]))
        except BaseException:
            self.close()
            raise

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.browser.close()
        self.play.stop()
        for h in self.handles:
            h.Close()

    def resources(self):
        return tuple(map(sum,zip(*(process(h) for h in self.handles))))

    def reset(self):
        from common import openings
        self.page.evaluate(START)
        self.search(openings()[25],250)

    def search(self,moves,ms,n=1):
        points=[dict(col=ABC.index(m[2]),row=15-int(m[3:]),player="black" if m[0]=="B" else "white") for m in moves]
        cpu,_=self.resources()
        ts=time.time()
        start=now()
        data=self.page.evaluate("arg=>window.ask(arg)",dict(moves=points,rule=self.rule,ms=ms,n=n,variant=self.variant))
        elapsed=round((now()-start)*1000,3)
        cpu2,rss=self.resources()
        if data["variant"]!=self.variant:
            raise RuntimeError(f"Unexpected worker fallback: {data['variant']} vs {self.variant}")
        r=data["result"]
        f=data["frames"]
        return dict(ts=ts,limit=ms,ms=elapsed,cpuMs=round(cpu2-cpu,3),rss=round(rss,2),
                    first=round(f[0][0],3) if f else elapsed,workerMs=round(data["elapsed"],3),
                    move=vertex(r["move"]),top=[vertex(v["move"]) for v in r.get("candidates",[])],
                    wr=r.get("winRate"),depth=r.get("depth"),speed=r.get("speed"),nodes=r.get("nodes"),
                    frames=f,result=r)


if __name__=="__main__":
    from contextlib import closing
    from common import openings, BYID
    for variant in ("full","multi","fallback"):
        with closing(Wasm("renju",variant)) as a:
            print(a.cfg,flush=True)
            for moves in (openings()[0],openings()[1],BYID["r_defense1"]["moves"],BYID["r_middle1"]["moves"]):
                r=a.search(moves,500,3)
                append("webpilot.jsonl",dict(cfg=a.cfg,moves=moves,**r))
                print({k:v for k,v in r.items() if k not in ("frames","result")},flush=True)
