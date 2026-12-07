# ChronoTape

[![CI](https://github.com/UtkuCal/ChronoTape/actions/workflows/ci.yml/badge.svg)](https://github.com/UtkuCal/ChronoTape/actions/workflows/ci.yml)
[![Deploy GitHub Pages](https://github.com/UtkuCal/ChronoTape/actions/workflows/deploy.yml/badge.svg)](https://github.com/UtkuCal/ChronoTape/actions/workflows/deploy.yml)

**A browser-native financial strategy backtesting, 2D parameter optimization, and market replay studio powered by a dual-target C++20 / WebAssembly compute core and a TypeScript / React terminal UI.**

> **[Launch Live Studio (GitHub Pages) →](https://utkucal.github.io/ChronoTape/)** &nbsp;·&nbsp; Zero backend · Runs 100% locally in your browser via WebAssembly Web Worker

![ChronoTape Candlestick Terminal & Synced Equity/Drawdown](docs/media/terminal-chart.png)

---

## Why ChronoTape?

Testing trading rules across hundreds of thousands of historical OHLCV bars usually forces a trade-off:
- **Server-side backtesters** add network latency, usage quotas, and hosting overhead.
- **Pure JavaScript browser tools** stall on large datasets, freezing the UI during live parameter sweeps.

**ChronoTape** compiles a platform-independent **C++20** engine to **WebAssembly** and runs it inside an ES Module Web Worker. Historical OHLCV columns are loaded into WASM linear memory once; dragging strategy sliders, sweeping `20×20` (400) parameter grids, or stepping through Market Replay executes in milliseconds without blocking the 60 FPS TradingView charts.

To make the performance impact verifiable rather than anecdotal, ChronoTape includes a **live `C++ (WASM)` ↔ `Pure JS` engine toggle** executing the exact same algorithm, enforced to **`≤ 1e-6` numerical parity** in CI via Vitest.

![ChronoTape 2D Grid Search Heatmap & Live WASM vs Pure JS Benchmark](docs/media/heatmap-benchmark.png)

---

## Core Features

- **Instant Backtesting & Risk Controls:** Tune `MA Crossover`, `RSI Reversion`, and `Bollinger Breakout` parameters alongside `Initial Capital`, `Commission`, `Slippage`, `Stop-Loss`, and `Take-Profit` with latest-wins request coalescing.
- **Interactive 2D Grid Search Heatmap:** Sweep up to `20×20` (`400`) parameter combinations across `Net Return %`, `Sharpe Ratio`, or `Profit Factor` (both strategy axes and `SL × TP` risk axes) on a HiDPI HTML5 Canvas 2D matrix; click any cell or `APPLY BEST` to update live charts immediately.
- **Live `C++ WASM` vs `Pure JS` Benchmark:** Switch compute backends on the fly—including a one-click **`100K BENCH`** (`100,000`-bar) stress dataset—and inspect the live SVG latency sparkline and speedup multiplier (`9.6×–17.3×`).
- **Market Replay (`1x–100x`):** Play, pause, scrub, and single-step through historical markets using `O(1)` incremental chart updates while watching signals, equity curve, and trade ledger unfold bar by bar.
- **Drag-and-Drop OHLCV CSV Loader:** Drop any `timestamp,open,high,low,close,volume` CSV onto the window for zero-copy C++20 parsing with line-numbered validation diagnostics.
- **Dual-Target C++20 Core:** The exact same library (`chronotape::core`) compiles as a native CLI (`chronotape_cli`), GoogleTest suite (`46` tests, ASan/UBSan clean), native benchmark runner (`chronotape_bench`), and Emscripten `.wasm` module.

### Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause Market Replay (auto-starts from beginning at full view) |
| `←` / `→` | Step 1 bar backward / forward while Replay is paused |
| `1` / `2` / `3` | Switch strategy (`MA Crossover` / `RSI Reversion` / `Bollinger Breakout`) |
| `H` | Toggle Candlestick Chart ↔ 2D Optimization Heatmap |
| `E` | Toggle compute engine (`C++20 WASM` ↔ `Pure JS`) |
| `?` | Open / close Quick Guide & Shortcuts modal |
| `Esc` | Close modal or exit Replay back to full dataset |

---

## Architecture

```text
+-------------------------------------------------------------------+
|                   TypeScript + React (Web UI)                     |
|  Candlestick & Equity Charts | Sliders | 2D Heatmap | Replay 100x |
+-------------------------------^-----------------------------------+
                                |  ES Module Web Worker (non-blocking)
+-------------------------------v-----------------------------------+
|               Dual Compute Core (WASM <-> Pure JS)                |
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
- **Struct of Arrays (SoA) Layout:** Six OHLCV columns (`timestamps`, `open`, `high`, `low`, `close`, `volume`) are stored contiguously for cache locality and auto-vectorization, exposed via zero-copy `std::span<const T>`.
- **Zero-Copy CSV Parser:** Built on `std::string_view` and `std::from_chars` (with a 64-byte stack-buffer `std::strtod` fallback for Emscripten/libc++), UTF-8 BOM handling, OHLC invariant checks, monotonic timestamp validation, and a `2,000,000`-row memory guard.
- **Strict Look-Ahead Protection:** Signals generated at bar `i` close execute strictly on bar `i + 1` open; intra-bar SL/TP collisions apply conservative Stop-Loss priority (`min(open, sl_price)`).
- **Compile-Time Loop Specialization & Indicator Caching:** Template-specialized backtest hot loops (`<RecordEquity, RecordTrades, ComputeRiskStats, HasSlTp>`), reciprocal drawdown multiplication, IEEE-754 branch-lean signal generation, and 2D Grid Search indicator caching with single-pass MA crossover fusion.
- **Deterministic Cross-Engine Parity:** Vitest runs both the compiled C++20 `.wasm` artifact and the Pure JS reference engine side by side on `golden_fixture.csv` and `btc_usdt_1h.csv`, asserting identical trade counts/indices/exit reasons and `<= 1e-6` precision across all metrics, equity points, and 2D grid scores.

---

## Benchmarks

### 1. Native C++20 (Release `-O3`, Before vs After Hot-Loop Pass)

Measured locally with `chronotape_bench` (`GCC 16.2.0`, single-threaded, 5 warmup / 50 measured runs — see [docs/benchmarks.md](docs/benchmarks.md) for profiling details):

| Workload | Before | After (Median) | p95 | p99 | Throughput |
| :--- | ---: | ---: | ---: | ---: | ---: |
| CSV Parse (`100k` bars) | `16.03 ms` | `14.64 ms` | `20.46 ms` | `20.49 ms` | `6.83 M bars/s` |
| Indicator: `SMA(50)` (`500k` bars) | `0.42 ms` | `0.42 ms` | `0.62 ms` | `0.89 ms` | `1,195.6 M bars/s` |
| Indicator: `RSI(14)` (`500k` bars) | `1.45 ms` | `1.42 ms` | `2.21 ms` | `2.44 ms` | `353.2 M bars/s` |
| Indicator: `Bollinger(20)` (`500k` bars) | `1.22 ms` | `1.20 ms` | `1.63 ms` | `1.76 ms` | `416.5 M bars/s` |
| Backtest: `MA Crossover` (`500k` bars) | `4.99 ms` | `4.76 ms` | `5.72 ms` | `5.92 ms` | `105.1 M bars/s` |
| Backtest: `RSI Reversion` (`500k` bars) | `5.33 ms` | `5.12 ms` | `6.36 ms` | `7.15 ms` | `97.6 M bars/s` |
| Backtest: `Bollinger Breakout` (`500k`) | `5.38 ms` | `5.07 ms` | `6.59 ms` | `7.08 ms` | `98.7 M bars/s` |
| **2D Grid Search `20×20` (`100k` bars)** | **`335.56 ms`** | **`38.68 ms`** | **`52.69 ms`** | **`52.69 ms`** | **`868.7 M bars/s` (`8.68×`)** |

### 2. Browser Live Comparison (`C++20 WASM` vs `Pure JS`, Same Web Worker)

Measured directly inside the ChronoTape web studio (`1440×900`, identical results `≤ 1e-6`):

| Browser Workload | `C++20 (WASM)` | `Pure JS` | Speedup |
| :--- | ---: | ---: | ---: |
| Backtest: `100K BENCH` (`100,000` bars) | `1.10 ms` | `11.20 ms` | **`10.2×`** |
| 2D Grid Search `20×20` (`100,000` bars, `343` valid evals) | `70.2 ms` (`4,886 runs/s`) | `673.6 ms` (`509 runs/s`) | **`9.6×`** |
| 2D Grid Search `20×20` (`2,000` bars, `343` valid evals) | `2.40 ms` (`142,917 runs/s`) | `41.40 ms` | **`17.3×`** |

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Compute Engine** | C++20, CMake 3.24+ (Presets), Ninja, Emscripten (`embind`) |
| **Testing & Quality** | GoogleTest (`46` unit tests), custom native `chronotape_bench`, ASan/UBSan, Vitest (`1e-6` parity), `clang-format`, `clang-tidy` |
| **Frontend** | React 19, TypeScript 5.7 (strict), Vite 6, Tailwind CSS v4, TradingView `lightweight-charts` v5, HTML5 Canvas 2D |
| **CI / CD** | GitHub Actions (`debug`, `release`, `asan`, `wasm-and-web` + automated GitHub Pages deployment) |

---

## Repository Layout

```text
ChronoTape/
├── .github/workflows/   # ci.yml (native + WASM + parity + web) & deploy.yml (GitHub Pages)
├── data/samples/        # Bundled OHLCV datasets (btc_usdt_1h.csv & golden_fixture.csv)
├── docs/                # Benchmark report (benchmarks.md) & README showcase screenshots
├── engine/              # Platform-independent C++20 core, CLI, WASM bindings, tests & benchmarks
└── web/                 # React + TS terminal UI, Web Worker, Pure JS reference engine & parity tests
```

---

## Build & Run

### Native C++20 (CLI, Unit Tests & Benchmarks)

```bash
cd engine
cmake --preset release
cmake --build --preset release
ctest --preset release --output-on-failure

# Run a backtest + 2D grid search on the bundled sample dataset
./build/release/chronotape_cli --csv ../data/samples/btc_usdt_1h.csv --strategy ma --fast 14 --slow 50 --grid

# Run the native benchmark suite
./build/release/chronotape_bench
```

### WebAssembly + Web Studio

Requires [Emscripten (`emsdk`)](https://emscripten.org/) with `EMSDK` configured and Node.js 20+:

```bash
# 1. Compile the C++20 core to WebAssembly and run the Node smoke test
cd engine
cmake --preset wasm
cmake --build --preset wasm
node wasm/smoke_test.mjs

# 2. Install dependencies, run C++ vs JS parity tests, and start Vite dev server
cd ../web
npm install
npm test
npm run dev
```

---

## Roadmap

- [x] **Phase 0:** Repository setup, C++20 CMake presets, GoogleTest & GitHub Actions CI
- [x] **Phase 1:** SoA `TimeSeries`, zero-copy CSV parser & `O(N)` indicators (`SMA`, `EMA`, `RSI`, `Bollinger`)
- [x] **Phase 2:** Deterministic backtest engine, risk metrics, 2D Grid Search optimizer, CLI & benchmarks
- [x] **Phase 3:** Emscripten WebAssembly bindings, Vite/React app & Web Worker integration
- [x] **Phase 4:** Interactive candlestick/equity charts, live parameter sliders & drag-and-drop CSV loader
- [x] **Phase 5:** Interactive 2D heatmap, pure JS reference engine, `1e-6` parity tests & live speed toggle
- [x] **Phase 6:** Market Replay (`1x–100x`), C++ hot-loop optimization (`8.68×` GridSearch) & GitHub Pages deploy
