#include <gtest/gtest.h>

#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>

#include "chronotape/csv_parser.hpp"

namespace {

using chronotape::Bar;
using chronotape::CsvParseOptions;
using chronotape::parseCsv;
using chronotape::parseCsvFile;

TEST(CsvParserTest, ParsesValidCsvWithHeaderAndCrlfAndBom) {
    const std::string csv =
        "\xEF\xBB\xBF"
        "timestamp,open,high,low,close,volume\r\n"
        "1700000000, 100.0, 105.5, 99.25, 104.0, 1250.5\r\n"
        "1700003600,104.0,108.0,102.0,103.5,9.8e2\r\n"
        "\r\n";

    const auto res = parseCsv(csv);
    ASSERT_TRUE(res.ok) << res.error_message;
    ASSERT_EQ(res.series.size(), 2U);
    EXPECT_EQ(res.series.at(0), (Bar{1700000000, 100.0, 105.5, 99.25, 104.0, 1250.5}));
    EXPECT_EQ(res.series.at(1), (Bar{1700003600, 104.0, 108.0, 102.0, 103.5, 980.0}));
    EXPECT_GE(res.parse_time_ms, 0.0);
}

TEST(CsvParserTest, ParsesHeaderlessCsv) {
    const std::string csv =
        "100,10.0,11.0,9.5,10.5,50.0\n"
        "200,10.5,12.0,10.0,11.5,75.0\n";

    CsvParseOptions opts;
    opts.has_header = false;
    const auto res = parseCsv(csv, opts);
    ASSERT_TRUE(res.ok) << res.error_message;
    ASSERT_EQ(res.series.size(), 2U);
    EXPECT_DOUBLE_EQ(res.series.close()[1], 11.5);
}

TEST(CsvParserTest, RejectsEmptyOrHeaderOnlyCsv) {
    EXPECT_FALSE(parseCsv("").ok);
    EXPECT_FALSE(parseCsv("timestamp,open,high,low,close,volume\n\n").ok);
}

TEST(CsvParserTest, RejectsWrongColumnCountWithLineNumber) {
    const std::string too_few =
        "timestamp,open,high,low,close,volume\n"
        "100,10,11,9,10.5\n";
    const auto res_few = parseCsv(too_few);
    EXPECT_FALSE(res_few.ok);
    EXPECT_EQ(res_few.error_line, 2U);

    const std::string too_many =
        "timestamp,open,high,low,close,volume\n"
        "100,10,11,9,10.5,50,999\n";
    const auto res_many = parseCsv(too_many);
    EXPECT_FALSE(res_many.ok);
    EXPECT_EQ(res_many.error_line, 2U);
}

TEST(CsvParserTest, RejectsMalformedNumbersAndTrailingGarbage) {
    const std::string bad_ts =
        "timestamp,open,high,low,close,volume\n"
        "100abc,10,11,9,10.5,50\n";
    const auto res_ts = parseCsv(bad_ts);
    EXPECT_FALSE(res_ts.ok);
    EXPECT_EQ(res_ts.error_line, 2U);

    const std::string bad_price =
        "timestamp,open,high,low,close,volume\n"
        "100,10,11,9,10.5,50\n"
        "200,10,11xyz,9,10.5,50\n";
    const auto res_price = parseCsv(bad_price);
    EXPECT_FALSE(res_price.ok);
    EXPECT_EQ(res_price.error_line, 3U);
}

TEST(CsvParserTest, RejectsInvalidOhlcBounds) {
    const std::string bad_ohlc =
        "timestamp,open,high,low,close,volume\n"
        "100,10,8,9,8.5,50\n"; // high < low
    const auto res = parseCsv(bad_ohlc);
    EXPECT_FALSE(res.ok);
    EXPECT_EQ(res.error_line, 2U);
}

TEST(CsvParserTest, RejectsNonMonotonicTimestamps) {
    const std::string dup_ts =
        "timestamp,open,high,low,close,volume\n"
        "100,10,11,9,10.5,50\n"
        "100,10.5,12,10,11,60\n";
    const auto res = parseCsv(dup_ts);
    EXPECT_FALSE(res.ok);
    EXPECT_EQ(res.error_line, 3U);
}

TEST(CsvParserTest, EnforcesMaxRowsMemoryLimit) {
    const std::string csv =
        "timestamp,open,high,low,close,volume\n"
        "100,10,11,9,10.5,50\n"
        "200,10.5,12,10,11,60\n"
        "300,11,13,10.5,12,70\n";

    CsvParseOptions opts;
    opts.max_rows = 2;
    const auto res = parseCsv(csv, opts);
    EXPECT_FALSE(res.ok);
    EXPECT_EQ(res.error_line, 4U);
}

TEST(CsvParserTest, ParsesFileFromDiskAndHandlesMissingFile) {
    const auto missing = parseCsvFile("non_existent_chronotape_file.csv");
    EXPECT_FALSE(missing.ok);

    const auto tmp_path = std::filesystem::temp_directory_path() / "chronotape_test_sample.csv";
    {
        std::ofstream out(tmp_path, std::ios::binary);
        out << "timestamp,open,high,low,close,volume\n"
            << "1000,50.0,55.0,49.0,52.5,300.0\n"
            << "2000,52.5,56.0,51.0,55.0,450.0\n";
    }

    const auto res = parseCsvFile(tmp_path);
    std::filesystem::remove(tmp_path);

    ASSERT_TRUE(res.ok) << res.error_message;
    ASSERT_EQ(res.series.size(), 2U);
    EXPECT_DOUBLE_EQ(res.series.close()[0], 52.5);
    EXPECT_DOUBLE_EQ(res.series.close()[1], 55.0);
}

TEST(CsvParserTest, ParsesLargeDatasetCorrectly) {
    constexpr std::size_t kRows = 100'000;
    std::string csv;
    csv.reserve(kRows * 46);
    csv += "timestamp,open,high,low,close,volume\n";

    char line_buf[96];
    for (std::size_t i = 0; i < kRows; ++i) {
        const double price = 100.0 + static_cast<double>(i % 500) * 0.1;
        const int len = std::snprintf(line_buf, sizeof(line_buf),
                                      "%lld,%.2f,%.2f,%.2f,%.2f,1000.5\n",
                                      static_cast<long long>(1700000000 + i * 60), price,
                                      price + 1.0, price - 1.0, price + 0.5);
        csv.append(line_buf, static_cast<std::size_t>(len));
    }

    const auto res = parseCsv(csv);
    ASSERT_TRUE(res.ok) << res.error_message;
    EXPECT_EQ(res.series.size(), kRows);
    EXPECT_TRUE(res.series.isMonotonicTimestamps());
    std::printf("[Info] Parsed %zu rows in %.2f ms\n", kRows, res.parse_time_ms);
}

} // namespace
