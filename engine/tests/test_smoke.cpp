#include <gtest/gtest.h>

#include "chronotape/version.hpp"

namespace {

TEST(SmokeTest, VersionIsNonEmptyAndMatchesConstant) {
    EXPECT_FALSE(chronotape::version().empty());
    EXPECT_EQ(chronotape::version(), chronotape::kVersion);
}

} // namespace
