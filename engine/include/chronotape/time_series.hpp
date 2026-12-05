#pragma once

#include <cstddef>
#include <cstdint>
#include <span>
#include <vector>

#include "chronotape/types.hpp"

namespace chronotape {

/// Cache-friendly Struct-of-Arrays (SoA) container for OHLCV time-series data.
/// Guarantees all six columns always share identical length.
class TimeSeries {
public:
    TimeSeries() = default;

    /// Pre-allocates contiguous storage for `n` bars across all columns.
    void reserve(std::size_t n);

    /// Removes all bars while retaining allocated capacity.
    void clear() noexcept;

    /// Appends a single OHLCV bar to all columns atomically.
    void pushBar(int64_t timestamp, double open, double high, double low, double close,
                 double volume);
    void pushBar(const Bar& bar);

    [[nodiscard]] std::size_t size() const noexcept { return close_.size(); }
    [[nodiscard]] bool empty() const noexcept { return close_.empty(); }
    [[nodiscard]] std::size_t capacity() const noexcept { return close_.capacity(); }

    /// Bounds-checked bar access (throws std::out_of_range if index >= size()).
    [[nodiscard]] Bar at(std::size_t index) const;

    /// Unchecked bar access for hot loops (caller must guarantee index < size()).
    [[nodiscard]] Bar operator[](std::size_t index) const noexcept;

    /// Contiguous read-only column views for O(N) indicator & backtest pipelines.
    [[nodiscard]] std::span<const int64_t> timestamps() const noexcept { return timestamps_; }
    [[nodiscard]] std::span<const double> open() const noexcept { return open_; }
    [[nodiscard]] std::span<const double> high() const noexcept { return high_; }
    [[nodiscard]] std::span<const double> low() const noexcept { return low_; }
    [[nodiscard]] std::span<const double> close() const noexcept { return close_; }
    [[nodiscard]] std::span<const double> volume() const noexcept { return volume_; }

    /// Returns true if timestamps are strictly increasing (empty and 1-bar series are monotonic).
    [[nodiscard]] bool isMonotonicTimestamps() const noexcept;

    /// Total heap memory currently reserved across all six columns, in bytes.
    [[nodiscard]] std::size_t memoryBytes() const noexcept;

private:
    std::vector<int64_t> timestamps_;
    std::vector<double> open_;
    std::vector<double> high_;
    std::vector<double> low_;
    std::vector<double> close_;
    std::vector<double> volume_;
};

} // namespace chronotape
