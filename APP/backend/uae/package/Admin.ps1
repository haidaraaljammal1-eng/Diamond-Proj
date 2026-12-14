#Requires -RunAsAdministrator
param([ValidateSet('Status','Configure','Start','Stop','Restart','Browser','Export','Rollback','Remove','TestAPI')][string]$Action='Status')
$ErrorActionPreference='Stop'
$name='DiamondUAEWorker'
$data=Join-Path $env:ProgramData $name
$base=Join-Path $env:ProgramFiles $name
$device=Get-Content "$data\device.txt"
Write-Host "Diamond UAE Worker 1.0.0-rc.1 | $device"
switch($Action){
 Configure {
  Add-Type -AssemblyName System.Security
  $url=Read-Host 'HTTPS Diamond worker endpoint including /api/v1/tars-worker'
  if($url -notmatch '^https://[a-z0-9.-]+(:[0-9]+)?/api/v1/tars-worker$|^http://127\.0\.0\.1:[0-9]+/api/v1/tars-worker$'){throw 'Invalid URL'}
  $mode=Read-Host 'DISCOVERY, LIVE_READ_ONLY or DEMO'
  if($mode -cnotin 'DISCOVERY','LIVE_READ_ONLY','DEMO'){throw 'Mode unavailable'}
  if($mode -eq 'DEMO' -and !$url.StartsWith('http://127.0.0.1:')){throw 'Use isolated local test backend'}
  $secret=Read-Host 'Dedicated tars.worker key' -AsSecureString
  if(!$secret.Length){throw 'Missing key'}
  $p=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  try{
   $bytes=New-Object byte[] ($secret.Length*2)
   [Runtime.InteropServices.Marshal]::Copy($p,$bytes,0,$bytes.Length)
   $blob=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,'LocalMachine')
  }finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p);[Array]::Clear($bytes,0,$bytes.Length)}
  $json=@{Device=$device;Url=$url;Mode=$mode;Secret=[Convert]::ToBase64String($blob)} | ConvertTo-Json -Compress
  [IO.File]::WriteAllText("$data\config.json",$json)
  Restart-Service $name
 }
 Browser {
  $env:PLAYWRIGHT_BROWSERS_PATH="$PSScriptRoot\browsers"
  & "$PSScriptRoot\node.exe" "$PSScriptRoot\gate.cjs" browser
  if($LASTEXITCODE){throw 'Browser failed'}
 }
 Start {Start-Service $name}
 Stop {Stop-Service $name}
 Restart {Restart-Service $name}
 Rollback {
  $old=Get-Content "$base\previous.txt"
  if($old -notmatch ('^"'+[regex]::Escape($base)+'\\[0-9a-f-]{36}\\host.exe"$') -or !(Test-Path -LiteralPath $old.Trim('"'))){throw 'No prior build'}
  Stop-Service $name
  & sc.exe config $name binPath= $old.Replace('"','\"')
  if($LASTEXITCODE){throw 'Rollback failed'}
  Start-Service $name
 }
 Remove {
  if((Read-Host 'Type REMOVE to delete service, installed releases, credentials and state') -cne 'REMOVE'){return}
  Stop-Service $name
  & sc.exe delete $name
  if($LASTEXITCODE){throw 'Removal failed'}
  foreach($dir in $data,$base){
   if((Resolve-Path -LiteralPath $dir).Path -ne $dir -or ((Get-Item -LiteralPath $dir).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unsafe path'}
   Remove-Item -LiteralPath $dir -Recurse -Force
  }
  return
 }
 TestAPI {
  if((Get-Service $name).Status -ne 'Running'){throw 'Start service first'}
  $start=[DateTime]::UtcNow
  do{
   Start-Sleep 2
   if(Test-Path "$data\state\health.json"){
    $h=Get-Content "$data\state\health.json" -Raw | ConvertFrom-Json
    if($h.lastHeartbeat -and [DateTime]::Parse($h.lastHeartbeat).ToUniversalTime() -gt $start){Write-Host 'Authenticated';return}
   }
  }while([DateTime]::UtcNow -lt $start.AddSeconds(90))
  throw 'No new authenticated heartbeat'
 }
}
$service=Get-CimInstance Win32_Service -Filter "Name='$name'"
$service | Select-Object Name,State,StartMode
if($service.ProcessId){Get-Process -Id $service.ProcessId | Select-Object StartTime,CPU,WorkingSet64,SessionId}
Get-PSDrive -Name $data.Substring(0,1) | Select-Object Free
if(Test-Path "$data\state\health.json"){
 $status=Get-Content "$data\state\health.json" -Raw | ConvertFrom-Json
 if($service.State -ne 'Running' -or (Get-Item "$data\state\health.json").LastWriteTime -lt (Get-Date).AddSeconds(-90)){$status.connectivity='STALE'}
 $status | Format-List
 if($Action -eq 'Export'){
  $safe=$status | Select-Object device,version,mode,browser,connectivity,lastHeartbeat,error,ok,failed,uncertain,region,job,session,updated
  $safe | ConvertTo-Json | Set-Content "$env:TEMP\Diamond-status.json"
  Compress-Archive "$env:TEMP\Diamond-status.json" "$env:TEMP\Diamond-status.zip" -Force
 }
}
if(Test-Path "$data\state\host.log"){Get-Content "$data\state\host.log" -Tail 10}
