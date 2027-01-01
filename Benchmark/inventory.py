"""Check the release manifest before running. No modifications to the desktop profile."""
import argparse
import datetime
import sys
import gzip
import subprocess
import shutil
from engine import ROOT, ASSETS, CFG, WORK, HOME, OUT, MODELS, weight, digest, json, SEED

EXTERNAL = {
    "b10_freestyle20x.bin.gz": ("gomocup2025","ac47233ba13136bf8fec62b9b39c40ca9339df234f54a0fdf65c6ea6d0d05797"),
    "katagomo_b24c256h8tflrs.onnx": ("gomoku20261004","92ec1e7cf101e41c128ec8b0093f6eec893ee5fa757730edeb619e5334c8147c")
}


def output(*cmd):
    return subprocess.check_output(cmd, text=True, encoding="utf8", errors="replace").strip()


def inventory(download=False):
    paths=json.loads((ROOT/"scripts/desktop-engines.manifest.json").read_text("utf8"))["outputs"]
    for name,sha in paths.items():
        if digest(ASSETS/name)!=sha:
            raise ValueError(f"SHA-256 mismatch {name}")
    for name,(tag,sha) in EXTERNAL.items():
        if download and not (WORK/name).exists():
            subprocess.run(["gh","release","download",tag,"--repo","hzyhhzy/KataGomo","-p",name,"--dir",WORK],check=True)
        if digest(WORK/name)!=sha:
            raise ValueError(f"SHA-256 mismatch {name}")
    host=json.loads(output("pwsh","-NoProfile","-Command",r"""
      [Console]::OutputEncoding=[Text.Encoding]::UTF8
      @{cpu=Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors
        devices=Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion
        os=Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,TotalVisibleMemorySize,FreePhysicalMemory
        memory=Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity,ConfiguredClockSpeed
        power=(powercfg /getactivescheme | Out-String).Trim()
      } | ConvertTo-Json -Depth 4"""))
    host["opencl"]=[]
    if shutil.which("clinfo"):
        host["opencl"]=[s.strip() for s in output("clinfo").splitlines() if any(x in s.lower() for x in
            ("platform version","global memory size","driver version","max compute units","board name","device version","device name"))]
    host["engines"]={b:output(ASSETS/b/f"katago-{b}.exe","version") for b in ("opencl","cpu")}
    host["models"]={}
    for m in MODELS:
        with gzip.open(weight(m)) as f:
            host["models"][m]=dict(file=weight(m).name,sha256=digest(weight(m)),name=f.readline().decode().strip(),
                                  format=f.readline().decode().strip(),bytes=weight(m).stat().st_size)
    host.update(collected=datetime.datetime.now().astimezone().isoformat(),commit=output("git","-C",ROOT,"rev-parse","HEAD"),
                python=sys.version,node=output("node","-v"),seed=SEED,verified=paths,external=EXTERNAL,
                upstream={"Gom2024":"df152116e3787c75c6a3de099d261ca092b7dfc1","Gom2026":"5eeee776412ef63e667a422487468de12cd584d5"},
                configHash=digest(CFG),baseConfig=CFG.read_text("utf8"),
                tuning={f.name:digest(f) for f in HOME.glob("opencltuning/*.txt")})
    (OUT/"environment.json").write_text(json.dumps(host,indent=2,ensure_ascii=False)+"\n","utf8")
    print(host["cpu"],host["opencl"],host["commit"])


def official():
    for backend,model in [("opencl","r10"),("opencl","r28"),("opencl","f18"),("cpu","r10")]:
        path=OUT/f"official-{weight(model).name.split('.')[0]}-{backend}.txt"
        if path.exists() and "exit 0" in path.read_text("utf8",errors="replace"):
            continue
        import time
        cmd=[ASSETS/backend/f"katago-{backend}.exe","benchmark","-sgf",ROOT/"Benchmark/opening.sgf",
             "-config",CFG,"-model",weight(model),"-override-config",
             f"defaultBoardSize=15,homeDataDir={HOME.as_posix()},nnCacheSizePowerOfTwo=18,ponderingEnabled=false,nnRandomize=false",
             "-v","256","-t","2,4,8,12,16,24","-n","4"]
        start=time.monotonic()
        with path.open("w",encoding="utf8") as f:
            print(" ".join(map(str,cmd)).replace(str(ROOT),".").replace(ROOT.as_posix(),"."),file=f,flush=True)
            p=subprocess.run(cmd,stdout=f,stderr=-2,cwd=WORK,timeout=900)
            print("exit",p.returncode,"wall_s",round(time.monotonic()-start,3),file=f)
        p.check_returncode()


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--download",action="store_true")
    parser.add_argument("--official",action="store_true")
    opts=parser.parse_args()
    inventory(opts.download)
    if opts.official:
        official()
