"""Real WebView2 delivery check, using the same disposable release copy as phase I."""
import base64
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from playwright.sync_api import sync_playwright
from common import PACK, SHA, digest, openings, ABC, HERE2, WORK, OUT, ROOT
import desktop


def measure(page):
    result=page.evaluate("""async () => {
      const r=location.hostname==='bench.test' ? new Response() : await fetch('/engine-packs/rapfi-full-v3.data');
      const bytes=await r.arrayBuffer();
      return {isolated:crossOriginIsolated,cores:navigator.hardwareConcurrency,
        userAgent:navigator.userAgent,shared:typeof SharedArrayBuffer,bundledBytes:bytes.byteLength,
        bundledStatus:r.status,bundledMime:r.headers.get('content-type')};
    }""")
    assert digest(PACK)==SHA
    page.evaluate("window.parts=[]")
    with PACK.open("rb") as stream:
        while chunk:=stream.read(1024*1024):
            page.evaluate("s=>{parts.push(Uint8Array.from(atob(s),c=>c.charCodeAt(0)))}",
                          base64.b64encode(chunk).decode())
    page.evaluate("""() => {
      window.pack=URL.createObjectURL(new Blob(parts)); window.parts=[];
      window.openWorker=()=>{window.w?.terminate();window.w=new Worker('/rapfi/rapfi-worker.js')};
      window.playTurn=({moves,installed,multi})=>new Promise((ok,reject)=>{
        const ts=performance.now(),events=[];
        const timer=setTimeout(()=>reject(Error('worker timeout')),45000);
        w.onerror=e=>reject(Error(e.message));
        w.onmessage=({data:d})=>{
          if(d.type==='error')reject(Error(d.message));
          if(d.type==='progress') events.push([performance.now()-ts,d.nodes,d.speed]);
          if(d.type==='result'){
            clearTimeout(timer);ok({elapsed:performance.now()-ts,events,variant:d.variant,result:d.result});
          }
        };
        w.postMessage({type:'analyze',requestId:String(ts),engine:'auto',dataUrl:installed?pack:undefined,
          rule:'renju',size:15,moves,player:'white',threads:8,topN:1,timeMs:500,maxDepth:96,
          maxMemoryMb:128,finishOnBareMove:true,stopOnProvenWin:true,multi});
      });
    }""")
    result["samples"]=[]
    for installed,multi in [(False,False),(True,False),(True,True)]:
        page.evaluate("openWorker()")
        for i in [25,1,2,3,4,5,6]:
            moves=[dict(col=ABC.index(m[2]),row=15-int(m[3:]),player="black" if m[0]=="B" else "white")
                   for m in openings()[i]]
            turn=page.evaluate("args=>playTurn(args)",dict(moves=moves,installed=installed,multi=multi))
            result["samples"].append(dict(installed=installed,multi=multi,index=i,**turn))
            print(installed,multi,i,turn["variant"],round(turn["elapsed"]),flush=True)
    page.evaluate("w.terminate();URL.revokeObjectURL(pack)")
    return result


def webview():
    with tempfile.TemporaryDirectory(dir=WORK,ignore_cleanup_errors=True) as temp, sync_playwright() as pw:
        root=Path(temp)/"www"
        shutil.copytree(ROOT/"public/rapfi",root/"rapfi")
        (root/"index.html").write_text("<!doctype html><title>Benchmark</title>")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port=sock.getsockname()[1]
        env=dict(os.environ,BANBU_WEBROOT=str(root),WEBVIEW2_USER_DATA_FOLDER=str(Path(temp)/"profile"),
                 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={port} --remote-debugging-address=127.0.0.1")
        proc=subprocess.Popen(["powershell.exe","-NoProfile","-STA","-WindowStyle","Hidden","-File",HERE2/"webview.ps1"],
                              env=env,creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            until=time.monotonic()+30
            while time.monotonic()<until and proc.poll() is None:
                try:
                    b=pw.chromium.connect_over_cdp(f"http://127.0.0.1:{port}",timeout=1500)
                    break
                except Exception:
                    time.sleep(.15)
            else:
                raise RuntimeError("WebView2 host unavailable")
            page=b.contexts[0].pages[0]
            page.wait_for_url("https://bench.test/index.html",timeout=15000)
            if "--probe" in sys.argv:
                print(page.evaluate("()=>[navigator.userAgent,location.href,crossOriginIsolated]"))
                return
            result=measure(page)
            for field in ("bundledBytes","bundledStatus","bundledMime"):
                result.pop(field)
            result["host"]="isolated profile, WinForms WebView2, project Worker"
            (OUT/"webview.json").write_text(json.dumps(result,indent=2)+"\n","utf8")
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=10)


if __name__=="__main__":
    if "--tauri" in sys.argv:
        desktop.measure=measure
        desktop.main(1)
    else:
        webview()
