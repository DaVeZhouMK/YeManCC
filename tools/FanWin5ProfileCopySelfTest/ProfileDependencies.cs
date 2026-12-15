// Only model dependencies. No actual HC managers, device, transport or motherboard access.
using System;
using HandheldCompanion.Misc;
using Newtonsoft.Json;
namespace HandheldCompanion
{
    public enum UpdateSource { Background }
}
namespace HandheldCompanion.Devices
{
    public class IDevice
    {
        public static bool FailRead;
        private static readonly IDevice current = new();
        public static IDevice GetCurrent() => FailRead ? throw new InvalidOperationException("test-device-read") : current;
        public double Tjmax=95;
        public static readonly Guid BestPerformanceGuid=Guid.NewGuid(), BetterPerformanceGuid=Guid.NewGuid();
    }
    public sealed class GPDWin5
    {
        public PowerProfile[] DevicePowerProfiles { get; set; } = [];
        public bool Online = true;
        public int OpenReads;
        public bool IsOpen { get { OpenReads++; return Online; } }
        public int Applications, Writes;
        public PowerProfile Submitted;
        public double LastDuty;
        public void PowerProfileManager_Applied(PowerProfile profile, UpdateSource source)
        {
            Applications++;
            Submitted = profile;
        }
        public System.Action DuringWrite { get; set; }
        public void SetFanDuty(double value) { Writes++; LastDuty = value; DuringWrite?.Invoke(); }
    }
    public sealed class GPDWin4 {}
}
namespace HandheldCompanion.Shared
{
    public static class LogManager { public static void LogCritical(string s,double t) {} }
}
namespace HandheldCompanion.Utils
{
    public static class FileUtils { public static string MakeValidFileName(string name) => name; }
    public static class MotherboardInfo { public static int NumberOfCores=>8; }
}
namespace HandheldCompanion.Managers
{
    public enum CoreParkingMode { AllCoresAuto, Test }
    public enum CPUBoostLevel { Enabled, Test }
    public static class OSPowerMode { public static Guid BetterPerformance=>Guid.Empty; }
    public static class ManagerFactory
    {
        public static readonly PowerProfileManager powerProfileManager=new();
    }
    public class PowerProfileManager
    {
        public int Calls;
        public PowerProfile CloneProfile(PowerProfile source)
        {
            ++Calls;
            string json=JsonConvert.SerializeObject(source);
            return JsonConvert.DeserializeObject<PowerProfile>(json) ?? new PowerProfile();
        }
    }
}
