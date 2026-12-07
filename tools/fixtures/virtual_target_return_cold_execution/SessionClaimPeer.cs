using System.Globalization;
using YeManCC.SharedSleepPower;
using YeManInputHost.Diagnostics;

internal static class SessionClaimPeer
{
    private static void Publish(string directory, string name)
    {
        string path = Path.Combine(directory, name);
        File.WriteAllText(path + ".tmp", name);
        File.Move(path + ".tmp", path);
    }

    private static bool WaitFor(string directory, string name)
    {
        string path = Path.Combine(directory, name);
        long end = Environment.TickCount64 + 7000;
        while (!File.Exists(path) && Environment.TickCount64 < end)
            Thread.Sleep(10);
        return File.Exists(path);
    }

    private static int Main(string[] args)
    {
        if (args.Length != 7 || args[0] != "--private-claim" || args[1] is not ("return" or "exit")) return 2;
        string directory = args[2], image = args[3];
        var parent = new RemotePowerProcessV1 {
            Pid = uint.Parse(args[4], CultureInfo.InvariantCulture),
            Session = uint.Parse(args[5], CultureInfo.InvariantCulture),
            Birth100ns = ulong.Parse(args[6], CultureInfo.InvariantCulture)
        };
        if (!WaitFor(directory, "offer-ready")) return 3;
        string header = File.ReadAllText(Path.Combine(directory, "offer.txt"));
        if (!RemotePowerOfferHeaderV1.TryParse(header, out var offer)) return 4;
        var binding = new HostInputPowerBinding(parent, image);
        var tuple = new HostInputPowerBinding.Tuple("private-claimed-ps5", offer.Binding.Request.Low, "private-claimed-nonce");
        if (!binding.TryBorrow(tuple, RemotePowerPurpose.InputFrame, header, out var borrower, out string reason)
            || borrower is null || !borrower.Current)
        {
            Console.Error.WriteLine(reason);
            return 5;
        }
        Publish(directory, "claimed");
        if (!WaitFor(directory, "finish")) return 6;
        if (args[1] == "exit")
        {
            // Simulate loss after authentication, with no terminal receipt.
            GC.KeepAlive(borrower);
            return 0;
        }
        binding.RetireAll();
        if (!binding.HasBorrowers || !binding.HasUnreturnedLocalOwnership || borrower.Current) return 7;
        borrower.Dispose();
        binding.Maintenance();
        if (binding.HasBorrowers || binding.HasUnreturnedLocalOwnership || binding.SettlementFailures != (0, 0)) return 8;
        Publish(directory, "returned");
        return 0;
    }
}
