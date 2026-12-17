global using System;
global using System.Collections.Generic;
global using System.Linq;
global using System.IO;
global using System.Threading;
global using System.Threading.Tasks;
global using File = PadFixtureReceipt;

internal static class PadFixtureReceipt
{
    internal static string? Json;
    internal static byte[] ReadAllBytes(string path) => System.IO.File.ReadAllBytes(path);
    internal static void WriteAllBytes(string path, byte[] content)
    {
        if (Path.GetFileName(path) != "embedded-composite200.json" || content.Length == 0)
            throw new InvalidOperationException("Unexpected descriptor output");
    }
    internal static void WriteAllText(string destination, string content)
    {
        if (destination != ":memory:" || Json != null)
            throw new InvalidOperationException("Unexpected fixture output");
        Json = content;
    }
}
