#Requires -RunAsAdministrator
param([switch]$RestartCheck,[switch]$CrashCheck)
$ErrorActionPreference='Stop'
function Assert-Worker {
 $s=Get-CimInstance Win32_Service -Filter "Name='DiamondUAEWorker'"
 if($s.State -ne 'Running' -or $s.StartName -ne 'NT SERVICE\DiamondUAEWorker' -or $s.StartMode -ne 'Auto'){throw 'Service configuration'}
 if((Get-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Services\DiamondUAEWorker).DelayedAutoStart -ne 1){throw 'Delayed startup'}
 if((Get-Process -Id $s.ProcessId).SessionId -ne 0){throw 'Session mismatch'}
 & "$PSScriptRoot\Admin.ps1" TestAPI
 $h=Get-Content "$env:ProgramData\DiamondUAEWorker\state\health.json" -Raw | ConvertFrom-Json
 if($h.browser -ne 'OK'){throw 'Service browser probe failed'}
 $children=@(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($s.ProcessId) AND Name='node.exe'")
 if($children.Count -ne 1 -or $children[0].SessionId -ne 0){throw 'Engine session'}
 Write-Host "Verified Session 0 engine and browser self-test $($h.workerId)"
}
Assert-Worker
if($RestartCheck){
 $before=Get-Content "$env:ProgramData\DiamondUAEWorker\state\health.json" -Raw | ConvertFrom-Json
 Restart-Service DiamondUAEWorker
 Assert-Worker
 $after=Get-Content "$env:ProgramData\DiamondUAEWorker\state\health.json" -Raw | ConvertFrom-Json
 if($before.device -ne $after.device -or $before.workerId -eq $after.workerId){throw 'Identity mismatch'}
}

if($CrashCheck){
 $data=Join-Path $env:ProgramData DiamondUAEWorker
 if((Get-Content "$data\config.json" -Raw | ConvertFrom-Json).Mode -ne 'DEMO'){throw 'Crash tests require isolated DEMO'}
 foreach($target in 'engine','service'){
  $s=Get-CimInstance Win32_Service -Filter "Name='DiamondUAEWorker'"
  $engine=Get-CimInstance Win32_Process -Filter "ParentProcessId=$($s.ProcessId) AND Name='node.exe'"
  $previous=(Get-Content "$data\state\health.json" -Raw|ConvertFrom-Json).workerId
  $proc=if($target -eq 'service'){Get-Process -Id $s.ProcessId}else{Get-Process -Id $engine.ProcessId}
  if($proc.SessionId -ne 0 -or !$proc.Path.StartsWith("$env:ProgramFiles\DiamondUAEWorker\",[StringComparison]::OrdinalIgnoreCase)){throw 'Unexpected service image'}
  Stop-Process -InputObject $proc -Force
  $until=(Get-Date).AddSeconds(150)
  do{
   Start-Sleep 2
   $current=(Get-Content "$data\state\health.json" -Raw|ConvertFrom-Json).workerId
  }while($current -eq $previous -and (Get-Date) -lt $until)
  if($current -eq $previous -or (Get-Process -Id $engine.ProcessId -ErrorAction SilentlyContinue)){throw 'Recovery failed'}
  Assert-Worker
 }
}
