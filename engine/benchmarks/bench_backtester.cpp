#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

#include "chronotape/backtester.hpp"
#include "chronotape/csv_parser.hpp"
#include "chronotape/indicators.hpp"
#include "chronotape/optimizer.hpp"
#include "chronotape/time_series.hpp"

namespace {

using chronotape::BollingerBands;
using chronotape::GridParam;
using chronotape::GridSearchConfig;
using chronotape::StrategyConfig;
using chronotape::StrategyScratch;
using chronotape::StrategyType;
using chronotape::TimeSeries;

// Volatile sink prevents dead-code elimination of benchmark outputs under -O3.
volatile double g_sink = 0.0;

struct BenchStats {
    double median_ms = 0.0;
    double p95_ms = 0.0;
    double p99_ms = 0.0;
};

template <typename Fn>
BenchStats measure(int warmup_runs, int measured_runs, Fn&& fn) {
    for (int i = 0; i < warmup_runs; ++i) {
        fn();
    }

    std::vector<double> samples;
    samples.reserve(static_cast<std::size_t>(measured_runs));
    for (int i = 0; i < measured_runs; ++i) {
        const auto t0 = std::chrono::steady_clock::now();
        fn();
        const auto t1 = std::chrono::steady_clock::now();
        samples.push_back(std::chrono::duration<double, std::milli>(t1 - t0).count());
    }

    std::sort(samples.begin(), samples.end());
    auto pct = [&](double p) {
        const std::size_t idx = static_cast<std::size_t>(
            std::min<double>(static_cast<double>(samples.size() - 1),
                             std::floor(p * static_cast<double>(samples.size()))));
        return samples[idx];
    };

    return BenchStats{
        .median_ms = pct(0.50),
        .p95_ms = pct(0.95),
        .p99_ms = pct(0.99),
    };
}

TimeSeries generateSyntheticSeries(std::size_t n) {
    TimeSeries ts;
    ts.reserve(n);
    double price = 45000.0;
    for (std::size_t i = 0; i < n; ++i) {
        const double t = static_cast<double>(i);
        const double delta = 25.0 * std::sin(t * 0.017) + 12.0 * std::cos(t * 0.071) +
                             5.0 * std::sin(t * 0.31);
        const double open = price;
        const double close = std::max(100.0, price + delta);
        const double high = std::max(open, close) + 18.0;
        const double low = std::max(50.0, std::min(open, close) - 18.0);
        ts.pushBar(1700000000 + static_cast<int64_t>(i) * 60, open, high, low, close, 125.0);
        price = close;
    }
    return ts;
}

std::string serializeSeriesToCsv(const TimeSeries& ts) {
    std::string csv;
    csv.reserve(ts.size() * 54);
    csv += "timestamp,open,high,low,close,volume\n";

    char buf[128];
    const auto timestamps = ts.timestamps();
    const auto opens = ts.open();
    const auto highs = ts.high();
    const auto lows = ts.low();
    const auto closes = ts.close();
    const auto volumes = ts.volume();

    for (std::size_t i = 0; i < ts.size(); ++i) {
        const int len = std::snprintf(buf, sizeof(buf), "%lld,%.2f,%.2f,%.2f,%.2f,%.2f\n",
                                      static_cast<long long>(timestamps[i]), opens[i], highs[i],
                                      lows[i], closes[i], volumes[i]);
        csv.append(buf, static_cast<std::size_t>(len));
    }
    return csv;
}

void printRow(const char* name, std::size_t workload_units, const BenchStats& st) {
    const double throughput_m =
        (st.median_ms > 0.0) ? (static_cast<double>(workload_units) / (st.median_ms * 1000.0))
                             : 0.0;
    std::cout << "| " << std::left << std::setw(38) << name << " | " << std::right << std::fixed
              << std::setprecision(2) << std::setw(9) << st.median_ms << " | " << std::setw(9)
              << st.p95_ms << " | " << std::setw(9) << st.p99_ms << " | " << std::setw(11)
              << throughput_m << " |\n";
}

} // namespace

