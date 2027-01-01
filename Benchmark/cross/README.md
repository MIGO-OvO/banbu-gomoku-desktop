# 第二阶段 · Rapfi 与 KataGomo

[中文报告](REPORT.md)　[审查和协议](NOTES.md)　[本地评级](results/leaderboard.csv)　[直接对局和区间](results/elo.csv)　[资源与超时](results/resources.csv)　[战术与延迟](results/accuracy.csv)　[双引擎](results/concurrency.csv)

本目录使用上一阶段的 GTP 驱动、AMD 遥测、26 个开局、100 个测试局面、项目规则与统计函数。所有研究代码都在 Benchmark 下。产品没有读取这里的设置，权重和外部二进制不入库。结果目录默认是 `Benchmark/local/cross`。

## 复算已提交的数据

在仓库根目录使用 PowerShell 7。需要上一轮列出的 Windows Python、Node、npm 项目依赖、pywin32、NumPy、Matplotlib 和 Playwright 环境。只复算无需启动引擎或下载权重。快照复制到新目录后再写入。

~~~powershell
$env:PYTHONUTF8 = '1'
$env:BANBU_RESULTS = "Benchmark/local/replay-cross-$(Get-Date -Format yyyyMMdd-HHmmss)"
New-Item -ItemType Directory -Force Benchmark/local | Out-Null
Copy-Item -Recurse Benchmark/cross/results $env:BANBU_RESULTS
python Benchmark/cross/check.py
python Benchmark/cross/charts.py
~~~

`check.py` 重建统计、核对项目资产哈希、断言预算与配对、复核 100 个局面和补充证明，并通过独立的棋盘回放检查每一手、胜者、禁手及终局原因。运行中可加 `--partial`。统计只收已换色完成的整对，游戏原始日志保留先结束的一局。图形优先用微软雅黑，可通过 BANBU_FONT 指定字体文件。

## 从头重测

使用新的结果目录，保持相同电源计划，关闭其他高负载任务。不要并行启动下列命令。需要 AVX2、AMD OpenCL、Microsoft Edge、GitHub CLI、curl.exe 及支持 7z 的系统 tar。KataGomo 资源与系统调优方法见[第一阶段说明](../README.md)。实验依赖的 Rapfi 资源都在本地缓存目录，下载后先核对发布包哈希与四份网络字节，随后运行。正式使用前也可以直接执行不带 --download 的 assets.py 验证已有文件。

~~~powershell
$env:PYTHONUTF8 = '1'
$env:BANBU_RESULTS = "Benchmark/local/cross-$(Get-Date -Format yyyyMMdd-HHmmss)"
python Benchmark/cross/assets.py --download
python -u Benchmark/cross/common.py
python -u Benchmark/cross/campaign.py short web calibrate parallel positions clocks
python Benchmark/cross/metrics.py
node Benchmark/cross/proofs.mjs
python -u Benchmark/cross/campaign.py product matched human
python -u Benchmark/cross/desktop_rapfi.py
python -u Benchmark/cross/campaign.py returned precision
python -u Benchmark/cross/equal_cost.py
python Benchmark/cross/check.py
python Benchmark/cross/charts.py
~~~

`desktop_rapfi.py` 通过临时 WinForms 宿主加载同一套项目 Worker，使用独立 WebView2 配置目录、回环调试端口和测试资源目录。默认从本机 Office 的 Power Query 目录加载 WebView2 SDK。如安装位置不同，将 BANBU_WEBVIEW_SDK 指向含 Microsoft.Web.WebView2.Core.dll、Microsoft.Web.WebView2.WinForms.dll 和 WebView2Loader.dll 的目录。可先用 --probe 验证宿主。另有 --tauri 选项，复用第一阶段的隔离副本启动方式，只在没有其他产品进程时适用。WebView2 宿主测试仅覆盖 Worker，不包含 React 绘制时间。

## 扩样与续跑

