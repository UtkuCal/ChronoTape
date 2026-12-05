#pragma once

#include <cstddef>
#include <span>
#include <vector>

namespace chronotape {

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

} // namespace chronotape
