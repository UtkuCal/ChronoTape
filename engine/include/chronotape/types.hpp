#pragma once

#include <cmath>
#include <cstdint>
#include <string>
#include <vector>

namespace chronotape {

/// Lightweight value representation of a single OHLCV candlestick bar.
struct Bar {
    int64_t timestamp = 0; // Unix epoch seconds
    double open = 0.0;
    double high = 0.0;
    double low = 0.0;
    double close = 0.0;
    double volume = 0.0;

    [[nodiscard]] bool operator==(const Bar&) const = default;
};

/// Validates numerical sanity of an OHLCV bar (finite values, OHLC bounds, non-negative volume).
[[nodiscard]] inline bool isValidBar(const Bar& bar) noexcept {
    if (!std::isfinite(bar.open) || !std::isfinite(bar.high) || !std::isfinite(bar.low) ||
        !std::isfinite(bar.close) || !std::isfinite(bar.volume)) {
        return false;
    }
    if (bar.volume < 0.0) {
        return false;
    }
    if (bar.high < bar.low) {
        return false;
    }
    if (bar.open < bar.low || bar.open > bar.high) {
        return false;
    }
    if (bar.close < bar.low || bar.close > bar.high) {
        return false;
    }
    return true;
}

enum class StrategyType : uint8_t {
    MaCrossover = 0,
    RsiReversion = 1,
    BollingerBreakout = 2
};

enum class Signal : int8_t {
    Sell = -1,
    Hold = 0,
    Buy = 1
};

enum class ExitReason : uint8_t {
    Signal = 0,
    StopLoss = 1,
    TakeProfit = 2,
    EndOfData = 3
};

struct StrategyConfig {
    StrategyType type = StrategyType::MaCrossover;
    int32_t fast_period = 14;         // Fast MA / RSI period / Bollinger period
    int32_t slow_period = 50;         // Slow MA period (MaCrossover only)
    double threshold_low = 30.0;      // RSI oversold threshold
    double threshold_high = 70.0;     // RSI overbought threshold
    double bb_std_dev = 2.0;          // Bollinger Bands std multiplier
    double initial_capital = 10000.0;
    double commission_rate = 0.001;   // 0.1% (10 bps) per side
    double slippage_rate = 0.0005;    // 0.05% (5 bps) per side
    double stop_loss_pct = 0.0;       // 0 = disabled, 0.03 = 3%
    double take_profit_pct = 0.0;     // 0 = disabled, 0.06 = 6%
};

struct Trade {
    uint32_t entry_index = 0;
    uint32_t exit_index = 0;
    double entry_price = 0.0;
    double exit_price = 0.0;
    double quantity = 0.0;
    double pnl = 0.0;
    double return_pct = 0.0;
    ExitReason exit_reason = ExitReason::Signal;
};

struct PerformanceMetrics {
    double final_equity = 0.0;
    double net_return_pct = 0.0;
    double max_drawdown_pct = 0.0;
    double sharpe_ratio = 0.0;
    double win_rate_pct = 0.0;
    double profit_factor = 0.0;
    uint32_t total_trades = 0;
    double compute_time_ms = 0.0;
};

struct BacktestResult {
    bool ok = false;
    std::string error_message;
    PerformanceMetrics metrics{};
    std::vector<Trade> trades;
    std::vector<double> equity_curve;
};

} // namespace chronotape
