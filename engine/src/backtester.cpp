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
    const double total_span =
        static_cast<double>(timestamps.back() - timestamps.front());
    const double avg_dt = total_span / static_cast<double>(timestamps.size() - 1);
    if (avg_dt <= 0.0) {
        return 252.0;
    }
    return kSecondsPerYear / avg_dt;
}

} // namespace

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
        out.equity_curve.resize(n);
    }

    const auto opens = series.open();
    const auto highs = series.high();
    const auto lows = series.low();
    const auto closes = series.close();
    const auto& signals = scratch.signals;

    const double buy_slip = 1.0 + config.slippage_rate;
    const double sell_slip = 1.0 - config.slippage_rate;
    const double fee_rate = config.commission_rate;
    const bool has_sl = config.stop_loss_pct > 0.0;
    const bool has_tp = config.take_profit_pct > 0.0;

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
    double max_drawdown = 0.0;
    double prev_equity = config.initial_capital;
    std::size_t return_count = 0;
    double return_mean = 0.0;
    double return_m2 = 0.0;

    uint32_t winning_trades = 0;
    double gross_profit = 0.0;
    double gross_loss = 0.0;

    auto closePosition = [&](uint32_t exit_idx, double raw_exit_price, ExitReason reason) {
        const double exec_exit = raw_exit_price * sell_slip;
        const double gross_proceeds = quantity * exec_exit;
        const double net_proceeds = gross_proceeds * (1.0 - fee_rate);
        const double pnl = net_proceeds - entry_cost;
        const double ret_pct = (entry_cost > 0.0) ? (pnl / entry_cost) * 100.0 : 0.0;

        if (pnl > 0.0) {
            ++winning_trades;
            gross_profit += pnl;
        } else if (pnl < 0.0) {
            gross_loss += -pnl;
        }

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

        cash = net_proceeds;
        quantity = 0.0;
        entry_price = 0.0;
        entry_cost = 0.0;
        in_position = false;
    };

    for (std::size_t i = 0; i < n; ++i) {
        // 1. Execute signal generated at bar (i - 1) close on bar i open (no look-ahead bias).
        if (i > 0) {
            const Signal prev_signal = signals[i - 1];
            if (!in_position && prev_signal == Signal::Buy && cash > 0.0) {
                const double exec_entry = opens[i] * buy_slip;
                if (exec_entry > 0.0) {
                    quantity = cash / (exec_entry * (1.0 + fee_rate));
                    entry_price = exec_entry;
                    entry_cost = cash;
                    entry_index = static_cast<uint32_t>(i);
                    cash = 0.0;
                    in_position = true;
                    sl_price = has_sl ? entry_price * (1.0 - config.stop_loss_pct) : 0.0;
                    tp_price = has_tp ? entry_price * (1.0 + config.take_profit_pct) : 0.0;
                }
            } else if (in_position && prev_signal == Signal::Sell) {
                closePosition(static_cast<uint32_t>(i), opens[i], ExitReason::Signal);
            }
        }

        // 2. Intra-bar Stop-Loss / Take-Profit check (conservative priority: Stop-Loss first).
        if (in_position) {
            const bool hit_sl = has_sl && lows[i] <= sl_price;
            const bool hit_tp = has_tp && highs[i] >= tp_price;

            if (hit_sl) {
                const double fill_raw = std::min(opens[i], sl_price);
                closePosition(static_cast<uint32_t>(i), fill_raw, ExitReason::StopLoss);
            } else if (hit_tp) {
                const double fill_raw = std::max(opens[i], tp_price);
                closePosition(static_cast<uint32_t>(i), fill_raw, ExitReason::TakeProfit);
            }
        }

        // 3. Force-close any open position on the final bar close.
        if (i == n - 1 && in_position) {
            closePosition(static_cast<uint32_t>(i), closes[i], ExitReason::EndOfData);
        }

        // 4. Mark-to-market equity, drawdown, and Welford online return stats.
        const double equity = in_position ? (cash + quantity * closes[i]) : cash;
        if (record_equity_curve) {
            out.equity_curve[i] = equity;
        }

        if (equity > peak_equity) {
            peak_equity = equity;
        } else if (peak_equity > 0.0) {
            const double dd = (peak_equity - equity) / peak_equity;
            if (dd > max_drawdown) {
                max_drawdown = dd;
            }
        }

        if (i > 0 && prev_equity > 0.0) {
            const double bar_ret = (equity - prev_equity) / prev_equity;
            ++return_count;
            const double delta = bar_ret - return_mean;
            return_mean += delta / static_cast<double>(return_count);
            return_m2 += delta * (bar_ret - return_mean);
        }
        prev_equity = equity;
    }

    const uint32_t total_trades = static_cast<uint32_t>(out.trades.size());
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

    if (return_count >= 2) {
        const double variance = return_m2 / static_cast<double>(return_count - 1);
        if (variance > 1e-24) {
            const double periods_per_year = estimatePeriodsPerYear(series.timestamps());
            out.metrics.sharpe_ratio =
                (return_mean / std::sqrt(variance)) * std::sqrt(periods_per_year);
        }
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
