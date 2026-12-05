# ChronoTape

[![CI](https://github.com/UtkuCal/ChronoTape/actions/workflows/ci.yml/badge.svg)](https://github.com/UtkuCal/ChronoTape/actions/workflows/ci.yml)

A high-performance financial strategy backtesting, parameter optimization, and market replay studio powered by a **C++20 / WebAssembly** compute core and a **TypeScript / React** interactive frontend.

> **Status:** Active development — Phase 2 (Backtest engine, optimizer & CLI)

## Why ChronoTape?

Testing trading strategies across hundreds of thousands of historical price bars typically forces a trade-off:
* **Server-side platforms** introduce network latency, usage limits, and hosting overhead.
* **Pure JavaScript browser tools** struggle with large OHLCV datasets, freezing the UI during interactive parameter sweeps.

**ChronoTape** compiles a platform-independent **C++20** engine to **WebAssembly** and runs it inside a browser Web Worker. Historical market data is loaded into WASM memory once; dragging strategy sliders or sweeping hundreds of parameter combinations executes in milliseconds without blocking the 60 FPS chart UI.

To make the performance impact verifiable, ChronoTape includes a live **`C++ (WASM)` vs `Pure JS`** toggle running the exact same algorithm with deterministic result parity (`1e-6` tolerance).

## Core Features

* **Instant Parameter Backtesting:** Adjust strategy parameters (MA Crossover, RSI Reversion, Bollinger Breakout) and risk controls (commission, slippage, stop-loss, take-profit) with immediate chart and metric updates.
* **2D Grid Search Heatmap:** Sweep hundreds of parameter combinations (`20x20+`) and inspect profitability/Sharpe landscapes on an interactive HTML5 Canvas heatmap.
* **Market Replay:** Step through historical markets at variable playback speeds (`1x–100x`) to observe strategy execution bar by bar.
* **Live Engine Benchmark (`WASM` vs `JS`):** Switch compute engines on the fly to compare execution latency side by side on identical data.
* **Dual-Target C++20 Core:** The same engine compiles cleanly as a native CLI + GoogleTest/Google Benchmark target and as a browser WebAssembly module.

## Architecture

```text
+-------------------------------------------------------------------+
|                   TypeScript + React (Web UI)                     |
|   Candlestick & Equity Charts  |  Sliders  |  Heatmap  |  Replay  |
+-------------------------------^-----------------------------------+
                                |  Web Worker (non-blocking)
+-------------------------------v-----------------------------------+
|                C++20 Compute Core (libchronotape)                 |
|  Zero-Copy CSV Parser -> SoA TimeSeries -> O(N) Indicators ->     |
|  Deterministic Backtester (Look-Ahead Safe) -> 2D Grid Optimizer  |
+------------------+------------------------------------------------+
                   |
        +----------+----------+
        |                     |
        v                     v
 Native CLI / Tests    Emscripten (.wasm)
 (GoogleTest + ASan)   (Browser Runtime)
```

### Engineering Highlights
* **Struct of Arrays (SoA) Memory Layout:** Price columns (`open`, `high`, `low`, `close`, `volume`) are stored contiguously for CPU cache locality and auto-vectorization.
* **Zero-Copy CSV Parsing:** Built on `std::string_view` and `std::from_chars` to avoid per-cell heap allocations.
* **Look-Ahead Bias Prevention:** Signals generated on bar `i` close execute strictly on bar `i + 1` open, with conservative intra-bar stop-loss priority.

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Compute Engine** | C++20, CMake (Presets), Ninja, Emscripten (`embind`) |
| **Testing & Quality** | GoogleTest, Google Benchmark, ASan/UBSan, `clang-format`, `clang-tidy` |
| **Frontend** | TypeScript, React, Vite, Tailwind CSS, TradingView `lightweight-charts`, HTML5 Canvas |
| **Automation** | GitHub Actions (Native CI, WASM Build, Vitest Parity Tests, GitHub Pages) |

## Repository Layout

```text
ChronoTape/
├── .github/workflows/   # CI (native + WASM + web) and GitHub Pages deploy
├── data/samples/        # Sample OHLCV datasets and cross-engine test fixtures
├── engine/              # Platform-independent C++20 core, CLI, WASM bindings, tests & benchmarks
└── web/                 # TypeScript + React frontend, Web Worker & JS reference engine
```

## Roadmap

- [x] **Phase 0:** Repository setup, C++20 CMake presets, GoogleTest & GitHub Actions CI
- [x] **Phase 1:** SoA `TimeSeries`, zero-copy CSV parser & `O(N)` indicators (`SMA`, `EMA`, `RSI`, `Bollinger`)
- [ ] **Phase 2:** Deterministic backtest engine, risk metrics, 2D Grid Search optimizer, CLI & benchmarks
- [ ] **Phase 3:** Emscripten WebAssembly bindings, Vite/React app & Web Worker integration
- [ ] **Phase 4:** Interactive candlestick/equity charts, live parameter sliders & drag-and-drop CSV loader
- [ ] **Phase 5:** Interactive 2D heatmap, pure JS reference engine, parity tests & live speed toggle
- [ ] **Phase 6:** Market Replay (`1x–100x`), C++ performance profiling pass & GitHub Pages launch
