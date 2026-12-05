#include <gtest/gtest.h>

#include <cmath>
#include <cstdio>
#include <vector>

#include "chronotape/backtester.hpp"
#include "chronotape/optimizer.hpp"

namespace {

using chronotape::GridParam;
using chronotape::GridSearchConfig;
using chronotape::OptimizationMetric;
using chronotape::runBacktest;
using chronotape::runGridSearch;
using chronotape::StrategyConfig;
using chronotape::StrategyType;
using chronotape::TimeSeries;

TimeSeries makeOscillatingSeries(std::size_t count) {
    TimeSeries ts;
    ts.reserve(count);
    for (std::size_t i = 0; i < count; ++i) {
        const double t = static_cast<double>(i);
        const double base = 100.0 + 0.02 * t + 12.0 * std::sin(t * 0.18) + 4.0 * std::cos(t * 0.07);
        const double open = base;
        const double close = base + 1.5 * std::sin(t * 0.5);
        const double high = std::max(open, close) + 1.5;
        const double low = std::min(open, close) - 1.5;
        ts.pushBar(1700000000 + static_cast<int64_t>(i) * 3600, open, high, low, close, 500.0);
    }
    return ts;
}

TEST(OptimizerTest, RejectsInvalidGridConfigsAndShortSeries) {
    TimeSeries short_ts;
    short_ts.pushBar(100, 10.0, 11.0, 9.0, 10.0, 10.0);

    GridSearchConfig cfg;
    cfg.x_param = GridParam::FastPeriod;
    cfg.x_values = {2.0, 4.0};
    cfg.y_param = GridParam::SlowPeriod;
    cfg.y_values = {5.0, 10.0};
    EXPECT_FALSE(runGridSearch(short_ts, cfg).ok);

    const TimeSeries ts = makeOscillatingSeries(50);

    GridSearchConfig empty_axis = cfg;
    empty_axis.x_values.clear();
    EXPECT_FALSE(runGridSearch(ts, empty_axis).ok);

    GridSearchConfig same_axis = cfg;
    same_axis.y_param = GridParam::FastPeriod;
    EXPECT_FALSE(runGridSearch(ts, same_axis).ok);
}

TEST(OptimizerTest, SkipsInvalidCellsAndMatchesStandaloneBacktests) {
    const TimeSeries ts = makeOscillatingSeries(200);

    GridSearchConfig cfg;
    cfg.base_config.type = StrategyType::MaCrossover;
    cfg.base_config.commission_rate = 0.001;
    cfg.base_config.slippage_rate = 0.0005;
    cfg.x_param = GridParam::FastPeriod;
    cfg.x_values = {5.0, 10.0, 15.0};
    cfg.y_param = GridParam::SlowPeriod;
    cfg.y_values = {8.0, 15.0, 25.0};
    cfg.metric = OptimizationMetric::NetReturnPct;

    const auto grid = runGridSearch(ts, cfg);
    ASSERT_TRUE(grid.ok) << grid.error_message;
    ASSERT_EQ(grid.rows, 3U);
    ASSERT_EQ(grid.cols, 3U);
    ASSERT_EQ(grid.scores.size(), 9U);

    // Invalid pairs where fast >= slow:
    // (r=0, slow=8):  fast=10 (c=1), fast=15 (c=2) -> 2 skipped
    // (r=1, slow=15): fast=15 (c=2)                -> 1 skipped
    // Total: 6 valid, 3 skipped
    EXPECT_EQ(grid.valid_evaluations, 6U);
    EXPECT_EQ(grid.skipped_evaluations, 3U);
    EXPECT_TRUE(std::isnan(grid.scores[0 * 3 + 1]));
    EXPECT_TRUE(std::isnan(grid.scores[0 * 3 + 2]));
    EXPECT_TRUE(std::isnan(grid.scores[1 * 3 + 2]));

    // Every valid cell must match standalone runBacktest bit-accurately.
    double expected_best = -1e18;
    for (std::size_t r = 0; r < grid.rows; ++r) {
        for (std::size_t c = 0; c < grid.cols; ++c) {
            const int fast = static_cast<int>(cfg.x_values[c]);
            const int slow = static_cast<int>(cfg.y_values[r]);
            if (fast >= slow) {
                continue;
            }
            StrategyConfig single = cfg.base_config;
            single.fast_period = fast;
            single.slow_period = slow;
            const auto res = runBacktest(ts, single);
            ASSERT_TRUE(res.ok);

            const double score = grid.scores[r * grid.cols + c];
            EXPECT_DOUBLE_EQ(score, res.metrics.net_return_pct);
            if (score > expected_best) {
                expected_best = score;
            }
        }
    }

    ASSERT_TRUE(grid.has_best);
    EXPECT_DOUBLE_EQ(grid.best_score, expected_best);
    EXPECT_DOUBLE_EQ(grid.scores[grid.best_row * grid.cols + grid.best_col], grid.best_score);
}

TEST(OptimizerTest, SupportsDifferentMetricsAndRiskAxes) {
    const TimeSeries ts = makeOscillatingSeries(250);

    GridSearchConfig cfg;
    cfg.base_config.type = StrategyType::MaCrossover;
    cfg.base_config.fast_period = 5;
    cfg.base_config.slow_period = 18;
    cfg.x_param = GridParam::StopLossPct;
    cfg.x_values = {0.0, 0.02, 0.05};
    cfg.y_param = GridParam::TakeProfitPct;
    cfg.y_values = {0.0, 0.04, 0.08};
    cfg.metric = OptimizationMetric::SharpeRatio;

    const auto grid = runGridSearch(ts, cfg);
    ASSERT_TRUE(grid.ok) << grid.error_message;
    EXPECT_EQ(grid.valid_evaluations, 9U);
    EXPECT_EQ(grid.skipped_evaluations, 0U);
    ASSERT_TRUE(grid.has_best);

    const auto best_check = runBacktest(ts, grid.best_config);
    ASSERT_TRUE(best_check.ok);
    EXPECT_DOUBLE_EQ(grid.best_score, best_check.metrics.sharpe_ratio);
}

TEST(OptimizerTest, HandlesAllInvalidCombinationsGracefully) {
    const TimeSeries ts = makeOscillatingSeries(50);

    GridSearchConfig cfg;
    cfg.base_config.type = StrategyType::MaCrossover;
    cfg.x_param = GridParam::FastPeriod;
    cfg.x_values = {20.0, 30.0};
    cfg.y_param = GridParam::SlowPeriod;
    cfg.y_values = {5.0, 10.0}; // All slow <= fast

    const auto grid = runGridSearch(ts, cfg);
    ASSERT_TRUE(grid.ok);
    EXPECT_FALSE(grid.has_best);
    EXPECT_EQ(grid.valid_evaluations, 0U);
    EXPECT_EQ(grid.skipped_evaluations, 4U);
    for (double s : grid.scores) {
        EXPECT_TRUE(std::isnan(s));
    }
}

TEST(OptimizerTest, Sweeps400CombinationsEfficiently) {
    const TimeSeries ts = makeOscillatingSeries(20'000);

    GridSearchConfig cfg;
    cfg.base_config.type = StrategyType::MaCrossover;
    cfg.x_param = GridParam::FastPeriod;
    cfg.y_param = GridParam::SlowPeriod;
    for (int i = 0; i < 20; ++i) {
        cfg.x_values.push_back(static_cast<double>(5 + i * 2));   // 5..43
        cfg.y_values.push_back(static_cast<double>(15 + i * 4));  // 15..91
    }

    const auto grid = runGridSearch(ts, cfg);
    ASSERT_TRUE(grid.ok) << grid.error_message;
    EXPECT_EQ(grid.rows * grid.cols, 400U);
    EXPECT_GT(grid.valid_evaluations, 250U);
    EXPECT_TRUE(grid.has_best);
    std::printf("[Info] 20x20 GridSearch (%zu valid / 400 cells) on 20k bars in %.2f ms\n",
                grid.valid_evaluations, grid.compute_time_ms);
}

} // namespace
