#include <gtest/gtest.h>

#include <cmath>
#include <vector>

#include "chronotape/backtester.hpp"

namespace {

using chronotape::Bar;
using chronotape::ExitReason;
using chronotape::runBacktest;
using chronotape::StrategyConfig;
using chronotape::StrategyType;
using chronotape::TimeSeries;

TimeSeries makeSeriesFromBars(const std::vector<Bar>& bars) {
    TimeSeries ts;
    ts.reserve(bars.size());
    for (const auto& b : bars) {
        ts.pushBar(b);
    }
    return ts;
}

TEST(BacktesterTest, RejectsInvalidConfigsAndShortSeries) {
    TimeSeries short_ts;
    short_ts.pushBar(100, 10.0, 11.0, 9.0, 10.5, 100.0);

    StrategyConfig valid_cfg;
    valid_cfg.fast_period = 2;
    valid_cfg.slow_period = 3;
    EXPECT_FALSE(runBacktest(short_ts, valid_cfg).ok);

    TimeSeries ts = makeSeriesFromBars({
        {100, 10.0, 11.0, 9.0, 10.0, 100.0},
        {200, 10.0, 11.0, 9.0, 10.0, 100.0},
        {300, 10.0, 11.0, 9.0, 10.0, 100.0},
    });

    StrategyConfig bad_ma = valid_cfg;
    bad_ma.fast_period = 5;
    bad_ma.slow_period = 5;
    EXPECT_FALSE(runBacktest(ts, bad_ma).ok);

    StrategyConfig bad_cap = valid_cfg;
    bad_cap.initial_capital = 0.0;
    EXPECT_FALSE(runBacktest(ts, bad_cap).ok);

    StrategyConfig bad_fee = valid_cfg;
    bad_fee.commission_rate = 1.0;
    EXPECT_FALSE(runBacktest(ts, bad_fee).ok);

    StrategyConfig bad_rsi;
    bad_rsi.type = StrategyType::RsiReversion;
    bad_rsi.threshold_low = 70.0;
    bad_rsi.threshold_high = 30.0;
    EXPECT_FALSE(runBacktest(ts, bad_rsi).ok);

    StrategyConfig bad_bb;
    bad_bb.type = StrategyType::BollingerBreakout;
    bad_bb.fast_period = 1;
    EXPECT_FALSE(runBacktest(ts, bad_bb).ok);
}

TEST(BacktesterTest, MaCrossoverExecutesOnNextBarOpenWithoutLookAhead) {
    // fast=2, slow=3
    // i=2: close=80  -> fast=85,  slow=90   (fast <= slow)
    // i=3: close=110 -> fast=95,  slow=93.3 (Buy signal at bar 3 close)
    // i=4: open=112  -> Buy executes here!  (fast=115, slow=103.3)
    // i=5: close=70  -> fast=95,  slow=100  (Sell signal at bar 5 close)
    // i=6: open=68   -> Sell executes here!
    const TimeSeries ts = makeSeriesFromBars({
        {100, 100.0, 102.0, 98.0, 100.0, 10.0},
        {200, 95.0, 96.0, 88.0, 90.0, 10.0},
        {300, 85.0, 86.0, 79.0, 80.0, 10.0},
        {400, 82.0, 112.0, 81.0, 110.0, 10.0},
        {500, 112.0, 122.0, 110.0, 120.0, 10.0},
        {600, 120.0, 121.0, 69.0, 70.0, 10.0},
        {700, 68.0, 70.0, 64.0, 65.0, 10.0},
    });

    StrategyConfig cfg;
    cfg.type = StrategyType::MaCrossover;
    cfg.fast_period = 2;
    cfg.slow_period = 3;
    cfg.initial_capital = 1000.0;
    cfg.commission_rate = 0.0;
    cfg.slippage_rate = 0.0;

    const auto res = runBacktest(ts, cfg);
    ASSERT_TRUE(res.ok) << res.error_message;
    ASSERT_EQ(res.trades.size(), 1U);

    const auto& tr = res.trades[0];
    EXPECT_EQ(tr.entry_index, 4U);
    EXPECT_DOUBLE_EQ(tr.entry_price, 112.0);
    EXPECT_EQ(tr.exit_index, 6U);
    EXPECT_DOUBLE_EQ(tr.exit_price, 68.0);
    EXPECT_EQ(tr.exit_reason, ExitReason::Signal);

    const double expected_final = 1000.0 * (68.0 / 112.0);
    EXPECT_NEAR(res.metrics.final_equity, expected_final, 1e-9);
    EXPECT_NEAR(tr.pnl, expected_final - 1000.0, 1e-9);
}

TEST(BacktesterTest, AppliesCommissionAndSlippageAccurately) {
    const TimeSeries ts = makeSeriesFromBars({
        {100, 100.0, 102.0, 98.0, 100.0, 10.0},
        {200, 95.0, 96.0, 88.0, 90.0, 10.0},
        {300, 85.0, 86.0, 79.0, 80.0, 10.0},
        {400, 82.0, 112.0, 81.0, 110.0, 10.0},
        {500, 112.0, 122.0, 110.0, 120.0, 10.0},
        {600, 120.0, 121.0, 69.0, 70.0, 10.0},
        {700, 68.0, 70.0, 64.0, 65.0, 10.0},
    });

    StrategyConfig cfg;
    cfg.type = StrategyType::MaCrossover;
    cfg.fast_period = 2;
    cfg.slow_period = 3;
    cfg.initial_capital = 1000.0;
    cfg.commission_rate = 0.01;  // 1%
    cfg.slippage_rate = 0.005;   // 0.5%

    const auto res = runBacktest(ts, cfg);
    ASSERT_TRUE(res.ok) << res.error_message;
    ASSERT_EQ(res.trades.size(), 1U);

    const double expected_entry = 112.0 * 1.005;
    const double expected_qty = 1000.0 / (expected_entry * 1.01);
    const double expected_exit = 68.0 * 0.995;
    const double expected_final = expected_qty * expected_exit * 0.99;

    EXPECT_NEAR(res.trades[0].entry_price, expected_entry, 1e-12);
    EXPECT_NEAR(res.trades[0].exit_price, expected_exit, 1e-12);
    EXPECT_NEAR(res.trades[0].quantity, expected_qty, 1e-12);
    EXPECT_NEAR(res.metrics.final_equity, expected_final, 1e-9);
    EXPECT_NEAR(res.trades[0].pnl, expected_final - 1000.0, 1e-9);
}

TEST(BacktesterTest, StopLossTakesPriorityOverTakeProfitOnSameBar) {
    // Entry at bar 4 open = 100.0. SL = 5% (95.0), TP = 10% (110.0).
    // Bar 5 hits both low=90 and high=115 -> conservative rule must choose StopLoss at 95.0.
    const TimeSeries ts = makeSeriesFromBars({
        {100, 100.0, 100.0, 100.0, 100.0, 10.0},
        {200, 90.0, 90.0, 90.0, 90.0, 10.0},
        {300, 80.0, 80.0, 80.0, 80.0, 10.0},
        {400, 100.0, 110.0, 95.0, 110.0, 10.0}, // Buy signal at close
        {500, 100.0, 102.0, 98.0, 101.0, 10.0}, // Entry at open = 100.0
        {600, 101.0, 115.0, 90.0, 108.0, 10.0}, // Both SL & TP breached
        {700, 108.0, 110.0, 107.0, 109.0, 10.0},
    });

    StrategyConfig cfg;
    cfg.type = StrategyType::MaCrossover;
    cfg.fast_period = 2;
    cfg.slow_period = 3;
    cfg.initial_capital = 1000.0;
    cfg.commission_rate = 0.0;
    cfg.slippage_rate = 0.0;
    cfg.stop_loss_pct = 0.05;
    cfg.take_profit_pct = 0.10;

    const auto res = runBacktest(ts, cfg);
    ASSERT_TRUE(res.ok) << res.error_message;
    ASSERT_EQ(res.trades.size(), 1U);
    EXPECT_EQ(res.trades[0].exit_index, 5U);
    EXPECT_EQ(res.trades[0].exit_reason, ExitReason::StopLoss);
    EXPECT_NEAR(res.trades[0].exit_price, 95.0, 1e-12);
    EXPECT_NEAR(res.metrics.final_equity, 950.0, 1e-9);
}

TEST(BacktesterTest, TakeProfitTriggersCleanly) {
    const TimeSeries ts = makeSeriesFromBars({
        {100, 100.0, 100.0, 100.0, 100.0, 10.0},
        {200, 90.0, 90.0, 90.0, 90.0, 10.0},
        {300, 80.0, 80.0, 80.0, 80.0, 10.0},
        {400, 100.0, 110.0, 95.0, 110.0, 10.0}, // Buy signal at close
        {500, 100.0, 102.0, 98.0, 101.0, 10.0}, // Entry at open = 100.0
        {600, 101.0, 114.0, 99.0, 108.0, 10.0}, // Only TP breached (>= 110)
        {700, 108.0, 110.0, 107.0, 109.0, 10.0},
    });

    StrategyConfig cfg;
    cfg.type = StrategyType::MaCrossover;
    cfg.fast_period = 2;
    cfg.slow_period = 3;
    cfg.initial_capital = 1000.0;
    cfg.commission_rate = 0.0;
    cfg.slippage_rate = 0.0;
    cfg.stop_loss_pct = 0.05;
    cfg.take_profit_pct = 0.10;

    const auto res = runBacktest(ts, cfg);
    ASSERT_TRUE(res.ok) << res.error_message;
    ASSERT_EQ(res.trades.size(), 1U);
    EXPECT_EQ(res.trades[0].exit_index, 5U);
    EXPECT_EQ(res.trades[0].exit_reason, ExitReason::TakeProfit);
    EXPECT_NEAR(res.trades[0].exit_price, 110.0, 1e-12);
    EXPECT_NEAR(res.metrics.final_equity, 1100.0, 1e-9);
}

TEST(BacktesterTest, OpenPositionClosesAtEndOfData) {
    const TimeSeries ts = makeSeriesFromBars({
        {100, 100.0, 100.0, 100.0, 100.0, 10.0},
        {200, 90.0, 90.0, 90.0, 90.0, 10.0},
        {300, 80.0, 80.0, 80.0, 80.0, 10.0},
        {400, 100.0, 110.0, 95.0, 110.0, 10.0}, // Buy signal
        {500, 100.0, 125.0, 99.0, 120.0, 10.0}, // Entry at open = 100.0
        {600, 120.0, 155.0, 118.0, 150.0, 10.0}, // Final bar -> EndOfData close at 150.0
    });

    StrategyConfig cfg;
    cfg.type = StrategyType::MaCrossover;
    cfg.fast_period = 2;
    cfg.slow_period = 3;
    cfg.initial_capital = 1000.0;
    cfg.commission_rate = 0.0;
    cfg.slippage_rate = 0.0;

    const auto res = runBacktest(ts, cfg);
    ASSERT_TRUE(res.ok) << res.error_message;
    ASSERT_EQ(res.trades.size(), 1U);
    EXPECT_EQ(res.trades[0].exit_index, 5U);
    EXPECT_EQ(res.trades[0].exit_reason, ExitReason::EndOfData);
    EXPECT_DOUBLE_EQ(res.trades[0].exit_price, 150.0);
    EXPECT_NEAR(res.metrics.final_equity, 1500.0, 1e-9);
}

TEST(BacktesterTest, RsiAndBollingerStrategiesGenerateExpectedTrades) {
    // Sharp drop (RSI -> 0 -> Buy), followed by sharp rally (RSI -> high -> Sell)
    const TimeSeries rsi_ts = makeSeriesFromBars({
        {100, 100.0, 100.0, 100.0, 100.0, 10.0},
        {200, 90.0, 90.0, 90.0, 90.0, 10.0},
        {300, 80.0, 80.0, 80.0, 80.0, 10.0},
        {400, 70.0, 70.0, 70.0, 70.0, 10.0},   // RSI(3)=0 -> Buy signal
        {500, 70.0, 100.0, 70.0, 100.0, 10.0}, // Entry at 70
        {600, 100.0, 130.0, 100.0, 130.0, 10.0},
        {700, 130.0, 160.0, 130.0, 160.0, 10.0}, // High RSI -> Sell signal
        {800, 160.0, 165.0, 155.0, 162.0, 10.0}, // Exit at 160
    });

    StrategyConfig rsi_cfg;
    rsi_cfg.type = StrategyType::RsiReversion;
    rsi_cfg.fast_period = 3;
    rsi_cfg.threshold_low = 25.0;
    rsi_cfg.threshold_high = 75.0;
    rsi_cfg.commission_rate = 0.0;
    rsi_cfg.slippage_rate = 0.0;

    const auto rsi_res = runBacktest(rsi_ts, rsi_cfg);
    ASSERT_TRUE(rsi_res.ok) << rsi_res.error_message;
    ASSERT_GE(rsi_res.trades.size(), 1U);
    EXPECT_GT(rsi_res.metrics.final_equity, rsi_cfg.initial_capital);

    // Bollinger Breakout: flat -> spike above upper band -> crash below lower band
    const TimeSeries bb_ts = makeSeriesFromBars({
        {100, 100.0, 100.0, 100.0, 100.0, 10.0},
        {200, 100.0, 100.0, 100.0, 100.0, 10.0},
        {300, 100.0, 101.0, 99.0, 100.0, 10.0},
        {400, 100.0, 125.0, 100.0, 125.0, 10.0}, // Above upper band -> Buy
        {500, 125.0, 130.0, 124.0, 126.0, 10.0}, // Entry
        {600, 126.0, 126.0, 80.0, 80.0, 10.0},   // Below lower band -> Sell
        {700, 82.0, 85.0, 80.0, 84.0, 10.0},     // Exit
    });

    StrategyConfig bb_cfg;
    bb_cfg.type = StrategyType::BollingerBreakout;
    bb_cfg.fast_period = 3;
    bb_cfg.bb_std_dev = 1.0;
    bb_cfg.commission_rate = 0.0;
    bb_cfg.slippage_rate = 0.0;

    const auto bb_res = runBacktest(bb_ts, bb_cfg);
    ASSERT_TRUE(bb_res.ok) << bb_res.error_message;
    ASSERT_EQ(bb_res.trades.size(), 1U);
    EXPECT_EQ(bb_res.trades[0].entry_index, 4U);
    EXPECT_EQ(bb_res.trades[0].exit_index, 6U);
}

TEST(BacktesterTest, ZeroTradesPreservesInitialCapital) {
    TimeSeries flat;
    for (int i = 0; i < 30; ++i) {
        flat.pushBar(1000 + i * 60, 100.0, 100.0, 100.0, 100.0, 50.0);
    }

    StrategyConfig cfg;
    cfg.type = StrategyType::MaCrossover;
    cfg.fast_period = 5;
    cfg.slow_period = 10;
    cfg.initial_capital = 12345.67;

    const auto res = runBacktest(flat, cfg);
    ASSERT_TRUE(res.ok) << res.error_message;
    EXPECT_TRUE(res.trades.empty());
    EXPECT_EQ(res.metrics.total_trades, 0U);
    EXPECT_DOUBLE_EQ(res.metrics.final_equity, 12345.67);
}

} // namespace
