#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "chronotape/time_series.hpp"
#include "chronotape/types.hpp"

namespace chronotape {

enum class GridParam : uint8_t {
    FastPeriod = 0,
    SlowPeriod = 1,
    ThresholdLow = 2,
    ThresholdHigh = 3,
    BbStdDev = 4,
    StopLossPct = 5,
    TakeProfitPct = 6
};

enum class OptimizationMetric : uint8_t {
    NetReturnPct = 0,
    SharpeRatio = 1,
    ProfitFactor = 2
};

struct GridSearchConfig {
    StrategyConfig base_config{};
    GridParam x_param = GridParam::FastPeriod;
    std::vector<double> x_values; // Columns (width)
    GridParam y_param = GridParam::SlowPeriod;
    std::vector<double> y_values; // Rows (height)
    OptimizationMetric metric = OptimizationMetric::NetReturnPct;
};

struct GridSearchResult {
    bool ok = false;
    std::string error_message;
    std::size_t rows = 0;
    std::size_t cols = 0;
    std::vector<double> scores; // Row-major [r * cols + c]; NaN for invalid parameter combos
    bool has_best = false;
    std::size_t best_row = 0;
    std::size_t best_col = 0;
    double best_score = 0.0;
    StrategyConfig best_config{};
    std::size_t valid_evaluations = 0;
    std::size_t skipped_evaluations = 0;
    double compute_time_ms = 0.0;
};

/// Sweeps a 2D grid of strategy parameter combinations while reusing indicator/signal scratch
/// buffers and skipping equity-curve writes for maximum throughput.
/// Invalid cells (e.g., fast_period >= slow_period) are recorded as NaN rather than aborting.
[[nodiscard]] GridSearchResult runGridSearch(const TimeSeries& series,
                                             const GridSearchConfig& config);

} // namespace chronotape
