#include <emscripten/bind.h>
#include <emscripten/val.h>

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "chronotape/backtester.hpp"
#include "chronotape/csv_parser.hpp"
#include "chronotape/optimizer.hpp"
#include "chronotape/time_series.hpp"
#include "chronotape/types.hpp"
#include "chronotape/version.hpp"

namespace chronotape::wasm {
namespace {

using emscripten::typed_memory_view;
using emscripten::val;

struct LoadSummary {
    bool ok = false;
    std::size_t error_line = 0;
    std::string error_message;
    std::size_t bar_count = 0;
    double start_timestamp = 0.0;
    double end_timestamp = 0.0;
    double parse_time_ms = 0.0;
    std::size_t memory_bytes = 0;
};

struct BacktestSummary {
    bool ok = false;
    std::string error_message;
    PerformanceMetrics metrics{};
    val trades = val::array();
};

struct GridSummary {
    bool ok = false;
    std::string error_message;
    std::size_t rows = 0;
    std::size_t cols = 0;
    bool has_best = false;
    std::size_t best_row = 0;
    std::size_t best_col = 0;
    double best_score = 0.0;
    StrategyConfig best_config{};
    std::size_t valid_evaluations = 0;
    std::size_t skipped_evaluations = 0;
    double compute_time_ms = 0.0;
};

val tradesToJsArray(const std::vector<Trade>& trades) {
    val arr = val::array();
    for (std::size_t i = 0; i < trades.size(); ++i) {
        const auto& tr = trades[i];
        val obj = val::object();
        obj.set("entryIndex", tr.entry_index);
        obj.set("exitIndex", tr.exit_index);
        obj.set("entryPrice", tr.entry_price);
        obj.set("exitPrice", tr.exit_price);
        obj.set("quantity", tr.quantity);
        obj.set("pnl", tr.pnl);
        obj.set("returnPct", tr.return_pct);
        obj.set("exitReason", static_cast<uint8_t>(tr.exit_reason));
        arr.set(i, obj);
    }
    return arr;
}

class ChronoTapeEngine {
public:
    ChronoTapeEngine() = default;

    [[nodiscard]] std::string getVersion() const { return std::string(chronotape::version()); }

    [[nodiscard]] std::size_t barCount() const { return series_.size(); }

    LoadSummary loadCsv(const std::string& csv_text) {
        auto parsed = parseCsv(csv_text);
        LoadSummary summary;
        summary.ok = parsed.ok;
        summary.error_line = parsed.error_line;
        summary.error_message = std::move(parsed.error_message);
        summary.parse_time_ms = parsed.parse_time_ms;

        if (!parsed.ok) {
            return summary;
        }

        series_ = std::move(parsed.series);

        // Cache double timestamps for direct Float64Array consumption in JS charting libraries.
        const auto ts = series_.timestamps();
        timestamps_f64_.resize(ts.size());
        for (std::size_t i = 0; i < ts.size(); ++i) {
            timestamps_f64_[i] = static_cast<double>(ts[i]);
        }

        summary.bar_count = series_.size();
        summary.start_timestamp = timestamps_f64_.empty() ? 0.0 : timestamps_f64_.front();
        summary.end_timestamp = timestamps_f64_.empty() ? 0.0 : timestamps_f64_.back();
        summary.memory_bytes = series_.memoryBytes();
        return summary;
    }

    BacktestSummary runBacktest(const StrategyConfig& config) {
        chronotape::runBacktest(series_, config, scratch_, last_backtest_, true);

        BacktestSummary summary;
        summary.ok = last_backtest_.ok;
        summary.error_message = last_backtest_.error_message;
        summary.metrics = last_backtest_.metrics;
        summary.trades = tradesToJsArray(last_backtest_.trades);
        return summary;
    }

    GridSummary runGridSearch(const StrategyConfig& base_config, GridParam x_param,
                              const val& x_values_js, GridParam y_param, const val& y_values_js,
                              OptimizationMetric metric) {
        GridSearchConfig gcfg;
        gcfg.base_config = base_config;
        gcfg.x_param = x_param;
        gcfg.x_values = emscripten::vecFromJSArray<double>(x_values_js);
        gcfg.y_param = y_param;
        gcfg.y_values = emscripten::vecFromJSArray<double>(y_values_js);
        gcfg.metric = metric;

        last_grid_ = chronotape::runGridSearch(series_, gcfg);

        GridSummary summary;
        summary.ok = last_grid_.ok;
        summary.error_message = last_grid_.error_message;
        summary.rows = last_grid_.rows;
        summary.cols = last_grid_.cols;
        summary.has_best = last_grid_.has_best;
        summary.best_row = last_grid_.best_row;
        summary.best_col = last_grid_.best_col;
        summary.best_score = last_grid_.best_score;
        summary.best_config = last_grid_.best_config;
        summary.valid_evaluations = last_grid_.valid_evaluations;
        summary.skipped_evaluations = last_grid_.skipped_evaluations;
        summary.compute_time_ms = last_grid_.compute_time_ms;
        return summary;
    }

