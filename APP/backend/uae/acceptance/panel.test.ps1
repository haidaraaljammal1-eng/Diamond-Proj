# Exercise the packaged WinForms renderer and configuration validation with synthetic state.
param([Parameter(Mandatory)][string]$Payload)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $Payload).Path
$original=$env:ProgramData
$fixture=Join-Path $env:TEMP ('Diamond panel test '+[guid]::NewGuid())
$state=Join-Path $fixture 'DiamondUAEWorker\state'
New-Item -ItemType Directory -Path $state | Out-Null
$newDevice=[guid]::NewGuid().ToString()
Set-Content "$fixture\DiamondUAEWorker\device.txt" $newDevice
function Get-CimInstance {
 if($simulatedState -eq 'Stopped'){return [pscustomobject]@{State='Stopped';ProcessId=0}}
 [pscustomobject]@{State='Running';ProcessId=$PID}
}
function Restart-Service {throw 'Configuration test must never reach service control'}
try{
 $env:ProgramData=$fixture
 foreach($simulatedState in 'Running','Stale','Stopped'){
  $file=Join-Path $state health.json
  @{mode='DEMO';connectivity='ONLINE';browser='OK';job='IDLE';ok=11;failed=1;uncertain=1;
    error='<private>';activity=@('ONLINE IDLE','<private>');memoryMB=50} | ConvertTo-Json | Set-Content $file
  if($simulatedState -eq 'Stale'){(Get-Item $file).LastWriteTimeUtc=[datetime]::UtcNow.AddMinutes(-4)}
  . "$root\Dashboard.ps1" -Check
  if(($buttons.Tag -join ',') -ne 'Start,Stop,Restart,TestAPI,Browser,Export,Configure'){throw 'Action mapping'}
  if(!$deviceLabel.Text.Contains($newDevice)){throw 'Device label'}
  if($simulatedState -eq 'Running'){
   if($labels.connectivity.Text.Trim() -ne 'ONLINE' -or $labels.ok.Text.Trim() -ne '11' -or
      $labels.uncertain.Text.Trim() -ne '1' -or $labels.error.Text.Contains('private')){throw 'Status rendering'}
  }elseif($simulatedState -eq 'Stale'){
   if($labels.connectivity.Text.Trim() -ne 'STALE'){throw 'Stale health'}
  }elseif($labels.Service.Text.Trim() -ne 'Stopped' -or $labels.connectivity.Text.Contains('ONLINE')){throw 'Stopped health'}
  "PASS $simulatedState"
 }
 $key=ConvertTo-SecureString ([guid]::NewGuid().ToString()) -AsPlainText -Force
 foreach($case in @(
  @('http://example.invalid/api/v1/tars-worker','DISCOVERY','Invalid URL'),
  @('https://example.invalid/api/v1/tars-worker','DEMO','Use isolated local test backend'),
  @('https://example.invalid/api/v1/tars-worker','LIVE','Mode unavailable')
 )){
  try{Save-WorkerConfig $case[0] $case[1] $key;throw 'Invalid configuration accepted'}
  catch{if($_.Exception.Message -ne $case[2]){throw}}
 }
 if(Test-Path "$fixture\DiamondUAEWorker\config.json"){throw 'Unexpected configuration'}
 'PASS rejected remote HTTP, non-loopback DEMO and LIVE'
}finally{
 $env:ProgramData=$original
}
