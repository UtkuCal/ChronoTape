#include <gtest/gtest.h>

#include <cmath>
#include <limits>
#include <vector>

#include "chronotape/indicators.hpp"

namespace {

using chronotape::BollingerBands;
using chronotape::computeBollingerBands;
using chronotape::computeEma;
using chronotape::computeRsi;
using chronotape::computeSma;

TEST(SmaTest, MatchesHandCalculatedValues) {
    const std::vector<double> prices{10.0, 20.0, 30.0, 40.0, 50.0, 20.0};
    const auto sma = computeSma(prices, 3);

    ASSERT_EQ(sma.size(), prices.size());
    EXPECT_TRUE(std::isnan(sma[0]));
    EXPECT_TRUE(std::isnan(sma[1]));
    EXPECT_NEAR(sma[2], 20.0, 1e-12);
    EXPECT_NEAR(sma[3], 30.0, 1e-12);
    EXPECT_NEAR(sma[4], 40.0, 1e-12);
    EXPECT_NEAR(sma[5], 110.0 / 3.0, 1e-12);
}

TEST(SmaTest, ConstantSeriesRemainsConstant) {
    const std::vector<double> prices(50, 42.5);
    const auto sma = computeSma(prices, 10);

    ASSERT_EQ(sma.size(), 50U);
    for (std::size_t i = 0; i < 9; ++i) {
        EXPECT_TRUE(std::isnan(sma[i]));
    }
    for (std::size_t i = 9; i < 50; ++i) {
        EXPECT_NEAR(sma[i], 42.5, 1e-12);
    }
}

TEST(SmaTest, HandlesEdgeCases) {
    const std::vector<double> prices{5.0, 15.0, 25.0};

    EXPECT_TRUE(computeSma({}, 3).empty());

    const auto p0 = computeSma(prices, 0);
    ASSERT_EQ(p0.size(), 3U);
    for (double v : p0) {
        EXPECT_TRUE(std::isnan(v));
    }

    const auto p1 = computeSma(prices, 1);
    ASSERT_EQ(p1.size(), 3U);
    EXPECT_DOUBLE_EQ(p1[0], 5.0);
    EXPECT_DOUBLE_EQ(p1[1], 15.0);
    EXPECT_DOUBLE_EQ(p1[2], 25.0);

    const auto peq = computeSma(prices, 3);
    EXPECT_TRUE(std::isnan(peq[0]));
    EXPECT_TRUE(std::isnan(peq[1]));
    EXPECT_DOUBLE_EQ(peq[2], 15.0);

    const auto pgt = computeSma(prices, 4);
    for (double v : pgt) {
        EXPECT_TRUE(std::isnan(v));
    }
}

TEST(EmaTest, MatchesHandCalculatedValues) {
    // Period = 4 => alpha = 2 / (4 + 1) = 0.4
    const std::vector<double> prices{10.0, 12.0, 14.0, 16.0, 21.0, 11.0};
    const auto ema = computeEma(prices, 4);

    ASSERT_EQ(ema.size(), prices.size());
    EXPECT_TRUE(std::isnan(ema[0]));
    EXPECT_TRUE(std::isnan(ema[1]));
    EXPECT_TRUE(std::isnan(ema[2]));

    EXPECT_NEAR(ema[3], 13.0, 1e-12);
    EXPECT_NEAR(ema[4], 16.2, 1e-12);
    EXPECT_NEAR(ema[5], 14.12, 1e-12);
}

TEST(EmaTest, HandlesEdgeCases) {
    const std::vector<double> prices{2.0, 4.0, 8.0};

    EXPECT_TRUE(computeEma({}, 3).empty());

    const auto p0 = computeEma(prices, 0);
    for (double v : p0) {
        EXPECT_TRUE(std::isnan(v));
    }

    const auto p1 = computeEma(prices, 1);
    EXPECT_DOUBLE_EQ(p1[0], 2.0);
    EXPECT_DOUBLE_EQ(p1[1], 4.0);
    EXPECT_DOUBLE_EQ(p1[2], 8.0);

    const auto pgt = computeEma(prices, 5);
    for (double v : pgt) {
        EXPECT_TRUE(std::isnan(v));
    }
}

TEST(RsiTest, MatchesHandCalculatedWilderValues) {
    // Deltas: +2, -1, +3, -2, +2 (period = 3)
    const std::vector<double> prices{10.0, 12.0, 11.0, 14.0, 12.0, 14.0};
    const auto rsi = computeRsi(prices, 3);

    ASSERT_EQ(rsi.size(), prices.size());
    EXPECT_TRUE(std::isnan(rsi[0]));
    EXPECT_TRUE(std::isnan(rsi[1]));
    EXPECT_TRUE(std::isnan(rsi[2]));

    // Index 3: avg_gain = (2 + 0 + 3)/3 = 5/3, avg_loss = (0 + 1 + 0)/3 = 1/3 => RS = 5
    // RSI = 100 - 100 / 6 = 83.333333...
    EXPECT_NEAR(rsi[3], 100.0 - 100.0 / 6.0, 1e-10);

    // Index 4 (delta = -2): avg_gain = (5/3 * 2 + 0)/3 = 10/9, avg_loss = (1/3 * 2 + 2)/3 = 8/9
    // RS = 10/8 = 1.25 => RSI = 100 - 100 / 2.25 = 55.555555...
    EXPECT_NEAR(rsi[4], 100.0 - 100.0 / 2.25, 1e-10);

    // Index 5 (delta = +2): avg_gain = (10/9 * 2 + 2)/3 = 38/27, avg_loss = (8/9 * 2 + 0)/3 = 16/27
    // RS = 38/16 = 2.375 => RSI = 100 - 100 / 3.375
    EXPECT_NEAR(rsi[5], 100.0 - 100.0 / 3.375, 1e-10);
}

TEST(RsiTest, BoundaryConditionsPureUpDownAndFlat) {
    const std::vector<double> rising{1.0, 2.0, 3.0, 4.0, 5.0};
    const auto rsi_up = computeRsi(rising, 3);
    EXPECT_DOUBLE_EQ(rsi_up[3], 100.0);
    EXPECT_DOUBLE_EQ(rsi_up[4], 100.0);

    const std::vector<double> falling{5.0, 4.0, 3.0, 2.0, 1.0};
    const auto rsi_down = computeRsi(falling, 3);
    EXPECT_DOUBLE_EQ(rsi_down[3], 0.0);
    EXPECT_DOUBLE_EQ(rsi_down[4], 0.0);

    const std::vector<double> flat{10.0, 10.0, 10.0, 10.0, 10.0};
    const auto rsi_flat = computeRsi(flat, 3);
    EXPECT_DOUBLE_EQ(rsi_flat[3], 50.0);
    EXPECT_DOUBLE_EQ(rsi_flat[4], 50.0);
}

TEST(RsiTest, HandlesEdgeCases) {
    EXPECT_TRUE(computeRsi({}, 14).empty());

    const std::vector<double> prices{10.0, 12.0, 11.0};
    for (double v : computeRsi(prices, 0)) {
        EXPECT_TRUE(std::isnan(v));
    }
    // Period == size -> insufficient bars (needs period + 1)
    for (double v : computeRsi(prices, 3)) {
        EXPECT_TRUE(std::isnan(v));
    }
}

TEST(BollingerTest, MatchesHandCalculatedValues) {
    // Window [10, 20, 30]: mean = 20, pop_var = ((100 + 0 + 100)/3) = 200/3, std = sqrt(200/3)
    // Window [20, 30, 40]: mean = 30, std = sqrt(200/3)
    const std::vector<double> prices{10.0, 20.0, 30.0, 40.0};
    const auto bb = computeBollingerBands(prices, 3, 2.0);

    ASSERT_EQ(bb.middle.size(), 4U);
    EXPECT_TRUE(std::isnan(bb.middle[0]));
    EXPECT_TRUE(std::isnan(bb.upper[1]));
    EXPECT_TRUE(std::isnan(bb.lower[1]));

    const double expected_std = std::sqrt(200.0 / 3.0);
    EXPECT_NEAR(bb.middle[2], 20.0, 1e-12);
    EXPECT_NEAR(bb.upper[2], 20.0 + 2.0 * expected_std, 1e-12);
    EXPECT_NEAR(bb.lower[2], 20.0 - 2.0 * expected_std, 1e-12);

    EXPECT_NEAR(bb.middle[3], 30.0, 1e-12);
    EXPECT_NEAR(bb.upper[3], 30.0 + 2.0 * expected_std, 1e-12);
    EXPECT_NEAR(bb.lower[3], 30.0 - 2.0 * expected_std, 1e-12);
}

TEST(BollingerTest, LargeConstantPricesStayNumericallyStable) {
    const std::vector<double> prices(100, 100000.25);
    const auto bb = computeBollingerBands(prices, 20, 2.0);

    for (std::size_t i = 19; i < 100; ++i) {
        EXPECT_NEAR(bb.middle[i], 100000.25, 1e-12);
        EXPECT_NEAR(bb.upper[i], 100000.25, 1e-12);
        EXPECT_NEAR(bb.lower[i], 100000.25, 1e-12);
    }
}

TEST(BollingerTest, HandlesEdgeCases) {
    const std::vector<double> prices{10.0, 20.0, 30.0};

    const auto empty_bb = computeBollingerBands({}, 3, 2.0);
    EXPECT_TRUE(empty_bb.middle.empty());

    const auto bad_mult = computeBollingerBands(prices, 2, -1.0);
    for (double v : bad_mult.upper) {
        EXPECT_TRUE(std::isnan(v));
    }

    const auto nan_mult =
        computeBollingerBands(prices, 2, std::numeric_limits<double>::quiet_NaN());
    for (double v : nan_mult.lower) {
        EXPECT_TRUE(std::isnan(v));
    }

    // Period == 1 -> std = 0 -> upper == middle == lower == price
    const auto p1 = computeBollingerBands(prices, 1, 2.0);
    EXPECT_DOUBLE_EQ(p1.middle[1], 20.0);
    EXPECT_DOUBLE_EQ(p1.upper[1], 20.0);
    EXPECT_DOUBLE_EQ(p1.lower[1], 20.0);
}

TEST(IndicatorBufferReuseTest, ReusesAllocatedMemoryWithoutReallocation) {
    const std::vector<double> prices{10.0, 11.0, 12.0, 13.0, 14.0, 15.0, 16.0, 17.0};
    std::vector<double> scratch;
    scratch.reserve(64);
    const double* initial_ptr = scratch.data();
    const std::size_t initial_cap = scratch.capacity();

    computeSma(prices, 3, scratch);
    EXPECT_EQ(scratch.data(), initial_ptr);
    EXPECT_EQ(scratch.capacity(), initial_cap);
    EXPECT_NEAR(scratch[2], 11.0, 1e-12);

    computeEma(prices, 4, scratch);
    EXPECT_EQ(scratch.data(), initial_ptr);
    EXPECT_EQ(scratch.capacity(), initial_cap);
    EXPECT_NEAR(scratch[3], 11.5, 1e-12);

    computeRsi(prices, 3, scratch);
    EXPECT_EQ(scratch.data(), initial_ptr);
    EXPECT_EQ(scratch.capacity(), initial_cap);
    EXPECT_DOUBLE_EQ(scratch[3], 100.0);

    BollingerBands bb;
    bb.upper.reserve(64);
    bb.middle.reserve(64);
    bb.lower.reserve(64);
    const double* upper_ptr = bb.upper.data();
    computeBollingerBands(prices, 3, 2.0, bb);
    EXPECT_EQ(bb.upper.data(), upper_ptr);
}

} // namespace
