#include "chronotape/indicators.hpp"

#include <algorithm>
#include <limits>

namespace chronotape {
namespace {

constexpr double kNaN = std::numeric_limits<double>::quiet_NaN();

} // namespace

void computeSma(std::span<const double> prices, std::size_t period, std::vector<double>& out) {
    const std::size_t n = prices.size();
    out.resize(n);

    if (n == 0) {
        return;
    }

    if (period == 0 || period > n) {
        std::fill(out.begin(), out.end(), kNaN);
        return;
    }

    const std::size_t warmup = period - 1;
    std::fill_n(out.begin(), warmup, kNaN);

    double window_sum = 0.0;
    for (std::size_t i = 0; i < period; ++i) {
        window_sum += prices[i];
    }

    const double inv_period = 1.0 / static_cast<double>(period);
    out[warmup] = window_sum * inv_period;

    for (std::size_t i = period; i < n; ++i) {
        window_sum += prices[i] - prices[i - period];
        out[i] = window_sum * inv_period;
    }
}

std::vector<double> computeSma(std::span<const double> prices, std::size_t period) {
    std::vector<double> out;
    computeSma(prices, period, out);
    return out;
}

void computeEma(std::span<const double> prices, std::size_t period, std::vector<double>& out) {
    const std::size_t n = prices.size();
    out.resize(n);

    if (n == 0) {
        return;
    }

    if (period == 0 || period > n) {
        std::fill(out.begin(), out.end(), kNaN);
        return;
    }

    const std::size_t warmup = period - 1;
    std::fill_n(out.begin(), warmup, kNaN);

    double seed_sum = 0.0;
    for (std::size_t i = 0; i < period; ++i) {
        seed_sum += prices[i];
    }

    double ema = seed_sum / static_cast<double>(period);
    out[warmup] = ema;

    const double alpha = 2.0 / static_cast<double>(period + 1);
    for (std::size_t i = period; i < n; ++i) {
        ema += alpha * (prices[i] - ema);
        out[i] = ema;
    }
}

std::vector<double> computeEma(std::span<const double> prices, std::size_t period) {
    std::vector<double> out;
    computeEma(prices, period, out);
    return out;
}

} // namespace chronotape
