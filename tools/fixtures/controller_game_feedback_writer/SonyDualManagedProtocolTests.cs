using System.Text.Json;
using YeManInputHost.Diagnostics;

// Compile alongside InputHost with SonyDualFixture as StartupObject. No SDK
// controller, HostSession, pipe, HID write or desktop interaction.
internal static class SonyDualFixture
{
    public static int Main(string[] args) => args.Length switch
    {
        0 => Program.CheckDualFeedback(),
        2 when args[0]=="--native-surface" => Program.CheckDualFeedback(args[1]),
        4 when args[0]=="--native-surface" && args[2]=="--native-motion" => Program.CheckDualFeedback(args[1],args[3]),
        6 when args[0]=="--native-surface" && args[2]=="--native-motion" && args[4]=="--native-stick" =>
            Program.CheckDualFeedback(args[1],args[3],args[5]),
        _ => 2,
    };
}

internal static partial class Program
{
    internal static int CheckDualFeedback(string? surfacePath=null,string? motionPath=null,string? stickPath=null)
    {
        int checks = 0;
        void Need(bool ok, string name)
        {
            ++checks;
            if (!ok) throw new InvalidOperationException(name);
            Console.WriteLine("PASS " + name);
        }
        string Frame(string extra) => $$"""{"protocolVersion":1,"command":"SUBMIT_FRAME","requestId":"f1","sequence":2,"runId":"run-1","epoch":1,"powerGeneration":1,"targetId":"target-1","ownerIdentity":"coordinator","persona":"dualsense-edge","profileIdentity":"dualsense-edge","startupNonce":"alloc-probe-nonce-0123456789","configRevision":1,"configHash":"{{new string('A',64)}}","buttons":0,"lx":0,"ly":0,"rx":0,"ry":0,"lt":0,"rt":0,"sampleSequence":1,"monotonicTick":1,"normalizedInputHash":"{{CanonicalFrameHash(0,0,0,0,0,0,0)}}","motionPairProofId":"pair-unproven-safe-zero"{{extra}}}""";
        const string key = ",\"sonyDualRevision\":";
        string live = Frame(key+"41");
        Need(TryParseEnvelope(live,out var e,out _) && e!.SonyDualRevision==41,"live Edge frame");
        using (var profiles = new SdkDataOnlyProfiles())
        {
            profiles.LoadDefaultProfiles();
            var profile = ApplySonyAxisDeclarationSwap(profiles.GetProfile("dualsense-edge"))!;
            var report = BuildDualSenseDataOnlyReport(profile,e! with {
                Buttons=0x1729,Lx=1f,Ly=1f,LtRaw=200f/255f
            },5);
            Need(report.Length==63 && report[0]==255 && report[1]==0 && report[4]==200 &&
                report[7]==0x21 && report[8]==0x17 && report[9]==1,"Edge USB input wire");
            Console.WriteLine("USB=01"+Convert.ToHexString(report));
            const string padClick=",\"sonyDualPadClickRevision\":41";
            foreach(bool feedback in new[]{false,true}) {
                var request=Frame((feedback?key+"41":"")+padClick);
                Need(TryParseEnvelope(request,out var click,out _) &&
                    click!.SonyDualRevision==(feedback?41ul:0ul),"independent switch is not a feedback grant");
                var data=BuildDualSenseDataOnlyReport(profile,click!,5);
                Need(data[9]==2 && data[32]==0x81 && data[36]==0x82,"click without ghost contacts");
                var released=BuildDualSenseDataOnlyReport(profile,e!,5);
                data[9]=0;
                Need(data.SequenceEqual(released),"release changes only the switch bit");
            }
            foreach(var bad in new[]{"0","-1","false","null","1.5","\"1\"","18446744073709551616"})
                Need(!TryParseEnvelope(Frame(",\"sonyDualPadClickRevision\":"+bad),out _,out _),"invalid standalone switch "+bad);
            foreach(var other in new[]{"steamdeck","elite","dualsense","dualshock4"})
                Need(!TryParseEnvelope(Frame(padClick).Replace("dualsense-edge",other),out _,out _),"no standalone switch on "+other);
            Need(!TryParseEnvelope(Frame(padClick+key+"42"),out _,out _) &&
                !TryParseEnvelope(Frame(padClick+padClick),out _,out _),"reject mixed revisions and duplicate switches");
            const string side="{\"active\":true,\"click\":false,\"x\":0,\"y\":0,\"pressure\":0}";
            Need(!TryParseEnvelope(Frame(padClick+",\"touchpads\":{\"left\":"+side+",\"right\":"+side+"}"),out _,out _),
                "standalone switch cannot click an unrelated touch");
            if (motionPath is not null)
            {
                var lines = File.ReadAllLines(motionPath);
                Need(lines.Length==32,"16 full and compact native motion pairs");
                string compactToken=new string('A',64);
                byte[] active={0,128,255,127,255,255,0,32,0,240,77,1};
                byte[] zero=new byte[12];
                for(int index=0;index<lines.Length;index+=2)
                {
                    int seq=index/2+1;
                    bool motion=seq%2==0;
                    string request=lines[index];
                    Need(TryParseEnvelope(request,out var full,out _) && full!.Persona=="dualsense-edge" &&
                        full.Sequence==(ulong)seq && full.ImuAdmitted==motion &&
                        full.MotionPairProofId==(motion?"sony-dual-same-report-v1":"pair-unproven-safe-zero"),
                        "native motion full parser "+seq);
                    var data=BuildDualSenseDataOnlyReport(profile,full!,seq);
                    Need(data.AsSpan(15,12).SequenceEqual(motion?active:zero),
                        "native signed IMU counts survive Edge USB "+seq);
                    string armed=request[..^1]+key+"41}";
                    Need(TryParseEnvelope(armed,out var withFeedback,out _) && withFeedback!.SonyDualRevision==41 &&
                        BuildDualSenseDataOnlyReport(profile,withFeedback,seq).SequenceEqual(data),
                        "motion coexists with feedback "+seq);
                    string text=lines[index+1][..^1]+",\"frameReplyBinding\":\""+compactToken+"\"}";
                    byte[] utf8=System.Text.Encoding.UTF8.GetBytes(text);
                    var reader=new CompactWireReader(utf8);
                    Need(reader.TryRead(full!,compactToken,out var compact) && compact!.ImuAdmitted==motion &&
                        compact.MotionPairProofId==full!.MotionPairProofId &&
                        BuildDualSenseDataOnlyReport(profile,compact,seq).SequenceEqual(data),
                        "compact fast decoder identical motion "+seq);
                    Need(TryParseEnvelope(text,out var fallback,out _,full,compactToken) &&
                        BuildDualSenseDataOnlyReport(profile,fallback!,seq).SequenceEqual(data),
                        "compact JSON fallback identical motion "+seq);
                }
            }
            if (stickPath is not null)
            {
                var lines = File.ReadAllLines(stickPath);
                Need(lines.Length==24,"eight right/left/UI native stick triples");
                // Fixed signed shorts +8907,+5938 from the same synthetic local
                // rotation. USB inverts Y, and a released axis centers at 128.
                byte[][] axes = [[128,128,162,104],[162,104,128,128],[128,128,128,128]];
                byte[] zero = new byte[12];
                for (int i=0;i<lines.Length;i++)
                {
                    var phase=i%3;
                    Need(TryParseEnvelope(lines[i],out var frame,out _) && frame!.Persona=="dualsense-edge" &&
                        frame.Sequence==(ulong)(i+1) && !frame.ImuAdmitted &&
                        frame.MotionPairProofId==(phase==2?"pair-unproven-safe-zero":"sony-dual-stick-same-report-v1"),
                        "native stick parser and exclusive route "+i);
                    byte[] usb=BuildDualSenseDataOnlyReport(profile,frame!,i+1);
                    Need(usb.Length==63 && usb.AsSpan(0,4).SequenceEqual(axes[phase]) &&
                        usb[4]==0 && usb[5]==0,"native stick right left UI USB "+i);
                    Need(usb.AsSpan(15,12).SequenceEqual(zero),"no duplicate raw gyro on USB "+i);
                }
            }
            if (surfacePath is not null)
            {
                var requests = File.ReadAllLines(surfacePath);
                Need(requests.Length==12,"native USB/BT surface replay size");
                for (int i=0;i<requests.Length;i++)
                {
                    bool parsed = TryParseEnvelope(requests[i],out var frame,out var why);
                    Need(parsed && frame!.Persona=="dualsense-edge" && frame.Sequence==(ulong)(i+1),
                        "native surface full frame "+i+(parsed?"":" "+why));
                    byte[] usb = BuildDualSenseDataOnlyReport(profile,frame!,i+1);
                    bool edge=i>=6, released=i%3==2, two=i%3==0;
                    Need(usb[9]==(released?0:edge?0xf6:6),"only original Edge supplies paddles and Fn "+i);
                    Need(usb[32]==(two?1:0x81) && usb[36]==(released?0x82:2) &&
                        ReadDualSenseContact(usb,32)==(two?(151,899):(0,0)) &&
                        ReadDualSenseContact(usb,36)==(released?(0,0):(1919,0)),
                        "two contacts, independent up, then UI neutral "+i);
                    Need(usb[7]==8 && usb[8]==0 && usb[4]==0 && usb[5]==0,
                        "surface input does not synthesize buttons or triggers "+i);
                    // The trigger writer extends the typed full envelope after
                    // serialization. Its binding must not change input bytes.
                    string armed = requests[i][..^1]+key+"41}";
                    Need(TryParseEnvelope(armed,out var withEffects,out _) &&
                        withEffects!.SonyDualRevision==41 &&
                        BuildDualSenseDataOnlyReport(profile,withEffects,i+1).SequenceEqual(usb),
                        "physical feedback binding preserves surface "+i);
                    Need(!TryParseEnvelope(armed.Replace("dualsense-edge","steamdeck"),out _,out _) &&
                        !TryParseEnvelope(armed.Replace("dualsense-edge","elite"),out _,out _),
                        "another persona never inherits Sony frames "+i);
                    if (!released)
                    {
                        string forged = armed.Replace("\"pressure\":0","\"pressure\":32768");
                        Need(forged!=armed && !TryParseEnvelope(forged,out _,out _),
                            "invalid physical touch pressure refused "+i);
                    }
                }
            }
        }
        Need(TryParseEnvelope(Frame(""),out var old,out _) && old!.SonyDualRevision==0,"ordinary Edge unchanged");
        foreach (string bad in new[]{"0","-1","null","1.5","true","1"+key+"2"})
            Need(!TryParseEnvelope(Frame(key+bad),out _,out _),"invalid revision "+bad);
        Need(!TryParseEnvelope(live.Replace("dualsense-edge","steamdeck"),out _,out _),"foreign persona");

        var box = new HostGameOutputObservation();
        object owner = new();
        var binding = box.Bind(owner,"dualsense-edge");
        const string ack = "{\"ok\":true}";
        string Read(ulong revision=41,int limit=16384) => box.AppendDualEffects(ack,owner,revision,limit);
        byte[] body = new byte[63];
        void Send(byte mask, byte right, byte left)
        {
            body[0]=mask;body.AsSpan(10,11).Fill(right);body.AsSpan(21,11).Fill(left);
            box.Observe(binding,owner,0,2,body,16);
        }
        Send(12,1,2);
        Need(Read()==ack && Read()==ack,"pre-arm update rejected");
        Send(4,0x21,0x77); Send(8,0x55,0x22); Send(0,0,0);
        Array.Clear(body);
        Need(Read(41,5)==ack,"capacity refusal");
        using var result=JsonDocument.Parse(Read());
        Console.WriteLine("ACK="+result.RootElement.GetRawText());
        var d=result.RootElement.GetProperty("sonyDualEffects");
        Need(d.GetProperty("mask").GetInt32()==12 && d.GetProperty("source").GetUInt64()==41 &&
            d.GetProperty("binding").GetUInt64()==binding.Generation && d.GetProperty("revision").GetUInt64()==2 &&
            d.GetProperty("effects").GetString()==string.Concat(Enumerable.Repeat("21",11))+string.Concat(Enumerable.Repeat("22",11)),
            "separate sides survive LED and buffer reuse");
        Need(Read()==ack,"single drain");
        Send(4,5,8);Send(0,0,0);
        _=box.TryAppend(ack,owner,16384,false,true);
        Need(Read().Contains("0505050505050505050505"+new string('0',22)),"right stop survives diagnostic drain");
        Send(8,9,5); Need(Read(42)==ack && Read(42)==ack,"source replacement clears pending");
        body[0]=12;
        box.Observe(binding,owner,1,2,body,17);
        box.Observe(binding,owner,0,1,body,18);
        box.Observe(binding,owner,0,2,body.AsMemory(0,62),19);
        box.Observe(binding,new object(),0,2,body,20);
        Need(Read(42)==ack,"wrong transport, ID, size and sender");
        Send(12,2,3);Need(Read(0)==ack && Read()==ack,"neutral disarms");
        Send(12,2,3);box.Revoke();Need(Read()==ack,"revoke clears updates");
        var stale=binding;
        binding=box.Bind(owner,"dualsense-edge");_=Read();
        body[0]=12;box.Observe(stale,owner,0,2,body,21);Need(Read()==ack,"old SDK delegate rejected");
        Send(15,1,2);
        var motor=box.TryAppend(ack,owner,16384,true,false);
        Need(motor.Contains("gameFeedbackLeft") && Read().Contains("sonyDualEffects"),"independent motor and trigger ACKs");
        // A motor receipt is Host-bound, whereas adaptive triggers are also
        // source-bound. Both must cross the Sony admission boundary together.
        foreach (bool raw in new[]{false,true}) foreach (bool v2 in new[]{false,true})
        {
            binding=box.Bind(owner,"dualsense-edge");
            string label="Dual motor "+(raw?"raw":"normal")+(v2?" v2 ":" v1 ");
            void Update(byte l,byte r,uint seq)
            {
                Array.Clear(body);
                body[0]=v2?(byte)14:(byte)15;
                body[38]=v2?(byte)4:(byte)0;
                body[2]=r;body[3]=l;body[10]=body[21]=(byte)(l==0&&r==0?5:0x21);
                box.Observe(binding,owner,0,2,body,seq);
            }
            string Reply(ulong source,int limit=16384,bool motors=true) =>
                box.AppendDualEffects(ack,owner,source,limit,motors,raw);
            bool Empty(string text) => !text.Contains("gameFeedbackLeft") && !text.Contains("sonyDualEffects");
            bool Pair(string text,ulong source,int l,int r,int seq,int revision)
            {
                using var doc=JsonDocument.Parse(text);
                var root=doc.RootElement;
                return root.GetProperty("gameFeedbackLeft").GetInt32()==l &&
                    root.GetProperty("gameFeedbackRight").GetInt32()==r &&
                    root.GetProperty("gameFeedbackRevision").GetInt32()==revision &&
                    root.GetProperty("gameFeedbackGeneration").GetUInt64()==binding.Generation &&
                    root.GetProperty("gameFeedbackCompatibility").GetInt32()==(v2?2:1) &&
                    root.GetProperty("gameFeedbackSdkSequence").GetInt32()==seq &&
                    root.GetProperty("sonyDualEffects").GetProperty("source").GetUInt64()==source;
            }
            Update(70,13,81);
            string opening=Reply(1);
            Need(Empty(opening) && opening.Contains("gameOutputObservation")==raw,label+"before first Sony frame");
            Need(!box.HasPendingFor(false,true) && box.HasPendingFor(true,false)==!raw,label+"only raw retained");
            Update(21,42,82);
            Need(Reply(1,4)==ack && box.HasPendingFor(false,true),label+"capacity keeps same source");
            Need(Pair(Reply(1),1,21,42,82,2) && Reply(1)==ack,label+"both delivered once");
            Update(0,0,83);
            Need(Pair(Reply(1),1,0,0,83,3),label+"explicit stop");
            Update(72,20,84);
            Need(Reply(2,4)==ack && Empty(Reply(2)) && !box.HasPendingFor(false,true),label+"no retry on replacement");
            Update(9,2,85);
            Need(box.AppendDualEffects(ack,new object(),3,16384,true,raw)==ack &&
                Pair(Reply(2),2,9,2,85,5),label+"wrong owner never retires current command");
            Update(6,22,86);
            Need(Empty(Reply(0,motors:false)) && !box.HasPendingFor(false,true),label+"neutral clears pending");
            Update(93,15,87);
            Need(Empty(Reply(2)) && Reply(2)==ack,label+"during neutral cannot replay");
            Update(3,4,88);
            Need(Empty(Reply(0)),label+"unarmed frame");
            Update(17,28,89);
            Need(Empty(Reply(2)),label+"rearm same numeric source");
            Update(12,44,90);
            Need(Pair(Reply(2),2,12,44,90,10),label+"fresh after rearm");
            var trace=box.CaptureMotorTrace(owner);
            Need(trace is { assembledNonzeroReplies:3, assembledZeroReplies:1, motorPending:false },
                label+"retired updates are not counted as replies");
            binding=box.Bind(owner,"dualsense-edge");
            Update(56,13,91);
            Need(PairClassic(box.TryAppend(ack,owner,16384,true,raw)),label+"ordinary Edge unchanged");
            static bool PairClassic(string text) => text.Contains("\"gameFeedbackLeft\":56") &&
                text.Contains("\"gameFeedbackRight\":13") && !text.Contains("sonyDualEffects");
        }
        foreach (string profile in new[]{"steam-deck-composite","xbox-elite-v2","dualsense","dualshock4","unknown"})
        {
            binding=box.Bind(owner,profile);_=Read();Send(12,1,2);Need(Read()==ack,"excluded "+profile);
        }
        Console.WriteLine($"Sony Dual managed checks={checks} hardware=false");
        return 0;
    }
}
