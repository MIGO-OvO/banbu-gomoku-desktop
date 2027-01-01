"""Regenerate publication figures from the saved records (no engine required)."""
import numpy as np
from metrics import main
from figures import canvas, finish, TEAL, GOLD, BLUE, MUTED, NAVY
from arena import CLOCKS

RULES={"renju":"连珠","freestyle":"自由","standard":"标准"}
LABEL={"avx":"Rapfi AVX2","full":"Rapfi WASM","fallback":"轻量 WASM","multi":"并行 WASM",
       "r10":"b10","s10":"b10","f10":"b10","r28":"b28","s18":"b18","f18":"b18"}
COLORS={"avx":NAVY,"full":BLUE,"fallback":"#887095","multi":"#7264A6",
        "r10":TEAL,"f10":TEAL,"s10":TEAL,"r28":GOLD,"f18":GOLD,"s18":GOLD}


def draw(t):
    fig,axes=canvas("Rapfi 的 CPU 吞吐与终值延迟",
        "5700X3D   /   连珠 500 ms   /   6 个开局中位数，速度取末次完整 PV 0   /   除轻量版外使用同一套 NNUE",2,11,5)
    controls=sorted([r for r in t["threads"] if r["memory"]==128],
                    key=lambda r:r["speed"])
    y=np.arange(len(controls))
    labels=[f'{LABEL[r["model"]]}  {r["threads"]}T' for r in controls]
    for a,metric,title,scale in zip(axes,["speed","p50"],["搜索速度  /  千节点每秒","从发出命令到收到终值  /  ms"],[1000,1]):
        val=[r[metric]/scale for r in controls]
        a.barh(y,val,height=.59,color=[COLORS[r["model"]] for r in controls])
        a.set_yticks(y,labels if a==axes[0] else [])
        a.set_xlim(0,max(val)*1.22)
        a.grid(axis="y",visible=False)
        a.set_title(title,fontsize=11)
        for i,v in enumerate(val):
            a.text(v+max(val)*.02,i,f"{v:,.0f}",va="center",fontsize=9)
    axes[1].axvline(500,ls="--",lw=.9,color=GOLD)
    finish(fig,"rapfi")

    fig,axes=canvas("同一时限下，KataGomo 对 Rapfi 的配对得分",
        "原生 AVX2 16 线程   /   0.5 秒每组 8 对，其他时限各 1 对   /   阴影为按 3 次观察校正的 95% 保守界限，点位略错开",3,13,5.1)
    for a,(rule,label) in zip(axes,RULES.items()):
        subset=[r for r in t["elo"] if r["rule"]==rule and r["rap"]=="avx" and r["group"].isdigit()]
        a.axhline(.5,color=MUTED,ls="--",lw=.9)
        for m,shift in [(rule[0]+"10",.97),("r28" if rule=="renju" else rule[0]+"18",1.03)]:
            data=sorted([r for r in subset if r["model"]==m],key=lambda r:int(r["group"]))
            if not data:
                continue
            x=[int(r["group"])*shift/1000 for r in data]
            a.plot(x,[r["score"] for r in data],color=COLORS[m],lw=1.3,label=LABEL[m])
            a.fill_between(x,[r["boundLo"] for r in data],[r["boundHi"] for r in data],color=COLORS[m],alpha=.045)
            for v,r in zip(x,data):
                a.scatter(v,r["score"],s=32,color=COLORS[m] if r["openings"]>=3 else "white",
                          edgecolors=COLORS[m],linewidths=1.4,zorder=4)
        a.set_xscale("log")
        a.set_xticks([b/1000 for b in CLOCKS],["0.1","0.25","0.5","1","2","3","5","10"])
        a.set_xlim(.08,12)
        a.set_ylim(-.05,1.05)
        a.set_yticks([0,.25,.5,.75,1],["0","25","50","75","100"])
        a.set_xlabel("每手预算 / 秒")
        a.set_title(label,fontsize=11)
        a.legend(ncol=2,loc="upper right",fontsize=8.5)
    axes[0].set_ylabel("配对得分 / %")
    finish(fig,"score")

    fig,axes=canvas("实际手均时间与配对得分",
        "KataGomo 对原生 Rapfi   /   横轴用实测手均时间，纵轴为换色得分   /   圆点为限时，菱形为大网 400 V，点大小随配对数增加",3,13,5.2)
    for a,(rule,label) in zip(axes,RULES.items()):
        data=[r for r in t["elo"] if r["rule"]==rule and r["rap"]=="avx" and r["group"]!="human"]
        a.axhline(50,ls="--",color=MUTED,lw=.7)
        for m in sorted({r["model"] for r in data}):
            sample=sorted([r for r in data if r["model"]==m and r.get("kataMs")],key=lambda r:r["kataMs"])
            curve=[r for r in sample if r["group"]!="400V"]
            a.plot([r["kataMs"]/1000 for r in curve],[r["score"]*100 for r in curve],
                   color=COLORS[m],alpha=.65,label=LABEL[m],lw=1.2)
            for r in sample:
                a.scatter(r["kataMs"]/1000,r["score"]*100,s=27+10*r["pairs"],
                          marker="D" if r["group"]=="400V" else "o",edgecolors="white",lw=.7,
                          alpha=.85,color=COLORS[m],zorder=4)
        a.set_xscale("log")
        a.set_xticks([b/1000 for b in CLOCKS],["0.1","0.25","0.5","1","2","3","5","10"])
        a.set_xlim(.08,12)
        a.set_ylim(-6,106)
        a.set_yticks([0,25,50,75,100])
        a.set_xlabel("KataGomo 实际手均 / 秒")
        a.set_title(label,fontsize=11)
        a.legend(ncol=2,loc="upper right",fontsize=8.5)
    axes[0].set_ylabel("配对得分 / %")
    finish(fig,"actual")

    fig,axes=canvas("首候选可用性与终值一致性",
        "各 9 条 10 秒轨迹，三种规则各取开局、中局和 VCF   /   纵轴为局面数，缺帧不记作一致   /   终值指该次搜索最终落点",2,11.3,5.2)
    for a,field,title in zip(axes,["ready","agree"],["截止前有候选","截止前首选与终值相同"]):
        for j,(models,label,c) in enumerate([(["avx"],"原生 Rapfi",NAVY),(["full"],"完整 WASM",BLUE),
                                            (["r10","s10","f10"],"b10",TEAL),(["r28","s18","f18"],"b18 / b28",GOLD)]):
            counts=[sum(r[field] or 0 for r in t["timeline"] if r["ms"]==b and r["model"] in models) for b in CLOCKS]
            a.plot(np.arange(8),counts,marker=["o","s","^","D"][j],ms=4.7,lw=1.4,ls=["-","--","-.",":"][j],
                   color=c,label=label,alpha=.9)
        a.set_xticks(range(8),["0.1","0.25","0.5","1","2","3","5","10"])
        a.set_ylim(0,9.6)
        a.set_yticks([0,3,6,9])
        a.set_xlabel("取样时刻 / 秒")
        a.set_title(title,fontsize=11)
    axes[0].set_ylabel("局面数 / 9")
    axes[0].legend(loc="lower right",fontsize=8.5,ncol=2)
    finish(fig,"timeline")

    fig,axes=canvas("双引擎同时运行，能节省多少等待时间",
        "Rapfi 1 秒、3 候选  +  KataGomo 400 Visits   /   各 8 组串行与并行对照   /   横线为按重复试次配对重采样的 95% 区间",2,12,5.7)
    rows=sorted(t["parallel"],key=lambda r:(r["model"],r["threads"]))
    y=np.arange(len(rows))
    labels=[f'{RULES[{"r":"renju","s":"standard","f":"freestyle"}[r["model"][0]]]} {LABEL[r["model"]]}   '
            + ("WASM" if r["rap"]=="full" else f'{r["threads"]}T') for r in rows]
    for a,field,title in zip(axes,["elapsed","kMs"],["两边都完成的总耗时变化 / %","单看 KataGomo 的搜索耗时变化 / %"]):
        a.axvline(0,color=MUTED,lw=1)
        for j,r in enumerate(rows):
            x,lo,hi=[100*r[field+k] for k in ("Change","Lo","Hi")]
            col=TEAL if x<=0 else GOLD
            a.plot([lo,hi],[j,j],color=col,lw=2.2)
            a.scatter(x,j,s=38,color=col,zorder=4)
            a.annotate(f"{x:+.0f}%",(hi,j),xytext=(6,0),textcoords="offset points",va="center",fontsize=8)
        a.margins(x=.2,y=.12)
        a.set_yticks(y,labels if a==axes[0] else [])
        a.set_title(title,fontsize=10.5)
    finish(fig,"concurrent")

    fig,axes=canvas("战术参考首手与实际延迟的取舍",
        "每种规则使用同一批局面   /   横线为 P50 到 P95 的范围，纵线为命中率 Wilson 95% 区间   /   虚线连接均耗与命中率的非支配点",3,13.5,5.2)
    for a,(rule,label) in zip(axes,RULES.items()):
        data=[r for r in t["accuracy"] if r["rule"]==rule and r["group"] in ("400","400V")]
        frontier=sorted([r for r in data if r["pareto"]],key=lambda r:r["meanMs"])
        a.plot([r["meanMs"] for r in frontier],[100*r["accuracy"] for r in frontier],ls="--",color=MUTED,lw=1)
        for r in data:
            x,y=r["meanMs"],100*r["accuracy"]
            c=COLORS[r["model"]]
            a.plot([r["p50"],r["p95"]],[y,y],lw=.85,alpha=.45,color=c)
            a.plot([x,x],[100*r["lo"],100*r["hi"]],lw=1.2,alpha=.64,color=c)
            a.scatter(x,y,s=52,color=c,marker="D" if r["group"]=="400V" else "o",edgecolors="white",lw=.6,zorder=3)
        a.set_xscale("log")
        a.set_xticks([10,50,100,250,500,1500],["10","50","100","250","500","1,500"])
        a.set_xlim(3,2100)
        a.set_ylim(52,104)
        a.set_title(label,fontsize=11)
        a.set_xlabel("整组平均响应 / ms")
    axes[0].set_ylabel("战术命中率 / %")
    key=[("Rapfi AVX2",NAVY),("完整 WASM",BLUE),("轻量 WASM",COLORS["fallback"]),("b10",TEAL),("b18 / b28",GOLD)]
    for i,(lab,color) in enumerate(key):
        fig.text(.12+i*.145,.015,"●  "+lab,color=color,fontsize=9)
    fig.text(.83,.015,"◆ 400 V    ● 400 ms",color=MUTED,fontsize=9)
    finish(fig,"pareto")

    fig,axes=canvas("相同 CPU 不同用法，资源消耗也不同",
        "独立局面 400 ms   /   三规则合并按局面数加权   /   CPU 为进程 CPU 时间除以墙钟时间，显卡功率为采样覆盖的整卡读数",3,12.4,4.9)
    entries=[]
    for m in ["avx","full","fallback","r10","r28"]:
        rows=[r for r in t["accuracy"] if r["group"]=="400" and
              (r["model"]==m or m=="r10" and r["model"].endswith("10") or m=="r28" and r["model"].endswith("18"))]
        entries.append((m,rows))
    for a,field,title in zip(axes,["cores","rss","boardW"],["平均占用 / 逻辑核","工作集 / MiB","显卡板功率 / W"]):
        for i,(m,rows) in enumerate(entries):
            rows=[r for r in rows if r[field] is not None]
            if not rows:
                continue
            weights=[r["n"]*r["meanMs"] if field=="cores" else r["sampled"] if field=="boardW" else r["n"] for r in rows]
            v=np.average([r[field] for r in rows],weights=weights)
            a.barh(i,v,height=.56,color=COLORS[m])
            a.annotate(f"{v:,.1f}",(v,i),xytext=(5,0),textcoords="offset points",va="center",fontsize=8.5)
        a.margins(x=.32)
        a.set_yticks(range(5),["AVX2 16T","完整 WASM","轻量 WASM","b10","b18 / b28"] if a==axes[0] else [])
        a.set_title(title,fontsize=11)
        a.grid(axis="y",visible=False)
    finish(fig,"resources")

    fig,axes=canvas("本地 Elo 估计与原始胜和负",
        "500 ms 严格截止，分规则拟合，AVX2 = 1,500   /   横线为开局配对重采样 95% 区间   /   数字为本地 Elo 和胜、和、负",3,12,4.7)
    for a,(rule,label) in zip(axes,RULES.items()):
        data=[r for r in t["native"] if r["rule"]==rule and r["group"]=="500"]
        a.axvline(1500,color=MUTED,ls="--",lw=1)
        for j,r in enumerate(data):
            m=r["player"]
            val=r["localElo"]
            if r["low"] is not None:
                a.plot([r["low"],r["high"]],[j,j],lw=2,color=COLORS[m])
            a.scatter(val,j,s=50,color=COLORS[m],zorder=3)
            direct=next((x for x in t["elo"] if x["model"]==m and x["group"]=="500" and x["rap"]=="avx"),None)
            caption=f"{val:.0f}" if not direct else f"{val:.0f}   {direct['wins']}/{direct['draws']}/{direct['losses']}"
            a.annotate(caption,(val,j),xytext=(7,9),textcoords="offset points",fontsize=8.5,va="center",
                       bbox={"facecolor":"white","edgecolor":"none","pad":.7})
        a.set_yticks(range(len(data)),[LABEL[r["player"]] for r in data])
        a.invert_yaxis()
        a.set_xlim(min([1200]+[(r["low"] or r["localElo"])-40 for r in data]),
                   max([1810]+[max(r["high"] or 0,r["localElo"]+240)+40 for r in data]))
        a.margins(y=.27)
        a.set_title(label,fontsize=11)
        a.set_xlabel("本地 Elo")
    finish(fig,"elo")


if __name__=="__main__":
    draw(main())
