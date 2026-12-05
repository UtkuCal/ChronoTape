#include "chronotape/time_series.hpp"

#include <stdexcept>

namespace chronotape {

void TimeSeries::reserve(std::size_t n) {
    timestamps_.reserve(n);
    open_.reserve(n);
    high_.reserve(n);
    low_.reserve(n);
    close_.reserve(n);
    volume_.reserve(n);
}

void TimeSeries::clear() noexcept {
    timestamps_.clear();
    open_.clear();
    high_.clear();
    low_.clear();
    close_.clear();
    volume_.clear();
}

void TimeSeries::pushBar(int64_t timestamp, double open, double high, double low, double close,
                         double volume) {
    timestamps_.push_back(timestamp);
    open_.push_back(open);
    high_.push_back(high);
    low_.push_back(low);
    close_.push_back(close);
    volume_.push_back(volume);
}

void TimeSeries::pushBar(const Bar& bar) {
    pushBar(bar.timestamp, bar.open, bar.high, bar.low, bar.close, bar.volume);
}

Bar TimeSeries::at(std::size_t index) const {
    if (index >= size()) {
        throw std::out_of_range("TimeSeries::at index out of range");
    }
    return (*this)[index];
}

Bar TimeSeries::operator[](std::size_t index) const noexcept {
    return Bar{
        .timestamp = timestamps_[index],
        .open = open_[index],
        .high = high_[index],
        .low = low_[index],
        .close = close_[index],
        .volume = volume_[index],
    };
}

bool TimeSeries::isMonotonicTimestamps() const noexcept {
    for (std::size_t i = 1; i < timestamps_.size(); ++i) {
        if (timestamps_[i] <= timestamps_[i - 1]) {
            return false;
        }
    }
    return true;
}

std::size_t TimeSeries::memoryBytes() const noexcept {
    return timestamps_.capacity() * sizeof(int64_t) +
           (open_.capacity() + high_.capacity() + low_.capacity() + close_.capacity() +
            volume_.capacity()) *
               sizeof(double);
}

} // namespace chronotape
