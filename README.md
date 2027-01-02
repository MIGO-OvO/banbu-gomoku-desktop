# 半步五子棋桌面版（Banbu Gomoku Desktop）

**中文** · [English](./README.en.md)

![半步五子棋桌面版](marketing/social-preview-1280x640.png)

基于上游开源项目 [banbu-gomoku](https://github.com/gugujiao953-ship-it/banbu-gomoku) 演进的 **Rust + TypeScript + Tauri v2 + React 19** Windows 桌面端五子棋 / 连珠打谱、做题、题库与满血 AI 对弈工作台。内置 **KataGomo 满血模型与 GPU（OpenCL）/ CPU（AVX2）双后端**，装好即离线享受桌面级全算力对弈与局面分析，并支持应用内检查更新与 Minisign 签名热更新。

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Latest release](https://img.shields.io/github/v/release/MIGO-OvO/banbu-gomoku-desktop)](https://github.com/MIGO-OvO/banbu-gomoku-desktop/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64%20(Tauri%20v2)-0078d4.svg)](#下载与安装)

当前桌面端版本：**v0.2.0**（2026-12-19）· 安装包、`.sha256` 与更新清单见 [Releases](https://github.com/MIGO-OvO/banbu-gomoku-desktop/releases/latest)。

## 桌面版专属增强

- **Rust + Tauri v2 原生宿主**：通过 `tokio` 异步管道与 Windows Job Object 托管本地引擎子进程，主程序退出或异常终止时自动回收引擎进程，杜绝后台残留；支持原生窗口状态记忆、文件拖放与快速导入/导出。
- **内置满血 KataGo（KataGomo）**：
  - 随安装包内置 **满血连珠大网 `b28c512`（`zhizi_renju28b_s1600.bin.gz`）** 与 **连珠 / 无禁手 / 标准三套极速小网 `b10c128`**，免去繁琐配置，装好即可离线对战。
  - **OpenCL GPU + CPU Eigen 双后端自动探测**：在 AMD / NVIDIA / Intel 显卡上自动启用 OpenCL 满血 GPU 推理，无独显或驱动不可用时自动无感回落 CPU 后端，也可在面板手动切换。
  - **解除移动端算力限制**：桌面配置 `kata_desktop.cfg` 解锁高线程（4–64）、大评估缓存（最高 3.2 GB）、Batch 大小调节、后台思考（Pondering）与单手访问量上限（`maxVisits`：400 ~ 50,000 或按时间预算）。
  - **自定义权重管理**：支持通过文件选择框或直接拖放 `.bin.gz` / `.bin` 权重文件到窗口导入本地社区模型。
- **应用内检查更新与签名热更新**：内置 `tauri-plugin-updater`，启动静默检查及「设置 → 关于」一键拉取新版 NSIS 包，通过 Minisign 公钥验签后自动安装并重启。
- **桌面工作台外壳**：左侧导航栏串联研究、残局、对弈、图库与设置；`Ctrl+K` 命令面板按分组搜索并直达功能；顶栏引擎芯片展开控制浮层，快速切换引擎、模型与后端；棋盘上方提供实时胜率条。
- **多窗口抓图录题**：枚举桌面窗口或抓取全屏画面，支持在图片上框选棋盘区域、补黑 / 补白 / 去子与整盘平移校正，识别后一键保存到题库或直接载入研究盘；支持 `Ctrl+V` 粘贴截图与拖入本地图片录题。
- **AI 候选点质量分级与悬停预览**：候选点按最佳 / 好棋 / 欠佳 / 失误 / 恶手分级配色，带访问占比条与胜率损失；悬停即可在棋盘预览变化，点击固定。
- **桌面交互与快捷键**：支持 `A` 启停分析、`Ctrl+K` 命令面板、`Ctrl+Shift+C` 抓图录题、`Ctrl+Z` 悔棋/回退、`F11` 全屏、方向键前后翻手，以及将 `.sgf` / `.lib` / `.renju` / `.pos` 棋谱文件或图片直接拖放进窗口打开。

## 下载与安装

| 平台 | 入口 | 说明 |
| --- | --- | --- |
| **Windows x64 安装包（NSIS）** | **[最新版本 Releases](https://github.com/MIGO-OvO/banbu-gomoku-desktop/releases/latest)** | 下载 `Banbu-Gomoku-Desktop_0.2.0_x64-setup.exe`，内置满血 KataGo 与模型权重，随附 `.sha256` 校验与 `.sig` 签名 |
| 已有版本升级 | 应用内顶部更新条 / **设置 → 关于 → 检查更新** | 支持自动下载校验与一键热更新重启 |

## 继承的完整核心功能

- **打谱与棋谱库**：5–30 路棋盘、完整变化树、分叉预览、改着模式、候选点与丰富棋盘标注、连珠禁手提示、`.sgf` / `.fgf` / `.renju` / `.pos` / `.db` / `.dp` / `.lib`（RenLib WASM 核心）多格式兼容。
- **做题与训练**：内置 17 套题库（约 6,367 题）、每日一题、错题本、VCF 挑战与棋题生成器。
- **人机对弈**：支持自由开局、一手交换、三手交换、五手两打、山口、索索夫-8、Swap2、塔十、塔拉等 10 种开局规则与自定义开局。
- **多主题与工具**：暗色/浅色主题、多款棋盘/棋子皮肤、程序化音效、图片识谱、比赛计时器与整包备份恢复。

## 技术架构

```
src/                  React 19 + TypeScript 核心 UI、打谱/做题/对弈逻辑
src/platform/         跨平台桥接抽象层（Tauri / Capacitor / Web）
src/desktop/          Windows 桌面端布局增强、快捷键与文件拖放
src-tauri/            Rust + Tauri v2 后端（硬件探测、Job Object 守护、KataGo GTP 管道、热更新）
src-tauri/config/     桌面端满血 KataGo 默认配置（kata_desktop.cfg）
scripts/              桌面端构建、引擎资产拉取校验（prepare-desktop-engines.mjs）与更新清单生成脚本
```

## 使用原生 Rapfi

在 Windows x64 上点击标题栏的引擎名称，选择 **Rapfi**。支持 AVX2 的电脑会显示 **Rapfi AVX2**，直接使用随包的 mix9svq 权重。分析面板的「底层参数调优」可以调整线程数和内存。实时识盘也可在「引擎与算力」中选择 Rapfi。

首次启动仍选用 KataGo。CPU 不支持 AVX2、原生文件缺失或进程启动失败时，Rapfi 使用 WebAssembly 兼容路径。已下载的 WebAssembly 权重会保留。

## 本地开发与构建

前置环境：Node.js 22+、Rust toolchain (`rustc` / `cargo`)、Windows WebView2 运行时、7-Zip（提取上游引擎包）。

```powershell
# 1. 安装前端依赖
npm install

# 2. 下载并校验 KataGo（OpenCL / CPU）、Rapfi AVX2 和随包权重
npm run prepare:desktop

# 3. 启动桌面端开发调试
npm run tauri dev

# 4. 运行前后端测试
npx tsc -b
npm test
# Windows x64 AVX2 实机测试，覆盖连珠、自由、标准、搜索中止和进程复用
cargo test --manifest-path src-tauri/Cargo.toml --lib engine::rapfi -- --include-ignored
cargo test --manifest-path src-tauri/Cargo.toml

# 5. 构建 NSIS 安装包和自动更新签名
npm run tauri -- build --bundles nsis

# 6. 发布时生成更新清单和校验文件
node scripts/generate-updater-manifest.mjs
```

构建时优先使用 `TAURI_SIGNING_PRIVATE_KEY`。未设置时，脚本会检查 `~/.tauri/banbu-gomoku-desktop.key` 和同目录下的 `banbu-gomoku-desktop.key.pub`，公钥与项目配置一致才使用这把密钥。加密密钥的密码通过 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` 提供。

## 致谢与开源许可

- 本项目 Fork 自 **[gugujiao953-ship-it/banbu-gomoku](https://github.com/gugujiao953-ship-it/banbu-gomoku)**，保留其全部核心功能与 MIT 协议原创代码。
- 桌面端内置旗舰引擎基于 **[hzyhhzy/KataGomo](https://github.com/hzyhhzy/KataGomo)**（上游 [lightvector/KataGo](https://github.com/lightvector/KataGo)，MIT License）。
- 内置/兼容引擎 **Rapfi**（[dhbloo/rapfi](https://github.com/dhbloo/rapfi)）遵循 **GPL-3.0**；详见 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md) 与 [LICENSE-SCOPE.md](./LICENSE-SCOPE.md)。
