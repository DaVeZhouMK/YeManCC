#include "../native/oem_shortcut_trace.h"
#include <cstdlib>
#include <cstring>
#include <iostream>

using ymcc::oemShortcutTrace::Buffer;

static void check(bool condition, const char* message) {
    if (condition) return;
    std::cerr << message << '\n';
    std::exit(1);
}

int main() {
    Buffer trace;
    std::atomic<bool> highFrequency{false};
    const auto noBatch = [](const Buffer::Batch&) { check(false, "unexpected batch"); };
    trace.offer(trace.ticket(), {"keyboard-hook", "receipt-queued"});
    trace.drain(noBatch);

    trace.setGate(highFrequency, true);
    const auto first = trace.ticket();
    check(highFrequency.load() && first, "high-frequency gate did not open");
    trace.offer(first, {"keyboard-hook", "receipt-queued", 10, 1, 2, 0, 0, 0, 124});
    trace.offer(first, {"keyboard-hook", "awaiting-neutral", 11, 1, 2, 0, 0, 0, 124});
    trace.offer(first, {"gpd-hid", "report-observed", 12, 1, 2, 3, 4, 0});
    unsigned drains = 0;
    trace.drain([&](const Buffer::Batch& batch) {
        ++drains;
        check(batch.count == 3, "pending batch did not drain");
        check(batch.edges[0].vk == 124 && std::strcmp(batch.edges[0].result, "receipt-queued") == 0,
              "F13 queue result missing");
        check(std::strcmp(batch.edges[1].result, "awaiting-neutral") == 0, "F13 refusal missing");
        check(batch.edges[2].observedMask == 4 && batch.edges[2].admittedMask == 0, "OEM observation lost");
    });
    check(drains == 1, "drain missed a pending batch");
    trace.drain(noBatch);

    trace.offer(first, {"oem-chord", "receipt-queued"});
    trace.setGate(highFrequency, false);
    check(!highFrequency.load() && !trace.ticket(), "high-frequency gate did not close");
    trace.drain(noBatch);
    trace.setGate(highFrequency, true);
    const auto second = trace.ticket();
    check(second && first != second, "reopen reused an old ticket");
    trace.offer(first, {"oem-chord", "receipt-post-failed"});
    trace.drain(noBatch);

    for (unsigned i = 0; i < Buffer::capacity + 3; ++i)
        trace.offer(second, {"raw-keyboard", "observed", i});
    trace.setGate(highFrequency, true);
    check(trace.ticket() == second, "reapplying an enabled gate changed the ticket");
    trace.drain([&](const Buffer::Batch& batch) {
        ++drains;
        check(batch.count == Buffer::capacity && batch.overflow == 3, "buffer capacity not enforced");
        for (unsigned i = 0; i < batch.count; ++i) check(batch.edges[i].tick == i, "edge order changed");
    });
    check(drains == 2, "bounded batch did not drain");
    trace.drain(noBatch);
    std::cout << "OEM_SHORTCUT_TRACE_SELFTEST_PASS\n";
}
