#pragma once

#include "chronotape/strategy.hpp"
#include "chronotape/time_series.hpp"
#include "chronotape/types.hpp"

namespace chronotape {

/// Runs a deterministic long-only backtest with strict look-ahead bias prevention:
/// - Signals generated at bar `i` close execute at bar `i + 1` open.
/// - Intra-bar SL/TP conflict uses conservative fill priority (StopLoss triggers first).
/// - Any open position on the final bar closes at `close[N - 1]` (ExitReason::EndOfData).
/// - Computes full portfolio risk metrics (Net Return, Max Drawdown, Win Rate, Profit Factor,
///   annualized Sharpe Ratio) in a single O(N) pass.
/// Reuses `scratch` and `out` buffers to avoid allocations in repeated parameter sweeps.
/// Set `record_equity_curve = false` during Grid Search to skip populating `out.equity_curve`
/// while still computing identical PerformanceMetrics.
void runBacktest(const TimeSeries& series, const StrategyConfig& config, StrategyScratch& scratch,
                 BacktestResult& out, bool record_equity_curve = true);

/// Convenience overload returning a newly constructed BacktestResult.
[[nodiscard]] BacktestResult runBacktest(const TimeSeries& series, const StrategyConfig& config);

} // namespace chronotape
