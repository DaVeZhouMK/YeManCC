using YeManCC.Lighting;

static void Require(bool ok, string detail)
{
    if (!ok) throw new InvalidOperationException(detail);
}

int reports = 0;
foreach (int value in new[] { 0, 1, 33, 34, 66, 67, 100, -1, -2 })
{
    var expected = new FixedSourceOracle();
    using var terminal = new Recorder();
    var actual = new PinnedX2MiniProProtocol(terminal, CancellationToken.None, () => {});
    if (value >= 0)
        Require(expected.SetLedBrightness(value) && actual.SetLedBrightness(value), $"brightness {value}");
    else
    {
        Require(expected.SetLedColor(new(0, 128, 255), new(241, 17, 12),
            value == -1 ? OracleLevel.SolidColor : OracleLevel.Breathing), "oracle");
        Require(actual.SetLedColor(new(0, 128, 255), new(241, 17, 12),
            value == -1 ? LEDLevel.SolidColor : LEDLevel.Breathing), "color");
    }
    Require(expected.Terminal.Reports.Count == 5 && terminal.Reports.Count == 5, "zone count");
    for (int i = 0; i < 5; i++)
    {
        Require(terminal.Reports[i].Length == 65 &&
            expected.Terminal.Reports[i].SequenceEqual(terminal.Reports[i]), $"value {value}, zone {i}");
        reports++;
    }
}
foreach (int rejected in Enumerable.Range(1, 5))
foreach (LEDLevel? effect in new LEDLevel?[] { null, LEDLevel.SolidColor, LEDLevel.Breathing })
{
    using var terminal = new Recorder { RejectAt = rejected };
    var protocol = new PinnedX2MiniProProtocol(terminal, CancellationToken.None, () => {});
    bool ok = effect.HasValue
        ? protocol.SetLedColor(new(9, 8, 7), new(1, 2, 3), effect.Value)
        : protocol.SetLedBrightness(50);
    Require(!ok && terminal.Reports.Count == 5 && protocol.WriteAttempts == 5,
        $"partial write: attempt {rejected}, effect {effect}");
}
Console.WriteLine("PASS 15 partial-write cases: brightness, solid, breathing across five zones");
using var sink = new Recorder();
var guarded = new PinnedX2MiniProProtocol(sink, CancellationToken.None, () =>
{
    if (sink.Reports.Count != 0) throw new OperationCanceledException();
});
Require(!guarded.SetLedColor(default, default, LEDLevel.Rainbow), "unsupported effect");
sink.IsConnected = false;
Require(!guarded.SetLedBrightness(100) && sink.Reports.Count == 0, "disconnected");
sink.IsConnected = true;
try { guarded.SetLedBrightness(100); throw new InvalidOperationException("revocation ignored"); }
catch (OperationCanceledException) { Require(sink.Reports.Count == 1, "write after revocation"); }
Console.WriteLine($"PASS X2 Mini Pro: {reports} HC reports, unsupported effect, disconnect, revocation; fake HID only");

sealed class Recorder : ILightingHidTransport
{
    public bool IsConnected { get; set; } = true;
    public readonly List<byte[]> Reports = new();
    public int RejectAt { get; init; }
    public bool Write(byte[] report) { Reports.Add(report.ToArray()); return Reports.Count != RejectAt; }
    public void Dispose() {}
}
