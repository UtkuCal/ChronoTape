#include "chronotape/optimizer.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <limits>
#include <vector>

#include "chronotape/backtester.hpp"
#include "chronotape/indicators.hpp"

namespace chronotape {
namespace {

constexpr std::size_t kMaxGridCells = 10'000;
constexpr std::size_t kMaxCachedIndicatorElements = 4'000'000; // ~32 MB cap
constexpr double kNaN = std::numeric_limits<double>::quiet_NaN();

[[nodiscard]] bool isRiskParam(GridParam param) noexcept {
    return param == GridParam::StopLossPct || param == GridParam::TakeProfitPct;
}

void applyParam(StrategyConfig& cfg, GridParam param, double value) noexcept {
    switch (param) {
    case GridParam::FastPeriod:
        cfg.fast_period = static_cast<int32_t>(std::llround(value));
        break;
    case GridParam::SlowPeriod:
        cfg.slow_period = static_cast<int32_t>(std::llround(value));
        break;
    case GridParam::ThresholdLow:
        cfg.threshold_low = value;
        break;
    case GridParam::ThresholdHigh:
        cfg.threshold_high = value;
        break;
    case GridParam::BbStdDev:
        cfg.bb_std_dev = value;
        break;
    case GridParam::StopLossPct:
        cfg.stop_loss_pct = value;
        break;
    case GridParam::TakeProfitPct:
        cfg.take_profit_pct = value;
        break;
    }
}

[[nodiscard]] double extractMetric(const PerformanceMetrics& metrics,
                                   OptimizationMetric metric) noexcept {
    switch (metric) {
    case OptimizationMetric::NetReturnPct:
        return metrics.net_return_pct;
    case OptimizationMetric::SharpeRatio:
        return metrics.sharpe_ratio;
    case OptimizationMetric::ProfitFactor:
        return metrics.profit_factor;
    }
    return metrics.net_return_pct;
}

/// Fused single-pass MA Crossover + FastReturn simulator (zero `signals` buffer traffic).
/// Used during 2D Grid Search when SL/TP are disabled and target metric is NetReturnPct or ProfitFactor.
[[nodiscard]] double evalMaFastReturnFused(const TimeSeries& series, const StrategyConfig& config,
                                           std::span<const double> fast_sma,
                                           std::span<const double> slow_sma,
                                           OptimizationMetric metric) noexcept {
    const std::size_t n = series.size();
    const double* opens = series.open().data();
    const double* closes = series.close().data();
    const double* fast = fast_sma.data();
    const double* slow = slow_sma.data();

    const double buy_slip = 1.0 + config.slippage_rate;
    const double inv_buy_fee = 1.0 / (1.0 + config.commission_rate);
    const double net_sell_mult = (1.0 - config.slippage_rate) * (1.0 - config.commission_rate);

    double cash = config.initial_capital;
    bool in_position = false;
    double quantity = 0.0;
    double entry_cost = 0.0;
    double gross_profit = 0.0;
    double gross_loss = 0.0;

    // Signal at bar `s` executes on bar `s + 1` open; valid signals start at s = slow_period.
    const std::size_t start_s = static_cast<std::size_t>(config.slow_period);
    const std::size_t end_s = (n > 1) ? (n - 1) : 0;

    for (std::size_t s = start_s; s < end_s; ++s) {
        if (!in_position) {
            if (fast[s - 1] <= slow[s - 1] && fast[s] > slow[s] && cash > 0.0) {
                const double exec_entry = opens[s + 1] * buy_slip;
                if (exec_entry > 0.0) {
                    quantity = (cash / exec_entry) * inv_buy_fee;
                    entry_cost = cash;
                    cash = 0.0;
                    in_position = true;
                }
            }
        } else {
            if (fast[s - 1] >= slow[s - 1] && fast[s] < slow[s]) {
                const double net_proceeds = quantity * opens[s + 1] * net_sell_mult;
                const double pnl = net_proceeds - entry_cost;
                if (pnl > 0.0) {
                    gross_profit += pnl;
                } else if (pnl < 0.0) {
                    gross_loss += -pnl;
                }
                cash = net_proceeds;
                quantity = 0.0;
                entry_cost = 0.0;
                in_position = false;
            }
        }
    }

    if (in_position) {
        const double net_proceeds = quantity * closes[n - 1] * net_sell_mult;
        const double pnl = net_proceeds - entry_cost;
        if (pnl > 0.0) {
            gross_profit += pnl;
        } else if (pnl < 0.0) {
            gross_loss += -pnl;
        }
        cash = net_proceeds;
    }

    if (metric == OptimizationMetric::ProfitFactor) {
        if (gross_loss > 0.0) {
            return gross_profit / gross_loss;
        }
        return (gross_profit > 0.0) ? 999.99 : 0.0;
    }
    return ((cash - config.initial_capital) / config.initial_capital) * 100.0;
}

void fillMaSignalsFromSmas(std::span<const double> fast_sma, std::span<const double> slow_sma,
                           std::size_t slow_period, std::vector<Signal>& signals) {
    const std::size_t n = fast_sma.size();
    signals.resize(n);
    const std::size_t start = std::min(n, slow_period);
    std::fill_n(signals.data(), start, Signal::Hold);

    const double* fast = fast_sma.data();
    const double* slow = slow_sma.data();
    Signal* out = signals.data();
    for (std::size_t i = start; i < n; ++i) {
        if (fast[i - 1] <= slow[i - 1] && fast[i] > slow[i]) {
            out[i] = Signal::Buy;
        } else if (fast[i - 1] >= slow[i - 1] && fast[i] < slow[i]) {
            out[i] = Signal::Sell;
        } else {
            out[i] = Signal::Hold;
        }
    }
}

void fillRsiSignalsFromCached(std::span<const double> rsi, std::size_t period, double low_thr,
                              double high_thr, std::vector<Signal>& signals) {
    const std::size_t n = rsi.size();
    signals.resize(n);
    const std::size_t start = std::min(n, period);
    std::fill_n(signals.data(), start, Signal::Hold);

    const double* r = rsi.data();
    Signal* out = signals.data();
    for (std::size_t i = start; i < n; ++i) {
        const double v = r[i];
        if (v <= low_thr) {
            out[i] = Signal::Buy;
        } else if (v >= high_thr) {
            out[i] = Signal::Sell;
        } else {
            out[i] = Signal::Hold;
        }
    }
}

/// Computes Bollinger middle & population stddev once for a fixed period so `bb_std_dev` sweeps
/// avoid redundant sliding variance & sqrt passes while remaining bit-identical to `computeBollingerBands`.
void computeBollingerStats(std::span<const double> prices, std::size_t period,
                           std::vector<double>& middle_out, std::vector<double>& stddev_out) {
    const std::size_t n = prices.size();
    middle_out.resize(n);
    stddev_out.resize(n);
    if (n == 0) {
        return;
    }
    if (period == 0 || period > n) {
        std::fill(middle_out.begin(), middle_out.end(), kNaN);
        std::fill(stddev_out.begin(), stddev_out.end(), kNaN);
        return;
    }

    const std::size_t warmup = period - 1;
    std::fill_n(middle_out.begin(), warmup, kNaN);
    std::fill_n(stddev_out.begin(), warmup, kNaN);

    const double base = prices[0];
    const double inv_period = 1.0 / static_cast<double>(period);

    double sum_d = 0.0;
    double sum_d2 = 0.0;
    for (std::size_t i = 0; i < period; ++i) {
        const double d = prices[i] - base;
        sum_d += d;
        sum_d2 += d * d;
    }

    auto writeStats = [&](std::size_t idx) {
        const double mean_d = sum_d * inv_period;
        middle_out[idx] = base + mean_d;
        const double variance = std::max(0.0, (sum_d2 * inv_period) - (mean_d * mean_d));
        stddev_out[idx] = std::sqrt(variance);
    };

    writeStats(warmup);
    for (std::size_t i = period; i < n; ++i) {
        const double d_add = prices[i] - base;
        const double d_rem = prices[i - period] - base;
        sum_d += d_add - d_rem;
        sum_d2 += (d_add * d_add) - (d_rem * d_rem);
        writeStats(i);
    }
}

void fillBollingerSignalsFromStats(std::span<const double> closes, std::span<const double> middle,
                                   std::span<const double> stddev, std::size_t period,
                                   double std_mult, std::vector<Signal>& signals) {
    const std::size_t n = closes.size();
    signals.resize(n);
    const std::size_t start = std::min(n, period > 0 ? period - 1 : n);
    std::fill_n(signals.data(), start, Signal::Hold);

    const double* c = closes.data();
    const double* mid = middle.data();
    const double* sd = stddev.data();
    Signal* out = signals.data();
    for (std::size_t i = start; i < n; ++i) {
        const double half = std_mult * sd[i];
        const double m = mid[i];
        const double price = c[i];
        if (price > m + half) {
            out[i] = Signal::Buy;
        } else if (price < m - half) {
            out[i] = Signal::Sell;
        } else {
            out[i] = Signal::Hold;
        }
    }
}

} // namespace

GridSearchResult runGridSearch(const TimeSeries& series, const GridSearchConfig& config) {
    const auto t_start = std::chrono::steady_clock::now();
    auto elapsedMs = [&t_start]() {
        const auto t_end = std::chrono::steady_clock::now();
        return std::chrono::duration<double, std::milli>(t_end - t_start).count();
    };

    GridSearchResult result;
    const std::size_t n = series.size();
    if (n < 2) {
        result.error_message = "TimeSeries must contain at least 2 bars for grid search";
        result.compute_time_ms = elapsedMs();
        return result;
    }
    if (config.x_values.empty() || config.y_values.empty()) {
        result.error_message = "Grid search axes must be non-empty";
        result.compute_time_ms = elapsedMs();
        return result;
    }
    if (config.x_param == config.y_param) {
        result.error_message = "Grid search x_param and y_param must be distinct";
        result.compute_time_ms = elapsedMs();
        return result;
    }

    const std::size_t rows = config.y_values.size();
    const std::size_t cols = config.x_values.size();
    if (rows > kMaxGridCells / cols) {
        result.error_message = "Grid search exceeds maximum allowed cell count (10,000)";
        result.compute_time_ms = elapsedMs();
        return result;
    }

    result.rows = rows;
    result.cols = cols;
    result.scores.assign(rows * cols, kNaN);

    const BacktestDetail detail = (config.metric == OptimizationMetric::SharpeRatio)
                                      ? BacktestDetail::MetricsOnly
                                      : BacktestDetail::FastReturn;

    StrategyScratch scratch;
    BacktestResult cell_result;

    auto recordCell = [&](std::size_t r, std::size_t c, const StrategyConfig& cell_cfg) {
        if (!cell_result.ok) {
            ++result.skipped_evaluations;
            return;
        }
        const double score = extractMetric(cell_result.metrics, config.metric);
        result.scores[r * cols + c] = score;
        ++result.valid_evaluations;

        if (std::isfinite(score) && (!result.has_best || score > result.best_score)) {
            result.has_best = true;
            result.best_row = r;
            result.best_col = c;
            result.best_score = score;
            result.best_config = cell_cfg;
        }
    };

    const auto closes = series.close();

    // Fast path 1: SL/TP risk sweep — signals are invariant across all rows x cols (compute once).
    if (isRiskParam(config.x_param) && isRiskParam(config.y_param)) {
        StrategyConfig probe = config.base_config;
        probe.stop_loss_pct = 0.0;
        probe.take_profit_pct = 0.0;
        const bool base_signals_valid = validateStrategyConfig(probe).empty();
        if (base_signals_valid) {
            generateSignals(series, probe, scratch);
        }

        for (std::size_t r = 0; r < rows; ++r) {
            for (std::size_t c = 0; c < cols; ++c) {
                StrategyConfig cell_cfg = config.base_config;
                applyParam(cell_cfg, config.y_param, config.y_values[r]);
                applyParam(cell_cfg, config.x_param, config.x_values[c]);

                if (!base_signals_valid || !validateStrategyConfig(cell_cfg).empty()) {
                    ++result.skipped_evaluations;
                    continue;
                }

                runBacktestFromSignals(series, cell_cfg, scratch.signals, cell_result, false,
                                       detail);
                recordCell(r, c, cell_cfg);
            }
        }
        result.ok = true;
        result.compute_time_ms = elapsedMs();
        return result;
    }

    // Fast path 2: MA Crossover FastPeriod x SlowPeriod — cache SMAs across axes (40 vs ~670 SMAs).
    const bool is_ma_fast_slow =
        config.base_config.type == StrategyType::MaCrossover &&
        ((config.x_param == GridParam::FastPeriod && config.y_param == GridParam::SlowPeriod) ||
         (config.x_param == GridParam::SlowPeriod && config.y_param == GridParam::FastPeriod));

    if (is_ma_fast_slow && cols * n <= kMaxCachedIndicatorElements) {
        const bool x_is_fast = (config.x_param == GridParam::FastPeriod);

        std::vector<std::vector<double>> x_smas(cols);
        std::vector<int32_t> x_periods(cols, 0);
        for (std::size_t c = 0; c < cols; ++c) {
            const int32_t p = static_cast<int32_t>(std::llround(config.x_values[c]));
            x_periods[c] = p;
            if (p >= 1) {
                computeSma(closes, static_cast<std::size_t>(p), x_smas[c]);
            }
        }

        std::vector<double> row_sma;
        row_sma.reserve(n);

        const bool can_fuse_ma =
            detail == BacktestDetail::FastReturn && config.base_config.stop_loss_pct == 0.0 &&
            config.base_config.take_profit_pct == 0.0;

        for (std::size_t r = 0; r < rows; ++r) {
            const int32_t y_period = static_cast<int32_t>(std::llround(config.y_values[r]));
            const bool y_valid = y_period >= 1;
            if (y_valid) {
                computeSma(closes, static_cast<std::size_t>(y_period), row_sma);
            }

            for (std::size_t c = 0; c < cols; ++c) {
                StrategyConfig cell_cfg = config.base_config;
                applyParam(cell_cfg, config.y_param, config.y_values[r]);
                applyParam(cell_cfg, config.x_param, config.x_values[c]);

                if (!y_valid || x_periods[c] < 1 || !validateStrategyConfig(cell_cfg).empty()) {
                    ++result.skipped_evaluations;
                    continue;
                }

                const auto& fast_sma = x_is_fast ? x_smas[c] : row_sma;
                const auto& slow_sma = x_is_fast ? row_sma : x_smas[c];

                if (can_fuse_ma) {
                    const double score =
                        evalMaFastReturnFused(series, cell_cfg, fast_sma, slow_sma, config.metric);
                    result.scores[r * cols + c] = score;
                    ++result.valid_evaluations;
                    if (std::isfinite(score) && (!result.has_best || score > result.best_score)) {
                        result.has_best = true;
                        result.best_row = r;
                        result.best_col = c;
                        result.best_score = score;
                        result.best_config = cell_cfg;
                    }
                    continue;
                }

                fillMaSignalsFromSmas(fast_sma, slow_sma,
                                      static_cast<std::size_t>(cell_cfg.slow_period),
                                      scratch.signals);
                runBacktestFromSignals(series, cell_cfg, scratch.signals, cell_result, false,
                                       detail);
                recordCell(r, c, cell_cfg);
            }
        }

        result.ok = true;
        result.compute_time_ms = elapsedMs();
        return result;
    }

    // Fast path 3: RSI Reversion ThresholdLow x ThresholdHigh — compute Wilder RSI once.
    const bool is_rsi_thresholds =
        config.base_config.type == StrategyType::RsiReversion &&
        ((config.x_param == GridParam::ThresholdLow &&
          config.y_param == GridParam::ThresholdHigh) ||
         (config.x_param == GridParam::ThresholdHigh &&
          config.y_param == GridParam::ThresholdLow));

    if (is_rsi_thresholds && config.base_config.fast_period >= 1) {
        computeRsi(closes, static_cast<std::size_t>(config.base_config.fast_period),
                   scratch.indicator_a);

        for (std::size_t r = 0; r < rows; ++r) {
            for (std::size_t c = 0; c < cols; ++c) {
                StrategyConfig cell_cfg = config.base_config;
                applyParam(cell_cfg, config.y_param, config.y_values[r]);
                applyParam(cell_cfg, config.x_param, config.x_values[c]);

                if (!validateStrategyConfig(cell_cfg).empty()) {
                    ++result.skipped_evaluations;
                    continue;
                }

                fillRsiSignalsFromCached(scratch.indicator_a,
                                         static_cast<std::size_t>(cell_cfg.fast_period),
                                         cell_cfg.threshold_low, cell_cfg.threshold_high,
                                         scratch.signals);
                runBacktestFromSignals(series, cell_cfg, scratch.signals, cell_result, false,
                                       detail);
                recordCell(r, c, cell_cfg);
            }
        }

        result.ok = true;
        result.compute_time_ms = elapsedMs();
        return result;
    }

    // Fast path 4: Bollinger Breakout FastPeriod x BbStdDev — compute rolling middle & stddev once per period.
    const bool is_bb_sweep =
        config.base_config.type == StrategyType::BollingerBreakout &&
        ((config.x_param == GridParam::FastPeriod && config.y_param == GridParam::BbStdDev) ||
         (config.x_param == GridParam::BbStdDev && config.y_param == GridParam::FastPeriod));

    if (is_bb_sweep) {
        const bool period_on_x = (config.x_param == GridParam::FastPeriod);
        const std::size_t period_count = period_on_x ? cols : rows;
        const std::size_t mult_count = period_on_x ? rows : cols;

        std::vector<double> bb_middle;
        std::vector<double> bb_stddev;
        bb_middle.reserve(n);
        bb_stddev.reserve(n);

        for (std::size_t pi = 0; pi < period_count; ++pi) {
            const double raw_period = period_on_x ? config.x_values[pi] : config.y_values[pi];
            const int32_t period = static_cast<int32_t>(std::llround(raw_period));
            const bool period_valid = period >= 2;
            if (period_valid) {
                computeBollingerStats(closes, static_cast<std::size_t>(period), bb_middle,
                                      bb_stddev);
            }

            for (std::size_t mi = 0; mi < mult_count; ++mi) {
                const std::size_t r = period_on_x ? mi : pi;
                const std::size_t c = period_on_x ? pi : mi;

                StrategyConfig cell_cfg = config.base_config;
                applyParam(cell_cfg, config.y_param, config.y_values[r]);
                applyParam(cell_cfg, config.x_param, config.x_values[c]);

                if (!period_valid || !validateStrategyConfig(cell_cfg).empty()) {
                    ++result.skipped_evaluations;
                    continue;
                }

                fillBollingerSignalsFromStats(closes, bb_middle, bb_stddev,
                                              static_cast<std::size_t>(period), cell_cfg.bb_std_dev,
                                              scratch.signals);
                runBacktestFromSignals(series, cell_cfg, scratch.signals, cell_result, false,
                                       detail);
                recordCell(r, c, cell_cfg);
            }
        }

        result.ok = true;
        result.compute_time_ms = elapsedMs();
        return result;
    }

    // Generic fallback for any other parameter axis combination.
    for (std::size_t r = 0; r < rows; ++r) {
        for (std::size_t c = 0; c < cols; ++c) {
            StrategyConfig cell_cfg = config.base_config;
            applyParam(cell_cfg, config.y_param, config.y_values[r]);
            applyParam(cell_cfg, config.x_param, config.x_values[c]);

            if (!validateStrategyConfig(cell_cfg).empty()) {
                ++result.skipped_evaluations;
                continue;
            }

            generateSignals(series, cell_cfg, scratch);
            runBacktestFromSignals(series, cell_cfg, scratch.signals, cell_result, false, detail);
            recordCell(r, c, cell_cfg);
        }
    }

    result.ok = true;
    result.compute_time_ms = elapsedMs();
    return result;
}

} // namespace chronotape
