#Requires -RunAsAdministrator
# For the retained synthetic RC3 installation on the isolated developer machine only.
[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('Panel','BeforeBoot','CancelBoot','AfterBoot','UpgradeRollback','Remove')][string]$Phase)
$ErrorActionPreference='Stop'
. "$PSScriptRoot\panel-state.ps1"
$name='DiamondUAEWorker'
$base=Join-Path $env:ProgramFiles $name
$data=Join-Path $env:ProgramData $name
$configFile=Join-Path $data config.json
$healthFile=Join-Path $data 'state\health.json'
$marker=Join-Path $data 'rc3-boot-test.json'
$rc3='ddf4d2ceeb6f13bb1ca4b4393b0b81a461bb55b3d9a7e9da4412deafbffd77bd'
$rc2='5e160aa204970e5c783694611099fc8eb19223d79a864ad2a8d5587273cba194'
$release=(Resolve-Path "$PSScriptRoot\..\..\..\..\..\Diamond-UAE-Worker-1.0.0-rc.3\payload").Path
function Test-Release([string]$Directory,[string]$Digest){
 $sum=Join-Path $Directory SHA256SUMS
 if((Get-FileHash -LiteralPath $sum).Hash -ne $Digest){throw "Unexpected release $Directory"}
 foreach($entry in Get-Content -LiteralPath $sum -Encoding UTF8){
  $hash,$file=$entry -split '  ',2
  if((Get-FileHash -LiteralPath (Join-Path $Directory $file)).Hash -ne $hash){throw "Integrity failure $file"}
 }
}
function Get-WorkerService {Get-CimInstance Win32_Service -Filter "Name='DiamondUAEWorker'"}
function Get-WorkerRoot {
 $image=(Get-WorkerService).PathName
 if($image -notmatch ('^"'+[regex]::Escape($base)+'\\[0-9a-f-]{36}\\host.exe"$')){throw 'Unexpected service image'}
 Split-Path -Parent $image.Trim('"')
}
function Get-BootTime {(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime()}
function Wait-OfflineEngine([string]$Version,[string]$Location){
 $limit=[datetime]::UtcNow.AddSeconds(100)
 do{
  Start-Sleep 2
  $svc=Get-WorkerService
  if($svc.State -ne 'Running'){continue}
  $proc=Get-Process -Id $svc.ProcessId
  $state=Get-Content $healthFile -Raw | ConvertFrom-Json
  $updated=[datetimeoffset]::Parse($state.updated).UtcDateTime
  if($updated -le $proc.StartTime.ToUniversalTime() -or $updated -lt [datetime]::UtcNow.AddSeconds(-60)){continue}
  Assert-WorkerIdentity $state $device -WithInstance
  if($proc.SessionId -ne 0 -or $state.mode -cne 'DEMO'){throw 'Service identity or mode'}
  if($state.version -eq $Version -and $state.browser -eq 'OK' -and $state.error -eq 'API_UNAVAILABLE'){
   $children=@(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($svc.ProcessId) AND Name='node.exe'")
   if($children.Count -ne 1 -or $children[0].SessionId -ne 0 -or $children[0].ExecutablePath -ne "$Location\node.exe"){throw 'Unexpected engine'}
   Assert-DiamondRegistration "$Location\host.exe" | Out-Host
   return $state
  }
 }while([datetime]::UtcNow -lt $limit)
 throw 'No fresh offline health and browser OK'
}
if(![Environment]::Is64BitProcess){throw 'Use 64-bit Windows PowerShell'}
$initial=Get-WorkerRoot
Test-Release $initial $rc3
. "$initial\ServiceControl.ps1"
Assert-DiamondRegistration "$initial\host.exe"
$device=Read-WorkerDeviceId $data
$cfg=[IO.File]::ReadAllText($configFile) | ConvertFrom-Json
Assert-RetainedFixture $cfg $device
Write-Host 'PASS retained device, original DEMO endpoint and protected blob present'
if(Get-NetTCPConnection -LocalPort 54866 -State Listen -ErrorAction SilentlyContinue){throw 'Original endpoint must be offline'}
if($Phase -notin 'AfterBoot','Remove' -and (Get-Service $name).Status -ne 'Stopped'){throw 'Expected stopped acceptance service'}
if($Phase -notin 'AfterBoot','CancelBoot' -and (Test-Path $marker)){throw 'Finish or cancel the existing boot test first'}
switch($Phase){
 'CancelBoot' {
  Clear-PreparedBoot $data $device (Get-BootTime)
  'DEFERRED reboot and pre-login. No pending marker. Original DEMO configuration unchanged.'
 }
 'Panel' {
  $original=[IO.File]::ReadAllBytes($configFile)
  $testStart=[datetime]::UtcNow
  $oldTmp=$env:TEMP
  $env:TEMP=(New-Item -ItemType Directory -Path (Join-Path $oldTmp ('RC3-panel-'+[guid]::NewGuid()))).FullName
  try{
   & "$initial\node.exe" "$PSScriptRoot\network.cjs" $initial --installed
   if($LASTEXITCODE){throw 'Network or panel check failed'}
   $export=Get-Item "$env:TEMP\Diamond-status.zip"
   if($export.Length -eq 0 -or $export.LastWriteTimeUtc -lt $testStart){throw 'Export missing'}
   Expand-Archive -LiteralPath $export.FullName -DestinationPath "$env:TEMP\review"
   $items=@(Get-ChildItem "$env:TEMP\review" -Recurse -File)
   if($items.Count -ne 1 -or $items[0].Name -ne 'Diamond-status.json'){throw 'Unexpected diagnostic files'}
   $status=Get-Content $items[0].FullName -Raw | ConvertFrom-Json
   foreach($key in $status.PSObject.Properties.Name){
    if($key -notin ('device version mode browser connectivity lastHeartbeat error ok failed uncertain region job session updated'.Split(' '))){throw 'Unexpected diagnostic field'}
   }
   Assert-WorkerIdentity $status $device
   if($status.mode -cne 'DEMO'){throw 'Wrong diagnostic mode'}
  }finally{
   $env:TEMP=$oldTmp
   Restore-PanelConfig $configFile $original
   $deadline=[datetime]::UtcNow.AddSeconds(10)
   do{
    $remaining=Get-CimInstance Win32_Process | Where-Object {
     $_.ExecutablePath -and $_.ExecutablePath.StartsWith("$initial\",[StringComparison]::OrdinalIgnoreCase)
    }
    if(!$remaining){break}
    Start-Sleep -Milliseconds 500
   }while([datetime]::UtcNow -lt $deadline)
   if($remaining){throw 'Panel worker processes did not terminate'}
   Write-Host 'PASS no remaining worker processes from this release'
  }
  'PASS network recovery, dashboard exit, fresh heartbeat and export structure. Record individual button results separately.'
 }
 'BeforeBoot' {
  $lastHealth=[IO.File]::ReadAllText($healthFile) | ConvertFrom-Json
  Assert-WorkerIdentity $lastHealth $device -WithInstance
  $record=@{boot=(Get-BootTime).ToString('o');device=$device;previous=$lastHealth.workerId}
  $record|ConvertTo-Json|Set-Content -LiteralPath $marker
  'Prepared. Restart Windows from the local console when other work is saved. Wait four minutes at sign-in.'
 }
 'AfterBoot' {
  $before=Get-Content $marker -Raw|ConvertFrom-Json
  Assert-WorkerIdentity @{device=$before.device;workerId=$before.previous} $device -WithInstance
  $boot=Get-BootTime
  if($boot -le [datetimeoffset]::Parse($before.boot).UtcDateTime){throw 'No newer boot detected'}
  $state=Wait-OfflineEngine '1.0.0-rc.3' $initial
  if($state.workerId -ceq $before.previous){throw 'Boot identity check failed'}
  'PASS reboot persistence and fresh Session 0 health'
  $logons=Get-WinEvent -FilterHashtable @{LogName='Security';Id=4624;StartTime=$boot.ToLocalTime()} | ForEach-Object {
   $fields=@{}
   foreach($entry in ([xml]$_.ToXml()).Event.EventData.Data){$fields[$entry.Name]=$entry.'#text'}
   if($fields.LogonType -in '2','10','11','12' -and $fields.TargetUserName -notmatch '^(DWM-|UMFD-|SYSTEM$|LOCAL SERVICE$|NETWORK SERVICE$)'){$_.TimeCreated.ToUniversalTime()}
  }
  $first=$logons|Sort-Object|Select-Object -First 1
  $seen=$state.activity | ForEach-Object {[datetimeoffset]::Parse(($_ -split ' ')[0]).UtcDateTime} |
    Where-Object {$_ -gt $boot -and $_ -lt $first} |Sort-Object|Select-Object -First 1
  if(!$first -or !$seen){throw 'Pre-login evidence inconclusive. Keep marker for review.'}
  "PASS engine activity $($seen.ToString('o')) before interactive logon $($first.ToString('o'))"
  Stop-Service $name
  Remove-Item -LiteralPath $marker
 }
 'UpgradeRollback' {
  $prior=Join-Path $base '46f1792e-6655-4e1a-beb7-a44cbd88ecfa'
  Test-Release $prior $rc2
  Test-Release $release $rc3
  if(Test-Path "$base\previous.txt"){throw 'Prior rollback history exists. Use a disposable snapshot.'}
  if((Read-Host 'Type UPGRADE to run the RC2 to RC3 upgrade and rollback on this test service') -cne 'UPGRADE'){throw 'Cancelled'}
  $configHash=(Get-FileHash $configFile).Hash
  try{
   Invoke-DiamondSc config "$prior\host.exe"
   Start-Service $name
   $null=Wait-OfflineEngine '1.0.0-rc.2' $prior
   & "$release\Install.ps1" -Expected $rc3
   $new=Get-WorkerRoot
   if($new -in $initial,$prior){throw 'Upgrade did not switch directories'}
   Test-Release $new $rc3
   $null=Wait-OfflineEngine '1.0.0-rc.3' $new
   & "$new\Admin.ps1" Rollback | Out-Null
   $null=Wait-OfflineEngine '1.0.0-rc.2' $prior
   if((Get-FileHash $configFile).Hash -ne $configHash){throw 'Configuration changed'}
   'PASS RC2 to RC3 upgrade and rollback'
  }finally{
   Stop-Service $name
   Invoke-DiamondSc config "$initial\host.exe"
   Assert-DiamondRegistration "$initial\host.exe"
  }
 }
 'Remove' {
  foreach($dir in $base,$data){
   if((Get-Item -LiteralPath $dir).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link'}
   if(Get-ChildItem -LiteralPath $dir -Force -Recurse -Attributes ReparsePoint){throw 'Nested link detected'}
  }
  & "$initial\Admin.ps1" Remove | Out-Null
  Start-Sleep 3
  if((Get-WorkerService) -or (Test-Path $base) -or (Test-Path $data) -or (Test-Path "HKLM:\SYSTEM\CurrentControlSet\Services\$name")){throw 'Removal incomplete or cancelled'}
  if(Get-CimInstance Win32_Process | Where-Object {$_.ExecutablePath -like "$base\*"}){throw 'Worker descendant remains'}
  'PASS removal of service, registry, release directories, local credential and processes'
 }
}
