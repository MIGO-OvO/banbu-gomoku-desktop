"""Measure the release application through a disposable WebView2 profile and Playwright."""
import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
import win32api

from playwright.sync_api import sync_playwright
from engine import ROOT, WORK, HOME, OUT, digest, now, recording

EXE=ROOT/"src-tauri/target/release/banbu-gomoku-desktop.exe"
DATA=Path(os.environ["LOCALAPPDATA"])/"com.migoovo.banbugomoku.desktop/katago"

OBSERVE="""async () => {
  const api=window.__TAURI_INTERNALS__;
  const s=window.bench={events:[],refresh:[],frames:[],t0:performance.now()};
  const invoke=api.invoke.bind(api);
  await invoke('plugin:event|listen',{event:'katago://stdout',target:{kind:'Any'},
    handler:api.transformCallback(({payload:{line}})=>{
      if (/^(info move|play |[=?])|GTP ready|Loaded model|Tuning complete/.test(line))
        s.events.push([performance.now(),line.slice(0,72)]);
    })});
  let last='';
  const watch=()=>{
    const text=[...document.querySelectorAll('.desk-cand-row')].map(el=>el.textContent).join('|');
    if(text!==last){s.refresh.push([performance.now(),text.slice(0,65)]);last=text;}
  };
  new MutationObserver(watch).observe(document.querySelector('.desk-ai'),{subtree:true,childList:true,characterData:true});
  const frame=t=>{s.frames.push(t);requestAnimationFrame(frame)};
  requestAnimationFrame(frame);
}"""


def probe(page):
    return page.evaluate("""async () => {
      const {activeModelName,activeBackend,profile,rule}=await window.__TAURI_INTERNALS__.invoke('kata_probe');
      return {activeModelName,activeBackend,profile,rule};
    }""")


def measure(page):
    page.set_default_timeout(20000)
    intro=page.get_by_role("button",name="先自己试试",exact=True)
    if intro.is_visible():
        intro.click()
    if not page.locator(".desk-ai").count():
        page.locator('[data-action-id="analysis"]').first.click()
    page.wait_for_selector(".desk-ai")
    page.evaluate(OBSERVE)
    check=page.locator(".desk-ai-switch input")
    if check.is_checked():
        check.evaluate("el=>el.click()")
    for v in ["H8","I9","G6","J7","I7","G9"]:
        page.locator(f'.board-hit[aria-label="{v}空位"]').first.click()
        page.wait_for_selector(f'.board-hit[aria-label="{v}已有棋子"]')
    print("probe",probe(page),flush=True)
    marks=[]
    def mark(label):
        marks.append([label,page.evaluate("performance.now()")])
    def start(label):
        check.evaluate("el=>{if(!el.checked) el.click()}")
        page.wait_for_function("t=>bench.events.some(([s,l])=>s>=t && l.startsWith('info move'))",arg=marks[-1][1],timeout=150000)
        page.wait_for_function("t=>bench.refresh.some(([s,l])=>s>=t && l.length)",arg=marks[-1][1])
        mark(label)
        print(marks[-1],flush=True)
    initial=probe(page)
    mark("request")
    start("first")
    page.wait_for_timeout(12000)
    mark("change")
    page.locator('.board-hit[aria-label="H9空位"]').first.click()
    page.wait_for_selector('.board-hit[aria-label="H9已有棋子"]')
    page.wait_for_function("t=>bench.events.some(([s,l])=>s>t+175 && l.startsWith('info move'))",arg=marks[-1][1])
    page.wait_for_timeout(2000)
    mark("stop")
    check.evaluate("el=>el.click()")
    page.wait_for_selector(".desk-ai-state:not(.is-on)")
    mark("paused")
    page.wait_for_timeout(800)
    mark("resume")
    start("resumed")
    page.wait_for_timeout(2000)
    check.evaluate("el=>el.click()")
    page.wait_for_timeout(500)
    page.locator("details.desk-ai-advanced").evaluate("d=>d.open=true")
    select=page.locator('select[aria-label="引擎档位"]').first
    mark("switch")
    select.select_option("own" if initial["profile"]=="zz" else "zz")
    page.wait_for_timeout(450)
    start("switched")
    current=probe(page)
    assert current["activeModelName"]!=initial["activeModelName"]
    page.wait_for_timeout(2500)
    check.evaluate("el=>el.click()")
    page.wait_for_timeout(800)
    page.evaluate("""async () => {
      const s=window.bench;
      s.roundTrips=[];
      for(let i=0;i<30;i++){
        const id=88000+i, start=performance.now();
        await window.__TAURI_INTERNALS__.invoke("kata_write",{line:id+" version"});
        const sent=performance.now();
        let received;
        while(!(received=s.events.find(([t,line])=>t>=start && line.startsWith("="+id+" ")))){
          if(performance.now()-start>3000) throw Error("GTP version response missing");
          await new Promise(resolve=>setTimeout(resolve,4));
        }
        s.roundTrips.push([id,sent-start,received[0]-start]);
      }
    }""")
    result=page.evaluate("()=>({...bench,visibility:document.visibilityState,width:innerWidth,height:innerHeight,dpr:devicePixelRatio})")
    return dict(marks=marks,initial=initial,switched=current,**result)


