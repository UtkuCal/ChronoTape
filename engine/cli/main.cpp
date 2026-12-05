#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <iomanip>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

#include "chronotape/backtester.hpp"
#include "chronotape/csv_parser.hpp"
#include "chronotape/optimizer.hpp"
#include "chronotape/version.hpp"

namespace {

using chronotape::BacktestResult;
using chronotape::GridParam;
using chronotape::GridSearchConfig;
using chronotape::GridSearchResult;
using chronotape::OptimizationMetric;
using chronotape::StrategyConfig;
using chronotape::StrategyType;

struct CliOptions {
    std::filesystem::path csv_path;
    StrategyConfig strategy{};
    bool run_grid = false;
    bool json_output = false;
    bool show_help = false;
};

void printUsage(std::string_view prog) {
    std::cout << "ChronoTape CLI v" << chronotape::version() << "\n"
              << "Usage: " << prog << " --csv <path> [options]\n\n"
              << "Options:\n"
              << "  --csv <path>           Path to OHLCV CSV file (required)\n"
              << "  --strategy <ma|rsi|bb> Strategy type (default: ma)\n"
              << "  --fast <int>           Fast MA / RSI / BB period (default: 14)\n"
              << "  --slow <int>           Slow MA period (default: 50)\n"
              << "  --low <double>         RSI oversold threshold (default: 30)\n"
              << "  --high <double>        RSI overbought threshold (default: 70)\n"
              << "  --bb-std <double>      Bollinger std multiplier (default: 2.0)\n"
              << "  --capital <double>     Initial capital (default: 10000)\n"
              << "  --commission <double>  Commission rate per side (default: 0.001)\n"
              << "  --slippage <double>    Slippage rate per side (default: 0.0005)\n"
              << "  --sl <double>          Stop-loss fraction, 0=off (default: 0)\n"
              << "  --tp <double>          Take-profit fraction, 0=off (default: 0)\n"
              << "  --grid                 Also run a 2D parameter grid search\n"
              << "  --json                 Print machine-readable JSON output\n"
              << "  -h, --help             Show this help message\n";
}

bool parseArgs(int argc, char* argv[], CliOptions& opts, std::string& error) {
    auto needValue = [&](int& i, std::string_view flag, std::string_view& out) -> bool {
        if (i + 1 >= argc) {
            error = "Missing value for argument: " + std::string(flag);
            return false;
        }
        out = argv[++i];
        return true;
    };

    for (int i = 1; i < argc; ++i) {
        const std::string_view arg = argv[i];
        std::string_view val;

        if (arg == "-h" || arg == "--help") {
            opts.show_help = true;
            return true;
        } else if (arg == "--grid") {
            opts.run_grid = true;
        } else if (arg == "--json") {
            opts.json_output = true;
        } else if (arg == "--csv") {
            if (!needValue(i, arg, val)) {
                return false;
            }
            opts.csv_path = val;
        } else if (arg == "--strategy") {
            if (!needValue(i, arg, val)) {
                return false;
            }
            if (val == "ma") {
                opts.strategy.type = StrategyType::MaCrossover;
            } else if (val == "rsi") {
                opts.strategy.type = StrategyType::RsiReversion;
            } else if (val == "bb") {
                opts.strategy.type = StrategyType::BollingerBreakout;
            } else {
                error = "Unknown strategy: " + std::string(val) + " (expected ma, rsi, or bb)";
                return false;
            }
        } else if (arg == "--fast") {
            if (!needValue(i, arg, val)) {
                return false;
            }
            opts.strategy.fast_period = std::stoi(std::string(val));
        } else if (arg == "--slow") {
            if (!needValue(i, arg, val)) {
                return false;
            }
            opts.strategy.slow_period = std::stoi(std::string(val));
        } else if (arg == "--low") {
            if (!needValue(i, arg, val)) {
                return false;
            }
            opts.strategy.threshold_low = std::stod(std::string(val));
        } else if (arg == "--high") {
            if (!needValue(i, arg, val)) {
                return false;
            }
            opts.strategy.threshold_high = std::stod(std::string(val));
        } else if (arg == "--bb-std") {
            if (!needValue(i, arg, val)) {
                return false;
            }
            opts.strategy.bb_std_dev = std::stod(std::string(val));
        } else if (arg == "--capital") {
            if (!needValue(i, arg, val)) {
                return false;
            }
            opts.strategy.initial_capital = std::stod(std::string(val));
        } else if (arg == "--commission") {
            if (!needValue(i, arg, val)) {
                return false;
            }
            opts.strategy.commission_rate = std::stod(std::string(val));
        } else if (arg == "--slippage") {
            if (!needValue(i, arg, val)) {
                return false;
            }
            opts.strategy.slippage_rate = std::stod(std::string(val));
        } else if (arg == "--sl") {
            if (!needValue(i, arg, val)) {
                return false;
            }
            opts.strategy.stop_loss_pct = std::stod(std::string(val));
        } else if (arg == "--tp") {
            if (!needValue(i, arg, val)) {
                return false;
            }
            opts.strategy.take_profit_pct = std::stod(std::string(val));
        } else {
            error = "Unknown argument: " + std::string(arg);
            return false;
        }
    }

    if (opts.csv_path.empty()) {
        error = "Missing required argument: --csv <path>";
        return false;
    }
    return true;
}

void printJsonReport(std::size_t bars, double parse_ms, const BacktestResult& bt,
                     const GridSearchResult* grid) {
    const auto& m = bt.metrics;
    std::cout << std::fixed << std::setprecision(6) << "{\n"
              << "  \"bars\": " << bars << ",\n"
              << "  \"parse_time_ms\": " << parse_ms << ",\n"
              << "  \"metrics\": {\n"
              << "    \"final_equity\": " << m.final_equity << ",\n"
              << "    \"net_return_pct\": " << m.net_return_pct << ",\n"
              << "    \"max_drawdown_pct\": " << m.max_drawdown_pct << ",\n"
              << "    \"sharpe_ratio\": " << m.sharpe_ratio << ",\n"
              << "    \"win_rate_pct\": " << m.win_rate_pct << ",\n"
              << "    \"profit_factor\": " << m.profit_factor << ",\n"
              << "    \"total_trades\": " << m.total_trades << ",\n"
              << "    \"compute_time_ms\": " << m.compute_time_ms << "\n"
              << "  }";

    if (grid != nullptr && grid->ok) {
        std::cout << ",\n"
                  << "  \"grid_search\": {\n"
                  << "    \"rows\": " << grid->rows << ",\n"
                  << "    \"cols\": " << grid->cols << ",\n"
                  << "    \"valid_evaluations\": " << grid->valid_evaluations << ",\n"
                  << "    \"has_best\": " << (grid->has_best ? "true" : "false") << ",\n"
                  << "    \"best_score\": " << grid->best_score << ",\n"
                  << "    \"compute_time_ms\": " << grid->compute_time_ms << "\n"
                  << "  }\n";
    } else {
        std::cout << "\n";
    }
    std::cout << "}\n";
}

void printTableReport(std::size_t bars, double parse_ms, const BacktestResult& bt,
                      const GridSearchResult* grid) {
    const auto& m = bt.metrics;
    std::cout << std::fixed << std::setprecision(2);
    std::cout << "=== ChronoTape Backtest Report (v" << chronotape::version() << ") ===\n";
    std::cout << "Dataset Bars     : " << bars << " (parsed in " << parse_ms << " ms)\n";
    std::cout << "------------------------------------------------\n";
    std::cout << "Final Equity     : $" << m.final_equity << "\n";
    std::cout << "Net Return       : " << (m.net_return_pct >= 0.0 ? "+" : "") << m.net_return_pct
              << "%\n";
    std::cout << "Max Drawdown     : -" << m.max_drawdown_pct << "%\n";
    std::cout << "Sharpe Ratio     : " << m.sharpe_ratio << "\n";
    std::cout << "Win Rate         : " << m.win_rate_pct << "%\n";
    std::cout << "Profit Factor    : " << m.profit_factor << "\n";
    std::cout << "Total Trades     : " << m.total_trades << "\n";
    std::cout << "Compute Time     : " << std::setprecision(3) << m.compute_time_ms << " ms\n";

    if (grid != nullptr && grid->ok) {
        std::cout << "------------------------------------------------\n";
        std::cout << "Grid Search      : " << grid->rows << "x" << grid->cols << " ("
                  << grid->valid_evaluations << " valid) in " << std::setprecision(2)
                  << grid->compute_time_ms << " ms\n";
        if (grid->has_best) {
            std::cout << "Best Return      : " << (grid->best_score >= 0.0 ? "+" : "")
                      << grid->best_score << "% (fast=" << grid->best_config.fast_period
                      << ", slow=" << grid->best_config.slow_period << ")\n";
        }
    }
}

} // namespace

