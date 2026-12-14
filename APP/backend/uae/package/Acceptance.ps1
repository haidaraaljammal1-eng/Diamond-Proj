#Requires -RunAsAdministrator
param([switch]$RestartCheck)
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
