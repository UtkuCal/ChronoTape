#include "chronotape/strategy.hpp"

#include <algorithm>
#include <cmath>

namespace chronotape {

std::string validateStrategyConfig(const StrategyConfig& config) {
    if (!std::isfinite(config.initial_capital) || config.initial_capital <= 0.0) {
        return "initial_capital must be a positive finite number";
    }
    if (!std::isfinite(config.commission_rate) || config.commission_rate < 0.0 ||
        config.commission_rate >= 1.0) {
        return "commission_rate must be in [0, 1)";
    }
    if (!std::isfinite(config.slippage_rate) || config.slippage_rate < 0.0 ||
        config.slippage_rate >= 1.0) {
        return "slippage_rate must be in [0, 1)";
    }
    if (!std::isfinite(config.stop_loss_pct) || config.stop_loss_pct < 0.0 ||
        config.stop_loss_pct >= 1.0) {
        return "stop_loss_pct must be in [0, 1)";
    }
    if (!std::isfinite(config.take_profit_pct) || config.take_profit_pct < 0.0) {
        return "take_profit_pct must be >= 0";
    }

    switch (config.type) {
    case StrategyType::MaCrossover:
        if (config.fast_period < 1 || config.slow_period <= config.fast_period) {
            return "MaCrossover requires 1 <= fast_period < slow_period";
        }
        break;
    case StrategyType::RsiReversion:
        if (config.fast_period < 1) {
            return "RsiReversion requires fast_period (RSI period) >= 1";
        }
        if (!std::isfinite(config.threshold_low) || !std::isfinite(config.threshold_high) ||
            config.threshold_low < 0.0 || config.threshold_high > 100.0 ||
            config.threshold_low >= config.threshold_high) {
            return "RsiReversion requires 0 <= threshold_low < threshold_high <= 100";
        }
        break;
    case StrategyType::BollingerBreakout:
        if (config.fast_period < 2) {
            return "BollingerBreakout requires fast_period (BB period) >= 2";
        }
        if (!std::isfinite(config.bb_std_dev) || config.bb_std_dev <= 0.0) {
            return "BollingerBreakout requires bb_std_dev > 0";
        }
        break;
    }

    return {};
}

void generateSignals(const TimeSeries& series, const StrategyConfig& config,
                     StrategyScratch& scratch) {
    const std::size_t n = series.size();
    scratch.signals.assign(n, Signal::Hold);
    if (n == 0) {
        return;
    }

    const auto closes = series.close();

    switch (config.type) {
    case StrategyType::MaCrossover: {
        computeSma(closes, static_cast<std::size_t>(config.fast_period), scratch.indicator_a);
        computeSma(closes, static_cast<std::size_t>(config.slow_period), scratch.indicator_b);

        const double* fast = scratch.indicator_a.data();
        const double* slow = scratch.indicator_b.data();
        Signal* sigs = scratch.signals.data();
        // Start directly after slow SMA warm-up; IEEE-754 comparisons with NaN evaluate false safely.
        const std::size_t start = static_cast<std::size_t>(config.slow_period);
        for (std::size_t i = start; i < n; ++i) {
            if (fast[i - 1] <= slow[i - 1] && fast[i] > slow[i]) {
                sigs[i] = Signal::Buy;
            } else if (fast[i - 1] >= slow[i - 1] && fast[i] < slow[i]) {
                sigs[i] = Signal::Sell;
            }
        }
        break;
    }
    case StrategyType::RsiReversion: {
        computeRsi(closes, static_cast<std::size_t>(config.fast_period), scratch.indicator_a);

        const double* rsi = scratch.indicator_a.data();
        Signal* sigs = scratch.signals.data();
        const double low_thr = config.threshold_low;
        const double high_thr = config.threshold_high;
        const std::size_t start = static_cast<std::size_t>(config.fast_period);
        for (std::size_t i = start; i < n; ++i) {
            const double v = rsi[i];
            if (v <= low_thr) {
                sigs[i] = Signal::Buy;
            } else if (v >= high_thr) {
                sigs[i] = Signal::Sell;
            }
        }
        break;
    }
    case StrategyType::BollingerBreakout: {
        computeBollingerBands(closes, static_cast<std::size_t>(config.fast_period),
                              config.bb_std_dev, scratch.bollinger);

        const double* close_ptr = closes.data();
        const double* upper = scratch.bollinger.upper.data();
        const double* lower = scratch.bollinger.lower.data();
        Signal* sigs = scratch.signals.data();
        const std::size_t start = static_cast<std::size_t>(config.fast_period - 1);
        for (std::size_t i = start; i < n; ++i) {
            const double c = close_ptr[i];
            if (c > upper[i]) {
                sigs[i] = Signal::Buy;
            } else if (c < lower[i]) {
                sigs[i] = Signal::Sell;
            }
        }
        break;
    }
    }
}

} // namespace chronotape
