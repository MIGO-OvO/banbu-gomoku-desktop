# Banbu Gomoku Desktop (半步五子棋桌面版)

[中文](./README.md) · **English**

![Banbu Gomoku Desktop](marketing/social-preview-1280x640.png)

A Windows desktop Go-Moku / Renju study, puzzle training, and full-strength AI battle workbench built on **Rust + TypeScript + Tauri v2 + React 19**, evolved from [gugujiao953-ship-it/banbu-gomoku](https://github.com/gugujiao953-ship-it/banbu-gomoku). Ships with **built-in KataGomo full-strength weights + OpenCL GPU & CPU Eigen backends** and **signed in-app auto-updates** via `tauri-plugin-updater`.

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Latest release](https://img.shields.io/github/v/release/MIGO-OvO/banbu-gomoku-desktop)](https://github.com/MIGO-OvO/banbu-gomoku-desktop/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64%20(Tauri%20v2)-0078d4.svg)](#downloads)

Current release: **v0.2.0** (2026-12-19) · See [Releases](https://github.com/MIGO-OvO/banbu-gomoku-desktop/releases/latest) for the NSIS installer, `.sha256`, and `latest.json`.

## Desktop Highlights

- **Rust + Tauri v2 Native Host**: Manages the KataGo child process asynchronously over `tokio` pipes guarded by a Windows Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) so no orphaned engine processes remain on exit or crash.
- **Built-in Full-Strength KataGo (`KataGomo`)**:
  - Bundles the full-strength Renju network **`b28c512` (`zhizi_renju28b_s1600.bin.gz`)** alongside fast `b10c128` nets for Renju, Freestyle, and Standard rules.
  - **Auto GPU (OpenCL) & CPU (AVX2/Eigen) Dual Backends**: Runs OpenCL acceleration out of the box on AMD, NVIDIA, and Intel GPUs with automatic CPU fallback.
  - **Desktop Performance Unlocked**: Configurable threads (up to 64), NN cache (up to 3.2 GB), batch size, background pondering, per-move visit caps (`maxVisits`), and drag-and-drop custom `.bin.gz` weight import.
- **In-App Check & Signed Hot Updates**: Uses `tauri-plugin-updater` with Minisign signature verification to download, verify, install, and relaunch seamlessly.
- **Desktop Workbench Shell**: A left sidebar connects study, puzzles, duel, library and settings; a `Ctrl+K` command palette searches actions by group; the title-bar engine chip opens a control popover for engine, model and backend switching; a live win-rate bar sits above the board.
- **Multi-Window Capture to Puzzle**: Enumerate desktop windows or capture the full screen, marquee-select the board region, correct stones (add black/white, erase, shift the whole board), then save to a puzzle collection or open directly on the study board. Supports `Ctrl+V` screenshot paste and dropping local images into the window.
- **AI Candidate Quality Tiers & Hover Preview**: Candidates are color-coded from best to blunder with visit-share bars and win-rate loss, and hovering previews the variation on the board while clicking pins it.
- **Desktop Ergonomics**: `A` toggles analysis, `Ctrl+K` opens the command palette, `Ctrl+Shift+C` opens capture, `Ctrl+Z` steps back, `F11` toggles fullscreen, arrow keys navigate moves, and `.sgf` / `.lib` / `.renju` / `.pos` records or images can be dropped directly into the window.

## Downloads

- **Windows x64 Installer (NSIS)**: Download `Banbu-Gomoku-Desktop_0.2.0_x64-setup.exe` from [Latest Release](https://github.com/MIGO-OvO/banbu-gomoku-desktop/releases/latest).

## Local Build

```powershell
npm install
npm run prepare:desktop   # download and verify KataGomo OpenCL/CPU, Rapfi AVX2 and weights
npm run tauri dev         # desktop dev mode
npx tsc -b; npm test      # frontend typecheck & unit tests
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri -- build --bundles nsis
```

The build uses `TAURI_SIGNING_PRIVATE_KEY` for updater signatures. If unset, it uses `~/.tauri/banbu-gomoku-desktop.key` when the accompanying `.key.pub` matches the configured updater public key. For encrypted keys, set `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

## Credits & Licenses

- Forked from [gugujiao953-ship-it/banbu-gomoku](https://github.com/gugujiao953-ship-it/banbu-gomoku) (MIT License).
- Bundled KataGo / KataGomo engine by [hzyhhzy/KataGomo](https://github.com/hzyhhzy/KataGomo) and [lightvector/KataGo](https://github.com/lightvector/KataGo) (MIT License).
- Rapfi engine ([dhbloo/rapfi](https://github.com/dhbloo/rapfi)) under GPL-3.0. See [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
