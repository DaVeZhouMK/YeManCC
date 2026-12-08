$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'AutoSlotHostRoles.ps1')
$image='C:\SOFT\YeMan\YeManCC\YeManCC.exe'
$main=@{Pid=70;ParentPid=40;Birth=100;Command='"'+$image+'" --minimized'}
$worker=@{Pid=71;ParentPid=70;Birth=200;Command='"'+$image+'" --ymcc-decky-binding-worker 188 192'}
$pair=Split-ValidatedAutoSlotHosts @($worker,$main) $image
if($pair.root.Pid -ne 70 -or $pair.worker.Pid -ne 71){throw 'Known worker was not separated from the root.'}
if((Split-ValidatedAutoSlotHosts @($main) $image).root.Pid -ne 70 -or (Split-ValidatedAutoSlotHosts @() $image).root){throw 'Single/empty slot semantics changed.'}
$other=@{Pid=72;ParentPid=70;Birth=250;Command=$main.Command}
$bad=@(
    @($main,$other),
    @($worker),
    @($main,($worker+@{Unrelated=$true}),$other),
    @($main,@{Pid=71;ParentPid=77;Birth=200;Command=$worker.Command}),
    @($main,@{Pid=71;ParentPid=70;Birth=90;Command=$worker.Command}),
    @($main,@{Pid=71;ParentPid=70;Birth=200;Command=$worker.Command+' --unexpected'}),
    @($main,@{Pid=71;ParentPid=70;Birth=200;Command=$worker.Command.Replace('192','188')}),
    @($main,@{Pid=71;ParentPid=70;Birth=200;Command=$worker.Command.Replace('YeManCC.exe','Other.exe')})
)
foreach($sample in $bad){
    $rejected=$false
    try{$null=Split-ValidatedAutoSlotHosts $sample $image}catch{$rejected=$true}
    if(!$rejected){throw 'Unsafe process sample was accepted.'}
}
"PASS same-image role classification, $($bad.Count) rejection cases; no process changed"
