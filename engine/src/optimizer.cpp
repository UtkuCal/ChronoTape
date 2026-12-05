#include "chronotape/optimizer.hpp"

#include <chrono>
#include <cmath>
#include <limits>

#include "chronotape/backtester.hpp"

namespace chronotape {
namespace {

constexpr std::size_t kMaxGridCells = 10'000;
constexpr double kNaN = std::numeric_limits<double>::quiet_NaN();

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

} // namespace

GridSearchResult runGridSearch(const TimeSeries& series, const GridSearchConfig& config) {
    const auto t_start = std::chrono::steady_clock::now();
    auto elapsedMs = [&t_start]() {
        const auto t_end = std::chrono::steady_clock::now();
        return std::chrono::duration<double, std::milli>(t_end - t_start).count();
    };

    GridSearchResult result;
    if (series.size() < 2) {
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

    // Allocate reusable buffers once outside the sweep loop.
    StrategyScratch scratch;
    BacktestResult cell_result;
    cell_result.trades.reserve(256);

    for (std::size_t r = 0; r < rows; ++r) {
        for (std::size_t c = 0; c < cols; ++c) {
            StrategyConfig cell_cfg = config.base_config;
            applyParam(cell_cfg, config.y_param, config.y_values[r]);
            applyParam(cell_cfg, config.x_param, config.x_values[c]);

            if (!validateStrategyConfig(cell_cfg).empty()) {
                ++result.skipped_evaluations;
                continue;
            }

            runBacktest(series, cell_cfg, scratch, cell_result, /*record_equity_curve=*/false);
            if (!cell_result.ok) {
                ++result.skipped_evaluations;
                continue;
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
        }
    }

    result.ok = true;
    result.compute_time_ms = elapsedMs();
    return result;
}

} // namespace chronotape
