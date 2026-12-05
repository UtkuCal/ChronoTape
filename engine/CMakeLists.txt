cmake_minimum_required(VERSION 3.24)

project(ChronoTapeEngine
    VERSION 0.1.0
    DESCRIPTION "C++20 backtesting, optimization and market replay engine"
    LANGUAGES CXX
)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

option(CHRONOTAPE_BUILD_TESTS "Build unit tests with GoogleTest" ON)
option(CHRONOTAPE_BUILD_CLI "Build standalone native CLI runner" ON)
option(CHRONOTAPE_BUILD_BENCHMARKS "Build native benchmark suite" ON)
option(CHRONOTAPE_ENABLE_SANITIZERS "Enable AddressSanitizer and UndefinedBehaviorSanitizer" OFF)

# ------------------------------------------------------------------------------
# Core static library (platform-independent C++20)
# ------------------------------------------------------------------------------
add_library(chronotape_core STATIC
    src/version.cpp
    src/time_series.cpp
    src/csv_parser.cpp
    src/indicators.cpp
    src/strategy.cpp
    src/backtester.cpp
    src/optimizer.cpp
)
add_library(chronotape::core ALIAS chronotape_core)

target_include_directories(chronotape_core
    PUBLIC
        $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
)

target_compile_features(chronotape_core PUBLIC cxx_std_20)

if(MSVC)
    target_compile_options(chronotape_core PRIVATE /W4 /permissive-)
else()
    target_compile_options(chronotape_core PRIVATE -Wall -Wextra -Wpedantic)
endif()

if(CHRONOTAPE_ENABLE_SANITIZERS)
    if(MSVC)
        target_compile_options(chronotape_core PUBLIC /fsanitize=address)
    else()
        target_compile_options(chronotape_core PUBLIC -fsanitize=address,undefined -fno-omit-frame-pointer)
        target_link_options(chronotape_core PUBLIC -fsanitize=address,undefined)
    endif()
endif()

# ------------------------------------------------------------------------------
# Unit tests (GoogleTest)
# ------------------------------------------------------------------------------
if(CHRONOTAPE_BUILD_TESTS AND NOT EMSCRIPTEN)
    include(FetchContent)

    FetchContent_Declare(
        googletest
        URL https://github.com/google/googletest/archive/refs/tags/v1.15.2.zip
        DOWNLOAD_EXTRACT_TIMESTAMP TRUE
    )
    set(gtest_force_shared_crt ON CACHE BOOL "" FORCE)
    set(INSTALL_GTEST OFF CACHE BOOL "" FORCE)
    FetchContent_MakeAvailable(googletest)

    enable_testing()
    include(GoogleTest)

    add_executable(chronotape_tests
        tests/test_smoke.cpp
        tests/test_time_series.cpp
        tests/test_csv_parser.cpp
        tests/test_indicators.cpp
        tests/test_backtester.cpp
        tests/test_optimizer.cpp
    )
    target_link_libraries(chronotape_tests
        PRIVATE
            chronotape::core
            GTest::gtest_main
    )

    if(MSVC)
        target_compile_options(chronotape_tests PRIVATE /W4 /permissive-)
    else()
        target_compile_options(chronotape_tests PRIVATE -Wall -Wextra -Wpedantic)
    endif()

    gtest_discover_tests(chronotape_tests)
endif()

# ------------------------------------------------------------------------------
# Native CLI runner
# ------------------------------------------------------------------------------
if(CHRONOTAPE_BUILD_CLI AND NOT EMSCRIPTEN)
    add_executable(chronotape_cli cli/main.cpp)
    target_link_libraries(chronotape_cli PRIVATE chronotape::core)
    if(MSVC)
        target_compile_options(chronotape_cli PRIVATE /W4 /permissive-)
    else()
        target_compile_options(chronotape_cli PRIVATE -Wall -Wextra -Wpedantic)
    endif()
endif()

# ------------------------------------------------------------------------------
# Native Benchmark Suite
# ------------------------------------------------------------------------------
if(CHRONOTAPE_BUILD_BENCHMARKS AND NOT EMSCRIPTEN)
    add_executable(chronotape_bench benchmarks/bench_backtester.cpp)
    target_link_libraries(chronotape_bench PRIVATE chronotape::core)
    if(MSVC)
        target_compile_options(chronotape_bench PRIVATE /W4 /permissive-)
    else()
        target_compile_options(chronotape_bench PRIVATE -Wall -Wextra -Wpedantic)
    endif()
endif()

# ------------------------------------------------------------------------------
# WebAssembly Module (Emscripten embind)
# ------------------------------------------------------------------------------
if(EMSCRIPTEN)
    add_executable(chronotape_wasm wasm/bindings.cpp)
    target_link_libraries(chronotape_wasm PRIVATE chronotape::core)
    target_compile_options(chronotape_wasm PRIVATE -Wall -Wextra -Wpedantic)
    target_link_options(chronotape_wasm PRIVATE
        "-lembind"
        "-sMODULARIZE=1"
        "-sEXPORT_ES6=1"
        "-sEXPORT_NAME=createChronoTapeModule"
        "-sALLOW_MEMORY_GROWTH=1"
        "-sINITIAL_MEMORY=33554432"
        "-sENVIRONMENT=web,worker,node"
    )
    set_target_properties(chronotape_wasm PROPERTIES
        OUTPUT_NAME "chronotape"
        SUFFIX ".mjs"
    )
endif()
