# ChronoTape Engine Benchmarks (Before vs After Optimization)

All native measurements were recorded locally with `chronotape_bench` (`GCC 16.2.0`, `-O3`, single-threaded, volatile sink enabled, 5 warmup runs / 50 measured runs for indicators & single backtests, 2 warmup / 10 measured runs for 20×20 Grid Search).

## Summary: Before vs After Hot-Loop Pass

| Workload | Before (Median) | After (Median) | After (p95 / p99) | Throughput | Speedup |
| :--- | ---: | ---: | ---: | ---: | ---: |
| CSV Parse (`100k` bars) | `16.03 ms` | `14.64 ms` | `20.46 / 20.49 ms` | `6.83 M bars/s` | `1.09×` |
| Indicator: `SMA(50)` (`500k` bars) | `0.42 ms` | `0.42 ms` | `0.62 / 0.89 ms` | `1,195.60 M bars/s` | `1.00×` |
| Indicator: `RSI(14)` (`500k` bars) | `1.45 ms` | `1.42 ms` | `2.21 / 2.44 ms` | `353.23 M bars/s` | `1.02×` |
| Indicator: `Bollinger(20)` (`500k` bars) | `1.22 ms` | `1.20 ms` | `1.63 / 1.76 ms` | `416.53 M bars/s` | `1.02×` |
| Backtest: `MA Crossover` (`500k` bars) | `4.99 ms` | `4.76 ms` | `5.72 / 5.92 ms` | `105.05 M bars/s` | `1.05×` |
| Backtest: `RSI Reversion` (`500k` bars) | `5.33 ms` | `5.12 ms` | `6.36 / 7.15 ms` | `97.61 M bars/s` | `1.04×` |
| Backtest: `Bollinger Breakout` (`500k`) | `5.38 ms` | `5.07 ms` | `6.59 / 7.08 ms` | `98.71 M bars/s` | `1.06×` |
| **2D Grid Search `20×20` (`100k` bars)** | **`335.56 ms`** | **`38.68 ms`** | **`52.69 / 52.69 ms`** | **`868.68 M bars/s`** | **`8.68×`** |

## Key Engineering Optimizations Applied

1. **Compile-Time Backtest Loop Specialization (`engine/src/backtester.cpp`):**
   - Template-specialized the core bar loop on `<RecordEquity, RecordTrades, ComputeRiskStats, HasSlTp>` (`executeBacktestLoop`), hoisting bar `0` out of the loop and eliminating `high`/`low` memory loads and SL/TP branches when risk stops are disabled.
   - Added a **flat-bar fast path** (`!in_position && !closed_this_bar`) that skips redundant return and peak-drawdown floating-point divisions while preserving bit-identical Welford Sharpe accumulation.
   - Replaced per-bar drawdown division `(peak - equity) / peak` with reciprocal multiplication `(peak - equity) * inv_peak` updated only on new equity highs.
   - Added `BacktestDetail::FastReturn` / `BacktestDetail::MetricsOnly` so 2D Grid Search skips unused equity-curve writes, trade-vector allocations, and Welford passes when optimizing `NetReturnPct` or `ProfitFactor`.

2. **IEEE-754 Branch-Lean Signal Generation (`engine/src/strategy.cpp`):**
   - Started signal loops directly past known indicator warm-up indices and leveraged IEEE-754 `NaN` comparison semantics (`NaN <= x` and `NaN > x` both evaluate `false`) to remove 2–4 `std::isnan` branches per bar.

3. **2D Grid Search Indicator Caching & Single-Pass Fusion (`engine/src/optimizer.cpp`):**
   - **MA Crossover (`Fast × Slow`):** Cached column SMAs (`<= 32 MB` bounded) and computed row SMA once per outer row (`~40` SMAs instead of `~670`), plus fused single-pass crossover + `FastReturn` evaluation with zero intermediate `signals` buffer traffic.
   - **RSI Reversion (`Low × High`):** Computed Wilder `RSI` once across the entire grid instead of `rows × cols` times.
   - **Bollinger Breakout (`Period × StdDev`):** Computed rolling `middle` and `stddev` once per unique period instead of per cell.
   - **SL × TP Risk Sweep:** Generated strategy signals once and reused them across all `rows × cols` cells.

## Correctness Verification

- **Native GoogleTest:** `46 / 46` tests passing (`debug`, `release`, `asan`).
- **WebAssembly Parity (`<= 1e-6`):** `node engine/wasm/smoke_test.mjs` and Vitest `web/src/tests/parity.test.ts` (`3 / 3` suites across `golden_fixture.csv` and `btc_usdt_1h.csv`, including 2D Grid Search across all 3 metrics) verified against the Pure JS reference engine.
