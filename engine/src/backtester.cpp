#include "chronotape/backtester.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>

namespace chronotape {
namespace {

constexpr double kSecondsPerYear = 365.25 * 24.0 * 3600.0;
constexpr double kProfitFactorCap = 999.99;

[[nodiscard]] double estimatePeriodsPerYear(std::span<const int64_t> timestamps) noexcept {
    if (timestamps.size() < 2) {
        return 252.0;
    }
    const double total_span = static_cast<double>(timestamps.back() - timestamps.front());
    const double avg_dt = total_span / static_cast<double>(timestamps.size() - 1);
    if (avg_dt <= 0.0) {
        return 252.0;
    }
    return kSecondsPerYear / avg_dt;
}

template <bool RecordEquity, bool RecordTrades, bool ComputeRiskStats, bool HasSlTp>
void executeBacktestLoop(const TimeSeries& series, const StrategyConfig& config,
                         std::span<const Signal> signals, BacktestResult& out) {
    const std::size_t n = series.size();
    if constexpr (RecordEquity) {
        out.equity_curve.resize(n);
    }

    const double* opens = series.open().data();
    const double* highs = series.high().data();
    const double* lows = series.low().data();
    const double* closes = series.close().data();
    const Signal* sigs = signals.data();
    double* equity_out = RecordEquity ? out.equity_curve.data() : nullptr;

    const double buy_slip = 1.0 + config.slippage_rate;
    const double sell_slip = 1.0 - config.slippage_rate;
    const double fee_rate = config.commission_rate;
    const double inv_buy_fee = 1.0 / (1.0 + fee_rate);
    const double net_sell_mult = sell_slip * (1.0 - fee_rate);
    const bool has_sl = HasSlTp && (config.stop_loss_pct > 0.0);
    const bool has_tp = HasSlTp && (config.take_profit_pct > 0.0);
    const double sl_mult = 1.0 - config.stop_loss_pct;
    const double tp_mult = 1.0 + config.take_profit_pct;

    double cash = config.initial_capital;
    bool in_position = false;
    double quantity = 0.0;
    double entry_price = 0.0;
    double entry_cost = 0.0;
    uint32_t entry_index = 0;
    double sl_price = 0.0;
    double tp_price = 0.0;

    // Online portfolio metric accumulators (single O(N) pass, zero extra allocations).
    double peak_equity = config.initial_capital;
    double inv_peak_equity = (peak_equity > 0.0) ? (1.0 / peak_equity) : 0.0;
    double max_drawdown = 0.0;
    double prev_equity = config.initial_capital;
    std::size_t return_count = 0;
    double return_mean = 0.0;
    double return_m2 = 0.0;

    uint32_t total_trades = 0;
    uint32_t winning_trades = 0;
    double gross_profit = 0.0;
    double gross_loss = 0.0;

    auto closePosition = [&](uint32_t exit_idx, double raw_exit_price, ExitReason reason) {
        const double exec_exit = raw_exit_price * sell_slip;
        const double net_proceeds = quantity * raw_exit_price * net_sell_mult;
        const double pnl = net_proceeds - entry_cost;

        ++total_trades;
        if (pnl > 0.0) {
            ++winning_trades;
            gross_profit += pnl;
        } else if (pnl < 0.0) {
            gross_loss += -pnl;
        }

        if constexpr (RecordTrades) {
            const double ret_pct = (entry_cost > 0.0) ? (pnl / entry_cost) * 100.0 : 0.0;
            out.trades.push_back(Trade{
                .entry_index = entry_index,
                .exit_index = exit_idx,
                .entry_price = entry_price,
                .exit_price = exec_exit,
                .quantity = quantity,
                .pnl = pnl,
                .return_pct = ret_pct,
                .exit_reason = reason,
            });
        }

        cash = net_proceeds;
        quantity = 0.0;
        entry_price = 0.0;
        entry_cost = 0.0;
        in_position = false;
    };

    // Bar 0: no prior signal can execute (strict look-ahead protection).
    if constexpr (RecordEquity) {
        equity_out[0] = cash;
    }

    // Fast path for bars 1 .. n - 1 when neither equity curve, risk stats, nor SL/TP are active:
    // scans only 1-byte `sigs[i - 1]` and touches price columns exclusively on Buy/Sell signals.
    if constexpr (!RecordEquity && !ComputeRiskStats && !HasSlTp) {
        for (std::size_t i = 1; i < n; ++i) {
            const Signal prev_signal = sigs[i - 1];
            if (prev_signal == Signal::Hold) {
                continue;
            }
            if (!in_position && prev_signal == Signal::Buy && cash > 0.0) {
                const double exec_entry = opens[i] * buy_slip;
                if (exec_entry > 0.0) {
                    quantity = (cash / exec_entry) * inv_buy_fee;
                    entry_price = exec_entry;
                    entry_cost = cash;
                    entry_index = static_cast<uint32_t>(i);
                    cash = 0.0;
                    in_position = true;
                }
            } else if (in_position && prev_signal == Signal::Sell) {
                closePosition(static_cast<uint32_t>(i), opens[i], ExitReason::Signal);
            }
        }
        if (in_position) {
            closePosition(static_cast<uint32_t>(n - 1), closes[n - 1], ExitReason::EndOfData);
        }
    } else {
        const std::size_t last_idx = n - 1;
        for (std::size_t i = 1; i < n; ++i) {
            bool closed_this_bar = false;

            // 1. Execute signal generated at bar (i - 1) close on bar i open (no look-ahead bias).
            const Signal prev_signal = sigs[i - 1];
            if (prev_signal != Signal::Hold) {
                if (!in_position && prev_signal == Signal::Buy && cash > 0.0) {
                    const double exec_entry = opens[i] * buy_slip;
                    if (exec_entry > 0.0) {
                        quantity = (cash / exec_entry) * inv_buy_fee;
                        entry_price = exec_entry;
                        entry_cost = cash;
                        entry_index = static_cast<uint32_t>(i);
                        cash = 0.0;
                        in_position = true;
                        if constexpr (HasSlTp) {
                            sl_price = has_sl ? entry_price * sl_mult : 0.0;
                            tp_price = has_tp ? entry_price * tp_mult : 0.0;
                        }
                    }
                } else if (in_position && prev_signal == Signal::Sell) {
                    closePosition(static_cast<uint32_t>(i), opens[i], ExitReason::Signal);
                    closed_this_bar = true;
                }
            }

            // 2. Intra-bar Stop-Loss / Take-Profit check (conservative priority: Stop-Loss first).
            if constexpr (HasSlTp) {
                if (in_position) {
                    const bool hit_sl = has_sl && lows[i] <= sl_price;
                    const bool hit_tp = has_tp && highs[i] >= tp_price;

                    if (hit_sl) {
                        const double fill_raw = std::min(opens[i], sl_price);
                        closePosition(static_cast<uint32_t>(i), fill_raw, ExitReason::StopLoss);
                        closed_this_bar = true;
                    } else if (hit_tp) {
                        const double fill_raw = std::max(opens[i], tp_price);
                        closePosition(static_cast<uint32_t>(i), fill_raw, ExitReason::TakeProfit);
                        closed_this_bar = true;
                    }
                }
            }

            // 3. Force-close any open position on the final bar close.
            if (i == last_idx && in_position) {
                closePosition(static_cast<uint32_t>(i), closes[i], ExitReason::EndOfData);
                closed_this_bar = true;
            }

            // 4. Mark-to-market equity, drawdown, and Welford online return stats.
            if constexpr (RecordEquity || ComputeRiskStats) {
                if (!in_position && !closed_this_bar) {
                    // Flat bar fast path: equity == prev_equity, bar_ret == 0.0 (avoids 2 FP divisions).
                    if constexpr (RecordEquity) {
                        equity_out[i] = cash;
                    }
                    if constexpr (ComputeRiskStats) {
                        if (prev_equity > 0.0) {
                            ++return_count;
                            const double delta = -return_mean;
                            return_mean += delta / static_cast<double>(return_count);
                            return_m2 += delta * (-return_mean);
                        }
                    }
                    continue;
                }

                const double equity = in_position ? (cash + quantity * closes[i]) : cash;
                if constexpr (RecordEquity) {
                    equity_out[i] = equity;
                }

                if constexpr (ComputeRiskStats) {
                    if (equity > peak_equity) {
                        peak_equity = equity;
                        inv_peak_equity = 1.0 / peak_equity;
                    } else if (inv_peak_equity > 0.0) {
                        const double dd = (peak_equity - equity) * inv_peak_equity;
                        if (dd > max_drawdown) {
                            max_drawdown = dd;
                        }
                    }

                    if (prev_equity > 0.0) {
                        const double bar_ret = (equity - prev_equity) / prev_equity;
                        ++return_count;
                        const double delta = bar_ret - return_mean;
                        return_mean += delta / static_cast<double>(return_count);
                        return_m2 += delta * (bar_ret - return_mean);
                    }
                    prev_equity = equity;
                }
            }
        }
    }

    out.metrics.final_equity = cash;
    out.metrics.net_return_pct =
        ((cash - config.initial_capital) / config.initial_capital) * 100.0;
    out.metrics.max_drawdown_pct = max_drawdown * 100.0;
    out.metrics.total_trades = total_trades;

    if (total_trades > 0) {
        out.metrics.win_rate_pct =
            (static_cast<double>(winning_trades) / static_cast<double>(total_trades)) * 100.0;
        if (gross_loss > 0.0) {
            out.metrics.profit_factor = gross_profit / gross_loss;
        } else if (gross_profit > 0.0) {
            out.metrics.profit_factor = kProfitFactorCap;
        } else {
            out.metrics.profit_factor = 0.0;
        }
    }

    if constexpr (ComputeRiskStats) {
        if (return_count >= 2) {
            const double variance = return_m2 / static_cast<double>(return_count - 1);
            if (variance > 1e-24) {
                const double periods_per_year = estimatePeriodsPerYear(series.timestamps());
                out.metrics.sharpe_ratio =
                    (return_mean / std::sqrt(variance)) * std::sqrt(periods_per_year);
            }
        }
    }
}

template <bool RecordEquity, bool RecordTrades, bool ComputeRiskStats>
void dispatchSlTp(const TimeSeries& series, const StrategyConfig& config,
                  std::span<const Signal> signals, BacktestResult& out) {
    if (config.stop_loss_pct > 0.0 || config.take_profit_pct > 0.0) {
        executeBacktestLoop<RecordEquity, RecordTrades, ComputeRiskStats, true>(series, config,
                                                                                signals, out);
    } else {
        executeBacktestLoop<RecordEquity, RecordTrades, ComputeRiskStats, false>(series, config,
                                                                                 signals, out);
    }
}

} // namespace

void runBacktestFromSignals(const TimeSeries& series, const StrategyConfig& config,
                            std::span<const Signal> signals, BacktestResult& out,
                            bool record_equity_curve, BacktestDetail detail) {
    const auto t_start = std::chrono::steady_clock::now();
    auto elapsedMs = [&t_start]() {
        const auto t_end = std::chrono::steady_clock::now();
        return std::chrono::duration<double, std::milli>(t_end - t_start).count();
    };

    out.ok = false;
    out.error_message.clear();
    out.metrics = PerformanceMetrics{};
    out.trades.clear();
    out.equity_curve.clear();

    if (const std::string err = validateStrategyConfig(config); !err.empty()) {
        out.error_message = err;
        out.metrics.compute_time_ms = elapsedMs();
        return;
    }

    const std::size_t n = series.size();
    if (n < 2) {
        out.error_message = "TimeSeries must contain at least 2 bars to run a backtest";
        out.metrics.compute_time_ms = elapsedMs();
        return;
    }

    if (signals.size() != n) {
        out.error_message = "Signal array length must match TimeSeries bar count";
        out.metrics.compute_time_ms = elapsedMs();
        return;
    }

    switch (detail) {
    case BacktestDetail::FastReturn:
        dispatchSlTp<false, false, false>(series, config, signals, out);
        break;
    case BacktestDetail::MetricsOnly:
        dispatchSlTp<false, false, true>(series, config, signals, out);
        break;
    case BacktestDetail::Full:
        if (record_equity_curve) {
            dispatchSlTp<true, true, true>(series, config, signals, out);
        } else {
            dispatchSlTp<false, true, true>(series, config, signals, out);
        }
        break;
    }

    out.metrics.compute_time_ms = elapsedMs();
    out.ok = true;
}

void runBacktest(const TimeSeries& series, const StrategyConfig& config, StrategyScratch& scratch,
                 BacktestResult& out, bool record_equity_curve) {
    const auto t_start = std::chrono::steady_clock::now();
    auto elapsedMs = [&t_start]() {
        const auto t_end = std::chrono::steady_clock::now();
        return std::chrono::duration<double, std::milli>(t_end - t_start).count();
    };

    out.ok = false;
    out.error_message.clear();
    out.metrics = PerformanceMetrics{};
    out.trades.clear();
    out.equity_curve.clear();

    if (const std::string err = validateStrategyConfig(config); !err.empty()) {
        out.error_message = err;
        out.metrics.compute_time_ms = elapsedMs();
        return;
    }

    const std::size_t n = series.size();
    if (n < 2) {
        out.error_message = "TimeSeries must contain at least 2 bars to run a backtest";
        out.metrics.compute_time_ms = elapsedMs();
        return;
    }

    generateSignals(series, config, scratch);

    if (record_equity_curve) {
        dispatchSlTp<true, true, true>(series, config, scratch.signals, out);
    } else {
        dispatchSlTp<false, true, true>(series, config, scratch.signals, out);
    }

    out.metrics.compute_time_ms = elapsedMs();
    out.ok = true;
}

BacktestResult runBacktest(const TimeSeries& series, const StrategyConfig& config) {
    StrategyScratch scratch;
    BacktestResult out;
    runBacktest(series, config, scratch, out, true);
    return out;
}

} // namespace chronotape
