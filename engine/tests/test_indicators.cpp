#include <gtest/gtest.h>

#include <cmath>
#include <vector>

#include "chronotape/indicators.hpp"

namespace {

using chronotape::computeEma;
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

    // Empty series
    EXPECT_TRUE(computeSma({}, 3).empty());

    // Period == 0 -> all NaN
    const auto p0 = computeSma(prices, 0);
    ASSERT_EQ(p0.size(), 3U);
    for (double v : p0) {
        EXPECT_TRUE(std::isnan(v));
    }

    // Period == 1 -> identical to input
    const auto p1 = computeSma(prices, 1);
    ASSERT_EQ(p1.size(), 3U);
    EXPECT_DOUBLE_EQ(p1[0], 5.0);
    EXPECT_DOUBLE_EQ(p1[1], 15.0);
    EXPECT_DOUBLE_EQ(p1[2], 25.0);

    // Period == size -> only last element valid
    const auto peq = computeSma(prices, 3);
    EXPECT_TRUE(std::isnan(peq[0]));
    EXPECT_TRUE(std::isnan(peq[1]));
    EXPECT_DOUBLE_EQ(peq[2], 15.0);

    // Period > size -> all NaN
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

    // Seed at index 3 = (10 + 12 + 14 + 16) / 4 = 13.0
    EXPECT_NEAR(ema[3], 13.0, 1e-12);
    // Index 4 = 13.0 + 0.4 * (21.0 - 13.0) = 16.2
    EXPECT_NEAR(ema[4], 16.2, 1e-12);
    // Index 5 = 16.2 + 0.4 * (11.0 - 16.2) = 14.12
    EXPECT_NEAR(ema[5], 14.12, 1e-12);
}

TEST(EmaTest, HandlesEdgeCases) {
    const std::vector<double> prices{2.0, 4.0, 8.0};

    EXPECT_TRUE(computeEma({}, 3).empty());

    const auto p0 = computeEma(prices, 0);
    for (double v : p0) {
        EXPECT_TRUE(std::isnan(v));
    }

    // Period == 1 => alpha = 1.0 => identical to input
    const auto p1 = computeEma(prices, 1);
    EXPECT_DOUBLE_EQ(p1[0], 2.0);
    EXPECT_DOUBLE_EQ(p1[1], 4.0);
    EXPECT_DOUBLE_EQ(p1[2], 8.0);

    const auto pgt = computeEma(prices, 5);
    for (double v : pgt) {
        EXPECT_TRUE(std::isnan(v));
    }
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
}

} // namespace
