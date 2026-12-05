#pragma once

#include <cstddef>
#include <filesystem>
#include <string>
#include <string_view>

#include "chronotape/time_series.hpp"

namespace chronotape {

struct CsvParseOptions {
    bool has_header = true;
    bool require_monotonic_timestamps = true;
    bool validate_ohlc = true;
    std::size_t max_rows = 2'000'000;
};

struct CsvParseResult {
    TimeSeries series;
    bool ok = false;
    std::size_t error_line = 0; // 1-based line number where parsing failed (0 if none)
    std::string error_message;
    double parse_time_ms = 0.0;
};

/// Parses an OHLCV CSV buffer (`timestamp,open,high,low,close,volume`) into a SoA TimeSeries
/// without per-cell heap allocations.
[[nodiscard]] CsvParseResult parseCsv(std::string_view csv_data,
                                      const CsvParseOptions& options = {});

/// Reads a CSV file from disk and parses it using `parseCsv`.
[[nodiscard]] CsvParseResult parseCsvFile(const std::filesystem::path& file_path,
                                          const CsvParseOptions& options = {});

} // namespace chronotape
