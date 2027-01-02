# Rapfi 250615 的权重对照

在这台 5700X3D 上，`mix9svq` 对两套传统评估各取得 5 胜 1 负。传统版每秒搜索的节点更多。两种观察可以同时成立，因为单个节点使用的评估方式不同。每条规则只有一个换色开局，这轮结果支持保留产品的 `mix9svq`，不足以确定 Elo 差距或推断长时限排名。

## 同一程序、同一规则下的权重

三组都使用项目清单校验过的原生 Rapfi 0.43.01 AVX2、Alpha-Beta、4 线程、128 MiB 置换表，关闭预判。两套纯传统配置从发布版 `config.toml` 移除 `[model.evaluator]` 段，以 `model210901.bin` 或 `model220723.bin` 分别作为经典评估和着法排序表。第三组保留产品原配置，使用 210901 基础表和按规则匹配的 `mix9svq` NNUE，连珠分别加载黑白权重。

- 210901 及四份 NNUE 来自[产品清单](../../../scripts/desktop-engines.manifest.json)中的官方发布包。220723 来自[官方网络仓库旧版](https://github.com/dhbloo/rapfi-networks/tree/918b757a129258e9e765f77fe17d507c2bb1a60b/classical)，59,730 字节，SHA-256 为 `834889c21f4ca859d30acdc6864f30fa73c5326714ea7e9bfb44075a7099ce33`。不把额外权重写进产品目录。
- [官方网络仓库](https://github.com/dhbloo/rapfi-networks/commits/master/)后续调整了传统模型的棋型布局和策略表。直接拿新格式给旧程序会混淆引擎与模型差异。旧版和新版网络仓库的 `mix9svq` 文件树相同，旧 `mix9` 也不在 [250615 加载器](https://github.com/dotb1ue/rapfi/blob/250615/Rapfi/config.cpp)支持的类型里，因此这里只有两套传统表之间能隔离权重影响。加上 NNUE 后比较的是整体评估方案。
- `TRACESEARCH` 实际读到两套传统表的分值尺度分别为 200 和 250。NNUE 组另有网络胜、负、和三项输出。原始记录见 [roots.jsonl](results/roots.jsonl)。

## 每局面请求 1 秒

取主实验的 R0、Q0、F0、S0，连珠两题、自由和标准各一题。每组预热后清表，按规则轮换启动顺序。表中为四题中位数，首候选计到完整 PV 首次送达。速度取引擎末行报告的搜索节点数，包含剪枝、着法排序及评估等工作，协议没有独立暴露神经网络每秒推理次数。

| 配置 | 搜索节点/秒 | 首候选 ms | 最终返回 ms |
| --- | ---: | ---: | ---: |
| 210901 | 2,857,500 | 35.06 | 1,006.12 |
| 220723 | 2,542,500 | 37.74 | 1,003.41 |
| mix9svq | 836,500 | 38.56 | 1,002.81 |

四题里三题的最终选点一致。标准规则 S0 两套传统评估都选 F11，NNUE 选 K11。选点分歧本身不能证明哪手更好。

## 每手请求 100 ms 的独立对局

[开局文件](openings.json) 固定三条规则各一个五手开局，来自本轮调参样本的首条，附来源文件摘要和 Rapfi 60、200 ms 两次筛选的黑方估值。筛选方也参赛，可能存在选择偏差。每对交换执色，两边逐局清表，局内保留哈希，收到最终落点后落子。表中比分按左侧配置在前。每行各规则只有一对，不跨规则拟合评级。

| 配置 | 连珠 | 自由 | 标准 |
| --- | ---: | ---: | ---: |
| 220723 对 210901 | 1–1 | 0–2 | 1–1 |
| mix9svq 对 210901 | 2–0 | 2–0 | 1–1 |
| mix9svq 对 220723 | 1–1 | 2–0 | 2–0 |

[18 局原始棋谱](results/games.jsonl)共 979 手，黑白各胜 9 局。现场由项目规则裁定，另用题库生成器的独立棋盘回放，无禁手、非法落子或技术判负。210901、220723、mix9svq 的平均返回时间分别为 66.41、63.89、67.55 ms。超过请求预算的手数分别为 2/356、2/297、1/326，本协议接受最终返回，不按严格超时计负。

在仓库根目录执行下列命令。第一条仅复核随附数据。重测使用新目录，缺少历史文件时只下载并校验 220723。

```powershell
node Benchmark/rapfi/weights/verify.mjs
python Benchmark/rapfi/weights/compare.py Benchmark/local/rapfi-weights
node Benchmark/rapfi/weights/verify.mjs Benchmark/local/rapfi-weights
```

## 单线程评估微基准

在 [Rapfi 250615 源码](https://github.com/dotb1ue/rapfi/tree/1be1551ced57e38d53ed58f6d74bf6f8b4bdc230/Rapfi)的临时副本中，仅向 `traceSearch` 插入[计时循环](micro.inc)。使用 VS 2026 的 MSVC 19.50.35728.0，x64 Release、AVX2、关闭 LTO。产品二进制由 Clang 编译，搜索速度仍以上文原生发布版测量为准。

单位为 ns/次。每题先预热一轮，再轮换顺序测七轮。各题取轮次中位数，表中再取四题的中位数。`固定盘面评估` 在同一个已更新的根局面重复执行 `Evaluation::evaluate`，不含落子和撤销。其余三列按引擎坐标排序，在候选中等距取 32 个，逐个落子后按列执行对应操作，再撤销回根。直接调用 `evaluateValue` 的列保留增量更新与价值头计算。各列均在引擎进程内用 `steady_clock` 计时，不计协议、清表和加载。没有并行搜索，也没有测策略头。

<!-- micro-start -->

| 配置 | 固定盘面评估 | 落子撤销 | 落子、评估、撤销 | 落子、直调 NNUE、撤销 |
| --- | ---: | ---: | ---: | ---: |
| 210901 | 9.52 | 605.97 | 642.18 | — |
| 220723 | 9.52 | 607.34 | 621.82 | — |
| mix9svq | 3901.24 | 610.17 | 6734.83 | 6633.39 |

<!-- micro-end -->

每轮落子循环 32,768 次，固定盘面下传统评估每轮 1,048,576 次，NNUE 每轮 32,768 次。传统表在落子时已增量更新，固定盘面读取开销很小。`mix9svq` 在评估时才应用待更新特征，落子后直接撤销可能合并待处理变化，因此单独列出完整循环。不要用两列相减来估算一次纯推理的耗时。原始 `kind` 依次为 0 落子撤销、1 落子评估撤销、2 落子直调 NNUE 撤销、3 固定根评估。

脚本重新把相同根局面送给官方程序和测试程序，核对黑方静态分值与输出尺度。`roots.jsonl` 原有 `trace` 来自搜索选点已经落盘后的局面，不能用作落子前的参照。每轮还检查撤销后的盘面哈希与估值，并验证不同配置遍历同一批候选、两种 NNUE 调用的累计整数分值一致。[原始计时](results/micro.jsonl)中 `candidates` 是 Rapfi 原生 A～O 坐标，包含 I。

可在仓库根目录用 `python Benchmark/rapfi/weights/micro.py` 离线复算。重测需 `.cache/bench/rapfi/src` 是上述提交的干净检出。构建脚本只改新建的副本，按本机实际位置指定 VS 根目录。

```powershell
$build = Join-Path (Get-Location) '.cache/bench/rapfi/micro-rebuild'
pwsh -NoProfile -File Benchmark/rapfi/weights/build-micro.ps1 -VS D:\VisualStudio2026 -BuildDir $build
python Benchmark/rapfi/weights/micro.py --exe "$build/build/Release/pbrain-rapfi.exe" --out "$build/micro.jsonl"
```
