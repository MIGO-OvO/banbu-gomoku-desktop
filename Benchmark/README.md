# Banbu Gomoku Desktop 性能实验

[Rapfi Native 专项筛选](rapfi/README.md) 记录 5700X3D 上的线程扩展、置换表复用、长考、搜索模式、权重和后台预判实测。

第二阶段的 [Rapfi 与 KataGomo 横向实测](cross/REPORT.md) 包含三个规则评级池、八个时限、400 Visits 实耗对照和双引擎并行测试。[复算方法与数据索引](cross/README.md)。

[中文报告](REPORT.md) · [候选档位](profiles.json) · [测试环境与哈希](results/environment.json) · [汇总表](results/summary.json) · [图表](results/figures/)

项目的引擎、规则、题库和桌面应用都可直接用于实验。运行入口集中在本目录，正式版本不会读取研究档位。下列命令均在仓库根目录用 PowerShell 7 执行。默认写到被 Git 忽略的 `Benchmark/local/`，引擎的调优文件、额外权重和日志在 `.cache/bench/`。随仓库保存的 `results/` 是本次采集的快照。

## 先看结果或复算

用表格软件打开 [逐次搜索](results/trials.csv)、[参数对比](results/performance.csv)、[题库排名](results/leaderboard.csv)、[配对对局](results/arena.csv) 或 [自适应对照](results/policy.csv)。只复算统计和图表时无需启动引擎或联网。将快照复制到新目录可以保留原始数据。

```powershell
$env:PYTHONUTF8 = '1'
$env:BANBU_RESULTS = "Benchmark/local/replay-$(Get-Date -Format yyyyMMdd-HHmmss)"
New-Item -ItemType Directory -Force Benchmark/local | Out-Null
Copy-Item -Recurse Benchmark/results $env:BANBU_RESULTS
python Benchmark/check.py
node Benchmark/rules.mjs verify
python Benchmark/figures.py
```

Windows 实测环境为 Python 3.11.9、pywin32 311、NumPy 2.4.1、pandas 3.0.0、Matplotlib 3.11.2、Node 24.14.0 和仓库锁定的 npm 依赖。桌面测试额外使用 Python Playwright 1.58.0 和已安装的 WebView2。默认字体为微软雅黑，可用 BANBU_FONT 指定本机的中文字体文件。脚本不会安装依赖，也不会下载浏览器。

## 重新测量

准备好项目依赖与桌面引擎。缺少引擎资源时运行 `npm run prepare:desktop`。额外权重通过已配置好的 GitHub CLI 下载，已有文件仅核对 SHA-256。可选的 clinfo 提供 OpenCL 设备信息。用交流电、固定电源计划和相同驱动，在温度稳定、其他 3D 任务退出后按顺序执行。不要把两个测量进程同时放在同一张卡上。

```powershell
$env:PYTHONUTF8 = '1'
$env:BANBU_RESULTS = "Benchmark/local/run-$(Get-Date -Format yyyyMMdd-HHmmss)"
python Benchmark/inventory.py --download --official
node Benchmark/rules.mjs verify
python -u Benchmark/run.py scan
python -u Benchmark/run.py strength refine cache extra deep
python -u Benchmark/duel.py --pairs 26 --seconds 0.12 --visit-pairs 8 --visits 100
python -u Benchmark/duel.py --pairs 12 --seconds 0.25 --visit-pairs 0
python -u Benchmark/interaction.py --seconds 120
python -u Benchmark/policy.py
python -u Benchmark/run.py cpu control
node Benchmark/onnx.mjs
python -u Benchmark/desktop.py
python -u Benchmark/interaction.py --seconds 600
python -u Benchmark/desktop.py --trial 2
python -u Benchmark/desktop.py --trial 3
python -u Benchmark/duel.py --block repeat --pairs 8 --seconds 0.12 --visit-pairs 0
python Benchmark/figures.py
python Benchmark/check.py --full
```

