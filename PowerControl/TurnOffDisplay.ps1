param([switch]$RecoveryWorker)
$ErrorActionPreference = 'Stop'

# Both the shortcut and the two menus launch this same file. Never force monitor
# power, synthesize input, schedule a wake, or set sleep/hibernate timeouts.
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

public sealed class DisplayPower : NativeWindow
{
    private static readonly Guid Yeman = new Guid("1cb8b882-a900-4b9f-9bac-99d151e64441");
    private static readonly Guid Video = new Guid("7516b95f-f776-4464-8c53-06167f40cc99");
    private static readonly Guid Idle = new Guid("3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e");
    private static readonly Guid Display = new Guid("6fe69556-704a-47a0-8f24-c28d936fda47");
    [DllImport("powrprof.dll")] static extern uint PowerGetActiveScheme(IntPtr root, out IntPtr value);
    [DllImport("powrprof.dll")] static extern uint PowerSetActiveScheme(IntPtr root, [In] ref Guid scheme);
    [DllImport("powrprof.dll")] static extern uint PowerReadACValueIndex(IntPtr root, ref Guid scheme, ref Guid sub, ref Guid key, out uint value);
    [DllImport("powrprof.dll")] static extern uint PowerWriteACValueIndex(IntPtr root, ref Guid scheme, ref Guid sub, ref Guid key, uint value);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr ptr);
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode, Size=32)]
    struct Reason { public uint version, flags; public string text; }
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr PowerCreateRequest(ref Reason reason);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool PowerSetRequest(IntPtr handle, int type);
    [DllImport("kernel32.dll")] static extern bool PowerClearRequest(IntPtr handle, int type);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("user32.dll", SetLastError=true)] static extern IntPtr RegisterPowerSettingNotification(IntPtr hwnd, ref Guid id, uint flags);
    [DllImport("user32.dll")] static extern bool UnregisterPowerSettingNotification(IntPtr token);

    static void Check(uint code) { if (code != 0) throw new Win32Exception((int)code); }
    static Guid Active()
    {
        IntPtr p;
        Check(PowerGetActiveScheme(IntPtr.Zero, out p));
        try { return (Guid)Marshal.PtrToStructure(p, typeof(Guid)); }
        finally { LocalFree(p); }
    }
    static uint Read()
    {
        Guid scheme=Yeman, sub=Video, key=Idle;
        uint n;
        Check(PowerReadACValueIndex(IntPtr.Zero, ref scheme, ref sub, ref key, out n));
        return n;
    }
    static void Activate(Guid scheme)
    {
        Check(PowerSetActiveScheme(IntPtr.Zero, ref scheme));
    }
    // Intentionally no scheme argument: even rollback can only write Yeman AC VIDEOIDLE.
    static void Write(uint seconds)
    {
        Guid scheme=Yeman, sub=Video, key=Idle;
        Check(PowerWriteACValueIndex(IntPtr.Zero, ref scheme, ref sub, ref key, seconds));
        if (Active()==Yeman) Activate(Yeman);
        if (Read()!=seconds) throw new IOException("Display timeout changed");
    }
    static void RestoreIdle(uint original)
    {
        if (Read()==1) Write(original);
    }
    static void RestorePlan(Guid original)
    {
        if (original!=Yeman && Active()==Yeman) Activate(original);
    }
    static bool Online { get { return SystemInformation.PowerStatus.PowerLineStatus==PowerLineStatus.Online; } }

    // The independent helper receives a snapshot before mutation. EOF means
    // the owner died. No persistent task, startup hook, or shared state file.
    public static void Recover()
    {
        if (!Console.IsInputRedirected || !Console.IsOutputRedirected) return;
        Guid plan=Guid.Parse(Console.ReadLine());
        uint original=uint.Parse(Console.ReadLine());
        if (original==1 || Active()!=plan || Read()!=original) return;
        Console.WriteLine("ready");
        Console.Out.Flush();
        if (Console.ReadLine()!="armed") return;
        var first=System.Threading.Tasks.Task.Factory.StartNew(() => Console.ReadLine());
        if (!first.Wait(10000) || first.Result!="restored")
        {
            try { RestoreIdle(original); }
            finally { RestorePlan(plan); }
            return;
        }
        if (plan!=Yeman && Console.ReadLine()!="done") RestorePlan(plan);
    }

    static Process StartGuard(string script, Guid plan, uint original)
    {
        var info=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
            "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \""+script+"\" -RecoveryWorker");
        info.UseShellExecute=false;
        info.CreateNoWindow=true;
        info.RedirectStandardInput=true;
        info.RedirectStandardOutput=true;
        var child=Process.Start(info);
        try
        {
            child.StandardInput.AutoFlush=true;
            child.StandardInput.WriteLine(plan);
            child.StandardInput.WriteLine(original);
            var ready=child.StandardOutput.ReadLineAsync();
            if (!ready.Wait(8000) || ready.Result!="ready") throw new IOException("Recovery unavailable");
            return child;
        }
        catch { child.StandardInput.Close(); child.Dispose(); throw; }
    }

    readonly ApplicationContext loop=new ApplicationContext();
    readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();
    readonly System.Windows.Forms.Timer relightTimer=new System.Windows.Forms.Timer();
    const int RelightMs=5000;
    long relightUntil=-1;
    readonly Stopwatch elapsed=new Stopwatch();
    bool armed, off, done, idleRestored;
    int displayState=-1;
    uint original;
    Guid plan;
    Process guard;
    Exception failure;

    void Finish()
    {
        done=true;
        loop.ExitThread();
    }
    // One deadline per possible wake. A repeated On does not extend it.
    // Do not request another blank if this was a transient display event.
    void ObserveDisplay(int state)
    {
        displayState=state;
        if (!armed || done) return;
        if (state==0) off=true;
        if (!off || state!=1 || relightUntil>=0) return;
        relightUntil=elapsed.ElapsedMilliseconds+RelightMs;
        relightTimer.Interval=RelightMs;
        relightTimer.Start();
    }
    void CheckRelight(object sender, EventArgs args)
    {
        relightTimer.Stop();
        if (done || relightUntil<0) return;
        long remaining=relightUntil-elapsed.ElapsedMilliseconds;
        if (remaining>0)
        {
            relightTimer.Interval=(int)remaining;
            relightTimer.Start();
            return;
        }
        relightUntil=-1;
        if (displayState==1 || displayState==2) Finish();
    }
    protected override void WndProc(ref Message m)
    {
        if (m.Msg==0x218)
        {
            int code=m.WParam.ToInt32();
            if (code==0x8013 && m.LParam!=IntPtr.Zero &&
                Display.Equals(Marshal.PtrToStructure(m.LParam,typeof(Guid))) &&
                Marshal.ReadInt32(m.LParam,16)==4)
            {
                ObserveDisplay(Marshal.ReadInt32(m.LParam,20));
            }
            if (code==4 || code==18 || (code==10 && !Online)) Finish();
        }
        if (m.Msg==0x11 || m.Msg==0x10) Finish();
        base.WndProc(ref m);
    }
    void ResetIdle()
    {
        if (!armed || idleRestored) return;
        RestoreIdle(original);
        idleRestored=true;
        guard.StandardInput.WriteLine("restored");
    }
    void Tick(object sender, EventArgs args)
    {
        try
        {
            if (!Online || Active()!=Yeman) { Finish(); return; }
            long ms=elapsed.ElapsedMilliseconds;
            // Undo the temporary one-second timeout even during the hold:
            // leaving it armed could turn a real wake into another blank.
            if (ms>=3500 || relightUntil>=0) ResetIdle();
            if (!off && ms>=10000) { Finish(); return; }
            if (off && idleRestored)
            {
                if (timer.Interval!=30000) timer.Interval=30000;
                if (ms>=8*60*60*1000) Finish();
            }
        }
        catch (Exception e) { failure=e; Finish(); }
    }

    void Run(string script)
    {
        plan=Active();
        original=Read();
        // A pre-existing one-second timeout cannot be distinguished from
        // our own temporary setting. Never start another blanking cycle.
        if (original==1 || !Online) throw new InvalidOperationException("Unsafe starting state");
        IntPtr token=IntPtr.Zero, request=IntPtr.Zero;
        bool system=false, execution=false, switched=false;
        try
        {
            CreateHandle(new CreateParams { Style=unchecked((int)0x80000000) });
            Guid id=Display;
            token=RegisterPowerSettingNotification(Handle,ref id,0);
            if (token==IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
            guard=StartGuard(script,plan,original);
            Application.DoEvents();
            if (done || displayState!=1 || !Online || Active()!=plan || Read()!=original) return;
            var reason=new Reason { flags=1, text="YMCC screen-off download" };
            request=PowerCreateRequest(ref reason);
            if (request==IntPtr.Zero || request==new IntPtr(-1)) throw new Win32Exception(Marshal.GetLastWin32Error());
            system=PowerSetRequest(request,1);
            execution=PowerSetRequest(request,3);
            if (!system || !execution) throw new Win32Exception(Marshal.GetLastWin32Error());
            guard.StandardInput.WriteLine("armed");
            if (plan!=Yeman)
            {
                switched=true;
                Activate(Yeman);
            }
            if (!Online || Active()!=Yeman || Read()!=original || guard.HasExited) return;
            relightTimer.Tick+=CheckRelight;
            armed=true;
            elapsed.Start();
            Write(1);
            timer.Tick+=Tick;
            timer.Interval=200;
            timer.Start();
            if (!done) Application.Run(loop);
            if (failure!=null) throw failure;
        }
        finally
        {
            relightTimer.Dispose();
            timer.Dispose();
            try
            {
                try { ResetIdle(); }
                finally { if (switched) RestorePlan(plan); }
                if (switched && idleRestored) guard.StandardInput.WriteLine("done");
            }
            finally
            {
                if (execution) PowerClearRequest(request,3);
                if (system) PowerClearRequest(request,1);
                if (request!=IntPtr.Zero && request!=new IntPtr(-1)) CloseHandle(request);
                if (token!=IntPtr.Zero) UnregisterPowerSettingNotification(token);
                if (Handle!=IntPtr.Zero) DestroyHandle();
                loop.Dispose();
                if (guard!=null)
                {
                    guard.StandardInput.Close();
                    guard.WaitForExit(3000);
                    guard.Dispose();
                }
            }
        }
    }

    public static void Start(string script)
    {
        using (var gate=new Mutex(false,@"Local\YMCC.ScreenDownload"))
        {
            try { if (!gate.WaitOne(0)) return; }
            catch (AbandonedMutexException) { gate.ReleaseMutex(); return; }
            try { new DisplayPower().Run(script); }
            finally
            {
                // Swallow queued presses across all launchers after relight.
                Thread.Sleep(2500);
                gate.ReleaseMutex();
            }
        }
    }
}
'@

if ($RecoveryWorker) { [DisplayPower]::Recover(); return }
try {
    [DisplayPower]::Start($PSCommandPath)
} catch {
    $message = -join ([char[]](0x5173,0x5c4f,0x4e0b,0x8f7d,0x672a,0x5b8c,0x6210,0xff0c,0x8bf7,0x68c0,0x67e5,0x63d2,0x7535,0x72b6,0x6001,0x548c,0x91ce,0x86ee,0x7535,0x6e90,0x65b9,0x6848))
    [void][System.Windows.Forms.MessageBox]::Show($message, 'YMCC')
    exit 1
}
