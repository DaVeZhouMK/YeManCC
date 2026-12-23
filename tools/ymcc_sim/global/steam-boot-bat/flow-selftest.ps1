param([string]$Candidate,[string]$Evidence,[ValidateSet('final-admission','final-healthy','final-request','final-flow','final-contract','network-task')][string]$CaseGroup)
$ErrorActionPreference='Stop'
$env:PSModulePath=(Join-Path $PSHOME 'Modules')+';'+$env:PSModulePath
$text=[IO.File]::ReadAllText($Candidate,[Text.Encoding]::UTF8)
$marker='### YEMAN_SINGLE_BAT_POWERSHELL ###'
$body=$text.Substring($text.LastIndexOf($marker)+$marker.Length)
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseInput($body,[ref]$tokens,[ref]$errors)
if($errors.Count){throw ('Candidate parse errors: '+($errors.Message -join ';'))}
$definitions=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$false))
foreach($fn in $definitions){
    $code=$fn.Extent.Text
    if($CaseGroup -and $CaseGroup -ne 'network-task') {        if($fn.Name -eq 'Invoke-BootSteamDispatch') {
            $literal="'Local\YeManCC-UnifiedSettings'"
            if(($code.Split(@($literal),[StringSplitOptions]::None).Length-1) -ne 1){throw 'one original settings mutex literal required'}
            $code=$code.Replace($literal,"`$script:fixtureMutex")
            if(($code.Split(@('$submitted=$Process.Start()'),[StringSplitOptions]::None).Length-1) -ne 1){throw 'one actual final Process.Start required'}
            $code=$code.Replace('$submitted=$Process.Start()','$submitted=Invoke-ObservedBootProcessStart $Process')
        }
        if($fn.Name -eq 'Start-Quiet') {
            if(($code.Split(@('if(-not $p.Start())'),[StringSplitOptions]::None).Length-1) -ne 1){throw 'one original generic Process.Start required'}
            $code=$code.Replace('if(-not $p.Start())','if(-not (Invoke-ObservedBootProcessStart $p))')
        }
    }
    . ([scriptblock]::Create($code))
}
$script:checks=0
function Assert($Ok,$Message){$script:checks++;if(-not $Ok){throw $Message}}if($CaseGroup -eq 'network-task') {
    $cases=[Collections.Generic.List[object]]::new()
    function Check-NetworkCase($Name,[scriptblock]$Run){
        $before=$script:checks;$errorText=''
        try{& $Run}catch{$errorText=$_.Exception.Message}
        $cases.Add([pscustomobject]@{name=$Name;pass= !$errorText;checks=$script:checks-$before;error=$errorText})
    }
    Check-NetworkCase 'one early registered task only; no second scheduler or CLI terminal' {
        $terminal=($definitions|Where-Object Name -eq 'Invoke-Early302').Extent.Text
        $selector=($definitions|Where-Object Name -eq 'Get-Early302Task').Extent.Text
        Assert ($body -notmatch '(?i)schtasks|RegisterTask|Set-ScheduledTask|Start-ScheduledTask') 'no scheduler tools or task edits'
        Assert (($body.Split(@('Schedule.Service'),[StringSplitOptions]::None).Length -eq 2) -and $terminal.Contains('New-Object -ComObject Schedule.Service')) 'only one COM owner'
        Assert (($body.Split(@('.RunEx('),[StringSplitOptions]::None).Length -eq 2) -and $terminal.Contains('$verify.Task.RunEx($null,4,$Context.Session,$null)')) 'only a verified task in caller session'
        Assert ($body.Replace($selector,'') -notmatch '(?i)steamcommunity_302\.cli\.exe|--start-service') 'CLI name and args only for exact comparison'
        Assert (@($definitions|Where-Object Name -in @('Get-BootNetworkTask','Select-BootNetworkTask','Read-BootNetworkTask','Get-BootNetworkProcess','Invoke-BootNetworkAcceleration')).Count -eq 0) 'obsolete selector, process probe and submission functions are deleted'
    }
    Check-NetworkCase 'actual early pipeline, fixed dual tasks, pending, revocation and duplicate guards' {
        $terminal=($definitions|Where-Object Name -eq 'Invoke-Early302').Extent.Text
        $fakeService=@'
$kind=$Context.Request.Kind
$service=[pscustomobject]@{Calls=0}
$service|Add-Member ScriptMethod Connect {}
$service|Add-Member ScriptMethod GetFolder {param($n) if($n -ne '\'){throw 'folder'};return $this}
$service|Add-Member ScriptMethod GetTask {
    param($n)
    $new=$n -ceq 'Steamcommunity302 V15'
    if(!$new -and $n -cne 'Steamcommunity_302'){throw 'unexpected task'}
    if($kind -eq 'denied' -and $new){throw [UnauthorizedAccessException]::new()}
    if(($new -and $kind -in @('rog','bad-args','rog-import','rog-user','rog-name','rog-catchup','rog-wake','rog-context')) -or $kind -eq 'missing'){throw [IO.FileNotFoundException]::new()}
    $this.Calls++
    $cli=if($new -or $kind -eq 'bad-args'){'--start-service'}else{''}
    $dir='C:\SOFT\steamcommunity';$image=$dir+'\steamcommunity_302.cli.exe'
    if($kind -eq 'worker'){$image='C:\SOFT\YeMan\YeManCC\YMCCNetworkLogonWorker.exe'}
    if($kind -eq 'changed' -and $this.Calls -gt 1){$image='C:\other.exe'}
    $actions=[pscustomobject]@{Count=1;Context='author';Entry=@{Type=0;Path=('"'+$image+'"');Arguments=$cli;WorkingDirectory=$dir}}
    $actions|Add-Member ScriptMethod Item {return $this.Entry}
    $triggers=[pscustomobject]@{Count=1;Entry=@{Type=9;Enabled=$true;Delay=$(if($new){'PT5S'}else{''})}}
    $triggers|Add-Member ScriptMethod Item {return $this.Entry}
    $d=@{Actions=$actions;Triggers=$triggers;Settings=@{MultipleInstances=2;AllowDemandStart=$true;WakeToRun=$false;StartWhenAvailable=$false}
        Principal=@{Id='author';GroupId='S-1-5-32-545';LogonType=4;RunLevel=1}}
    # Execution accepts imported login metadata; migration remains stricter.
    if($kind -in @('rog-import','v15-import')){$d.Principal.RunLevel=0}
    if($kind -eq 'rog-context'){$d.Actions.Context='';$d.Principal.Id=''}
    if($kind -eq 'rog-catchup'){$d.Settings.StartWhenAvailable=$true}
    if($kind -eq 'rog-wake'){$d.Settings.WakeToRun=$true}
    if($kind -in @('rog-user','rog-name','short-name','other-user','other-domain')){
        $own=[Security.Principal.WindowsIdentity]::GetCurrent()
        try{
            $user=if($kind -eq 'rog-user'){$own.User.Value}elseif($kind -eq 'rog-name'){$own.Name}
                elseif($kind -eq 'short-name'){$own.Name.Split('\')[-1]}
                elseif($kind -eq 'other-domain'){'YMCC-FOREIGN-DOMAIN\'+$own.Name.Split('\')[-1]}else{'S-1-5-18'}
            $d.Principal=@{LogonType=3;UserId=$user}
        }finally{$own.Dispose()}
    }
    if($kind -eq 'foreign'){$d.Principal.GroupId='S-1-5-32-544';$d.Principal.RunLevel=0}
    if($kind -eq 'service'){$d.Principal.LogonType=5}
    if($kind -eq 'disabled-trigger'){$triggers.Entry.Enabled=$false}
    if($kind -eq 'no-demand'){$d.Settings.AllowDemandStart=$false}
    if($kind -eq 'multiple-actions'){$actions.Count=2}
    if($kind -eq 'bad-cwd'){$actions.Entry.WorkingDirectory='C:\other'}
    if($kind -eq 'wrong-slot'){$actions.Entry.Arguments=''}
    if($kind -eq 'principal-raced' -and $this.Calls -gt 1){$d.Principal.LogonType=5}
    if($kind -eq 'duplicate-policy'){$d.Settings.MultipleInstances=0}
    if($kind -eq 'bad-trigger'){$triggers.Count=2}
    $stamp=$Context.Started.ToLocalTime().AddSeconds(-2)
    if($kind -eq 'pending'){$stamp=$stamp.AddDays(-1)}
    if($kind -eq 'stale'){$stamp=$stamp.AddSeconds(-20)}
    $obj=[pscustomobject]@{Path=('\'+$n);Enabled=($kind -ne 'disabled' -and !($new -and $kind -eq 'old-only'))
        Definition=$d;LastRunTime=$stamp;State=$(if($kind -eq 'running'){4}else{3});LastTaskResult=$(if($kind -eq 'failed'){5}else{0})}
    $obj|Add-Member ScriptMethod RunEx {
        param($arg,$flags,$sid,$as)
        if($null -ne $arg -or $flags -ne 4 -or $sid -ne 42 -or $null -ne $as){throw 'bad call'}
        if($kind -eq 'access-denied'){throw [UnauthorizedAccessException]::new()}
        $Context.Request.Runs++;$Context.Request.Path=$this.Path
        if($kind -eq 'lost'){throw 'reply lost'}
        return 'accepted'
    }
    return $obj
}
'@
        $terminal=$terminal.Replace('$service=New-Object -ComObject Schedule.Service',$fakeService)
        Assert ($terminal -notmatch 'Schedule.Service|New-Object -ComObject') 'must not bind the real service'
        . ([scriptblock]::Create($terminal))
        function Test-Early302Occupied {$Context.Request.Reads++;return $kind -eq 'cli' -or ($kind -eq 'caddy-raced' -and $Context.Request.Reads -gt 1)}
        function Read-BootSteamAdmission($ExpectedRequest,[switch]$ObserveNetwork){return @{Allowed=($kind -ne 'revoked');Acceleration=$(if($kind -eq 'off'){'off'}else{'on'})}}
        function Write-BootLog($E,$D){}
        $init=($definitions|Where-Object Name -eq 'Start-Early302').Extent.Text
        $init=$init.Replace('$bootMs=[Environment]::TickCount','$bootMs=15000')
        $init=$init.Replace('BootMs=$bootMs','BootMs=$(if($script:bootSteamRequest.Kind -eq "hot"){100000}else{15000})')
        $init=$init.Replace('Closed=$false','Closed=($script:bootSteamRequest.Kind -eq "closed")')
        $init=$init.Replace('Started=[datetime]::UtcNow','Started=([datetime]::UtcNow.AddSeconds($(if($script:bootSteamRequest.Kind -eq "cpu-timeout"){-4}else{0})))')
        . ([scriptblock]::Create($init))
        $script:session=42
        $imports=@('rog-import','v15-import','rog-user','rog-name','rog-catchup','rog-wake','rog-context')
        $own=[Security.Principal.WindowsIdentity]::GetCurrent()
        try{$local=$own.Name.StartsWith(([Environment]::MachineName+'\'),[StringComparison]::OrdinalIgnoreCase)}finally{$own.Dispose()}
        $rejected=@{'other-domain'='principal-user';foreign='principal-group';service='principal-type';'other-user'='principal-user';'principal-raced'='principal-type'
            'no-demand'='demand';'multiple-actions'='exec-action';'bad-cwd'='directory';'disabled-trigger'='logon-trigger'
            'wrong-slot'='arguments';'bad-args'='arguments';'duplicate-policy'='instances';'bad-trigger'='logon-trigger';worker='image'
            changed='image';denied='task-read'}
        if(!$local){$rejected['short-name']='principal-user'}
        foreach($kind in ($imports+@('short-name','other-domain','service','other-user','principal-raced','no-demand','multiple-actions','bad-cwd','disabled-trigger',
            'wrong-slot','v15','rog','old-only','pending','denied','disabled','missing','bad-args','worker','changed',
            'foreign','duplicate-policy','bad-trigger','stale','running','failed','cli','caddy-raced','revoked','off','access-denied','lost','hot','closed','cpu-timeout'))){
            $script:bootSteamRequest=@{Kind=$kind;Runs=0;Reads=0;Path=''}
            $script:early302Spent=$false
            $script:early302=Start-Early302
            $c=$script:early302.Context
            Assert ($script:early302.Pending.AsyncWaitHandle.WaitOne(4000)) "bounded early run: $kind"
            Close-Early302
            $expected=($kind -eq 'short-name' -and $local) -or $kind -in $imports -or $kind -in @('v15','rog','old-only','pending','lost')
            if($rejected.ContainsKey($kind)){
                Assert ($c.Field -ceq $rejected[$kind] -and $c.CheckSlot -eq $(if($kind -eq 'bad-args'){'legacy'}else{'v15'})) "exact rejection: $kind $($c.CheckSlot) $($c.Field)"
            }
            Assert ($script:bootSteamRequest.Runs -eq [int]$expected -and $script:early302Spent -eq $expected -and $c.Accepted -eq ($expected -and $kind -ne 'lost')) "one claim: $kind $($c.Reason) $($c.ErrorCode)"
            if($kind -eq 'access-denied'){Assert ($c.Attempted -and $c.Reason -eq 'access-denied') 'only a definitive denial can hand off'}
            if($expected){
                $target=if($kind -like 'rog-*' -or $kind -in @('rog','old-only')){'\Steamcommunity_302'}else{'\Steamcommunity302 V15'}
                Assert ($script:bootSteamRequest.Path -ceq $target) "correct slot: $kind"
            }
        }
        $script:early302Spent=$false
    }
    $key='1234567890abcdef1234567890abcdef';$prefix='Local\YeManCC.HomeNetwork.v1.'+$key
    $event=@{Open=@();Wait=@();Signals=0;Request=$null;Done=$null;Retired=$false;Ack=$true;Fault=$false}
    $fake=@{
        OpenRequest={param($n)$event.Open+=@($n);$event.Request=[IO.MemoryStream]::new();return $event.Request}
        OpenDone={param($n)$event.Open+=@($n);if($event.Fault){throw 'missing Done'};$event.Done=[IO.MemoryStream]::new();return $event.Done}
        Signal={param($h)if($h -ne $event.Request){throw 'wrong handle'};$event.Signals++;return $true}
        Wait={param($h,$ms)if($h -ne $event.Done){throw 'wrong handle'};$event.Wait+=@($ms);if($ms -eq 0){return $event.Retired};return $event.Ack}
    }
    Check-NetworkCase 'valid Home stage and bounded acknowledgement' {
        Assert ((Invoke-HomeBootNetworkRendezvous $key $fake) -eq 'owner-finished') 'Home stage still succeeds'
        Assert (($event.Open -join ';') -eq "$prefix.Request;$prefix.Done" -and ($event.Wait -join ',') -eq '0,3000' -and $event.Signals -eq 1) 'exact existing event names, one signal and bounded wait'
        Assert (!$event.Request.CanRead -and !$event.Done.CanRead) 'both handles released'
    }
    Check-NetworkCase 'retired, timeout and missing Done never retry' {
        $event.Retired=$true
        Assert ((Invoke-HomeBootNetworkRendezvous $key $fake) -eq 'owner-retired' -and $event.Signals -eq 1) 'retired Native request does not signal'
        $event.Retired=$false;$event.Ack=$false
        Assert ((Invoke-HomeBootNetworkRendezvous $key $fake) -eq 'owner-timeout' -and $event.Signals -eq 2) 'timeout after single signal'
        $event.Fault=$true
        Assert ((Invoke-HomeBootNetworkRendezvous $key $fake) -eq 'owner-unavailable' -and $event.Signals -eq 2 -and !$event.Request.CanRead) 'missing Done closes Request without signal'
    }
    Check-NetworkCase 'network intent never authorizes or revokes Steam' {
        $doc='{"extensions":{"bootModes":{"schema":1,"boot":"steam","bootEnabled":true}},"startupDesired":{"networkAccelerationOnBoot":true}}'|ConvertFrom-Json
        $original=Get-BootSteamRequestKey $doc
        Assert ((Get-BootNetworkMode $doc) -eq 'on') 'explicit saved opt-in'
        $doc.startupDesired.networkAccelerationOnBoot=$false
        Assert ((Get-BootNetworkMode $doc) -eq 'off' -and (Get-BootSteamRequestKey $doc) -ceq $original) 'independent opt-out'
        foreach($bad in @('{"steamCommunity":true}','{"networkAccelerationOnBoot":"false"}','{"NetworkAccelerationOnBoot":true}','{"networkAccelerationOnBoot":1}')){
            $doc.startupDesired=$bad|ConvertFrom-Json
            Assert ((Get-BootNetworkMode $doc) -eq 'unknown') 'legacy, wrong case or non-Boolean is not opt-in'
        }
    }
    Check-NetworkCase 'ordinary cold flow is optional, one-shot and refreshes after delay' {
        foreach($scenario in @('on','off','unknown','hot','manual','fault')){
            $sim=@{Ms=0;Checks=0;Capture=0;Cold=0;Show=0;Warm=0;Running=($scenario -eq 'hot')}
            $ports=@{
                Now={$sim.Ms};Wait={$sim.Ms+=500};Log={param($E,$D)}
                StartupAdmission={@{Allowed=$true;Acceleration=$(if($scenario -in @('off','unknown')){$scenario}else{'on'})}}
                Snapshot={@{SteamRunning=$sim.Running;SteamWindow=$sim.Running;Xbox=@()}}
                CaptureNetwork={$sim.Capture++}
                ColdNetwork={param($Mode)
                    $sim.Checks++
                    if($scenario -eq 'fault'){throw 'unavailable'}
                    if($Mode -ne 'on'){return $false}
                    $sim.Ms+=1050;if($scenario -eq 'manual'){$sim.Running=$true};return $true
                }
                StartSteam={$sim.Cold++;$sim.At=$sim.Ms;$sim.Running=$true}
                ShowSteam={$sim.Show++};InputWarmup={$sim.Warm++};Affinity={}
            }
            $outcome=Invoke-BootFlow $ports
            $existing=$scenario -in @('hot','manual')
            Assert ($outcome -eq 0 -and $sim.Cold -eq [int](!$existing) -and $sim.Show -eq [int]$existing -and $sim.Warm -eq $sim.Cold) "one dispatch: $scenario"
            Assert ($sim.Checks -eq [int]($scenario -ne 'hot') -and $sim.Capture -eq [int]($scenario -notin @('off','unknown'))) "no hot probe or replay: $scenario"
            if(!$existing){Assert ($sim.At -eq $(if($scenario -eq 'on'){1050}else{0})) "soft wait only when requested: $scenario"}
        }
    }
    Check-NetworkCase 'actual CM outcome is bounded to one Steam start, not API or window readiness' {
        $date=[datetime]::new(2026,12,22,17,1,57,963)
        $old="[2026-12-22 16:49:21] GetCMListForConnect -- got 0 Netfilter CMs and 108 WebSocket CMs"
        $start=$old+[char]10+'[2026-12-22 17:01:58] Client version: 123'+[char]10+'[2026-12-22 17:01:58] CCMInterface::YieldingConnect -- calling ISteamDirectory/GetCMListForConnect/?ignored'+[char]10
        $fail='[2026-12-22 17:03:44] GetCMListForConnect -- web API call failed (status = 0)'
        $ok='[2026-12-22 17:02:00] GetCMListForConnect -- got 0 Netfilter CMs and 108 WebSocket CMs'
        Assert ((Get-BootCmOutcome ($start+$fail) $date) -eq 'cm=failed cmSeconds=106 callAfterSeconds=1 cmStatus=0') 'Win5 106 second failure'
        Assert ((Get-BootCmOutcome ($start+$ok) $date) -eq 'cm=received cmSeconds=2 callAfterSeconds=1') 'fast control'
        Assert ((Get-BootCmOutcome $start $date) -eq 'cm=incomplete' -and (Get-BootCmOutcome $old $date) -eq 'cm=unknown') 'missing terminal never becomes success'
        Assert ((Get-BootCmOutcome ($start+$start+$ok) $date) -eq 'cm=unknown') 'restarted Steam cannot close old evidence'
    }
    Check-NetworkCase 'same-session live process only; late FSE observations and complete CM lines' {
        $script:session=42;$script:bootUserSid='fixture'
        $entry=@{Name='Steamcommunity_302.cli.exe';Id=400}
        $script:xboxInventory=@($entry)
        $rowData=@{Session=42;User='fixture';Birth=[datetime]::UtcNow.ToFileTimeUtc();Readable=$true;Path=('C:\SOFT\steamcommunity\'+$entry.Name)}
        $events=[Collections.Generic.List[string]]::new()
        function Read-BootLiveProcess($Id){if($Id -ne 400){throw 'wrong id'};return $rowData}
        function Write-BootLog($E,$D){$events.Add($E+' '+$D)}
        function Get-BootInputContext {return @{state='test'}}
        function Get-BootForeground {throw 'unexpected unrelated terminal'}
        foreach($bad in @(@{Session=27},@{User='other'},@{User=''},@{Readable=$false},@{Path='D:\other.exe'},
          @{Birth=[datetime]::UtcNow.AddSeconds(-32).ToFileTimeUtc()},@{Birth=[datetime]::UtcNow.AddSeconds(32).ToFileTimeUtc()})){
            $field=@($bad.Keys)[0];$was=$rowData[$field];$rowData[$field]=$bad[$field]
            Assert (!(Get-BootAcceleratorEvidence).Fresh) "invalid process cannot add wait: $field"
            $rowData[$field]=$was
        }
        $entry.Name='steamcommunity_302.caddy';$rowData.Path='C:\SOFT\steamcommunity\steamcommunity_302.caddy'
        $proxy=Get-BootAcceleratorEvidence
        Assert ($proxy.Fresh -and !$proxy.Missing -and $proxy.Detail -match 'caddy=running:400:') 'V15 actual extensionless Caddy must suppress a retry'
        $entry.Name='steamcommunity_302.caddy.bak'
        Assert ((Get-BootAcceleratorEvidence).Missing) 'never accept an unrelated suffix'
        $entry.Name='Steamcommunity_302.cli.exe';$rowData.Path='C:\SOFT\steamcommunity\'+$entry.Name
        $rowData.User=''
        Assert ((Get-BootAcceleratorEvidence).Detail -match 'cli=user-unknown:400:.*recent=False') 'unreadable elevated token is not an absent image or a wait permit'
        $rowData.User='fixture'
        $script:xboxInventory=@($entry)*5
        Assert (!(Get-BootAcceleratorEvidence).Fresh) 'ambiguous process flood is bounded'
        $script:xboxInventory=@(@{Name='XboxPcApp.exe';Id=33})
        Assert ((Get-BootAcceleratorEvidence).Detail -match 'cli=not-seen') 'existing snapshot only'
        $script:bootClock=@{ElapsedMilliseconds=0L}
        $script:steamRoot=$Evidence;$script:coldNetworkMode='on';$script:cmLastFile=$null
        $script:coldSteamSubmitted=[datetime]::new(2026,12,22,18,34,30)
        $script:cmDue=5000;$script:routeAt=$null;$script:lateProcessAt=12000;$script:lateProcessSeen=$false
        $script:lastInputSignature='test:::'
        $log=Join-Path ([IO.Directory]::CreateDirectory((Join-Path $Evidence 'logs')).FullName) 'connection_log.txt'
        $head="[2026-12-22 18:34:31] Client version: 123"+[char]10+'[2026-12-22 18:34:31] CCMInterface::YieldingConnect -- calling ISteamDirectory/GetCMListForConnect/'+[char]10
        $terminal='[2026-12-22 18:34:52] GetCMListForConnect -- web API call failed'
        foreach($at in 5000,10000,12000,15000,20000,25000,30000,45000,50000,90000){
            $script:bootClock.ElapsedMilliseconds=$at;$script:lastInputLogAt=$at
            if($at -eq 10000){[IO.File]::WriteAllText($log,$head)}
            if($at -eq 12000){$script:xboxInventory=@($entry)}
            if($at -eq 25000){[IO.File]::AppendAllText($log,$terminal)}
            if($at -eq 30000){[IO.File]::AppendAllText($log,' (status = 0)'+[char]10)}
            if($at -eq 45000){$script:xboxInventory=@(@{Name='Steam.exe';Id=45})}
            Write-BootCheckpoint 'poll' @{}
            if($at -lt 30000){Assert ($null -ne $script:coldSteamSubmitted) "no premature result: $at"}
            if($at -eq 30000){Assert ($null -eq $script:cmDue) 'first complete line disarms CM read'}
        }
        Write-BootCmOutcome
        Assert ($events.Count -eq 3 -and $events[0] -match 'steam-cold-process cli=running:400:' -and $events[2] -match 'steam-cold-process cli=not-seen') 'late process appeared and disappeared, just two observations'
        Assert ($events[1] -match 'steam-cold-outcome desired=on cm=failed cmSeconds=21 callAfterSeconds=1 cmStatus=0 early=True') 'single actual early terminal, preserves status'
        $script:coldSteamSubmitted=[datetime]::new(2026,12,22,18,34,30)
        [IO.File]::WriteAllText($log,$head)
        Write-BootCmOutcome -Early;Write-BootCmOutcome
        Assert ($events.Count -eq 4 -and $events[3] -match 'cm=incomplete early=False') 'incomplete log retains final fallback'
    }
    Check-NetworkCase 'actual BAT reader, local grace, one anonymous route and absolute deadline' {
        # Keep real C# deadlines, read-only mapping and cleanup; replace only
        # network terminals and the namespace. No contact with a real service.
        $code=($definitions|Where-Object Name -eq 'Initialize-WindowApi').Extent.Text
        $prefix='Local\YMCC.Test.BootNet.'+[guid]::NewGuid().ToString('N')+'.'
        $code=$code.Replace('Local\YeManCC.NetworkLogon.Boot.v1.',$prefix)
        $code=$code.Replace('IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners()','TestNetwork.Listeners()')
        $code=$code.Replace('Dns.GetHostAddressesAsync("api.steampowered.com")','TestNetwork.Resolve()')
        $code=$code.Replace('HttpWebRequest','TestRequest').Replace('HttpWebResponse','TestResponse')
        $code=$code.Replace('WebRequest.Create("https://api.steampowered.com/ISteamWebAPIUtil/GetServerInfo/v1/")','TestNetwork.Create()')
        if($code -match 'YeManCC.NetworkLogon|GetActiveTcpListeners|WebRequest|GetHostAddresses|https?://'){throw 'unbound network effect'}
        $stub=@'
public static class TestNetwork {
 public static int Sample,Requests,Aborted,ListenAt,Observed;
 public static EventWaitHandle Stage;
 public static bool Stall;
 public static IPEndPoint[] Listeners(){
  int count=Interlocked.Increment(ref Sample);
  if(Stage!=null&&Stage.WaitOne(0))Interlocked.Increment(ref Observed);
  if(Scenario=="local-stall"){Thread.Sleep(1900);return new IPEndPoint[0];}
  return count>=ListenAt?new[]{new IPEndPoint(IPAddress.Loopback,443)}:new IPEndPoint[0];
 }
 public static string Scenario;
 public static Task<IPAddress[]> Resolve(){
  var lookup=new TaskCompletionSource<IPAddress[]>();
  if(Scenario=="dns-error")lookup.SetException(new System.Net.Sockets.SocketException());
  else if(Scenario!="dns-stall")lookup.SetResult(new[]{IPAddress.Loopback});
  return lookup.Task;
 }
 public static TestRequest Create(){Interlocked.Increment(ref Requests);return new TestRequest();}
 [DllImport("kernel32.dll")] public static extern ulong GetTickCount64();
 [DllImport("kernel32.dll")] public static extern bool QueryUnbiasedInterruptTime(out ulong awake);
}
public class TestResponse:WebResponse {public int StatusCode=204;}
public class TestRequest {
 public bool AllowAutoRedirect=true,UseDefaultCredentials=true,KeepAlive=true;
 public object Proxy=new object();
 public int MaximumResponseHeadersLength,Timeout,ReadWriteTimeout;
 ManualResetEventSlim stopped=new ManualResetEventSlim();
 public void Abort(){Interlocked.Increment(ref TestNetwork.Aborted);stopped.Set();}
 public TestResponse GetResponse(){
  if(AllowAutoRedirect||UseDefaultCredentials||KeepAlive||Proxy!=null||Timeout<=0||Timeout>2000||
     Timeout!=ReadWriteTimeout||MaximumResponseHeadersLength!=16)throw new Exception();
  if(TestNetwork.Stall)stopped.Wait(4000);
  return new TestResponse();
 }
}
'@
        . ([scriptblock]::Create($code.Replace('public sealed class YmBootNetwork',$stub+[char]10+'public sealed class YmBootNetwork')))
        Initialize-WindowApi
        function Write-BootLog($E,$D){}
        function Start-Quiet {return @{Current=$true;Submitted=$script:didStart}}
        $script:bootClock=[Diagnostics.Stopwatch]::StartNew()
        $script:steamExe='inert-steam.exe'
        $script:bootNetwork=$null;$script:coldV15Stage=$null
        Assert (!(Start-BootNetworkCheck 'off') -and $null -eq $script:bootNetwork) 'disabled mode: zero probe setup or wait'
        function Read-BootLiveProcess($Id){
            $file=$script:xboxInventory[0].Name
            $age=if($scenario -eq 'old-cli'){-41}else{-1}
            return @{Readable=$true;Session=42;User='fixture';Birth=[datetime]::UtcNow.AddSeconds($age).ToFileTimeUtc();Path=('C:\SOFT\steamcommunity\'+$file)}
        }
        $script:session=42;$script:bootUserSid='fixture'
        foreach($scenario in @('missing','stale','sleep','refused','ready','slow','late','local-stall','dns-error','dns-stall','timeout','direct-cli','direct-caddy','old-cli','cold-v15','cold-v15-cli','cold-v15-no-owner')){
            $script:xboxInventory=@(@{Name='Steam.exe';Id=400})
            if($scenario -like '*-cli'){$script:xboxInventory[0].Name='Steamcommunity_302.cli.exe'}
            if($scenario -eq 'direct-caddy'){$script:xboxInventory[0].Name='Steamcommunity_302.caddy.exe'}
            if($scenario -like 'cold-v15*'){$script:coldV15Stage=[Threading.ManualResetEvent]::new($false)}
            $file=$view=$check=$null
            try{
                [TestNetwork]::Sample=0;[TestNetwork]::Requests=0;[TestNetwork]::Scenario=$scenario
                [TestNetwork]::ListenAt=if($scenario -eq 'ready'){1}elseif($scenario -in @('slow','direct-cli','direct-caddy')){2}else{9}
                [TestNetwork]::Stall=$scenario -eq 'timeout'
                [TestNetwork]::Stage=$script:coldV15Stage;[TestNetwork]::Observed=0
                if($scenario -eq 'cold-v15'){[TestNetwork]::ListenAt=2}
                if($scenario -notin @('missing','dns-error','dns-stall','late','direct-cli','direct-caddy','old-cli','cold-v15-no-owner')){
                    $slot=if($scenario -eq 'slow'){'Legacy'}elseif($scenario -like 'cold-v15*'){'ColdV15'}else{'V15'}
                    $file=[IO.MemoryMappedFiles.MemoryMappedFile]::CreateNew(($prefix+$slot),24)
                    $view=$file.CreateViewAccessor()
                    $awake=[uint64]0;[void][TestNetwork]::QueryUnbiasedInterruptTime([ref]$awake)
                    $tick=[TestNetwork]::GetTickCount64()
                    if($scenario -eq 'stale'){$tick=0}
                    if($scenario -eq 'sleep'){$awake+=[uint64]50000000}
                    $view.Write(0,[uint64]$tick);$view.Write(8,[uint64]$awake);$view.Write(16,[uint32]5)
                    $view.Write(20,[int]$(if($scenario -eq 'refused'){3}elseif($scenario -eq 'slow' -or $scenario -like 'cold-v15*'){1}else{2}))
                }
                $check=[YmBootNetwork]::new()
                if($file -and $scenario -notlike 'cold-v15*'){$view.Dispose();$file.Dispose()}
                $clock=[Diagnostics.Stopwatch]::StartNew()
                $script:bootNetwork=$check;$script:routeAt=$null
                $refresh=Start-BootNetworkCheck 'on'
                $spent=$clock.ElapsedMilliseconds
                if($scenario -like 'cold-v15*'){
                    Assert (!$script:coldV15Stage.WaitOne(0)) 'cold stage retired before Steam request'
                    if($scenario -eq 'cold-v15'){
                        Assert ($refresh -and [TestNetwork]::Observed -eq 2 -and $check.Recovery -eq 'pending' -and $check.Local -match 'legacy:unknown local443=listening') 'new native owner receives one shared bounded grace, not a worker claim'
                    }else{Assert ([TestNetwork]::Observed -eq 0 -and $check.Recovery -eq 'not-observed') 'an actual CLI or a missing owner never arms recovery'}
                }
                $script:didStart=$false;Request-Steam $false
                $script:didStart=$true;Request-Steam $true
                Assert ($null -eq $script:routeAt -and [TestNetwork]::Requests -eq 0) 'denied or hot dispatch cannot start route'
                Request-Steam $false
                Assert ($script:routeAt -gt 0) 'actual cold submission arms existing checkpoint'
                $check.StartRoute() # duplicate staging must not issue another request
                $samples=if($scenario -eq 'timeout' -or $scenario -eq 'cold-v15-cli'){3}elseif($scenario -in @('slow','direct-cli','direct-caddy','cold-v15')){2}else{1}
                if($scenario -like 'direct-*'){Assert ($check.Local -match 'worker=v15:unknown,legacy:unknown local443=listening') "no invented worker: $scenario"}
                if($scenario -eq 'old-cli'){Assert ($spent -lt 300 -and !$refresh) 'old CLI not eligible for grace'}
                Assert ($spent -lt 1550) "bounded local wait: $scenario $spent $($check.Local)"
                if($scenario -eq 'late'){
                    $file=[IO.MemoryMappedFiles.MemoryMappedFile]::CreateNew(($prefix+'V15'),24)
                    $view=$file.CreateViewAccessor()
                    $awake=[uint64]0;[void][TestNetwork]::QueryUnbiasedInterruptTime([ref]$awake)
                    $view.Write(0,[TestNetwork]::GetTickCount64());$view.Write(8,[uint64]$awake);$view.Write(20,[int]2)
                    Assert ($check.Local -match 'v15:unknown') 'no invented initial receipt'
                }
                if($scenario -eq 'local-stall'){Assert ($refresh -and $spent -ge 1100 -and $check.Local -match 'local443=checking') 'slow listener cannot hold dispatch or force an additional scan'}
                if($samples -gt 1){Assert ($refresh -and $spent -ge 300) "refresh after grace: $scenario"}
                if($scenario -eq 'refused'){Assert ($check.Local -match 'not-submitted:5') 'failure survives quick worker exit'}
                if($scenario -eq 'slow'){Assert ($check.Local -match 'legacy:pending local443=listening') 'legacy receipt and delayed listener'}
                if($scenario -eq 'ready'){Assert ($check.Local -match 'v15:submitted.*local443=listening') 'submission plus listener, no delay'}
                $until=$spent+2600
                while($check.Route -match 'api=pending' -and $clock.ElapsedMilliseconds -lt $until){Start-Sleep -Milliseconds 30}
                $detail=$check.Finish()
                Assert ([TestNetwork]::Sample -eq $samples) "finite local samples: $scenario"
                if($scenario -eq 'late'){Assert ($detail -match 'v15:submitted') 'late receipt recovered without another wait'}
                if($scenario -in @('dns-error','dns-stall')){
                    $expected=if($scenario -eq 'dns-error'){'api=dns-error'}else{'api=timeout'}
                    Assert ([TestNetwork]::Requests -eq 0 -and $detail.Contains($expected)) "DNS failure or timeout never starts HTTP: $detail"
                    continue
                }
                Assert ([TestNetwork]::Requests -eq 1 -and $check.Route -match 'dns=loopback') "one anonymous request: $scenario"
                if($scenario -eq 'timeout'){
                    Assert ($check.Route -match 'api=timeout' -and [TestNetwork]::Aborted -eq 1) 'deadline aborts stalled request, late success not accepted'
                }else{Assert ($check.Route -match 'api=http-204') "unchanged HTTPS policy: $scenario"}
            }finally{
                $script:bootNetwork=$null;$script:routeAt=$null;$script:coldSteamSubmitted=$null;$script:coldNetworkMode=$null
                if($check){$check.Dispose()};if($view){$view.Dispose()};if($file){$file.Dispose()}
                if($script:coldV15Stage){$script:coldV15Stage.Dispose();$script:coldV15Stage=$null}
            }
        }
    }
    $entry=@($definitions|Where-Object Name -eq 'Start-YeManBoot')
    if($entry.Count -ne 1){throw 'exact BAT entry required'}
    $source=$entry[0].Extent.Text
    foreach($literal in @('Local\YeMan.SteamBoot.SingleBat.v1','Local\YeManCC.NetworkLogon.ColdSteam.v1','([YmBootWindow]::GamingContext())')) {
        if(($source.Split(@($literal),[StringSplitOptions]::None).Length-1) -ne 1){throw "exact isolated BAT entry terminal: $literal"}
    }
    $source=$source.Replace('Local\YeMan.SteamBoot.SingleBat.v1',('Local\YMCC.Test.BootNetworkOwnership.'+$PID)).Replace('([YmBootWindow]::GamingContext())',"'stub-window'")
    $source=$source.Replace('Local\YeManCC.NetworkLogon.ColdSteam.v1',('Local\YMCC.Test.ColdStage.'+$PID))
    . ([scriptblock]::Create($source))
    $state=@{Reads=0;Flow=0;Ports=0;Legacy=0;Log=@();StageAtInit=0;DenyInitial=$false;DenyFinal=$false;Mode='on'}
    function Start-Early302 {$state.Early++;$state.BeforeInit=(!$state.Initialized);return $null}
    function Reset-NetworkEntry($Value){$state.Early=0;$state.Initialized=$false;$script:homeNetworkRendezvous=$Value;$state.Reads=0;$state.Flow=0;$state.Ports=0;$state.Legacy=0;$state.Log=@();$state.StageAtInit=0;$state.DenyInitial=$false;$state.DenyFinal=$false}
    function Invoke-BootNetworkAcceleration($ports){$state.Legacy++} # baseline trap; no real Scheduler call
    function Write-BootLog($name,$value){if($name -eq 'network-startup-owner'){$state.Log+=@($value)}}
    function Read-BootSteamAdmission([switch]$CaptureRequest,$ExpectedRequest){$state.Reads++
        return @{Allowed=(!$state.DenyInitial -and ($CaptureRequest -or !$state.DenyFinal));Mode='steam';Reason='fixture';Request=4;Acceleration=$state.Mode}}
    function Find-SteamExe {return 'inert-steam.exe'}
    function Initialize-WindowApi {$state.Initialized=$true;$state.StageAtInit=$state.Log.Count;$state.ColdStage=($null -ne $script:coldV15Stage -and !$script:coldV15Stage.WaitOne(0))}
    function Initialize-BootProcessApi {}
    function Invoke-BootFlow($ports){$state.Flow++;$state.ColdPort=$ports.ContainsKey('ColdNetwork');if($ports.ContainsKey('NetworkAcceleration')){$state.Ports++;& $ports.NetworkAcceleration};return 0}
    Check-NetworkCase 'ordinary BAT asks only the login owner before window setup' {
        Reset-NetworkEntry $null;$exit=Start-YeManBoot
        Assert ($exit -eq 0 -and $state.Reads -eq 1 -and $state.Flow -eq 1) 'regular Steam boot still follows original entry'
        Assert ($state.Ports -eq 0 -and $state.Legacy -eq 0 -and $state.Log.Count -eq 0) 'ordinary cold/standalone boot must not invoke an old network port or signal Home'
        Assert ($state.ColdPort) 'ordinary mode receives an observation port only'
        Assert ($state.Early -eq 1 -and $state.BeforeInit) 'asks once before window preparation'
        Assert ($state.ColdStage -and $null -eq $script:coldV15Stage) 'ordinary opt-in: initially unsignalled, retired at entry exit'
        Reset-NetworkEntry $null;$state.Mode='off';$exit=Start-YeManBoot;$state.Mode='on'
        Assert ($exit -eq 0 -and !$state.ColdStage -and !$state.Early) 'opt-out has no startup stage'
    }
    Check-NetworkCase 'blocked Home reaches only existing authenticated rendezvous path' {
        Reset-NetworkEntry 'blocked';$exit=Start-YeManBoot
        Assert ($exit -eq 0 -and $state.Reads -eq 2 -and $state.Flow -eq 1 -and $state.StageAtInit -eq 1) 'Home re-reads original settings and stages before window initialization'
        Assert (!$state.ColdStage -and !$state.Early) 'Home cannot open the ordinary recovery stage'
        Assert ($state.Log[0] -match 'origin=gaming-home stage=owner-unavailable submitted=unknown' -and $state.Ports -eq 0 -and $state.Legacy -eq 0) 'blocked Home has no fallback or false submitted receipt'
        Assert (!$state.ColdPort) 'consumed Home stage cannot stack an ordinary cold wait'
    }
    Check-NetworkCase 'settings opt-out denies original Home stage' {
        Reset-NetworkEntry 'blocked';$state.DenyFinal=$true;$exit=Start-YeManBoot
        Assert ($exit -eq 0 -and $state.Flow -eq 1 -and $state.Reads -eq 2 -and $state.Log.Count -eq 0 -and $state.Legacy -eq 0) 're-read denial cannot dispatch network'
        Reset-NetworkEntry 'blocked';$state.DenyInitial=$true;$exit=Start-YeManBoot
        Assert ($exit -eq 0 -and $state.Flow -eq 0 -and $state.Reads -eq 1 -and $state.Legacy -eq 0) 'disabled mode does not start the boot flow'
    }
    Check-NetworkCase 'Home stage cannot be spent twice or carried into standalone boot' {
        Reset-NetworkEntry $key;$state.Witness=@()
        function Invoke-HomeBootNetworkRendezvous($Key,$P){$state.Witness+=@($Key);return 'owner-finished'}
        Signal-HomeBootNetworkReady
        Signal-HomeBootNetworkReady
        Assert (($state.Witness -join ';') -ceq $key -and $state.Log.Count -eq 1) 'only one stage can be sent for the Native key'
        Assert ($null -eq $script:homeNetworkRendezvous -and $state.Legacy -eq 0) 'consumed Home stage never becomes a standalone network request'
    }
    $failed=@($cases|Where-Object {-not $_.pass}).Count
    $raw=[ordered]@{status=$(if($failed){'FAIL'}else{'PASS'});selection=$CaseGroup;checks=$script:checks;cases=$cases;realTaskQueries=0;realTaskRuns=0;realProcessScans=0}
    $json=$raw|ConvertTo-Json -Depth 5
    $stream=[IO.File]::Open((Join-Path $Evidence 'network-task-result.json'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
    try{$bytes=[Text.UTF8Encoding]::new($false).GetBytes($json);$stream.Write($bytes,0,$bytes.Length);$stream.Flush()}finally{$stream.Dispose()}
    $json
    exit [int]($failed -ne 0)
}

function Reset-Flow {
    $script:sim=[pscustomobject]@{Time=0L;Events=[Collections.Generic.List[string]]::new();Kills=[Collections.Generic.List[long]]::new();SteamAt=1000L;WindowAt=2000L;XboxAt=@(0L,1500L,6500L);AlwaysXbox=$false;Denied=$false;Addons=@('addon-a','addon-b');Affinity=0;Shows=0;Cold=0;InputAt=0L;InputState='local-target-admitted';Focus=0;FocusAt=[Collections.Generic.List[long]]::new();FocusStages=[Collections.Generic.List[string]]::new();FocusRounds=[Collections.Generic.List[int]]::new();CSS=0;YMCC=0;Network=0;Closes=0;Snapshots=0;AdmissionReads=0;AdmissionReader=$null;AdmissionSettings=('{"extensions":{"bootModes":{"schema":1,"boot":"steam","bootEnabled":true}}}'|ConvertFrom-Json)}
}
function New-Ports {
    @{
      StartupAdmission={$script:sim.AdmissionReads++;if($null -ne $script:sim.AdmissionReader){return (& $script:sim.AdmissionReader)};Get-BootSteamAdmission $script:sim.AdmissionSettings}
      NetworkAcceleration={$script:sim.Network++;$script:sim.Events.Add('network')}
      Now={$script:sim.Time};Wait={$script:sim.Time+=500L}
      Log={param($E,$D)$script:sim.Events.Add('log:'+ $E)}
      Snapshot={
        $script:sim.Snapshots++
        $present=$script:sim.AlwaysXbox -or $script:sim.Denied
        foreach($at in $script:sim.XboxAt){if($script:sim.Time -ge $at -and -not $script:sim.Kills.Contains([long]$at)){$present=$true}}
        [pscustomobject]@{Xbox=$(if($present){@([pscustomobject]@{Id=42})}else{@()});SteamRunning=($script:sim.SteamAt -ge 0 -and $script:sim.Time -ge $script:sim.SteamAt);SteamWindow=($script:sim.WindowAt -ge 0 -and $script:sim.Time -ge $script:sim.WindowAt)}
      }
      CloseXbox={param($Processes)
        $script:sim.Closes++
        $script:sim.Events.Add('xbox')
        if(-not $script:sim.Denied){foreach($at in $script:sim.XboxAt){if($script:sim.Time -ge $at -and -not $script:sim.Kills.Contains([long]$at)){$script:sim.Kills.Add([long]$at)}}}
      }
      CSS={throw 'CSS launch belongs to YMCC; BAT must never call this port'}
      YMCC={$script:sim.YMCC++;$script:sim.Events.Add('ymcc')}
      StartSteam={$script:sim.Cold++;$script:sim.Events.Add('steam-cold')}
      ShowSteam={$script:sim.Shows++;$script:sim.Events.Add('steam-show')}
      Addons={throw 'BAT cannot read linked lists'};StartAddon={throw 'BAT cannot launch linked applications'}
      FocusContext={[pscustomobject]@{ready=($script:sim.InputAt -ge 0 -and $script:sim.Time -ge $script:sim.InputAt);state=$script:sim.InputState}}
      FocusSteam={param($Round,$Stage)$script:sim.Focus++;$script:sim.FocusAt.Add($script:sim.Time);$script:sim.FocusStages.Add($Stage);$script:sim.FocusRounds.Add($Round)};Affinity={$script:sim.Affinity++}
    }
}
if($CaseGroup) {
    $root=[IO.Path]::GetFullPath($Evidence)
    [IO.Directory]::CreateDirectory($root)|Out-Null
    $script:fixtureRoot=$root;$script:fixtureMutex='Local\YMCC.BootSteam.Final.'+[guid]::NewGuid().ToString('N')
    $script:fixtureSettings=Join-Path $root 'yeman-settings.json'
    $script:fixtureQueue=Join-Path $root 'queued-settings.json';$script:fixtureDelay=Join-Path $root 'hold-ms.txt'
    $script:fixtureReply=Join-Path $root 'mutex-probe.txt'
    $script:kernelStarts=0;$script:probeChecks=0;$script:probeUnheld=0;$script:fixtureChildren=[Collections.Generic.List[object]]::new()
    $script:fixtureLogs=[Collections.Generic.List[string]]::new();$script:logThrows=$false
    $cases=[Collections.Generic.List[object]]::new();$failed=0;$failure='';$childReturnErrors=[Collections.Generic.List[string]]::new()
    $script:checks=0;$script:probeHelper=$null;$events=@{};$sourceBefore=$env:YEMAN_STARTUP_SOURCE
    $script:fixtureCmd=[IO.Path]::GetFullPath($env:ComSpec);$script:fixtureMissing=Join-Path $root 'absent-owned-command.exe'
    function Write-BootLog {param($Event,$Detail)if($script:logThrows){throw 'controlled-log-failure'};$script:fixtureLogs.Add($Event+':'+$Detail)}
    function Write-OwnedJson($Value) {[IO.File]::WriteAllText($script:fixtureSettings,($Value|ConvertTo-Json -Depth 15 -Compress),[Text.UTF8Encoding]::new($false))}
    function New-OwnedSettings {
        return ('{"extensions":{"bootModes":{"schema":1,"boot":"steam","bootEnabled":true,"current":"global","revision":20,"preparation":{"schema":1,"mode":"steam","enabled":true,"revision":11,"observedBoot":"same-boot","status":"prepared","steps":{}}}},"input":{"revision":3,"appliedRevision":1},"theme":"dark"}'|ConvertFrom-Json)
    }
    function Reset-OwnedRequest {
        $env:YEMAN_STARTUP_SOURCE=Join-Path $script:fixtureRoot 'YeManSteam.bat'
        $script:ownedSettings=New-OwnedSettings;Write-OwnedJson $script:ownedSettings
        $script:bootSteamRequest=(Read-BootSteamAdmission -CaptureRequest).Request
        $script:steamExe=$script:fixtureCmd;$script:logThrows=$false
    }
    function New-OwnedProcess([bool]$Missing=$false) {
        $start=[Diagnostics.ProcessStartInfo]::new();$start.FileName=if($Missing){$script:fixtureMissing}else{$script:fixtureCmd}
        $start.Arguments='/d /c exit /b 0';$start.WorkingDirectory=$script:fixtureRoot;$start.UseShellExecute=$false;$start.CreateNoWindow=$true
        $process=[Diagnostics.Process]::new();$process.StartInfo=$start;return $process
    }
    function Invoke-ObservedBootProcessStart([Diagnostics.Process]$Process) {
        if($Process.StartInfo.FileName -cne $script:fixtureCmd -and $Process.StartInfo.FileName -cne $script:fixtureMissing){throw 'foreign-process-start-forbidden'}
        if($Process.StartInfo.Arguments -cnotin @('/d /c exit /b 0','-bigpicture -noverifyfiles -nobootstrapupdate -skipinitialbootstrap','steam://open/gamepadui')){throw 'unknown-owned-command-arguments'}
        $events.Reply.Reset()|Out-Null;$events.Probe.Set()|Out-Null
        if(-not $events.Reply.WaitOne(3000)){throw 'owned-mutex-probe-timeout'}
        $held=[IO.File]::ReadAllText($script:fixtureReply) -ceq 'held'
        $script:probeChecks++;if(-not $held){$script:probeUnheld++}
        # Only the controlled leaf argv changes: record original fixed Steam
        # request, execute the owned cmd as a finite inert exit instead.
        $requestedArguments=$Process.StartInfo.Arguments
        if($Process.StartInfo.FileName -ceq $script:fixtureCmd){$Process.StartInfo.Arguments='/d /c exit /b 0'}
        try{$started=$Process.Start()}finally{$Process.StartInfo.Arguments=$requestedArguments}
        if($started) {
            $script:kernelStarts++
            $identity=[ordered]@{pid=$Process.Id;birth=$null;held=$held;returned=$false;exit=$null;metadataError='';requestedArguments=$requestedArguments;inertArguments='/d /c exit /b 0';process=$null}
            try {
                $identity.birth=$Process.StartTime.ToUniversalTime().ToFileTimeUtc().ToString()
                try {
                    $copy=[Diagnostics.Process]::GetProcessById($Process.Id)
                    if($copy.StartTime.ToUniversalTime().ToFileTimeUtc().ToString() -cne $identity.birth){$copy.Dispose();throw 'owned-pid-reused'}
                    $identity.process=$copy
                }catch [ArgumentException]{$identity.returned=$true}
            }catch{
                $identity.metadataError=$_.Exception.Message
                try{if($Process.WaitForExit(0)){$identity.returned=$true;$identity.exit=$Process.ExitCode}}catch{}
            }
            $script:fixtureChildren.Add($identity)
        }
        return $started
    }
    function Invoke-OwnedSubmission([bool]$Missing=$false) {
        $p=New-OwnedProcess $Missing
        try {return Invoke-BootSteamDispatch $script:bootSteamRequest $p}finally{$p.Dispose()}
    }
    function Start-OwnedMutexHold([int]$Milliseconds,$NewSettings=$null) {
        $events.Held.Reset()|Out-Null;$events.Released.Reset()|Out-Null
        [IO.File]::WriteAllText($script:fixtureDelay,$Milliseconds.ToString([Globalization.CultureInfo]::InvariantCulture))
        if($null -eq $NewSettings){if([IO.File]::Exists($script:fixtureQueue)){[IO.File]::Delete($script:fixtureQueue)}}
        else {[IO.File]::WriteAllText($script:fixtureQueue,($NewSettings|ConvertTo-Json -Depth 15 -Compress),[Text.UTF8Encoding]::new($false))}
        $events.Hold.Set()|Out-Null;Assert ($events.Held.WaitOne(3000)) 'owned writer acquired mutex before parent dispatch'
    }
    function Finish-OwnedMutexHold {Assert ($events.Released.WaitOne(3000)) 'owned writer released mutex'}
    function Invoke-FinalCase([string]$Name,[scriptblock]$Action) {
        $before=$script:kernelStarts;$observed=$script:probeChecks;$unheld=$script:probeUnheld;$initial=$script:checks
        $item=[ordered]@{name=$Name;passed=$false;checks=0;kernelStarts=0;mutexProbes=0;unheldStarts=0;error=''}
        try {Reset-OwnedRequest;& $Action;$item.passed=$true}
        catch {$item.error=$_.Exception.Message;throw}
        finally {$item.checks=$script:checks-$initial;$item.kernelStarts=$script:kernelStarts-$before;$item.mutexProbes=$script:probeChecks-$observed;$item.unheldStarts=$script:probeUnheld-$unheld;$cases.Add([pscustomobject]$item)}
    }
    try {
        $names=@{};foreach($name in @('Probe','Reply','Stop','Hold','Held','Released')) {
            $names[$name]=$script:fixtureMutex+'.'+$name
            $events[$name]=[Threading.EventWaitHandle]::new($false,[Threading.EventResetMode]::AutoReset,$names[$name])
        }
        $probeFile=Join-Path $root 'mutex-probe-helper.ps1'
        $probeSource=@'
param($MutexName,$ProbeName,$ReplyName,$StopName,$HoldName,$HeldName,$ReleasedName,$Settings,$Queue,$Delay,$Receipt)
$ErrorActionPreference='Stop';$mutex=$null;$handles=@();$held=$false
try {
 $mutex=[Threading.Mutex]::new($false,$MutexName)
 foreach($name in @($StopName,$ProbeName,$HoldName,$ReplyName,$HeldName,$ReleasedName)){$handles+=[Threading.EventWaitHandle]::OpenExisting($name)}
 while($true) {
  $which=[Threading.WaitHandle]::WaitAny([Threading.WaitHandle[]]@($handles[0],$handles[1],$handles[2]),15000)
  if($which -eq 0){break};if($which -eq [Threading.WaitHandle]::WaitTimeout){throw 'owned-probe-idle-timeout'}
  if($which -eq 1) {
   $acquired=$false;try{$acquired=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$acquired=$true}
   if($acquired){$mutex.ReleaseMutex()}
   [IO.File]::WriteAllText($Receipt,$(if($acquired){'free'}else{'held'}));$handles[3].Set()|Out-Null
  } else {
   try{$held=$mutex.WaitOne(1000)}catch [Threading.AbandonedMutexException]{$held=$true}
   if(-not $held){throw 'owned-holder-timeout'}
   try {
    $handles[4].Set()|Out-Null;Start-Sleep -Milliseconds ([int][IO.File]::ReadAllText($Delay))
    if([IO.File]::Exists($Queue)){[IO.File]::WriteAllText($Settings,[IO.File]::ReadAllText($Queue),[Text.UTF8Encoding]::new($false))}
   }finally{$mutex.ReleaseMutex();$held=$false;$handles[5].Set()|Out-Null}
  }
 }
}finally {if($held){$mutex.ReleaseMutex()};foreach($h in $handles){$h.Dispose()};if($null -ne $mutex){$mutex.Dispose()}}
'@
        [IO.File]::WriteAllText($probeFile,$probeSource,[Text.UTF8Encoding]::new($false))
        $start=[Diagnostics.ProcessStartInfo]::new();$start.FileName=(Join-Path $PSHOME 'powershell.exe');$start.UseShellExecute=$false;$start.CreateNoWindow=$true
        $arguments=@($probeFile,$script:fixtureMutex,$names.Probe,$names.Reply,$names.Stop,$names.Hold,$names.Held,$names.Released,$script:fixtureSettings,$script:fixtureQueue,$script:fixtureDelay,$script:fixtureReply)
        $start.Arguments='-NoProfile -NonInteractive -ExecutionPolicy Bypass -File '+(($arguments|ForEach-Object {'"'+$_+'"'}) -join ' ')
        $script:probeHelper=[Diagnostics.Process]::Start($start)
        $selected=[ordered]@{
          'healthy-no-resident-ymcc'={
            $r=Invoke-OwnedSubmission;Assert ($r.Current -and $r.Submitted) 'healthy original selection starts owned child without resident YMCC';Assert ($script:probeUnheld -eq 0) 'actual Process.Start is inside original settings mutex'
          }
          'new-selection-request'={
            $script:ownedSettings.extensions.bootModes.preparation.revision=12;Write-OwnedJson $script:ownedSettings
            $n=$script:kernelStarts;$r=Invoke-OwnedSubmission;Assert (-not $r.Current -and -not $r.Submitted -and $r.Reason -ceq 'startup-request-changed') 'new preparation cannot grant the captured request';Assert ($script:kernelStarts -eq $n) 'new request has zero actual Process.Start'
          }
          'other-steam-mode'={
            $script:ownedSettings.extensions.bootModes.boot='xbox-steam';$script:ownedSettings.extensions.bootModes.preparation.mode='xbox-steam';Write-OwnedJson $script:ownedSettings
            $r=Invoke-OwnedSubmission;Assert (-not $r.Current -and -not $r.Submitted) 'another allowed Steam mode does not replace captured selection'
          }
          'ordinary-save-and-input-ack'={
            $script:ownedSettings.theme='light';$script:ownedSettings.input.appliedRevision=3;$script:ownedSettings.extensions.bootModes.revision=21;$script:ownedSettings.extensions.bootModes.current='steam';Write-OwnedJson $script:ownedSettings
            $r=Invoke-OwnedSubmission;Assert ($r.Current -and $r.Submitted) 'unconsumed ordinary revision/runtime/input ACK changes preserve same selection'
          }
          'same-preparation-completion'={
            $script:ownedSettings.extensions.bootModes.preparation.status='preparing';$script:ownedSettings.extensions.bootModes.preparation.steps=[pscustomobject]@{steam=[pscustomobject]@{state='confirmed'}};Write-OwnedJson $script:ownedSettings
            $r=Invoke-OwnedSubmission;Assert ($r.Current -and $r.Submitted) 'same preparation completion keeps immutable request identity'
          }
          'settings-primary-missing'={
            [IO.File]::Delete($script:fixtureSettings);$r=Invoke-OwnedSubmission;Assert (-not $r.Current -and -not $r.Submitted) 'missing primary never grants launch'
          }
          'settings-primary-malformed'={
            [IO.File]::WriteAllText($script:fixtureSettings,'{"extensions":');$r=Invoke-OwnedSubmission;Assert (-not $r.Current -and -not $r.Submitted -and $r.Reason -ceq 'settings-read-error') 'malformed primary refuses with actual read phase'
          }
          'source-path-replaced'={
            $other=Join-Path $root 'other source';[IO.Directory]::CreateDirectory($other)|Out-Null;[IO.File]::WriteAllText((Join-Path $other 'yeman-settings.json'),($script:ownedSettings|ConvertTo-Json -Depth 15 -Compress));$env:YEMAN_STARTUP_SOURCE=Join-Path $other 'YeManSteam.bat'
            $r=Invoke-OwnedSubmission;Assert (-not $r.Current -and -not $r.Submitted -and $r.Reason -ceq 'startup-source-changed') 'another valid source path cannot replace captured settings'
          }
          'explicit-null-request'={
            $r=Start-Quiet $script:fixtureCmd '/d /c exit /b 0' -BootRequest $null;Assert (-not $r.Current -and -not $r.Submitted) 'explicit null request never falls back to generic Process.Start'
          }
          'diagnostic-throws-after-start'={
            $script:logThrows=$true;try{$r=Invoke-OwnedSubmission;Assert ($r.Current -and $r.Submitted) 'failed final diagnostic preserves actual Process.Start success'}finally{$script:logThrows=$false}
          }
          'os-start-failure'={
            $n=$script:kernelStarts;$r=Invoke-OwnedSubmission $true;Assert ($r.Current -and -not $r.Submitted -and $r.Reason -ceq 'process-start-error') 'creation failure remains distinct from revoked request';Assert ($script:kernelStarts -eq $n) 'failed creation has no owned child'
          }
          'property-order-and-whitespace'={
            [IO.File]::WriteAllText($script:fixtureSettings,'{ "theme":"other", "extensions":{"bootModes":{"preparation":{"observedBoot":"same-boot","enabled":true,"mode":"steam","revision":11,"schema":1},"bootEnabled":true,"boot":"steam","schema":1}}}')
            # A preparation at revision 11 cannot belong to an omitted (zero)
            # document revision. Preserve this malformed fixture as a negative.
            $r=Invoke-OwnedSubmission;Assert (!$r.Current -and !$r.Submitted) 'future preparation without a document revision is refused'
            [IO.File]::WriteAllText($script:fixtureSettings,'{ "theme":"other", "extensions":{"bootModes":{"preparation":{"observedBoot":"same-boot","enabled":true,"mode":"steam","revision":11,"schema":1},"bootEnabled":true,"boot":"steam","schema":1,"revision":20}}}')
            $r=Invoke-OwnedSubmission;Assert ($r.Current -and $r.Submitted) 'semantic source identity ignores JSON property order and whitespace'
          }
          'writer-change-during-mutex-wait'={
            $next=New-OwnedSettings;$next.extensions.bootModes.preparation.revision=12;Start-OwnedMutexHold 350 $next
            $r=Invoke-OwnedSubmission;Finish-OwnedMutexHold;Assert (-not $r.Current -and -not $r.Submitted -and $r.Reason -ceq 'startup-request-changed') 'writer mutation while waiting cannot use stale pre-lock settings'
          }
          'bounded-mutex-timeout'={
            Start-OwnedMutexHold 2500;$r=Invoke-OwnedSubmission;Finish-OwnedMutexHold;Assert (-not $r.Current -and -not $r.Submitted -and $r.Reason -ceq 'settings-lock-timeout') 'occupied original mutex has bounded refusal and no launch'
          }
          'flow-network-wait-revokes-cold-start'={
            $script:ownedSettings|Add-Member NoteProperty startupDesired ([pscustomobject]@{networkAccelerationOnBoot=$true})
            Write-OwnedJson $script:ownedSettings
            $script:networkWaits=0;$errorText='';$n=$script:kernelStarts
            $ports=@{
                StartupAdmission={Read-BootSteamAdmission -ExpectedRequest $script:bootSteamRequest -ObserveNetwork}
                Now={0};Log={param($E,$D)};Snapshot={@{SteamRunning=$false;SteamWindow=$false;Xbox=@()}}
                ColdNetwork={param($Mode)
                    if($Mode -eq 'on'){$script:networkWaits++}
                    $script:ownedSettings.extensions.bootModes.preparation.revision=12
                    Write-OwnedJson $script:ownedSettings
                    return $true
                }
                StartSteam={Request-Steam $false};Wait={throw 'must not observe a revoked request'}
            }
            try{$null=Invoke-BootFlow $ports}catch{$errorText=$_.Exception.Message}
            Assert ($errorText -ceq 'BOOT_STEAM_REQUEST_EXPIRED' -and $script:networkWaits -eq 1 -and $script:kernelStarts -eq $n) 'cold wait cannot bypass final settings validation'
          }
          'flow-preparation-revokes-cold-start'={
            $script:flowTime=0;$script:flowWarm=0;$errorText=''
            $ports=@{StartupAdmission={Read-BootSteamAdmission -ExpectedRequest $script:bootSteamRequest};Now={$script:flowTime};Wait={$script:flowTime+=500};Log={param($E,$D)};Snapshot={param([switch]$XboxOnly)if(-not $XboxOnly){$script:ownedSettings.extensions.bootModes.preparation.revision=12;Write-OwnedJson $script:ownedSettings};[pscustomobject]@{Xbox=@();SteamRunning=$false;SteamWindow=$false}};CloseXbox={throw 'unexpected Xbox action'};StartSteam={Request-Steam $false};ShowSteam={Request-Steam $true};InputWarmup={$script:flowWarm++};Affinity={throw 'unexpected affinity'}}
            $n=$script:kernelStarts;try{$null=Invoke-BootFlow $ports}catch{$errorText=$_.Exception.Message}
            Assert ($errorText -ceq 'BOOT_STEAM_REQUEST_EXPIRED' -and $script:kernelStarts -eq $n -and $script:flowTime -eq 0 -and $script:flowWarm -eq 0) 'source revoked during preparation stops cold action before observer/warmup'
          }
          'flow-late-show-cannot-revive'={
            $script:flowTime=0;$errorText='';$n=$script:kernelStarts
            $ports=@{StartupAdmission={Read-BootSteamAdmission -ExpectedRequest $script:bootSteamRequest};Now={$script:flowTime};Wait={$script:flowTime+=500};Log={param($E,$D)};Snapshot={[pscustomobject]@{Xbox=@();SteamRunning=($script:flowTime -gt 0);SteamWindow=$false}};CloseXbox={throw 'unexpected Xbox action'};StartSteam={Request-Steam $false};ShowSteam={Request-Steam $true};Affinity={throw 'unexpected affinity'};Checkpoint={param($Stage,$Snapshot)if($script:flowTime -ge 3000){$script:ownedSettings.extensions.bootModes.preparation.revision=12;Write-OwnedJson $script:ownedSettings}}}
            try{$null=Invoke-BootFlow $ports}catch{$errorText=$_.Exception.Message}
            Assert ($errorText -ceq 'BOOT_STEAM_REQUEST_EXPIRED' -and $script:kernelStarts -eq ($n+1) -and $script:flowTime -eq 3000) 'late show refuses changed request without a second actual start or observation replay'
          }
        }
        $selection=switch($CaseGroup){'final-contract'{@('healthy-no-resident-ymcc','flow-late-show-cannot-revive')};'final-healthy'{@('healthy-no-resident-ymcc')};'final-request'{@('new-selection-request')};'final-flow'{@('flow-preparation-revokes-cold-start','flow-late-show-cannot-revive')};default{@($selected.Keys)}}
        foreach($name in $selection){Invoke-FinalCase $name $selected[$name]}
    } catch {$failed=1;$failure=$_.Exception.Message}
    finally {
        if($events.ContainsKey('Stop')){$events.Stop.Set()|Out-Null}
        if($null -ne $script:probeHelper){try{if(-not $script:probeHelper.WaitForExit(4000)){$childReturnErrors.Add('owned-probe-still-running')}elseif($script:probeHelper.ExitCode -ne 0){$childReturnErrors.Add('owned-probe-exit-'+$script:probeHelper.ExitCode)}}finally{$script:probeHelper.Dispose()}}
        foreach($child in $script:fixtureChildren){if($null -ne $child.process){try{if($child.process.WaitForExit(2000)){$child.returned=$true;$child.exit=$child.process.ExitCode}else{$childReturnErrors.Add('owned-child-still-running-'+$child.pid)}}finally{$child.process.Dispose();$child.process=$null}}elseif(-not $child.returned){$childReturnErrors.Add('owned-child-return-unproven-'+$child.pid)}}
        foreach($event in $events.Values){$event.Dispose()}
        $env:YEMAN_STARTUP_SOURCE=$sourceBefore
    }
    if($childReturnErrors.Count){$failed=1;$failure+=('; '+($childReturnErrors -join '; '))}
    $assemblies=@([AppDomain]::CurrentDomain.GetAssemblies()|Where-Object {-not $_.IsDynamic -and $_.Location}|ForEach-Object {$_.Location}|Sort-Object -Unique)
    $modules=@(Get-Module|Where-Object {$_.Path}|ForEach-Object {$_.Path}|Sort-Object -Unique)
    $raw=[ordered]@{status=$(if($failed){'FAIL'}else{'PASS'});selection=$CaseGroup;cases=@($cases);checks=$script:checks;failed=$failed;error=$failure;kernelStarts=$script:kernelStarts;mutexProbes=$script:probeChecks;unheldStarts=$script:probeUnheld;ownedChildren=@($script:fixtureChildren);childReturnErrors=@($childReturnErrors);probeHelperReturned=($childReturnErrors -notcontains 'owned-probe-still-running');actualSettingsReader=$true;actualMutexAcrossProcesses=$true;actualProcessStart=$true;adaptations=@('one exact original settings mutex literal redirected to owned name','actual Process.Start observed by wrapper which calls real .NET Process.Start on exact owned cmd.exe only','original Steam argv recorded; only inert cmd execution substitutes finite /d /c exit /b 0');managedAssemblies=$assemblies;scriptModules=$modules;nativeLoaderGraphProven=$false;realSteamActions=0;defaultGroupExecuted=$false}
    $json=$raw|ConvertTo-Json -Depth 12
    $stream=[IO.File]::Open((Join-Path $root 'final-admission-result.json'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
    try{$bytes=[Text.UTF8Encoding]::new($false).GetBytes($json);$stream.Write($bytes,0,$bytes.Length);$stream.Flush()}finally{$stream.Dispose()}
    $json
    exit $failed
}

Reset-Flow;$code=Invoke-BootFlow (New-Ports)
Assert ($code -eq 0) 'cold start succeeds'
$sequence=@($script:sim.Events|Where-Object {$_ -eq 'css' -or $_ -eq 'ymcc' -or $_ -like 'steam-*' -or $_ -like 'addon:*'})
Assert (($sequence -join ',') -eq 'steam-cold') 'Steam BAT leaves YMCC and CSS to their original owners'
Assert ($script:sim.Kills.Count -eq 3) 'all three scheduled Xbox reappearances handled'
Assert ($script:sim.Time -eq 60000) 'startup focus observation covers the full sixty seconds'
Assert ($script:sim.CSS -eq 0 -and $script:sim.YMCC -eq 0 -and $script:sim.Cold -eq 1) 'launch stages each run once'
Assert ($script:sim.Affinity -eq 1 -and $script:sim.Shows -eq 0) 'no duplicate Steam URI once window ready'
Reset-Flow;$script:sim.SteamAt=0;$script:sim.WindowAt=0
$code=Invoke-BootFlow (New-Ports)
Assert ($code -eq 0 -and $script:sim.Shows -eq 1 -and $script:sim.Cold -eq 0) 'existing Steam shows once, no cold launch'
Reset-Flow;$script:sim.WindowAt=10000
$code=Invoke-BootFlow (New-Ports)
Assert ($code -eq 0 -and $script:sim.Shows -eq 1 -and $script:sim.Cold -eq 1) 'delayed UI gets one finite URI followup'
Reset-Flow;$script:sim.WindowAt=-1
$code=Invoke-BootFlow (New-Ports)
Assert ($code -eq 1 -and $script:sim.Time -eq 60000 -and $script:sim.Shows -eq 1) 'window missing bounded60 seconds'
Reset-Flow;$script:sim.SteamAt=-1;$script:sim.WindowAt=-1
$code=Invoke-BootFlow (New-Ports)
Assert ($code -eq 1 -and $script:sim.Cold -eq 1 -and $script:sim.Shows -eq 0 -and $script:sim.Affinity -eq 0) 'Steam missing no repeated cold launches'
Reset-Flow;$script:sim.Denied=$true
$code=Invoke-BootFlow (New-Ports)
Assert ($code -eq 1 -and $script:sim.Time -eq 60000) 'access-denied/no-quiet cannot report success'
Reset-Flow;$script:sim.AlwaysXbox=$true
$code=Invoke-BootFlow (New-Ports)
Assert ($code -eq 1 -and $script:sim.Time -eq 60000) 'persistent relaunch expires without permanent watchdog'
Reset-Flow;$script:sim.XboxAt=@(0L,29500L,35000L)
$code=Invoke-BootFlow (New-Ports)
Assert ($code -eq 0 -and $script:sim.Time -eq 60000 -and $script:sim.Kills.Count -eq 3) 'late Xbox appearance resets8 second quiet window'
# Window appearance and virtual completion are separate, one-shot milestones.
Reset-Flow;$code=Invoke-BootFlow (New-Ports)
Assert ($script:sim.Focus -eq 1 -and $script:sim.FocusAt[0] -eq 2000) 'already-ready virtual output coalesces with the first Steam window focus'
Assert ($script:sim.FocusStages[0] -eq 'steam-window+virtual-ready') 'simultaneous milestones do not issue two consecutive focus groups'
Reset-Flow;$script:sim.InputAt=23000L;$code=Invoke-BootFlow (New-Ports)
Assert ($script:sim.Focus -eq 2 -and ($script:sim.FocusAt -join ',') -eq '2000,23000') 'Steam window focuses immediately and virtual completion focuses once without an extra delay'
Assert (($script:sim.FocusStages -join ',') -eq 'steam-window,virtual-ready') 'each milestone uses its own one-shot stage'
Reset-Flow;$script:sim.SteamAt=0;$script:sim.WindowAt=0;$script:sim.InputState='not-requested';$code=Invoke-BootFlow (New-Ports)
Assert ($script:sim.Focus -eq 1 -and $script:sim.FocusAt[0] -eq 0 -and $script:sim.FocusStages[0] -eq 'steam-window') 'disabled virtual output focuses only at Steam window appearance'
Reset-Flow;$script:sim.InputAt=-1;$script:sim.InputState='unavailable';$code=Invoke-BootFlow (New-Ports)
Assert ($script:sim.Focus -eq 1 -and $script:sim.FocusAt[0] -eq 2000) 'unknown readiness never delays the first focus or invents a timed fallback'
Reset-Flow;$script:sim.InputAt=57000L;$code=Invoke-BootFlow (New-Ports)
Assert ($script:sim.Focus -eq 2 -and ($script:sim.FocusAt -join ',') -eq '2000,57000') 'a late accepted virtual frame authorizes only the second milestone'
Reset-Flow;$script:sim.AlwaysXbox=$true;$code=Invoke-BootFlow (New-Ports)
Assert ($code -eq 1 -and $script:sim.Focus -eq 1) 'persistent Xbox does not rearm a completed milestone'
Reset-Flow;$script:sim.WindowAt=-1;$code=Invoke-BootFlow (New-Ports)
Assert ($script:sim.Focus -eq 0 -and $script:sim.Time -eq 60000) 'no verified Steam window receives no focus command'
Reset-Flow;$script:sim.WindowAt=59500;$code=Invoke-BootFlow (New-Ports)
Assert ($script:sim.Focus -eq 1 -and $script:sim.FocusAt[0] -eq 59500) 'late Steam window still coalesces already-completed virtual readiness'
Reset-Flow;$ports=New-Ports;$ports.FocusSteam={param($Round,$Stage)$script:sim.Focus++;return $false};$code=Invoke-BootFlow $ports
Assert ($code -eq 0 -and $script:sim.Focus -eq 1) 'Windows refusal cannot rearm repeated startup focus'
Reset-Flow;$ports=New-Ports;$ports.FocusContext={throw 'inert unavailable receipt'};$code=Invoke-BootFlow $ports
Assert ($code -eq 0 -and $script:sim.Focus -eq 1 -and $script:sim.FocusAt[0] -eq 2000) 'receipt errors preserve immediate first-window focus without a late fallback'
Reset-Flow;$script:sim.InputAt=23000L;$ports=New-Ports;$ports.FocusAllowed={$false};$code=Invoke-BootFlow $ports
Assert ($script:sim.Focus -eq 1) 'second milestone does not steal from a deliberately selected user window'
Reset-Flow;$script:sim.InputAt=66000L;$ports=New-Ports;$code=Invoke-BootFlow $ports
$ports.Wait={$script:sim.Time+=10000L};$ports.Checkpoint={param($Stage,$Snapshot)};Invoke-BootDiagnosticTail $ports
Assert ($script:sim.Focus -eq 2 -and ($script:sim.FocusAt -join ',') -eq '2000,70000') 'late virtual readiness retains the shared second milestone inside the bounded tail'
Reset-Flow;$script:sim.InputAt=120000L;$ports=New-Ports;$code=Invoke-BootFlow $ports
$ports.Wait={$script:sim.Time+=10000L};$ports.Checkpoint={param($Stage,$Snapshot)};Invoke-BootDiagnosticTail $ports
Assert ($script:sim.Focus -eq 1 -and $script:sim.Time -eq 120000) 'no focus action is authorized beyond the complete startup observation boundary'
Assert ($text -notmatch 'Get-BootAddons|Start-BootAddon|\$P\.Addons|\$P\.StartAddon|Prepare-EarlyDecky|ExpectedSha256|YeManSteam2\.bat') 'BAT contains no linked application or duplicate Decky implementation'
Assert ($text -notmatch 'function Start-BootYMCC|function New-BootYmccStartInfo|\$P\.YMCC') 'BAT never starts YMCC even when an inert launch port is present'

# Read the real Start definition as syntax only; never acquire its named mutex.
$startDefinitions=@($definitions|Where-Object {$_.Name -eq 'Start-YeManBoot'})
Assert ($startDefinitions.Count -eq 1) 'one actual Start-YeManBoot definition is available for AST-only admission checks'
$startDefinition=$startDefinitions[0]
$startTry=@($startDefinition.Body.EndBlock.Statements|Where-Object {$_ -is [Management.Automation.Language.TryStatementAst]})
Assert ($startTry.Count -eq 1) 'startup admission belongs to the original guarded Start body'
$startRead=@($startTry[0].Body.Statements|Where-Object {
    $_ -is [Management.Automation.Language.AssignmentStatementAst] -and
    $_.Left.Extent.Text -eq '$admission' -and $_.Right.Extent.Text -eq 'Read-BootSteamAdmission -CaptureRequest'
})
Assert ($startRead.Count -eq 1) 'Start reads actual settings directly before dispatch instead of relying only on the flow port'
$startDeny=@($startTry[0].Body.Statements|Where-Object {
    $_ -is [Management.Automation.Language.IfStatementAst] -and
    $_.Clauses.Count -eq 1 -and $null -eq $_.ElseClause -and
    $_.Clauses[0].Item1.Extent.Text -eq '-not $admission.Allowed' -and
    $_.Clauses[0].Item2.Statements.Count -eq 1 -and
    $_.Clauses[0].Item2.Statements[0] -is [Management.Automation.Language.ReturnStatementAst] -and
    $_.Clauses[0].Item2.Statements[0].Pipeline.Extent.Text -eq '0'
})
Assert ($startDeny.Count -eq 1 -and $startRead[0].Extent.EndOffset -lt $startDeny[0].Extent.StartOffset) 'Start returns immediately on denied admission before any later startup action'
foreach($name in @('Find-SteamExe','Initialize-WindowApi','Initialize-BootProcessApi','Close-BootXbox','Signal-HomeBootNetworkReady','Request-Steam','Invoke-BootFlow')) {
    $commands=@($startDefinition.Body.FindAll({
        param($node)
        $node -is [Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq $name
    },$true))
    Assert ($commands.Count -gt 0) ('AST locates the original startup command '+$name)
    foreach($command in $commands) {
        Assert ($command.Extent.StartOffset -gt $startDeny[0].Extent.EndOffset) ('settings admission precedes '+$name+' in Start without executing it')
    }
}
Assert ($startTry[0].CatchClauses.Count -eq 1) 'startup read errors remain inside the original catch'
$startFailureLog=@($startTry[0].CatchClauses[0].Body.FindAll({
    param($node)
    $node -is [Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq 'Write-BootLog' -and
    $node.CommandElements.Count -ge 2 -and $node.CommandElements[1].Extent.Text -eq "'boot-error'"
},$true))
Assert ($startFailureLog.Count -eq 1) 'Start retains a failure log for malformed or unreadable settings without executing its catch'

function Assert-AdmissionFlow([string]$Label,[bool]$Allowed,[bool]$ReadThrows=$false) {
    $ports=New-Ports;$code=$null;$failure=$null
    try {$code=Invoke-BootFlow $ports} catch {$failure=$_}
    Assert ($script:sim.AdmissionReads -eq 1) ($Label+': flow consumes its actual admission port once')
    if($ReadThrows) {
        Assert ($null -ne $failure) ($Label+': malformed settings propagate a failure instead of granting startup')
    } else {
        Assert ($null -eq $failure -and $code -eq 0) ($Label+': allowed flow or intentional skip returns normally')
        Assert (@($script:sim.Events|Where-Object {$_ -eq 'log:boot-mode-admission'}).Count -eq 1) ($Label+': admission is recorded once')
    }
    if($Allowed) {
        Assert ($script:sim.Cold -eq 1 -and $script:sim.Shows -eq 0 -and $script:sim.Network -eq 0) ($Label+': admitted flow keeps the original cold Steam dispatch and ignores the withdrawn network port')
        Assert ($script:sim.Closes -eq 3 -and $script:sim.Kills.Count -eq 3 -and $script:sim.Focus -eq 1 -and $script:sim.Affinity -eq 1) ($Label+': admitted flow retains original cleanup, focus and affinity')
        Assert ($script:sim.Time -eq 60000 -and $script:sim.Snapshots -gt 0) ($Label+': admitted flow preserves the original bounded observation')
    } else {
        Assert ($script:sim.Cold -eq 0 -and $script:sim.Shows -eq 0 -and $script:sim.Closes -eq 0 -and $script:sim.Kills.Count -eq 0) ($Label+': denied flow has zero cold, show and close actions')
        Assert ($script:sim.Focus -eq 0 -and $script:sim.Network -eq 0 -and $script:sim.Affinity -eq 0 -and $script:sim.CSS -eq 0 -and $script:sim.YMCC -eq 0) ($Label+': denied flow has zero focus, network or companion actions')
        Assert ($script:sim.Time -eq 0 -and $script:sim.Snapshots -eq 0 -and -not $ports.ContainsKey('FocusState')) ($Label+': denied flow does not enter observation or create focus state')
        Assert (@($script:sim.Events|Where-Object {$_ -notlike 'log:*'}).Count -eq 0) ($Label+': denied flow records no effect events')
    }
}

$admissionCases=@(
    [pscustomobject]@{Name='no extensions';Json='{}';Allowed=$false;Mode='global';Reason='unconfigured-global'},
    [pscustomobject]@{Name='no bootModes';Json='{"extensions":{}}';Allowed=$false;Mode='global';Reason='unconfigured-global'},
    [pscustomobject]@{Name='null bootModes';Json='{"extensions":{"bootModes":null}}';Allowed=$false;Mode='global';Reason='unconfigured-global'},
    [pscustomobject]@{Name='empty bootModes';Json='{"extensions":{"bootModes":{}}}';Allowed=$false;Mode='global';Reason='unconfigured-global'},
    [pscustomobject]@{Name='no boot selection ignores current Steam';Json='{"extensions":{"bootModes":{"schema":1,"current":"steam","bootEnabled":true}}}';Allowed=$false;Mode='global';Reason='selected-non-steam-mode'}
)
foreach($mode in @('global','xbox','steam','xbox-steam')) {
    foreach($enabled in @($false,$true)) {
        $allowed=$enabled -and $mode -in @('steam','xbox-steam')
        $reason=if(-not $enabled){'disabled-scene-global'}elseif($allowed){'selected-steam-mode'}else{'selected-non-steam-mode'}
        $current=if($mode -in @('steam','xbox-steam')){'global'}else{'steam'}
        $settings=[ordered]@{extensions=[ordered]@{bootModes=[ordered]@{schema=1;boot=$mode;current=$current;bootEnabled=$enabled}};future=[ordered]@{keep='unchanged'}}
        $admissionCases+=[pscustomobject]@{Name=($mode+' enabled='+$enabled);Json=($settings|ConvertTo-Json -Depth 6 -Compress);Allowed=[bool]$allowed;Mode=$(if($enabled){$mode}else{'global'});Reason=$reason}
    }
}
foreach($case in $admissionCases) {
    Reset-Flow
    $script:sim.AdmissionSettings=$case.Json|ConvertFrom-Json
    $observed=Get-BootSteamAdmission $script:sim.AdmissionSettings
    Assert ($observed.Allowed -is [bool] -and $observed.Allowed -eq $case.Allowed -and $observed.Mode -ceq $case.Mode -and $observed.Reason -ceq $case.Reason) ($case.Name+': actual settings resolver matches the four-mode admission contract')
    Assert-AdmissionFlow $case.Name $case.Allowed
}
$malformedAdmissionCases=@(
    [pscustomobject]@{Name='null settings';Json='null'},
    [pscustomobject]@{Name='array settings';Json='[]'},
    [pscustomobject]@{Name='single object array settings';Json='[{}]'},
    [pscustomobject]@{Name='Steam document array settings';Json='[{"extensions":{"bootModes":{"schema":1,"boot":"steam","bootEnabled":true}}}]'},
    [pscustomobject]@{Name='scalar settings';Json='"invalid"'},
    [pscustomobject]@{Name='null extensions';Json='{"extensions":null}'},
    [pscustomobject]@{Name='array extensions';Json='{"extensions":[]}'},
    [pscustomobject]@{Name='scalar bootModes';Json='{"extensions":{"bootModes":true}}'},
    [pscustomobject]@{Name='array bootModes';Json='{"extensions":{"bootModes":[]}}'},
    [pscustomobject]@{Name='missing schema';Json='{"extensions":{"bootModes":{"boot":"steam","bootEnabled":true}}}'},
    [pscustomobject]@{Name='future schema';Json='{"extensions":{"bootModes":{"schema":2,"boot":"steam","bootEnabled":true}}}'},
    [pscustomobject]@{Name='string schema';Json='{"extensions":{"bootModes":{"schema":"1","boot":"steam","bootEnabled":true}}}'},
    [pscustomobject]@{Name='boolean schema';Json='{"extensions":{"bootModes":{"schema":true,"boot":"steam","bootEnabled":true}}}'},
    [pscustomobject]@{Name='string false enabled';Json='{"extensions":{"bootModes":{"schema":1,"boot":"steam","bootEnabled":"false"}}}'},
    [pscustomobject]@{Name='numeric enabled';Json='{"extensions":{"bootModes":{"schema":1,"boot":"steam","bootEnabled":1}}}'},
    [pscustomobject]@{Name='null enabled';Json='{"extensions":{"bootModes":{"schema":1,"boot":"steam","bootEnabled":null}}}'},
    [pscustomobject]@{Name='unknown boot';Json='{"extensions":{"bootModes":{"schema":1,"boot":"unknown","bootEnabled":true}}}'},
    [pscustomobject]@{Name='wrong-case boot';Json='{"extensions":{"bootModes":{"schema":1,"boot":"Steam","bootEnabled":true}}}'},
    [pscustomobject]@{Name='numeric boot';Json='{"extensions":{"bootModes":{"schema":1,"boot":3,"bootEnabled":true}}}'}
)
foreach($case in $malformedAdmissionCases) {
    Reset-Flow
    # PS5 pipeline enumeration must not change the root type in this pure call.
    # The real file group below supplies the original JSON to the actual reader.
    if($case.Json.TrimStart().StartsWith('[')) {
        $script:sim.AdmissionSettings=@($case.Json|ConvertFrom-Json)
        Assert ($script:sim.AdmissionSettings -is [array]) ($case.Name+': pure admission receives the original array root type')
    } else {
        $script:sim.AdmissionSettings=$case.Json|ConvertFrom-Json
    }
    $failure=$null
    try {$null=Get-BootSteamAdmission $script:sim.AdmissionSettings} catch {$failure=$_}
    Assert ($null -ne $failure) ($case.Name+': malformed admission data is rejected')
    Assert-AdmissionFlow $case.Name $false $true
}

# Only isolated fixture settings are created. No BAT, app or native API is run.
$settingsDirectory=Join-Path ([IO.Path]::GetFullPath($Evidence)) 'BAT adjacent settings with spaces'
Assert (-not [IO.Directory]::Exists($settingsDirectory)) 'isolated settings fixture directory must be fresh'
[IO.Directory]::CreateDirectory($settingsDirectory)|Out-Null
$settingsFile=Join-Path $settingsDirectory 'yeman-settings.json'
$settingsBackup=$settingsFile+'.bak'
$sourceBefore=[Environment]::GetEnvironmentVariable('YEMAN_STARTUP_SOURCE','Process')
try {
    $env:YEMAN_STARTUP_SOURCE=Join-Path $settingsDirectory 'YeManSteam.bat'
    Assert ((Get-BootSettingsPath) -ceq $settingsFile) 'settings path comes from the BAT adjacent directory including spaces'
    # An old ON backup must not turn a missing or malformed primary into permission.
    $backupBytes=[Text.UTF8Encoding]::new($false).GetBytes('{"extensions":{"bootModes":{"schema":1,"boot":"steam","bootEnabled":true}},"backupSentinel":"preserve"}')
    [IO.File]::WriteAllBytes($settingsBackup,$backupBytes)
    $missing=Read-BootSteamAdmission
    Assert (-not $missing.Allowed -and $missing.Mode -ceq 'global' -and $missing.Reason -ceq 'settings-missing-global') 'missing adjacent settings inherit global and cannot authorize Steam from a backup'
    Reset-Flow;$script:sim.AdmissionReader={Read-BootSteamAdmission}
    Assert-AdmissionFlow 'missing adjacent settings' $false
    Assert (-not [IO.File]::Exists($settingsFile)) 'missing settings are not initialized by admission'
    foreach($case in $admissionCases) {
        $bytes=[Text.UTF8Encoding]::new($false).GetBytes($case.Json)
        [IO.File]::WriteAllBytes($settingsFile,$bytes)
        $observed=Read-BootSteamAdmission
        Assert ($observed.Allowed -eq $case.Allowed -and $observed.Mode -ceq $case.Mode -and $observed.Reason -ceq $case.Reason) ($case.Name+': actual reader uses the BAT adjacent settings')
        Reset-Flow;$script:sim.AdmissionReader={Read-BootSteamAdmission}
        Assert-AdmissionFlow ('adjacent file '+$case.Name) $case.Allowed
        Assert ([Convert]::ToBase64String([IO.File]::ReadAllBytes($settingsFile)) -ceq [Convert]::ToBase64String($bytes)) ($case.Name+': reading and flow preserve every settings byte')
    }
    foreach($case in $malformedAdmissionCases) {
        $bytes=[Text.UTF8Encoding]::new($false).GetBytes($case.Json)
        [IO.File]::WriteAllBytes($settingsFile,$bytes)
        $failure=$null
        try {$null=Read-BootSteamAdmission} catch {$failure=$_}
        Assert ($null -ne $failure) ($case.Name+': actual file reader rejects malformed data')
        Reset-Flow;$script:sim.AdmissionReader={Read-BootSteamAdmission}
        Assert-AdmissionFlow ('malformed adjacent file '+$case.Name) $false $true
        Assert ([Convert]::ToBase64String([IO.File]::ReadAllBytes($settingsFile)) -ceq [Convert]::ToBase64String($bytes)) ($case.Name+': malformed settings bytes remain unchanged')
    }
    $badJson=[Text.UTF8Encoding]::new($false).GetBytes('{"extensions":{"bootModes":')
    [IO.File]::WriteAllBytes($settingsFile,$badJson)
    $entriesBefore=@([IO.Directory]::GetFileSystemEntries($settingsDirectory)|Sort-Object)
    $failure=$null
    try {$null=Read-BootSteamAdmission} catch {$failure=$_}
    Assert ($null -ne $failure) 'bad JSON cannot grant startup through the actual reader'
    Reset-Flow;$script:sim.AdmissionReader={Read-BootSteamAdmission}
    Assert-AdmissionFlow 'bad adjacent JSON' $false $true
    Assert ([Convert]::ToBase64String([IO.File]::ReadAllBytes($settingsFile)) -ceq [Convert]::ToBase64String($badJson)) 'bad JSON remains byte-identical without repair or truncation'
    Assert ([Convert]::ToBase64String([IO.File]::ReadAllBytes($settingsBackup)) -ceq [Convert]::ToBase64String($backupBytes)) 'admission preserves the old backup without replacing or replaying it'
    Assert ((@([IO.Directory]::GetFileSystemEntries($settingsDirectory)|Sort-Object) -join '|') -ceq ($entriesBefore -join '|')) 'admission creates, deletes or renames no settings files on bad JSON'
    $env:YEMAN_STARTUP_SOURCE=$null
    $failure=$null
    try {$null=Get-BootSettingsPath} catch {$failure=$_}
    Assert ($null -ne $failure) 'unknown BAT source cannot fall back to another settings directory'
} finally {
    [Environment]::SetEnvironmentVariable('YEMAN_STARTUP_SOURCE',$sourceBefore,'Process')
}
[ordered]@{status='PASS';checks=$script:checks;consumer='actual startup controller; CSS exclusively delegated to YMCC';effects='memory-only effect terminals; isolated settings files';secondBatExecuted=$false;applicationsStartedOrStopped=$false;systemSettingsChanged=$false;admissionCases=$admissionCases.Count;malformedAdmissionCases=$malformedAdmissionCases.Count;startEntry='AST-only; never invoked';isolatedSettingsPreserved=$true}|ConvertTo-Json -Depth 4|Tee-Object -FilePath (Join-Path $Evidence 'selftest-result.json')