# 引擎审查和实验协议

## 产品实际调用了什么

本轮以 3d2d589 的源码和运行资源为准。桌面分析和对弈共用 [App 的 Worker 调度](../../src/App.tsx)。[原生 Rapfi 桥](../../src/features/ai/native-engine.ts) 依赖 Capacitor 的 NativeEngine 接口。Tauri 提供 [KataGomo 桥](../../src/platform/tauri-engine-bridge.ts)，当前仓库没有相应的 Windows Rapfi 子进程桥。因此下文把产品的完整 WASM、轻量 WASM、隔离环境的多线程 WASM 和官方 Windows 原生 AVX2 分开。

[项目说明](../../public/rapfi/full/NOTICE.txt) 将完整包标为上游 250615、Emscripten 4.0.8、SIMD128 单线程，NO_MULTI_THREADING 和 NO_COMMAND_MODULES 均开启。[多线程构建](../../.github/workflows/build-rapfi-simd.yml) 使用 Lazy SMP。[默认设置](../../src/enhancement-settings.ts) 中 engineMultiThread 关闭、engineThreads 为 0。只有启用多线程、完整权重已加载、页面 crossOriginIsolated 为 true 且首选构建能成功初始化时，自动路径才会进入多线程。工作区里的 public 和 dist 都只有 94,776 字节的轻量 rapfi.data。用户已下载并保存在个人配置中的权重状态没有读取。

