#pragma once

#include <cmath>
#include <cstdint>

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

} // namespace chronotape
