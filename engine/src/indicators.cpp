#include "chronotape/indicators.hpp"

#include <algorithm>
#include <cmath>
#include <limits>

namespace chronotape {
namespace {

constexpr double kNaN = std::numeric_limits<double>::quiet_NaN();

[[nodiscard]] double rsiFromAverages(double avg_gain, double avg_loss) noexcept {
    if (avg_loss == 0.0) {
        return (avg_gain == 0.0) ? 50.0 : 100.0;
    }
    const double rs = avg_gain / avg_loss;
    return 100.0 - (100.0 / (1.0 + rs));
}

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

void computeRsi(std::span<const double> prices, std::size_t period, std::vector<double>& out) {
    const std::size_t n = prices.size();
    out.resize(n);

    if (n == 0) {
        return;
    }

    if (period == 0 || period >= n) {
        std::fill(out.begin(), out.end(), kNaN);
        return;
    }

    std::fill_n(out.begin(), period, kNaN);

    double gain_sum = 0.0;
    double loss_sum = 0.0;
    for (std::size_t i = 1; i <= period; ++i) {
        const double delta = prices[i] - prices[i - 1];
        if (delta > 0.0) {
            gain_sum += delta;
        } else if (delta < 0.0) {
            loss_sum -= delta;
        }
    }

    const double inv_period = 1.0 / static_cast<double>(period);
    const double decay = static_cast<double>(period - 1);
    double avg_gain = gain_sum * inv_period;
    double avg_loss = loss_sum * inv_period;
    out[period] = rsiFromAverages(avg_gain, avg_loss);

    for (std::size_t i = period + 1; i < n; ++i) {
        const double delta = prices[i] - prices[i - 1];
        const double gain = (delta > 0.0) ? delta : 0.0;
        const double loss = (delta < 0.0) ? -delta : 0.0;

        avg_gain = (avg_gain * decay + gain) * inv_period;
        avg_loss = (avg_loss * decay + loss) * inv_period;
        out[i] = rsiFromAverages(avg_gain, avg_loss);
    }
}

std::vector<double> computeRsi(std::span<const double> prices, std::size_t period) {
    std::vector<double> out;
    computeRsi(prices, period, out);
    return out;
}

void computeBollingerBands(std::span<const double> prices, std::size_t period,
                           double std_multiplier, BollingerBands& out) {
    const std::size_t n = prices.size();
    out.upper.resize(n);
    out.middle.resize(n);
    out.lower.resize(n);

    if (n == 0) {
        return;
    }

    if (period == 0 || period > n || !std::isfinite(std_multiplier) || std_multiplier < 0.0) {
        std::fill(out.upper.begin(), out.upper.end(), kNaN);
        std::fill(out.middle.begin(), out.middle.end(), kNaN);
        std::fill(out.lower.begin(), out.lower.end(), kNaN);
        return;
    }

    const std::size_t warmup = period - 1;
    std::fill_n(out.upper.begin(), warmup, kNaN);
    std::fill_n(out.middle.begin(), warmup, kNaN);
    std::fill_n(out.lower.begin(), warmup, kNaN);

    // Shift prices by prices[0] to keep squared values well-conditioned for large prices.
    const double base = prices[0];
    const double inv_period = 1.0 / static_cast<double>(period);

    double sum_d = 0.0;
    double sum_d2 = 0.0;
    for (std::size_t i = 0; i < period; ++i) {
        const double d = prices[i] - base;
        sum_d += d;
        sum_d2 += d * d;
    }

    auto writeBand = [&](std::size_t idx) {
        const double mean_d = sum_d * inv_period;
        const double middle = base + mean_d;
        const double variance = std::max(0.0, (sum_d2 * inv_period) - (mean_d * mean_d));
        const double half_width = std_multiplier * std::sqrt(variance);
        out.middle[idx] = middle;
        out.upper[idx] = middle + half_width;
        out.lower[idx] = middle - half_width;
    };

    writeBand(warmup);

    for (std::size_t i = period; i < n; ++i) {
        const double d_add = prices[i] - base;
        const double d_rem = prices[i - period] - base;
        sum_d += d_add - d_rem;
        sum_d2 += (d_add * d_add) - (d_rem * d_rem);
        writeBand(i);
    }
}

BollingerBands computeBollingerBands(std::span<const double> prices, std::size_t period,
                                     double std_multiplier) {
    BollingerBands out;
    computeBollingerBands(prices, period, std_multiplier, out);
    return out;
}

} // namespace chronotape