- 进程、规则或权重变化时换新目录。按键续测的任务包括对局、题库、并行和时间轨迹。线程预实验、浏览器核验按整组执行一次。每次执行前检查上一条命令的退出码，PowerShell 默认不会因外部程序报错而自动退出。
- `campaign.py short` 按 500、250、100 ms 跑全六组。`human` 在 500 ms 加两对，再跑 1、2、3、5、10 秒。`product` 是严格截止的真实完整 WASM Worker，`returned` 给双方同一目标时间并接受最终落点。`calibrate` 与 `matched` 依前序已完成配对的实耗校准 400 Visits 对手时间，上限 3.5 秒。时间未匹配的对局仍保留。
- `campaign.py precision` 将 500 ms 每组扩大到 8 对。`extend` 可继续扩到最多 16 对。预定 8、12、16 对观察，使用按开局得分计算的 Hoeffding 界限。`match-extra` 将大网对照扩到最多 8 对，至少 6 对后，若累计实耗差已经小于 10% 就停止。`arena.py --models r28 --ms 1000 --start 6 --pairs 3` 可指定新开局，--variant 可选 avx、full 或 full-return。每个开局的首局执黑方按编号奇偶改变。不要跨协议合并评级。
- 对局与搜索逐条落盘。游戏使用整局作为检查点，中断只重跑未完成的一局。`sensors.jsonl` 按阶段追加，硬中断可能留下无传感器覆盖的行。遇到协议错误、读超时或异常退出会记入 errors.jsonl 并退出，避免把崩溃伪装成败局。预热、进程和配置写入 starts.jsonl、ready.jsonl。每组结束后可实时执行 metrics.py 查看更新。
- 运行成本主要由长局决定。用同规则已完成的平均搜索手数乘两方实测均耗、配对数，再加进程预热估时。长局可能下满 225 手。建议先跑 short 与 calibrate，完整矩阵预留数小时。运行期间不修改正式产品配置。

## 读数据

| 文件 | 行与单位 |
| --- | --- |
| [环境](results/environment.json) | CPU、驱动、哈希、权重包内偏移、GTP 覆盖项和源项目提交 |
| [预实验](results/threads.jsonl)、[Worker](results/web.jsonl) | 每次搜索保留返回与帧。开发探针 webpilot.jsonl 走 Playwright 请求拦截，排除在正式统计之外 |
| [对局](results/games.jsonl)、[棋谱索引](results/games.csv)、[逐手表](results/moves.csv) | GTP 跳过 I，左下角 A1。每局含完整落子、执色、预算、模型、实际时长、最后帧和必要的截止帧。完整的逐帧演化另见 clocks.jsonl |
| [对局统计](results/elo.csv)、[评级](results/leaderboard.csv) | 前者从 KataGomo 视角计算直接对局得分、原始相对 Elo、平滑值和区间。后者为同一规则、同一预算的联合拟合。两个估计不可混读 |
| [原生对照](results/native-elo.csv)、[分开局统计](results/pairs.csv)、[同局面实耗](results/same-root.csv) | 原生评级排除 WASM。分开局表记录每对的实际耗时。同局面表以大网逐题实耗为 Rapfi 预算 |
| [战术明细](results/decisions.csv)、[额外证明](results/proofs.json)、[交叉检验](results/complement.csv) | 题库参考首手、替代证明、候选重合、评估差值。未列答案的实战局面不计命中率 |
| [按时限统计](results/clock-cost.csv) | 只汇总原生严格组的交付和资源指标。late50 是完整往返超过目标 50 ms 的手数，resources.csv 中的同名列是比例。human 汇总 0.5～5 秒，不能再与各时限相加 |
| [运行记录](results/run.txt)、[异常](results/errors.jsonl) | 分批控制台进度与重试记录。正式局以 games.jsonl 的唯一编号为准 |
| [复核](results/validation.json)、[波动](results/incidents.csv) | 项目规则独立判定及同一方前后两手估值下跌至少 35 个百分点的复查线索 |
| [并行](results/parallel.jsonl)、[时间轨迹](results/clocks.jsonl)、[传感器](results/sensors.jsonl) | 毫秒、MiB、逻辑核、百分比、瓦、摄氏度。ts 为 Unix 秒。空白为无可用样本。boardJ 是显卡整板读数的估算积分 |

协议实现与版本说明见[官方发布](https://github.com/dotb1ue/rapfi/releases/tag/250615)、[Gomocup 命令处理](https://github.com/dotb1ue/rapfi/blob/1be1551ced57e38d53ed58f6d74bf6f8b4bdc230/Rapfi/command/gomocup.cpp)及[项目 Worker](../../public/rapfi/rapfi-worker.js)。
