"""Verify both Rapfi distributions, processor features and the exact search artifacts."""
import argparse
import json
import platform
import subprocess
import time
import numpy as np
from common import (ROOT, HERE, RDIR, ARCHIVE, SHA, PACK, EXE, OUT, ASSETS, CFG,
                    CODE, BIG, weight, digest, SEED, HOME)
from engine import overrides
from matrix import chosen


def main(download):
    RDIR.mkdir(exist_ok=True)
    archive=RDIR/"Rapfi-engine.7z"
    if download and not archive.exists():
        subprocess.run(["gh","release","download","250615","-R","dotb1ue/rapfi","-p",archive.name,
                        "--dir",RDIR],check=True)
    if digest(archive)!=ARCHIVE:
        raise ValueError("Unexpected official archive")
    if download:
        subprocess.run(["tar","-xf",archive,"-C",RDIR,"config.toml","model210901.bin","*lz4",EXE.name],check=True)
    if download and not PACK.exists():
        subprocess.run(["curl.exe","-fsSL","--max-time","180","https://www.gomocalc.com/build/rapfi.data",
                        "-o",PACK],check=True)
    if digest(PACK)!=SHA:
        raise ValueError("Rapfi v3 package does not match the product hash")
    weights=sorted(RDIR.glob("*.bin.lz4"))
    buf=PACK.read_bytes()
    offsets={p.name:buf.find(p.read_bytes()) for p in weights}
    assert len(weights)==4 and min(offsets.values())>=0
    flags=np._core._multiarray_umath.__cpu_features__
    assert flags["AVX2"]
    nets=["r10","f10","s10",*BIG.values()]
    files=[archive,PACK,EXE,RDIR/"config.toml",RDIR/"model210901.bin",*weights,CFG,
           ASSETS/"opencl"/"katago-opencl.exe",*[weight(n) for n in nets],
           *sorted((ROOT/"public/rapfi").rglob("*.wasm")),*sorted((ROOT/"public/rapfi").rglob("*.js")),
           ROOT/"public/rapfi/fallback/rapfi.data",HERE/"positions.json",HERE/"challenge.json",
           HERE/"results/trials.csv",*sorted(HOME.rglob("tune*.txt"))]
    def sh(*args):
        return subprocess.check_output(args,text=True,encoding="utf8",errors="replace").strip()
    hw=sh("pwsh","-NoProfile","-Command",
          "@{cpu=Get-CimInstance Win32_Processor|Select-Object Name,NumberOfCores,NumberOfLogicalProcessors;"
          "gpu=Get-CimInstance Win32_VideoController|Select-Object Name,DriverVersion;"
          "ram=(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory;power=powercfg /getactivescheme}"
          "|ConvertTo-Json -Depth 4")
    result=dict(ts=time.time(),git=sh("git","rev-parse","HEAD"),system=platform.platform(),hardware=json.loads(hw),
                python=platform.python_version(),node=sh("node","-v"),seed=SEED,features={k:bool(flags[k]) for k in
                ["AVX2","AVX512F","AVX512VNNI","BMI2","FMA3"]},tag="250615",offsets=offsets,ruleIDs=CODE,
                engine="https://github.com/dotb1ue/rapfi/releases/tag/250615",
                pack="https://www.gomocalc.com/build/rapfi.data",config={m:overrides(**chosen(m)) for m in nets},
                sha256={p.relative_to(ROOT).as_posix():digest(p) for p in files})
    (OUT/"environment.json").write_text(json.dumps(result,indent=2,ensure_ascii=False)+"\n","utf8")
    print(result["hardware"],offsets)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--download",action="store_true")
    main(parser.parse_args().download)