- 正式采样前可先跑官方 Benchmark 和 scan，查看启动耗时、峰值内存及尾延迟，再决定继续哪些阶段。按本机实测预留约一小时，其他机器的首次调优和对局长度差异很大。大网的 Eigen 工作线程可能各自占用约 1 GiB。工具会跳过可用内存不足的 b28 CPU 组合，记录缺项并返回非零状态。可先单独运行 cpu 阶段的低线程对照。
- 断点续测时保留同一个 BANBU_RESULTS 和缓存目录，重跑中断的命令。逐题、逐局和复用实验按唯一键跳过已完成项，持续分析按时长保存整段。进程异常留下的半行会备份为 .partial。更换权重、规则、驱动或脚本后使用新的输出目录。遥测在阶段退出时写盘，强制结束进程可能留下没有遥测的完整搜索。空白传感器值不按零处理。
- inventory 写入当次设备、版本、权重和配置快照。官方成功日志可复用。桌面和 ONNX 单次测试会替换各自的 JSON。check 的 --results 会校验本机资产、完整阶段和对局，--full 还核对完整实验矩阵。全量绘图需要完成 scan 和 strength。
- 原生测试使用 `src-tauri/target/release/banbu-gomoku-desktop.exe`，可按项目的桌面发布流程构建。关闭其他半步桌面实例后运行。脚本在发布目录建立临时副本，仅将副本的应用清单设为普通用户权限，使用独立 WebView2 数据目录和本机临时调试端口操控真实窗口。Rust 使用固定的用户引擎目录，脚本先备份档位、规则、后端和 cfg，按需临时复制缺失的调优文件，退出时恢复。测试时请勿手动切换该窗口的设置。
- 标准局面已冻结，无需重新生成。`node Benchmark/rules.mjs` 用项目棋谱和 VCF 题库重建 positions.json。`node Benchmark/rules.mjs challenge` 限时搜索白先胜题库，另写 local/challenge-candidates.json，机器速度会改变候选集。复现实验请保留随仓库提供的 challenge.json。

## 实验分工与口径

| 文件 | 用途 |
|---|---|
| engine.py、sensors.py | GTP 读写和独立计时线程、进程 CPU 与工作集、PDH 和 AMD ADL，只读硬件状态 |
| inventory.py、opening.sgf | 资产校验、官方固定棋谱测速。第一次冷调优单独计时 |
| run.py、matrix.py | 粗扫、局部细扫、低负载复测、缓存与预算、战术和收敛性测试 |
| rules.mjs、rules-entry.ts | 复用项目裁判、禁手与 VCF/VCT 校验器，旋转镜像去重，逐手复盘 |
| duel.py、interaction.py、policy.py | 换色对弈、树复用和后台思考、连续分析、在线提前停止 |
| desktop.py、onnx.mjs | 原生应用链路，另测新版 ONNX 单线程 WASM 策略前向 |
| summarize.py、figures.py、check.py | 统计、图表、协议与数据完整性检查 |

搜索的唯一键是阶段、进程配置、局面、实际线程数、预算、重复编号和缓存标记。原始记录中 cfg.threads 是进程初始值，顶层 threads 是该次搜索的实际值。模型代码首字母 r、f、s 分别指连珠、自由、标准。f20 是自由规则的 20 路训练权重在 15 路上的迁移测试。GTP 列名跳过 I，界面棋盘按 A 到 O 连续标记。

- search.jsonl 保存起始 Unix 秒、建局耗时、搜索耗时、CPU 毫秒、工作集 MiB、根访问量、实际新增模拟数、神经网络行数和批次数。frames 每帧为相对毫秒和有序候选数组，候选依次为坐标、访问量、行棋方胜率、排序和最多八手主变化。连续分析的帧改用相对秒、最佳候选、工作集和累计 CPU 毫秒。
- starts.jsonl 的加载节点均从创建子进程算起，warmup.jsonl 不计入排名。sensors.jsonl 保存约每 250 ms 的全机读数。功耗积分只在有首尾采样、相邻间隔不超过 1 秒时计算。整卡功耗无法分摊到其他应用。GPU 计数器能否提供数据取决于驱动。
- games.jsonl、moves.csv 保存开局、双方配置、逐手结果和终局原因。等时间组以截止时刻前最后一帧为准，等 Visits 组采用引擎实际落子。比赛不允许 pass。arena.csv 同时给出把 pass 算和的敏感性结果。
- official、performance、leaderboard、by_kind、by_side、curves、challenge、stability、startup、reuse、sustained、desktop、policy、arena 表也可从 summary.json 按同名键读取。adaptive.csv 是离线回放，policy.jsonl 才是实际运行。errors.jsonl、excluded-refine.jsonl 和 pilot、sgf 日志记录失败或排除的尝试，均未进入榜单。
- 首次调优会写入 .cache/bench/home/opencltuning，后续进程复用。results/tuning 保存本机三份参数作记录，其他设备由引擎自行调优。新机器可在首次测速完成后再运行一次 inventory.py 刷新调优文件哈希。不要在改过软件版本的目录上覆盖旧实验快照。
