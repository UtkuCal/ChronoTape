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

        const auto& fast = scratch.indicator_a;
        const auto& slow = scratch.indicator_b;
        for (std::size_t i = 1; i < n; ++i) {
            if (std::isnan(fast[i - 1]) || std::isnan(slow[i - 1]) || std::isnan(fast[i]) ||
                std::isnan(slow[i])) {
                continue;
            }
            if (fast[i - 1] <= slow[i - 1] && fast[i] > slow[i]) {
                scratch.signals[i] = Signal::Buy;
            } else if (fast[i - 1] >= slow[i - 1] && fast[i] < slow[i]) {
                scratch.signals[i] = Signal::Sell;
            }
        }
        break;
    }
    case StrategyType::RsiReversion: {
        computeRsi(closes, static_cast<std::size_t>(config.fast_period), scratch.indicator_a);

        const auto& rsi = scratch.indicator_a;
        for (std::size_t i = 0; i < n; ++i) {
            if (std::isnan(rsi[i])) {
                continue;
            }
            if (rsi[i] <= config.threshold_low) {
                scratch.signals[i] = Signal::Buy;
            } else if (rsi[i] >= config.threshold_high) {
                scratch.signals[i] = Signal::Sell;
            }
        }
        break;
    }
    case StrategyType::BollingerBreakout: {
        computeBollingerBands(closes, static_cast<std::size_t>(config.fast_period),
                              config.bb_std_dev, scratch.bollinger);

        const auto& upper = scratch.bollinger.upper;
        const auto& lower = scratch.bollinger.lower;
        for (std::size_t i = 0; i < n; ++i) {
            if (std::isnan(upper[i]) || std::isnan(lower[i])) {
                continue;
            }
            if (closes[i] > upper[i]) {
                scratch.signals[i] = Signal::Buy;
            } else if (closes[i] < lower[i]) {
                scratch.signals[i] = Signal::Sell;
            }
        }
        break;
    }
    }
}

} // namespace chronotape
