#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include "key_feedback_audio.h"
#include <iostream>
#include <string>

int wmain(int argc, wchar_t** argv) {
    if (argc != 2) return 2;
    using namespace ymcc::keyfeedback;
    const std::filesystem::path root(argv[1]);
    const auto path = root / L"asset.wav";
    constexpr char wave[] = "RIFF\x28\0\0\0WAVEfmt \x10\0\0\0\1\0\2\0"
        "\x44\xac\0\0\x10\xb1\2\0\4\0\x10\0data\4\0\0\0\x34\x12\x78\x56";
    const std::string valid(wave, sizeof(wave) - 1);
    unsigned checks = 0, failures = 0;
    const auto check = [&](bool ok, const char* label) {
        ++checks;
        if (!ok) { ++failures; std::cerr << label << '\n'; }
    };
    const auto read = [&](const std::filesystem::path& input, PcmReadFailure expected, const char* name) {
        auto failure = PcmReadFailure::Exception;
        auto samples = readPcm(input, failure);
        check(failure == expected && std::string_view(pcmReadFailureName(failure)) == name &&
              (expected == PcmReadFailure::None ? samples == std::vector<int16_t>{0x1234, 0x5678} : samples.empty()), name);
    };
    const auto writeAndRead = [&](const std::string& bytes, PcmReadFailure expected, const char* name) {
        std::ofstream file(path, std::ios::binary | std::ios::trunc);
        file.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
        file.close();
        if (!file) throw std::runtime_error("could not write WAV fixture");
        read(path, expected, name);
    };
    read(root / L"not-created.wav", PcmReadFailure::Open, "open-failed");
    writeAndRead({}, PcmReadFailure::SizeRange, "file-size-out-of-range");
    writeAndRead(std::string(maxAssetBytes + 1, '\0'), PcmReadFailure::SizeRange, "file-size-out-of-range");
    auto bad = valid; bad[0] = 'X';
    writeAndRead(bad, PcmReadFailure::Container, "not-riff-wave");
    bad = valid; bad[40] = 8;
    writeAndRead(bad, PcmReadFailure::TruncatedChunk, "truncated-chunk");
    bad = valid; bad[20] = 3;
    writeAndRead(bad, PcmReadFailure::Format, "missing-or-unsupported-pcm-format");
    bad = valid; bad[40] = 2;
    writeAndRead(bad, PcmReadFailure::Data, "missing-or-invalid-pcm-data");
    writeAndRead(valid, PcmReadFailure::None, "unknown");
    OutputFailureBudget budget;
    bool firstOnly = true;
    for (unsigned index = 0; index < outputFailureNames.size(); ++index) {
        const auto stage = static_cast<OutputFailure>(index);
        firstOnly &= budget.select(stage) && !budget.select(stage);
    }
    check(firstOnly && !budget.select(OutputFailure::Count), "output-failure-budget-selects-each-stage-once");
    check(outputSubmissionAsset(std::nullopt) == nullptr && outputSubmissionAsset(cues.size()) == nullptr &&
          std::wstring_view(outputSubmissionAsset(0)) == L"deck_ui_show_modal.wav",
          "only-known-submission-can-name-asset");
    Receipt receipt;
    Endpoint endpoint(receipt);
    std::optional<OutputFault> fault = OutputFault{OutputFailure::Open, E_FAIL};
    bool playbackBegan = true;
    check(endpoint.submit({}, 100, false, [] { return false; }, fault, playbackBegan) &&
          !fault && !playbackBegan && receipt.opens == 0,
          "cancelled-submit-is-not-an-output-failure");
    std::cout << checks << " checks, " << failures << " failures\n";
    return failures ? 1 : 0;
}
