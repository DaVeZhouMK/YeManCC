#pragma once
#include <array>
#include <cstdint>

// Fixture-only interface. The actual proof runs against simulated Win32 leaves
// in a separate translation unit; it cannot call into the live desktop path.
namespace monitor_lossless_fixture {
constexpr unsigned long gamePid=17, outputPid=23;
constexpr std::uint64_t epoch=116444736000000000ULL, gameBirth=epoch+10000000, outputBirth=epoch+20000000;
enum class Change { None, OutputMoved, GameMoved, OutputMinimized, GameMinimized, GameReused,
    OutputReused, OutputHidden, ForegroundLost, GameEmpty, SecondOutput, OtherImage, OutputExited, GameExited, GameWaitFailed,
    PowerDenied, PowerRevokedDuringImage, PowerRevokedDuringClose };
struct Readback {
    std::array<std::uint64_t,3> proof;
    unsigned opens, closes;
    bool queried;
    const char* evidence;
};
Readback find(unsigned long pid,std::uint64_t birth,std::uint64_t poll,Change during);
}
