#include "chronotape/csv_parser.hpp"

#include <array>
#include <charconv>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <string>
#include <system_error>

namespace chronotape {
namespace {

constexpr std::size_t kExpectedColumns = 6;
constexpr std::size_t kEstimatedBytesPerRow = 48;

[[nodiscard]] std::string_view trimAscii(std::string_view sv) noexcept {
    while (!sv.empty() && (sv.front() == ' ' || sv.front() == '\t' || sv.front() == '\r')) {
        sv.remove_prefix(1);
    }
    while (!sv.empty() && (sv.back() == ' ' || sv.back() == '\t' || sv.back() == '\r')) {
        sv.remove_suffix(1);
    }
    return sv;
}

[[nodiscard]] bool parseInt64(std::string_view field, int64_t& out) noexcept {
    field = trimAscii(field);
    if (field.empty()) {
        return false;
    }
    const char* begin = field.data();
    const char* end = begin + field.size();
    const auto [ptr, ec] = std::from_chars(begin, end, out);
    return ec == std::errc{} && ptr == end;
}

[[nodiscard]] bool parseDouble(std::string_view field, double& out) noexcept {
    field = trimAscii(field);
    if (field.empty()) {
        return false;
    }

#if defined(__cpp_lib_to_chars) && __cpp_lib_to_chars >= 201611L && !defined(__EMSCRIPTEN__)
    const char* begin = field.data();
    const char* end = begin + field.size();
    const auto [ptr, ec] = std::from_chars(begin, end, out);
    return ec == std::errc{} && ptr == end && std::isfinite(out);
#else
    // Stack-allocated fallback for standard libraries lacking floating-point std::from_chars.
    if (field.size() >= 64) {
        return false;
    }
    std::array<char, 64> buf{};
    std::memcpy(buf.data(), field.data(), field.size());
    buf[field.size()] = '\0';

    char* end_ptr = nullptr;
    out = std::strtod(buf.data(), &end_ptr);
    return end_ptr == buf.data() + field.size() && std::isfinite(out);
#endif
}

[[nodiscard]] bool splitSixColumns(std::string_view line,
                                   std::array<std::string_view, kExpectedColumns>& cols) noexcept {
    std::size_t col = 0;
    std::size_t start = 0;

    while (col < kExpectedColumns - 1) {
        const std::size_t comma = line.find(',', start);
        if (comma == std::string_view::npos) {
            return false; // Fewer than 6 columns
        }
        cols[col++] = line.substr(start, comma - start);
        start = comma + 1;
    }

    // Reject lines with extra columns (more than 5 commas).
    if (line.find(',', start) != std::string_view::npos) {
        return false;
    }
    cols[kExpectedColumns - 1] = line.substr(start);
    return true;
}

[[nodiscard]] CsvParseResult makeError(std::size_t line, std::string message,
                                       double elapsed_ms) {
    CsvParseResult res;
    res.ok = false;
    res.error_line = line;
    res.error_message = std::move(message);
    res.parse_time_ms = elapsed_ms;
    return res;
}

} // namespace

CsvParseResult parseCsv(std::string_view csv_data, const CsvParseOptions& options) {
    const auto t_start = std::chrono::steady_clock::now();
    auto elapsedMs = [&t_start]() {
        const auto t_end = std::chrono::steady_clock::now();
        return std::chrono::duration<double, std::milli>(t_end - t_start).count();
    };

    // Strip UTF-8 BOM if present.
    if (csv_data.size() >= 3 && static_cast<unsigned char>(csv_data[0]) == 0xEF &&
        static_cast<unsigned char>(csv_data[1]) == 0xBB &&
        static_cast<unsigned char>(csv_data[2]) == 0xBF) {
        csv_data.remove_prefix(3);
    }

    CsvParseResult result;
    if (csv_data.size() > kEstimatedBytesPerRow) {
        const std::size_t estimated_rows = csv_data.size() / kEstimatedBytesPerRow;
        result.series.reserve(estimated_rows < options.max_rows ? estimated_rows : options.max_rows);
    }

    std::size_t pos = 0;
    std::size_t line_number = 0;
    bool header_skipped = !options.has_header;
    bool has_prev_ts = false;
    int64_t prev_ts = 0;

    std::array<std::string_view, kExpectedColumns> cols{};

    while (pos < csv_data.size()) {
        const std::size_t nl = csv_data.find('\n', pos);
        const std::size_t line_end = (nl == std::string_view::npos) ? csv_data.size() : nl;
        std::string_view line = csv_data.substr(pos, line_end - pos);
        pos = (nl == std::string_view::npos) ? csv_data.size() : nl + 1;
        ++line_number;

        line = trimAscii(line);
        if (line.empty()) {
            continue;
        }

        if (!header_skipped) {
            header_skipped = true;
            continue;
        }

        if (result.series.size() >= options.max_rows) {
            return makeError(line_number, "CSV row count exceeds maximum allowed limit", elapsedMs());
        }

        if (!splitSixColumns(line, cols)) {
            return makeError(line_number,
                             "Expected exactly 6 columns (timestamp,open,high,low,close,volume)",
                             elapsedMs());
        }

        Bar bar{};
        if (!parseInt64(cols[0], bar.timestamp)) {
            return makeError(line_number, "Invalid integer timestamp", elapsedMs());
        }
        if (!parseDouble(cols[1], bar.open) || !parseDouble(cols[2], bar.high) ||
            !parseDouble(cols[3], bar.low) || !parseDouble(cols[4], bar.close) ||
            !parseDouble(cols[5], bar.volume)) {
            return makeError(line_number, "Invalid floating-point OHLCV value", elapsedMs());
        }

        if (options.validate_ohlc && !isValidBar(bar)) {
            return makeError(line_number, "OHLCV values violate price bounds or negative volume",
                             elapsedMs());
        }

        if (options.require_monotonic_timestamps && has_prev_ts && bar.timestamp <= prev_ts) {
            return makeError(line_number, "Timestamps must be strictly increasing", elapsedMs());
        }

        prev_ts = bar.timestamp;
        has_prev_ts = true;
        result.series.pushBar(bar);
    }

    if (result.series.empty()) {
        return makeError(0, "CSV contains no data rows", elapsedMs());
    }

    result.ok = true;
    result.parse_time_ms = elapsedMs();
    return result;
}

CsvParseResult parseCsvFile(const std::filesystem::path& file_path,
                            const CsvParseOptions& options) {
    std::ifstream file(file_path, std::ios::binary | std::ios::ate);
    if (!file.is_open()) {
        return makeError(0, "Failed to open CSV file: " + file_path.string(), 0.0);
    }

    const std::streamsize file_size = file.tellg();
    if (file_size <= 0) {
        return makeError(0, "CSV file is empty", 0.0);
    }

    std::string buffer(static_cast<std::size_t>(file_size), '\0');
    file.seekg(0, std::ios::beg);
    if (!file.read(buffer.data(), file_size)) {
        return makeError(0, "Failed to read CSV file: " + file_path.string(), 0.0);
    }

    return parseCsv(buffer, options);
}

} // namespace chronotape
