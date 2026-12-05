#pragma once

#include <cstddef>
#include <span>
#include <vector>

namespace chronotape {

/// Output container for Bollinger Bands (SoA layout for cache locality and buffer reuse).
struct BollingerBands {
    std::vector<double> upper;
    std::vector<double> middle;
    std::vector<double> lower;
};

/// Computes Simple Moving Average (SMA) in O(N) time using a sliding window.
/// Warm-up indices `[0, period - 2]` are filled with quiet NaN.
/// If `period == 0` or `period > prices.size()`, all elements of `out` are set to NaN.
/// Reuses `out`'s existing capacity to avoid heap allocations in repeated parameter sweeps.
void computeSma(std::span<const double> prices, std::size_t period, std::vector<double>& out);

/// Convenience overload returning a newly allocated SMA vector.
[[nodiscard]] std::vector<double> computeSma(std::span<const double> prices, std::size_t period);

/// Computes Exponential Moving Average (EMA) in O(N) time.
/// Seeded at index `period - 1` with the initial SMA; smoothing factor alpha = 2 / (period + 1).
/// Warm-up indices `[0, period - 2]` are filled with quiet NaN.
/// Reuses `out`'s existing capacity to avoid heap allocations in repeated parameter sweeps.
void computeEma(std::span<const double> prices, std::size_t period, std::vector<double>& out);

/// Convenience overload returning a newly allocated EMA vector.
[[nodiscard]] std::vector<double> computeEma(std::span<const double> prices, std::size_t period);

/// Computes Wilder's Relative Strength Index (RSI) in O(N) time.
/// Warm-up indices `[0, period - 1]` are filled with quiet NaN (requires `period + 1` prices).
/// Flat series produce 50.0, pure gains produce 100.0, pure losses produce 0.0.
void computeRsi(std::span<const double> prices, std::size_t period, std::vector<double>& out);

/// Convenience overload returning a newly allocated RSI vector.
[[nodiscard]] std::vector<double> computeRsi(std::span<const double> prices, std::size_t period);

/// Computes Bollinger Bands (middle = SMA, upper/lower = middle +/- std_multiplier * pop_stddev)
/// in O(N) time using a shifted sliding variance to prevent catastrophic cancellation.
/// Warm-up indices `[0, period - 2]` are filled with quiet NaN.
void computeBollingerBands(std::span<const double> prices, std::size_t period,
                           double std_multiplier, BollingerBands& out);

/// Convenience overload returning newly allocated Bollinger Bands.
[[nodiscard]] BollingerBands computeBollingerBands(std::span<const double> prices,
                                                   std::size_t period,
                                                   double std_multiplier = 2.0);

} // namespace chronotape
