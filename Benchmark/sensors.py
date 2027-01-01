"""Windows host counters and read-only AMD ADL metrics."""
import ctypes as c
import threading
import time

import win32pdh as pdh
import win32process as proc


def process(handle):
    t = proc.GetProcessTimes(handle)
    return (t["UserTime"] + t["KernelTime"]) / 1e4, round(proc.GetProcessMemoryInfo(handle)["WorkingSetSize"]/1048576, 2)


class Monitor:
    def __init__(self):
        self.context = c.c_void_p()
        self.adl = None
        try:
            adl = c.WinDLL("atiadlxx.dll", winmode=0x800)
            self.alloc = c.CFUNCTYPE(c.c_void_p, c.c_int)(c.cdll.msvcrt.malloc)
            if adl.ADL2_Main_Control_Create(self.alloc, 1, c.byref(self.context)) == 0:
                self.adl = adl
        except (OSError, AttributeError):
            pass
        self.query = pdh.OpenQuery()
        self.counters = {}
        self.gpu_engines = None
        for name, path in [("hostCpu", r"\Processor(_Total)\% Processor Time"), ("availMiB", r"\Memory\Available MBytes")]:
            self.counters[name] = pdh.AddEnglishCounter(self.query, path)
        try:
            self.gpu_engines = pdh.AddEnglishCounter(self.query, r"\GPU Engine(*)\Utilization Percentage")
            for i, gpu in enumerate(pdh.EnumObjectItems(None, None, "GPU Adapter Memory", 100)[1]):
                self.counters[f"gpu{i}Bytes"] = pdh.AddEnglishCounter(self.query, fr"\GPU Adapter Memory({gpu})\Dedicated Usage")
        except pdh.error:
            pass
        pdh.CollectQueryData(self.query)
        self.samples = []
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self.collect, daemon=True)
        self.thread.start()

    def collect(self):
        while not self.stop.wait(.25):
            row = dict(ts=time.time())
            if self.adl:
                s = (c.c_int*513)()
                s[0] = c.sizeof(s)
                if self.adl.ADL2_New_QueryPMLogData_Get(self.context, 0, c.byref(s)) == 0:
                    for i, key in [(1,"MHz"), (8,"edgeC"), (19,"gpuPct"), (27,"hotC"), (73,"boardW")]:
                        if s[2*i+1]:
                            row[key] = s[2*i+2]
            pdh.CollectQueryData(self.query)
            for name, counter in self.counters.items():
                try:
                    row[name] = round(pdh.GetFormattedCounterValue(counter, pdh.PDH_FMT_DOUBLE)[1], 2)
                except pdh.error:
                    continue
            if self.gpu_engines:
                try:
                    loads = pdh.GetFormattedCounterArray(self.gpu_engines, pdh.PDH_FMT_DOUBLE)
                    for group in ("3D","Compute"):
                        row[group] = round(sum(v for k,v in loads.items() if k.split("_engtype_")[-1].startswith(group)),2)
                except pdh.error:
                    pass
            self.samples.append(row)

    def close(self):
        self.stop.set()
        self.thread.join()
        pdh.CloseQuery(self.query)
        if self.adl:
            self.adl.ADL2_Main_Control_Destroy(self.context)