int main(int argc, char* argv[]) {
    CliOptions opts;
    std::string arg_error;
    try {
        if (!parseArgs(argc, argv, opts, arg_error)) {
            std::cerr << "Error: " << arg_error << "\n\n";
            printUsage(argc > 0 ? argv[0] : "chronotape_cli");
            return 1;
        }
    } catch (const std::exception& ex) {
        std::cerr << "Error parsing numeric argument: " << ex.what() << "\n";
        return 1;
    }

    if (opts.show_help) {
        printUsage(argc > 0 ? argv[0] : "chronotape_cli");
        return 0;
    }

    const auto parsed = chronotape::parseCsvFile(opts.csv_path);
    if (!parsed.ok) {
        std::cerr << "CSV Parse Error";
        if (parsed.error_line > 0) {
            std::cerr << " (line " << parsed.error_line << ")";
        }
        std::cerr << ": " << parsed.error_message << "\n";
        return 1;
    }

    const auto bt = chronotape::runBacktest(parsed.series, opts.strategy);
    if (!bt.ok) {
        std::cerr << "Backtest Error: " << bt.error_message << "\n";
        return 1;
    }

    GridSearchResult grid_res;
    const GridSearchResult* grid_ptr = nullptr;
    if (opts.run_grid) {
        GridSearchConfig gcfg;
        gcfg.base_config = opts.strategy;
        gcfg.metric = OptimizationMetric::NetReturnPct;
        if (opts.strategy.type == StrategyType::MaCrossover) {
            gcfg.x_param = GridParam::FastPeriod;
            gcfg.y_param = GridParam::SlowPeriod;
            for (int f = 5; f <= 45; f += 5) {
                gcfg.x_values.push_back(static_cast<double>(f));
            }
            for (int s = 15; s <= 105; s += 10) {
                gcfg.y_values.push_back(static_cast<double>(s));
            }
        } else {
            gcfg.x_param = GridParam::StopLossPct;
            gcfg.y_param = GridParam::TakeProfitPct;
            gcfg.x_values = {0.0, 0.01, 0.02, 0.03, 0.05, 0.08};
            gcfg.y_values = {0.0, 0.02, 0.04, 0.06, 0.10, 0.15};
        }
        grid_res = chronotape::runGridSearch(parsed.series, gcfg);
        grid_ptr = &grid_res;
    }

    if (opts.json_output) {
        printJsonReport(parsed.series.size(), parsed.parse_time_ms, bt, grid_ptr);
    } else {
        printTableReport(parsed.series.size(), parsed.parse_time_ms, bt, grid_ptr);
    }

    return 0;
}
