# ChronoTape

[![CI](https://github.com/UtkuCal/ChronoTape/actions/workflows/ci.yml/badge.svg)](https://github.com/UtkuCal/ChronoTape/actions/workflows/ci.yml)

A high-performance financial strategy backtesting, parameter optimization, and market replay studio powered by a **C++20 / WebAssembly** compute core and a **TypeScript / React** interactive frontend.

> **Status:** Active development — Phase 6 (Market Replay, C++ profiling & GitHub Pages launch)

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

## Native Benchmarks (C++20, Release `-O3`)

Measured locally with `chronotape_bench` (`GCC 16.2.0`, 5 warmup / 50 measured runs, single-threaded — see [docs/benchmarks.md](docs/benchmarks.md) for full before/after profiling details):

| Workload | Before | After (Median) | p95 | p99 | Throughput |
| :--- | ---: | ---: | ---: | ---: | ---: |
| CSV Parse (`100k` bars) | `16.03 ms` | `14.64 ms` | `20.46 ms` | `20.49 ms` | `6.83 M bars/s` |
| Indicator: `SMA(50)` (`500k` bars) | `0.42 ms` | `0.42 ms` | `0.62 ms` | `0.89 ms` | `1,195.6 M bars/s` |
| Indicator: `RSI(14)` (`500k` bars) | `1.45 ms` | `1.42 ms` | `2.21 ms` | `2.44 ms` | `353.2 M bars/s` |
| Indicator: `Bollinger(20)` (`500k` bars) | `1.22 ms` | `1.20 ms` | `1.63 ms` | `1.76 ms` | `416.5 M bars/s` |
| Backtest: `MA Crossover` (`500k` bars) | `4.99 ms` | `4.76 ms` | `5.72 ms` | `5.92 ms` | `105.1 M bars/s` |
| Backtest: `RSI Reversion` (`500k` bars) | `5.33 ms` | `5.12 ms` | `6.36 ms` | `7.15 ms` | `97.6 M bars/s` |
| Backtest: `Bollinger Breakout` (`500k` bars) | `5.38 ms` | `5.07 ms` | `6.59 ms` | `7.08 ms` | `98.7 M bars/s` |
| **2D Grid Search `20×20` (`100k` bars)** | **`335.56 ms`** | **`38.68 ms`** | **`52.69 ms`** | **`52.69 ms`** | **`868.7 M bars/s` (`8.68×`)** |

## Build & Run (Native C++20)

```bash
cd engine
cmake --preset release
cmake --build --preset release
ctest --preset release

# Run a backtest + 2D grid search on the bundled sample dataset
./build/release/chronotape_cli --csv ../data/samples/btc_usdt_1h.csv --strategy ma --fast 14 --slow 50 --grid

# Run the native benchmark suite
./build/release/chronotape_bench
```

## Build & Run (WebAssembly + Web UI)

Requires [Emscripten (`emsdk`)](https://emscripten.org/) with `EMSDK` set and Node.js 20+:

```bash
# 1. Compile the C++20 core to WebAssembly
cd engine
cmake --preset wasm
cmake --build --preset wasm
node wasm/smoke_test.mjs

# 2. Sync WASM artifacts and start the Vite dev server
cd ../web
npm install
npm run dev
```

## Roadmap

- [x] **Phase 0:** Repository setup, C++20 CMake presets, GoogleTest & GitHub Actions CI
- [x] **Phase 1:** SoA `TimeSeries`, zero-copy CSV parser & `O(N)` indicators (`SMA`, `EMA`, `RSI`, `Bollinger`)
- [x] **Phase 2:** Deterministic backtest engine, risk metrics, 2D Grid Search optimizer, CLI & benchmarks
- [x] **Phase 3:** Emscripten WebAssembly bindings, Vite/React app & Web Worker integration
- [x] **Phase 4:** Interactive candlestick/equity charts, live parameter sliders & drag-and-drop CSV loader
- [x] **Phase 5:** Interactive 2D heatmap, pure JS reference engine, parity tests & live speed toggle
- [ ] **Phase 6:** Market Replay (`1x–100x`), C++ performance profiling pass & GitHub Pages launch
