#pragma once

#include <string>
#include <vector>

#include "chronotape/indicators.hpp"
#include "chronotape/time_series.hpp"
#include "chronotape/types.hpp"

namespace chronotape {

/// Reusable working buffers shared across indicator and signal passes (zero realloc in GridSearch).
struct StrategyScratch {
    std::vector<double> indicator_a;
    std::vector<double> indicator_b;
    BollingerBands bollinger;
    std::vector<Signal> signals;
};

/// Validates strategy parameters; returns empty string when valid, or an error description.
[[nodiscard]] std::string validateStrategyConfig(const StrategyConfig& config);

/// Generates per-bar trading signals evaluated at bar `i` close into `scratch.signals`.
void generateSignals(const TimeSeries& series, const StrategyConfig& config,
                     StrategyScratch& scratch);

} // namespace chronotape
