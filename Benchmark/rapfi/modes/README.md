# Rapfi 原生搜索与用时控制

在本机连珠样本上，**需要即时显示候选时优先用 AlphaBeta（AB）**。固定 1 秒时，开局和中局收到第一条完整主变化的时间分别为 AB 26、27 ms，MCTS 921、907 ms。MCTS 的默认主变化输出间隔约为 1 秒，显示延迟不能代表首次找到候选的时间。两种搜索在开局都走 H9。固定 1 秒和 3 秒时，中局 AB 都走 D9，MCTS 都走 E5。没有胜负证据可以给这两手排序。

## 实测墙钟耗时（ms）

| 单手上限与控制方式 | AB 开局 | MCTS 开局 | AB 中局 | MCTS 中局 | AB 唯一防守 | MCTS 唯一防守 |
|---|---:|---:|---:|---:|---:|---:|
| 1 秒，局时不限 | 997 | 922 | 995 | 908 | 1003 | 33 |
| 1 秒，剩 12 秒 | 279 | 619 | 999 | 603 | 264 | 33 |
| 3 秒，局时不限 | 2789 | 2720 | 3001 | 2716 | 2997 | 33 |
| 3 秒，剩 6 秒 | 146 | 333 | 319 | 324 | 311 | 33 |
| 3 秒，计划在 300 ms 发 STOP | 314 | 311 | 316 | 311 | 314 | 33 |

直接成五另测 10 次，两种搜索均在 23～29 ms 内自行结束。全部 40 手经过独立 TypeScript 规则复核，20 次直接成五或唯一防守均命中 H8。计入摆盘与进程通信后，AB 有两次超过名义上限，分别多用 2.591 和 1.271 ms。没有超过 50 ms 的情况。短测按每格一次记录，不推断长期超时率或 Elo。

- **主动停止**。8 次计划中有 3 次已自然结束，实际发送 5 次。受 Windows 等待精度影响，发送完成时已过去 307.4～314.9 ms，随后 0.27～3.43 ms 收到合法落点。外部截止策略需预留调度与收尾时间。
- **剩时管理**。先设 `INFO TIMEOUT_TURN`，再设 `INFO TIMEOUT_MATCH 60000`，最后设 `INFO TIME_LEFT`。源码 `search/searchcommon.cpp` 的 `setTimeControl` 会重置剩余时间。每个局面单独模拟剩时。不限局时使用 `TIMEOUT_MATCH 0`。日志中 1 秒固定的目标/最大用时为 873/970 ms，余 12 秒变为 571/970 ms。3 秒固定为 2673/2970 ms，余 6 秒变为 285/827 ms。AB 还会根据最佳着变化与估值波动调整迭代停止时机，MCTS 按目标时间与根节点条件收尾。目标时间不能直接当作实际响应时间。
- **验证算法**。使用 Rapfi 0.43.01 Windows AVX2、8 线程、连珠黑白 mix9svq 权重，独立进程发送 `INFO SEARCH_TYPE ALPHABETA` 或 `MCTS`。非强制局面分别从末行 `Depth` 与 `Visit` 核对路径。两者都请求 `INFO HASH_SIZE 131072`（KiB），参考源码 `1be1551c` 的 `MCTSSearcher::setMemoryLimit` 固定调用 `TT.resize(8192)`，因此不能把两组写成已验证等容量，更不能直接比较节点数。

## 随包程序复测

改用清单校验后的桌面资源目录，[第二轮 40 次记录](package.jsonl)均通过同一检查。两轮的程序、配置和连珠权重哈希一致。复测时 AB 固定 1 秒的中局改走 E5，3 秒仍走 D9。MCTS 两档都走 E5。余 12 秒、上限 1 秒的 AB 开局从 279 变为 604 ms，唯一防守从 264 变为 824 ms。两轮都观察到剩时影响，但多线程搜索的选点和提前结束时间会变。上表仅列首轮。

## 复算与重跑

[原始记录](runs.jsonl) 含二进制、配置及权重 SHA-256、热身、协议输出和各行到达时间。每个进程预热一次，逐手等待 `YXHASHCLEAR` 回执后，从发送 `YXBOARD` 与 `YXNBEST 1` 计时到坐标到达。局面来自 [固定题集](../../positions.json) 的 `r_opening1`、`r_middle2`、`r_win1`、`r_defense1`。使用现有 `Benchmark/cross/common.py` 的原生程序缓存，实测程序和配置与桌面资源哈希相同。

```powershell
python Benchmark/rapfi/modes/check_modes.py
python Benchmark/rapfi/modes/check_modes.py Benchmark/rapfi/modes/package.jsonl
python Benchmark/rapfi/modes/run_modes.py Benchmark/local/rapfi-modes-new.jsonl
python Benchmark/rapfi/modes/check_modes.py Benchmark/local/rapfi-modes-new.jsonl
```