def main(trial):
    if EXE.name.lower() in subprocess.check_output(["tasklist","/FO","CSV","/NH"],encoding="mbcs",errors="replace").lower():
        raise RuntimeError("Close other Banbu Desktop instances first")
    saved={p:p.read_bytes() if p.exists() else None for p in [DATA/f for f in ("engine.choice","engine.rule","engine.backend","kata_desktop.cfg")]}
    # WebView2 storage is private. Rust's profile selectors use a fixed known folder, restored on exit.
    copied=[]
    proc=None
    try:
        tune=DATA/"KataGoData/opencltuning"
        tune.mkdir(parents=True,exist_ok=True)
        for f in HOME.glob("opencltuning/*.txt"):
            if not (tune/f.name).exists():
                shutil.copyfile(f,tune/f.name)
                copied.append((tune/f.name,digest(f)))
        with tempfile.TemporaryDirectory(dir=WORK,ignore_cleanup_errors=True) as profile, sync_playwright() as pw, recording("desktop"):
            with socket.socket() as sock:
                sock.bind(("127.0.0.1",0))
                port=sock.getsockname()[1]
            env=dict(os.environ,WEBVIEW2_USER_DATA_FOLDER=profile,
                     WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={port} --remote-debugging-address=127.0.0.1")
            info=subprocess.STARTUPINFO()
            info.dwFlags=subprocess.STARTF_USESHOWWINDOW
            info.wShowWindow=4
            # Keep the release's adjacent engine resources. Only the disposable copy runs as a standard user.
            manifest=(ROOT/"src-tauri/app.manifest").read_bytes().replace(b"requireAdministrator",b"asInvoker")
            with tempfile.NamedTemporaryFile(dir=EXE.parent,prefix="bench-",suffix=".exe",delete=False) as stream:
                binary=Path(stream.name)
            try:
                shutil.copyfile(EXE,binary)
                update=win32api.BeginUpdateResource(str(binary),False)
                win32api.UpdateResource(update,24,1,manifest,1033)
                win32api.EndUpdateResource(update,False)
                t=now()
                proc=subprocess.Popen([binary],cwd=ROOT,env=env,startupinfo=info)
                while now()-t<30:
                    try:
                        browser=pw.chromium.connect_over_cdp(f"http://127.0.0.1:{port}",timeout=1500)
                        break
                    except Exception:
                        time.sleep(.08)
                else:
                    raise RuntimeError("WebView2 debugging endpoint unavailable")
                ctx=browser.contexts[0]
                page=ctx.pages[0] if ctx.pages else ctx.wait_for_event("page")
                errors=[]
                page.on("pageerror",lambda e:errors.append(str(e)[:160]))
                page.wait_for_selector(".desk-sidebar",timeout=30000)
                page.wait_for_selector(".board-hit")
                ready=(now()-t)*1000
                print("ready",ready,page.url,flush=True)
                try:
                    result=measure(page)
                    result.update(readyMs=ready,exeSha256=digest(EXE),probeSha256=digest(binary),
                                  executionLevel="asInvoker",errors=errors,
                                  cfgHash=digest(DATA/"kata_desktop.cfg"))
                    file="desktop.json" if trial==1 else f"desktop-{trial}.json"
                    (OUT/file).write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n","utf8")
                except Exception:
                    print(page.locator("body").inner_text()[:850],errors,flush=True)
                    print(page.evaluate("()=>window.bench?.events.slice(-5)"),flush=True)
                    raise
            finally:
                if proc and proc.poll() is None:
                    proc.terminate()
                    proc.wait(timeout=10)
                binary.unlink(missing_ok=True)
    finally:
        for path,data in saved.items():
            if data is None:
                path.unlink(missing_ok=True)
            elif not path.exists() or path.read_bytes()!=data:
                path.write_bytes(data)
        for path,sha in copied:
            if path.exists() and digest(path)==sha:
                path.unlink()


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--trial",type=int,default=1)
    main(parser.parse_args().trial)
