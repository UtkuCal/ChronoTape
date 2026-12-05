#include <gtest/gtest.h>

#include <limits>
#include <stdexcept>

#include "chronotape/time_series.hpp"

namespace {

using chronotape::Bar;
using chronotape::TimeSeries;

TEST(TimeSeriesTest, DefaultConstructedIsEmpty) {
    TimeSeries ts;
    EXPECT_TRUE(ts.empty());
    EXPECT_EQ(ts.size(), 0U);
    EXPECT_TRUE(ts.timestamps().empty());
    EXPECT_TRUE(ts.close().empty());
    EXPECT_TRUE(ts.isMonotonicTimestamps());
}

TEST(TimeSeriesTest, PushBarStoresAndRetrievesColumnsConsistently) {
    TimeSeries ts;
    ts.reserve(3);
    EXPECT_GE(ts.capacity(), 3U);

    const Bar b0{1700000000, 100.0, 105.0, 99.0, 104.0, 1250.5};
    const Bar b1{1700003600, 104.0, 108.0, 102.0, 103.5, 980.0};
    const Bar b2{1700007200, 103.5, 110.0, 103.0, 109.25, 2100.0};

    ts.pushBar(b0);
    ts.pushBar(b1);
    ts.pushBar(b2);

    ASSERT_EQ(ts.size(), 3U);
    EXPECT_FALSE(ts.empty());
    EXPECT_EQ(ts.at(0), b0);
    EXPECT_EQ(ts.at(1), b1);
    EXPECT_EQ(ts[2], b2);

    // Verify contiguous SoA column spans
    const auto closes = ts.close();
    ASSERT_EQ(closes.size(), 3U);
    EXPECT_DOUBLE_EQ(closes[0], 104.0);
    EXPECT_DOUBLE_EQ(closes[1], 103.5);
    EXPECT_DOUBLE_EQ(closes[2], 109.25);
    EXPECT_EQ(&closes[1], &closes[0] + 1);
    EXPECT_EQ(&closes[2], &closes[1] + 1);
}

TEST(TimeSeriesTest, OutOfBoundsAtThrows) {
    TimeSeries ts;
    EXPECT_THROW((void)ts.at(0), std::out_of_range);

    ts.pushBar(1700000000, 10.0, 12.0, 9.0, 11.0, 100.0);
    EXPECT_NO_THROW((void)ts.at(0));
    EXPECT_THROW((void)ts.at(1), std::out_of_range);
}

TEST(TimeSeriesTest, ClearResetsSizeButRetainsCapacity) {
    TimeSeries ts;
    ts.reserve(64);
    ts.pushBar(100, 1.0, 2.0, 0.5, 1.5, 10.0);
    ts.pushBar(200, 1.5, 2.5, 1.0, 2.0, 20.0);

    const std::size_t cap_before = ts.capacity();
    ts.clear();

    EXPECT_TRUE(ts.empty());
    EXPECT_EQ(ts.size(), 0U);
    EXPECT_EQ(ts.capacity(), cap_before);
    EXPECT_GE(ts.memoryBytes(), 64U * (sizeof(int64_t) + 5U * sizeof(double)));
}

TEST(TimeSeriesTest, MonotonicTimestampsDetection) {
    TimeSeries strictly_increasing;
    strictly_increasing.pushBar(100, 1.0, 1.0, 1.0, 1.0, 0.0);
    strictly_increasing.pushBar(200, 1.0, 1.0, 1.0, 1.0, 0.0);
    strictly_increasing.pushBar(300, 1.0, 1.0, 1.0, 1.0, 0.0);
    EXPECT_TRUE(strictly_increasing.isMonotonicTimestamps());

    TimeSeries duplicate_ts;
    duplicate_ts.pushBar(100, 1.0, 1.0, 1.0, 1.0, 0.0);
    duplicate_ts.pushBar(100, 1.0, 1.0, 1.0, 1.0, 0.0);
    EXPECT_FALSE(duplicate_ts.isMonotonicTimestamps());

    TimeSeries decreasing_ts;
    decreasing_ts.pushBar(200, 1.0, 1.0, 1.0, 1.0, 0.0);
    decreasing_ts.pushBar(100, 1.0, 1.0, 1.0, 1.0, 0.0);
    EXPECT_FALSE(decreasing_ts.isMonotonicTimestamps());
}

TEST(BarValidationTest, ValidatesFiniteOhlcBoundsAndVolume) {
    EXPECT_TRUE(chronotape::isValidBar(Bar{100, 10.0, 12.0, 9.0, 11.0, 0.0}));
    EXPECT_TRUE(chronotape::isValidBar(Bar{100, 10.0, 10.0, 10.0, 10.0, 50.0}));

    // High < Low
    EXPECT_FALSE(chronotape::isValidBar(Bar{100, 10.0, 8.0, 9.0, 8.5, 10.0}));
    // Open above High
    EXPECT_FALSE(chronotape::isValidBar(Bar{100, 13.0, 12.0, 9.0, 11.0, 10.0}));
    // Close below Low
    EXPECT_FALSE(chronotape::isValidBar(Bar{100, 10.0, 12.0, 9.0, 8.0, 10.0}));
    // Negative volume
    EXPECT_FALSE(chronotape::isValidBar(Bar{100, 10.0, 12.0, 9.0, 11.0, -1.0}));
    // NaN / Infinity
    const double nan = std::numeric_limits<double>::quiet_NaN();
    const double inf = std::numeric_limits<double>::infinity();
    EXPECT_FALSE(chronotape::isValidBar(Bar{100, nan, 12.0, 9.0, 11.0, 10.0}));
    EXPECT_FALSE(chronotape::isValidBar(Bar{100, 10.0, inf, 9.0, 11.0, 10.0}));
}

} // namespace
