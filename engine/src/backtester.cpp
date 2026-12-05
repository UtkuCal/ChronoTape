#include "chronotape/backtester.hpp"

#include <algorithm>
#include <chrono>

namespace chronotape {

void runBacktest(const TimeSeries& series, const StrategyConfig& config, StrategyScratch& scratch,
                 BacktestResult& out) {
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

    auto closePosition = [&](uint32_t exit_idx, double raw_exit_price, ExitReason reason) {
        const double exec_exit = raw_exit_price * sell_slip;
        const double gross_proceeds = quantity * exec_exit;
        const double net_proceeds = gross_proceeds * (1.0 - fee_rate);
        const double pnl = net_proceeds - entry_cost;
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
    }

    out.metrics.final_equity = cash;
    out.metrics.total_trades = static_cast<uint32_t>(out.trades.size());
    out.metrics.compute_time_ms = elapsedMs();
    out.ok = true;
}

BacktestResult runBacktest(const TimeSeries& series, const StrategyConfig& config) {
    StrategyScratch scratch;
    BacktestResult out;
    runBacktest(series, config, scratch, out);
    return out;
}

} // namespace chronotape