[权重管理代码](../../src/features/ai/engine-pack.ts) 约定 v3 的长度为 40,306,406 字节。实验从[项目说明指向的原始包](https://www.gomocalc.com/build/rapfi.data)取回，SHA-256 与项目值一致。再取 [Rapfi 250615 的发布包](https://github.com/dotb1ue/rapfi/releases/tag/250615)，按发布资产的 SHA-256 校验 7z。解包后四个压缩 NNUE 文件在 v3 中均有完整的逐字节匹配，偏移分别为 18,183、10,048,581、20,032,753、29,877,697。自由规则、标准规则各用一份，连珠黑白分网。两边的加载器、配置和搜索入口仍有差异。原生 ABOUT 报告 0.43.01、clang++ 19.1.5、SSE4.1 和 AVX2。每个原生规则进程记录了实际加载的 mix9svq 文件名。首次搜索若加载失败会留下日志，使用其他构建的 Worker 返回会被拒绝。

本机 5700X3D 有 8 核 16 线程。NumPy 运行时特征检查通过 AVX2、BMI2、FMA3，不支持 AVX512F。使用官方 Windows AVX2 构建。初筛比较 1、4、8、12、16 线程与 128、256 MiB，预热后复用相同的 6 个三手开局，每手 500 ms。每轮按产品格式重复 START 和 INFO，记录 CPU、工作集和响应。以吞吐较高的 16 线程、128 MiB 进单引擎对照。线程越多是否越强仍要通过对局判定。没有把节点数与神经网络 Visits 做单位换算。

## 接口与时间

- [Worker](../../public/rapfi/rapfi-worker.js) 使用 START、INFO RULE、THREAD_NUM、MAX_MEMORY、TIMEOUT_TURN、MAX_DEPTH、SHOW_DETAIL、YXBOARD 和 YXNBEST。15 路，从左下角起算。KataGomo 的 GTP 列跳过 I，映射到 Rapfi 的横纵零基整数。上游[命令处理](https://github.com/dotb1ue/rapfi/blob/1be1551ced57e38d53ed58f6d74bf6f8b4bdc230/Rapfi/command/gomocup.cpp#L248-L263) 接受自由 0、标准 1、连珠 2 或 4。用 2 与产品保持一致。这里使用黑先交替的完整历史，要求行棋方和棋子数一致。引擎不负责交换执色。
- 官方原生程序在[每条协议命令后主动休眠](https://github.com/dotb1ue/rapfi/blob/1be1551ced57e38d53ed58f6d74bf6f8b4bdc230/Rapfi/command/gomocup.cpp#L1377-L1385)。正式对局只在配置变化时发送参数，之后每手重发局面和候选数。同一进程跨手保留置换表，每局开头 YXHASHCLEAR 并等清空应答。Rapfi 深度上限 96，关闭后台思考，不用开局库。对局取一个候选，题库与并行取三个。原生帧只采用完整的 INFO PV … DONE，选招取 PV 0 或终局坐标。winrate 来自[上游对局面分值的映射](https://github.com/dotb1ue/rapfi/blob/1be1551ced57e38d53ed58f6d74bf6f8b4bdc230/Rapfi/search/searchoutput.cpp#L108-L123)。它与最终落点有时分属不同的迭代深度。
- 完整 WASM 直接运行项目的 JS 和 wasm，Playwright 启动独立的 Edge，用本地 HTTP 服务供应资产，只有多线程能力验证专门开启 COOP 和 COEP。每局更换 Worker 并用第 25 号开局预热。初期用 Playwright 请求拦截转送 40 MB 权重时，加载成本混入了数据转发，多线程还触发了等待超时。开发探针 webpilot.jsonl 与正式样本分开。切换到回环 HTTP 服务后，三种构建均通过实际返回的 variant 检查。资源读数为测试浏览器渲染进程合计，含宿主开销，不含整个浏览器进程树。
- 复用[上轮 GTP 驱动](../engine.py)和调优缓存，搜索线程 16、Batch 上限 16、NN 缓存 2¹⁸、FP16 自动、关闭 pondering 和 nnRandomize，种子 20270102，行棋方胜率视角。规则和大网对应为连珠 b28、自由与标准 b18。小网各用独立 b10。每局清缓存，等时间局内通过 play 复用树。400 Visits 对照沿用上轮逐手 clear_cache 再执行 kata-genmove_analyze，逐手记录实际 visits、playouts、rows 和 batches。已确认的落点才交给项目规则。OpenCL 与多线程调度使同一种子无法保证逐手完全相同。
- 严格时限按已预热、局面同步后的 KataGomo 搜索和 Rapfi 发出该手请求分别计时。KataGomo 用 kata-analyze 2，每 20 ms 尝试汇报，截止后 stop。Rapfi AVX2 优先用时限内的最终落点，迟到则只用截止前最后一条完整 PV 0。产品 Worker 采用页面中最后一条按时返回的候选。浏览器桥调用另有几毫秒开销，外层往返另记。没有可用着法判超时。KataGomo 的 stop 应答会晚于时限，超出时限的清理开销和无候选超时分别统计。正式产品监控在首候选缺失时最多额外等 4 秒，本协议刻意测严格截止。因 Worker 的终局消息可能要等预算后 250～1,200 ms 的收尾定时器，另设 full-return 组，KataGomo 使用 maxTime 和最终 play，双方均接收终值。两种协议分开统计。
- 对局依[第一阶段开局生成器](../duel.py)打乱 26 个旋转镜像去重的三手开局。同一开局互换执色，编号奇偶交替安排首局黑方。没有禁手豁免、交换流程、自动认输和人为步数截断。五连取胜、满盘和棋、非法落子或 pass 判负。首轮 500、250、100 ms 覆盖编号 0，500 ms 依次追加编号 3、5 和 1、6、15、17、22，1、2、3、5、10 秒分别用编号 3、5、1、3、0。不同预算的开局并不完全相同，曲线只能描述已观察的组合。400 Visits 单独按 3、5、1、9 顺序校准，Rapfi 初值 1,600 或 1,100 ms，以累计 KataGomo 均耗除以 Rapfi 已用预算比例，四舍五入到 50 ms，限在 300～3,500 ms。调整只看耗时，不看谁赢。

## 怎样解释统计

每局胜、和、负计 1、0.5、0。直赛表从 KataGomo 视角统计，按同一开局聚类。human 合并 0.5～5 秒，先求同开局均值再对开局等权，因此可能与总胜局比例不同。配对重采样 20,000 次，单一开局不报重采样区间。若所有配对得分相同，重采样会退化。保守得分界用半径 √[ln(120)/(2n)]， n 是独立开局数，给每组最多三次观察留出余量。它不保证同时覆盖所有规则、预算和模型。对相同开局选择或同源拼图的相关性，统计公式无法消除。配对符号检验排除打平的开局。所有区间仅描述该实验设计。无穷端点在表中留空。

直接差值按 400 log₁₀[p/(1−p)] 折算。为便于有全胜样本时绘图，直接表 localElo 用 (np+0.5)/(n+1) 平滑再加 1500。独立评级表使用配对 Bradley–Terry，原生 Rapfi 锚定 1500，每个开局对贡献一个分数，其他模型相对锚点加标准差 400 Elo 的零均值正态弱先验。每种规则、时限和 400 Visits 各自成池，不能跨池比较绝对分数。只有至少三个开局且所有边使用相同开局集合时，联合表才提供成块重采样区间。稀疏或不连通时参照直接界限与胜和负。无候选技术负局参与严格时限得分。表内同时提供剔除技术局的描述性分数。

按局面估值与实战终局计算 Brier 均方差，和棋目标 0.5。每手等权会放大长局，另列每局该方第一条可用估值的均方差。不同引擎只在自己行棋时报告，胜负已明的尾局多，不能据此判定哪套胜率更准确。技术判负也会影响误差。逐手波动只提示复查，不归因于某步必错。战术统计采用[上轮原题](../positions.json)和[附加 VCT](../challenge.json)的参考首手，Top-3 按可用候选取前 3。战略局面只看候选、评估差与收敛。补充证明枚举争议首手后每个合法应手，再由独立 VCF 搜索生成攻防，使用项目 verifyVcfProof 或直接五连判定核验。限深或未找到只代表该方案没有证明。