int main() {
    std::cout << "ChronoTape Native Benchmark Suite (5 warmup / 50 measured runs)\n\n";
    std::cout << "| Benchmark                              | Median ms |    p95 ms |    p99 ms |  M bars/sec |\n";
    std::cout << "| :------------------------------------- | --------: | --------: | --------: | ----------: |\n";

    // 1. CSV Parse (100k bars)
    {
        const TimeSeries ts_100k = generateSyntheticSeries(100'000);
        const std::string csv_100k = serializeSeriesToCsv(ts_100k);
        const auto stats = measure(5, 30, [&]() {
            auto parsed = chronotape::parseCsv(csv_100k);
            g_sink = static_cast<double>(parsed.series.size());
        });
        printRow("CSV Parse (100k bars)", 100'000, stats);
    }

    // 2. Indicators & Single Backtests (500k bars)
    const TimeSeries ts_500k = generateSyntheticSeries(500'000);
    {
        std::vector<double> out;
        out.reserve(500'000);
        const auto sma_stats = measure(5, 50, [&]() {
            chronotape::computeSma(ts_500k.close(), 50, out);
            g_sink = out.back();
        });
        printRow("Indicator: SMA(50) (500k bars)", 500'000, sma_stats);

        const auto rsi_stats = measure(5, 50, [&]() {
            chronotape::computeRsi(ts_500k.close(), 14, out);
            g_sink = out.back();
        });
        printRow("Indicator: RSI(14) (500k bars)", 500'000, rsi_stats);

        BollingerBands bb;
        bb.upper.reserve(500'000);
        bb.middle.reserve(500'000);
        bb.lower.reserve(500'000);
        const auto bb_stats = measure(5, 50, [&]() {
            chronotape::computeBollingerBands(ts_500k.close(), 20, 2.0, bb);
            g_sink = bb.upper.back();
        });
        printRow("Indicator: Bollinger(20) (500k bars)", 500'000, bb_stats);
    }

    {
        StrategyScratch scratch;
        chronotape::BacktestResult res;

        StrategyConfig ma_cfg;
        ma_cfg.type = StrategyType::MaCrossover;
        ma_cfg.fast_period = 14;
        ma_cfg.slow_period = 50;
        const auto ma_stats = measure(5, 50, [&]() {
            chronotape::runBacktest(ts_500k, ma_cfg, scratch, res, true);
            g_sink = res.metrics.final_equity;
        });
        printRow("Backtest: MA Crossover (500k bars)", 500'000, ma_stats);

        StrategyConfig rsi_cfg;
        rsi_cfg.type = StrategyType::RsiReversion;
        rsi_cfg.fast_period = 14;
        const auto rsi_stats = measure(5, 50, [&]() {
            chronotape::runBacktest(ts_500k, rsi_cfg, scratch, res, true);
            g_sink = res.metrics.final_equity;
        });
        printRow("Backtest: RSI Reversion (500k bars)", 500'000, rsi_stats);

        StrategyConfig bb_cfg;
        bb_cfg.type = StrategyType::BollingerBreakout;
        bb_cfg.fast_period = 20;
        const auto bb_stats = measure(5, 50, [&]() {
            chronotape::runBacktest(ts_500k, bb_cfg, scratch, res, true);
            g_sink = res.metrics.final_equity;
        });
        printRow("Backtest: Bollinger Breakout (500k)", 500'000, bb_stats);
    }

    // 3. 2D Grid Search (20x20 = 400 cells on 100k bars)
    {
        const TimeSeries ts_100k = generateSyntheticSeries(100'000);
        GridSearchConfig gcfg;
        gcfg.base_config.type = StrategyType::MaCrossover;
        gcfg.x_param = GridParam::FastPeriod;
        gcfg.y_param = GridParam::SlowPeriod;
        for (int i = 0; i < 20; ++i) {
            gcfg.x_values.push_back(static_cast<double>(5 + i * 2));
            gcfg.y_values.push_back(static_cast<double>(15 + i * 4));
        }
        std::size_t valid_evals = 0;
        const auto grid_stats = measure(2, 10, [&]() {
            auto grid = chronotape::runGridSearch(ts_100k, gcfg);
            valid_evals = grid.valid_evaluations;
            g_sink = grid.best_score;
        });
        printRow("GridSearch 20x20 (100k bars)", valid_evals * 100'000, grid_stats);
    }

    return 0;
}