    // Zero-copy Float64Array views into WASM linear memory (caller copies if needed across calls).
    [[nodiscard]] val getTimestampsView() const {
        return val(typed_memory_view(timestamps_f64_.size(), timestamps_f64_.data()));
    }
    [[nodiscard]] val getOpenView() const {
        const auto s = series_.open();
        return val(typed_memory_view(s.size(), s.data()));
    }
    [[nodiscard]] val getHighView() const {
        const auto s = series_.high();
        return val(typed_memory_view(s.size(), s.data()));
    }
    [[nodiscard]] val getLowView() const {
        const auto s = series_.low();
        return val(typed_memory_view(s.size(), s.data()));
    }
    [[nodiscard]] val getCloseView() const {
        const auto s = series_.close();
        return val(typed_memory_view(s.size(), s.data()));
    }
    [[nodiscard]] val getVolumeView() const {
        const auto s = series_.volume();
        return val(typed_memory_view(s.size(), s.data()));
    }
    [[nodiscard]] val getEquityCurveView() const {
        return val(
            typed_memory_view(last_backtest_.equity_curve.size(), last_backtest_.equity_curve.data()));
    }
    [[nodiscard]] val getIndicatorAView() const {
        return val(typed_memory_view(scratch_.indicator_a.size(), scratch_.indicator_a.data()));
    }
    [[nodiscard]] val getIndicatorBView() const {
        return val(typed_memory_view(scratch_.indicator_b.size(), scratch_.indicator_b.data()));
    }
    [[nodiscard]] val getBollingerUpperView() const {
        const auto& v = scratch_.bollinger.upper;
        return val(typed_memory_view(v.size(), v.data()));
    }
    [[nodiscard]] val getBollingerMiddleView() const {
        const auto& v = scratch_.bollinger.middle;
        return val(typed_memory_view(v.size(), v.data()));
    }
    [[nodiscard]] val getBollingerLowerView() const {
        const auto& v = scratch_.bollinger.lower;
        return val(typed_memory_view(v.size(), v.data()));
    }
    [[nodiscard]] val getGridScoresView() const {
        return val(typed_memory_view(last_grid_.scores.size(), last_grid_.scores.data()));
    }

private:
    TimeSeries series_;
    std::vector<double> timestamps_f64_;
    StrategyScratch scratch_;
    BacktestResult last_backtest_;
    GridSearchResult last_grid_;
};

} // namespace

EMSCRIPTEN_BINDINGS(chronotape_module) {
    using namespace emscripten;

    enum_<StrategyType>("StrategyType")
        .value("MaCrossover", StrategyType::MaCrossover)
        .value("RsiReversion", StrategyType::RsiReversion)
        .value("BollingerBreakout", StrategyType::BollingerBreakout);

    enum_<ExitReason>("ExitReason")
        .value("Signal", ExitReason::Signal)
        .value("StopLoss", ExitReason::StopLoss)
        .value("TakeProfit", ExitReason::TakeProfit)
        .value("EndOfData", ExitReason::EndOfData);

    enum_<GridParam>("GridParam")
        .value("FastPeriod", GridParam::FastPeriod)
        .value("SlowPeriod", GridParam::SlowPeriod)
        .value("ThresholdLow", GridParam::ThresholdLow)
        .value("ThresholdHigh", GridParam::ThresholdHigh)
        .value("BbStdDev", GridParam::BbStdDev)
        .value("StopLossPct", GridParam::StopLossPct)
        .value("TakeProfitPct", GridParam::TakeProfitPct);

    enum_<OptimizationMetric>("OptimizationMetric")
        .value("NetReturnPct", OptimizationMetric::NetReturnPct)
        .value("SharpeRatio", OptimizationMetric::SharpeRatio)
        .value("ProfitFactor", OptimizationMetric::ProfitFactor);

    value_object<StrategyConfig>("StrategyConfig")
        .field("type", &StrategyConfig::type)
        .field("fastPeriod", &StrategyConfig::fast_period)
        .field("slowPeriod", &StrategyConfig::slow_period)
        .field("thresholdLow", &StrategyConfig::threshold_low)
        .field("thresholdHigh", &StrategyConfig::threshold_high)
        .field("bbStdDev", &StrategyConfig::bb_std_dev)
        .field("initialCapital", &StrategyConfig::initial_capital)
        .field("commissionRate", &StrategyConfig::commission_rate)
        .field("slippageRate", &StrategyConfig::slippage_rate)
        .field("stopLossPct", &StrategyConfig::stop_loss_pct)
        .field("takeProfitPct", &StrategyConfig::take_profit_pct);

    value_object<PerformanceMetrics>("PerformanceMetrics")
        .field("finalEquity", &PerformanceMetrics::final_equity)
        .field("netReturnPct", &PerformanceMetrics::net_return_pct)
        .field("maxDrawdownPct", &PerformanceMetrics::max_drawdown_pct)
        .field("sharpeRatio", &PerformanceMetrics::sharpe_ratio)
        .field("winRatePct", &PerformanceMetrics::win_rate_pct)
        .field("profitFactor", &PerformanceMetrics::profit_factor)
        .field("totalTrades", &PerformanceMetrics::total_trades)
        .field("computeTimeMs", &PerformanceMetrics::compute_time_ms);

    value_object<LoadSummary>("LoadSummary")
        .field("ok", &LoadSummary::ok)
        .field("errorLine", &LoadSummary::error_line)
        .field("errorMessage", &LoadSummary::error_message)
        .field("barCount", &LoadSummary::bar_count)
        .field("startTimestamp", &LoadSummary::start_timestamp)
        .field("endTimestamp", &LoadSummary::end_timestamp)
        .field("parseTimeMs", &LoadSummary::parse_time_ms)
        .field("memoryBytes", &LoadSummary::memory_bytes);

    value_object<BacktestSummary>("BacktestSummary")
        .field("ok", &BacktestSummary::ok)
        .field("errorMessage", &BacktestSummary::error_message)
        .field("metrics", &BacktestSummary::metrics)
        .field("trades", &BacktestSummary::trades);

    value_object<GridSummary>("GridSummary")
        .field("ok", &GridSummary::ok)
        .field("errorMessage", &GridSummary::error_message)
        .field("rows", &GridSummary::rows)
        .field("cols", &GridSummary::cols)
        .field("hasBest", &GridSummary::has_best)
        .field("bestRow", &GridSummary::best_row)
        .field("bestCol", &GridSummary::best_col)
        .field("bestScore", &GridSummary::best_score)
        .field("bestConfig", &GridSummary::best_config)
        .field("validEvaluations", &GridSummary::valid_evaluations)
        .field("skippedEvaluations", &GridSummary::skipped_evaluations)
        .field("computeTimeMs", &GridSummary::compute_time_ms);

    class_<ChronoTapeEngine>("ChronoTapeEngine")
        .constructor<>()
        .function("getVersion", &ChronoTapeEngine::getVersion)
        .function("barCount", &ChronoTapeEngine::barCount)
        .function("loadCsv", &ChronoTapeEngine::loadCsv)
        .function("runBacktest", &ChronoTapeEngine::runBacktest)
        .function("runGridSearch", &ChronoTapeEngine::runGridSearch)
        .function("getTimestampsView", &ChronoTapeEngine::getTimestampsView)
        .function("getOpenView", &ChronoTapeEngine::getOpenView)
        .function("getHighView", &ChronoTapeEngine::getHighView)
        .function("getLowView", &ChronoTapeEngine::getLowView)
        .function("getCloseView", &ChronoTapeEngine::getCloseView)
        .function("getVolumeView", &ChronoTapeEngine::getVolumeView)
        .function("getEquityCurveView", &ChronoTapeEngine::getEquityCurveView)
        .function("getIndicatorAView", &ChronoTapeEngine::getIndicatorAView)
        .function("getIndicatorBView", &ChronoTapeEngine::getIndicatorBView)
        .function("getBollingerUpperView", &ChronoTapeEngine::getBollingerUpperView)
        .function("getBollingerMiddleView", &ChronoTapeEngine::getBollingerMiddleView)
        .function("getBollingerLowerView", &ChronoTapeEngine::getBollingerLowerView)
        .function("getGridScoresView", &ChronoTapeEngine::getGridScoresView);
}

} // namespace chronotape::wasm
