"""Render report figures from the same summary rows used for CSV export."""
import os
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager, ticker
from matplotlib.colors import LinearSegmentedColormap
import numpy as np
import pandas as pd
from engine import OUT
from summarize import summarize

NAVY="#173451"
TEAL="#007A78"
GOLD="#AF5619"
BLUE="#4166AF"
MUTED="#536A80"
INK="#142F44"
COLORS={"r10":TEAL,"r28":GOLD,"f18":BLUE}
LABEL={"r10":"b10 连珠","r28":"b28 连珠","f18":"b18 自由"}
font=Path(os.environ.get("BANBU_FONT","C:/Windows/Fonts/msyh.ttc"))
if font.exists():
    font_manager.fontManager.addfont(str(font))
    plt.rcParams["font.family"]=font_manager.FontProperties(fname=font).get_name()
plt.rcParams.update({"axes.spines.top":False,"axes.spines.right":False,"axes.edgecolor":"#B8C7D0",
    "text.color":INK,"axes.labelcolor":INK,"xtick.color":MUTED,"ytick.color":MUTED,"font.size":10,
    "axes.unicode_minus":False,"legend.frameon":False,"axes.titlelocation":"left","axes.titlepad":10})
dest=OUT/"figures"
dest.mkdir(exist_ok=True)


def canvas(title,sub,n=1,width=10,height=5.1):
    fig,ax=plt.subplots(1,n,figsize=(width,height),squeeze=False)
    fig.subplots_adjust(left=.095,right=.97,top=.77,bottom=.17,wspace=.34)
    fig.text(.04,.92,title,fontsize=16,weight="bold")
    fig.text(.04,.84,sub,fontsize=9,color=MUTED)
    for a in ax.flat:
        a.grid(axis="y",color="#DFE7EC",linewidth=.7)
        a.set_axisbelow(True)
    return fig,ax[0]


def finish(fig,name):
    fig.savefig(dest/(name+".png"),dpi=180,facecolor="white",bbox_inches="tight",pad_inches=.18)
    plt.close(fig)


def figures():
    tables,rows=summarize()
    d=pd.DataFrame(rows)
    perf=pd.DataFrame(tables["performance"])
    s=perf[(perf.phase=="scan")&(perf.backend=="opencl")]
    fig,axes=canvas("线程和批量上限如何影响吞吐","RX 9070 XT  /  冷 NN 缓存  /  3 个实战局面取中位数  /  单位为 Visits/s  /  各图独立色阶",3,12,4.8)
    cmap=LinearSegmentedColormap.from_list("sea",["#EAF4F4","#88C7C2","#006D70"])
    for a,(m,budget) in zip(axes,[("r10",400),("f18",160),("r28",160)]):
        grid=s[s.model==m].pivot(index="batch",columns="threads",values="vpsP50")
        a.grid(False)
        im=a.imshow(grid.to_numpy(),aspect="auto",cmap=cmap)
        a.set_xticks(range(len(grid.columns)),grid.columns)
        a.set_yticks(range(len(grid.index)),grid.index)
        a.set_xlabel("搜索线程")
        a.set_ylabel("Batch 上限")
        a.set_title(f"{LABEL[m]}   /   {budget} Visits",fontsize=11)
        for (i,j),v in np.ndenumerate(grid.to_numpy()):
            a.text(j,i,f"{v:.0f}",ha="center",va="center",color="white" if im.norm(v)>.68 else INK,fontsize=10)
    finish(fig,"heatmap")
    fig,(a,)=canvas("同一批实战局面的模型吞吐","GTP  /  OpenCL  /  Batch 上限 16  /  每点 3 局面，阴影为四分位间距  /  b10 用 400 Visits，其余用 160")
    for m in LABEL:
        g=s[(s.model==m)&(s.batch==16)].sort_values("threads")
        x=g.threads.to_numpy()
        a.plot(x,g.vpsP50,"o-",lw=2,label=LABEL[m],color=COLORS[m])
        a.fill_between(x,g.vpsQ1.to_numpy(),g.vpsQ3.to_numpy(),color=COLORS[m],alpha=.18)
    a.legend(ncol=3,loc="upper left")
    a.set(xticks=[8,16,24,32,48],xlabel="搜索线程",ylabel="Visits/s",ylim=(0,None))
    finish(fig,"throughput")
    base=d[(d.phase.isin(["strength","deep"])) & (d.pos=="r_middle1")]
    if len(base[base.phase=="deep"]):
        fig,(a,)=canvas("同一个中局，增加搜索量要等多久","祁观与弈心第 3 局第 32 手后  /  T16、Batch 16  /  每点一次独立冷缓存搜索  /  双对数坐标")
        for m in ["r10","r28"]:
            g=base[(base.model==m)&(base.unit=="maxVisits")].sort_values("budget")
            a.loglog(g.budget,g.ms/1000,"o-",lw=2,color=COLORS[m],label=LABEL[m])
        a.set(xlabel="指定 MaxVisits",ylabel="搜索墙钟时间（秒）")
        a.set_xticks(sorted(base[base.unit=="maxVisits"].budget.unique()))
        a.xaxis.set_major_formatter(ticker.StrMethodFormatter("{x:,.0f}"))
        a.yaxis.set_major_formatter(ticker.FuncFormatter(lambda x,_:f"{x:g}"))
        a.legend()
        finish(fig,"visits")
    if tables["challenge"]:
        t=pd.DataFrame(tables["challenge"])
        fig,(a,)=canvas("复杂 VCT 的参考首手命中率","白先胜题库  /  点为实测均耗，误差线为 95% Wilson 区间  /  连线仅连接同种预算，未穷举其他解")
        for m in ["r10","r28"]:
            for u,style in [("maxTime","o-"),("maxVisits","s--")]:
                g=t[(t.model==m)&(t.unit==u)].sort_values("meanMs")
                if g.empty:
                    continue
                a.errorbar(g.meanMs,100*g.hit,yerr=[100*(g.hit-g.lo),100*(g.hi-g.hit)],fmt=style,
                           color=COLORS[m],capsize=4,alpha=.9,label=LABEL[m]+(" · 时间" if u=="maxTime" else " · Visits"))
        a.set(xscale="log",xlabel="每题平均搜索耗时（毫秒，log）",ylabel="参考命中率（%）",ylim=(-4,105))
        a.set_xticks([100,200,400,1000,2000,5000])
        a.xaxis.set_major_formatter(ticker.FuncFormatter(lambda x,_:f"{x:g}"))
        a.legend(ncol=2,fontsize=9,loc="best")
        finish(fig,"strength")
    if tables["curves"]:
        t=pd.DataFrame(tables["curves"])
        fig,axes=canvas("搜索结果随预算变化的稳定性","连珠固定 5 局面  /  与各自独立 3 秒搜索比对  /  前三同位要求落点和名次都相同  /  一致性不等于正确率",2,11)
        for a,m in zip(axes,["r10","r28"]):
            g=t[(t.model==m)&(t.unit=="maxTime")&(t.budget<3)&(t.n==5)].sort_values("budget")
            a.plot(g.budget,100*g.agree,"o-",color=COLORS[m],label="首手相同",lw=2)
            a.plot(g.budget,100*g.overlap3,"s--",color=NAVY,label="前三覆盖",lw=1.7)
            a.plot(g.budget,100*g.rank3,"^:",color=BLUE,label="前三同位",lw=1.7)
            a.set(ylim=(-3,105),xticks=[.1,.4,1],xlabel="MaxTime（秒）",ylabel="占比（%）")
            a.set_title(LABEL[m])
            a.legend(fontsize=9)
        finish(fig,"convergence")
    if tables["arena"]:
        t=pd.DataFrame(tables["arena"]).sort_values(["unit","budget"])
        fig,(a,)=canvas("配对开局的相对 Elo","连珠  /  b10 为 0  /  b28 得分含超时和无效着  /  线为按开局重采样的 95% 区间，箭头代表无界")
        fig.subplots_adjust(left=.23)
        a.axvline(0,color=MUTED,lw=1.2,ls="--")
        a.grid(False)
        labels=[]
        for i,r in enumerate(t.itertuples()):
            label=f"{int(r.budget*1000)} ms" if r.unit=="maxTime" else f"{r.budget:g} Visits"
            if r.block!="initial":
                label+=" 复测"
            labels.append(f"{label}  ·  {r.games} 局")
            low,high=r.eloLo,r.eloHi
            left=-850 if pd.isna(low) else low
            right=850 if pd.isna(high) else high
            point=r.elo28 if not pd.isna(r.elo28) else (-850 if r.score28<.5 else 850)
            a.hlines(i,left,right,color=BLUE,lw=2)
            a.scatter([left,right],[i,i],marker="|",color=BLUE)
            if pd.isna(low): a.scatter(left,i,marker="<",color=BLUE)
            if pd.isna(high): a.scatter(right,i,marker=">",color=BLUE)
            a.scatter(point,i,s=75,color=NAVY,zorder=5)
            a.annotate(f"{r.elo28:+.1f}" if not pd.isna(r.elo28) else "无界",(point,i),xytext=(0,12),textcoords="offset points",ha="center")
        a.set(yticks=range(len(t)),yticklabels=labels,ylim=(-.5,len(t)-.38),xlim=(-900,900),xlabel="b28 相对 b10 的 Elo 差值")
        finish(fig,"elo")
    fig,axes=canvas("各规则下的耗时与战术命中率","每点 31 个局面计时，25 道战术题评分  /  ○ 100 ms   □ 400 ms   △ 400 Visits  /  深色外环标出样本 Pareto 前沿",3,12,5)
    t=pd.DataFrame(tables["leaderboard"])
    for a,rule,title in zip(axes,["renju","freestyle","standard"],["连珠","自由","标准"]):
        g=t[t.rule==rule]
        front=g[g.pareto].sort_values("meanMs")
        a.step(front.meanMs,100*front.hit,where="post",ls=":",lw=1,color=MUTED)
        for m,h in g.groupby("model"):
            c={"10":TEAL,"18":BLUE,"28":GOLD,"20":"#8D528D"}[m[1:]]
            for i,r in enumerate(h.itertuples()):
                mark="^" if r.unit=="maxVisits" else "o" if r.budget==.1 else "s"
                if r.pareto: a.scatter(r.meanMs,100*r.hit,s=170,edgecolor=INK,facecolor="none",lw=1.2)
                a.scatter(r.meanMs,100*r.hit,marker=mark,s=56,color=c,label=("b10·20路" if m=="f20" else "b"+m[1:]) if i==0 else None)
        a.set(xlabel="平均耗时（毫秒）",ylabel="战术首手命中（%）",ylim=(93,101.4),yticks=[94,96,98,100],xlim=(50,850))
        a.set_title(title)
        a.legend(fontsize=8,ncol=2,loc="lower left")
    finish(fig,"pareto")
    if tables["sustained"]:
        df=pd.DataFrame(tables["sustained"])
        longest=df.seconds.max()
        g=df[df.seconds==longest].sort_values("start")
        fig,axes=canvas("同一局面持续搜索时的内存与频率",f"b10 连珠  /  T32、Batch 32  /  连续 {longest} 秒  /  每段 30 秒，工作集取段末值，频率和温度取中位数",3,12,4.8)
        for a,(col,label,c) in zip(axes,[("rssLast","引擎工作集（MiB）",TEAL),("MHzP50","GPU 频率（MHz）",BLUE),("hotCP50","热点温度（°C）",GOLD)]):
            a.plot(g.end,g[col],"o-",color=c,lw=1.8,ms=3.5)
            a.set(xlabel="时间（秒）",ylabel=label,xlim=(0,longest*1.03))
            a.yaxis.set_major_locator(ticker.MaxNLocator(nbins=6,integer=True))
        finish(fig,"sustained")


if __name__=="__main__":
    figures()
