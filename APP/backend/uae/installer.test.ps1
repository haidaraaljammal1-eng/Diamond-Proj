# Run under Windows PowerShell 5.1. No service is created or changed.
param([string]$Payload=(Join-Path $PSScriptRoot 'package'))
$ErrorActionPreference='Stop'
. "$Payload\ServiceControl.ps1"
$node=Join-Path $Payload 'node.exe'
if(!(Test-Path -LiteralPath $node)){$node=(Get-Command node.exe).Source}

function Assert-NativeArguments([string]$CommandLine,[string[]]$Expected){
 # Exercise Windows argument parsing in a real executable, not PowerShell mocks.
 $info=New-Object Diagnostics.ProcessStartInfo
 $info.FileName=$node
 $info.UseShellExecute=$false
 $info.RedirectStandardOutput=$true
 $info.StandardOutputEncoding=[Text.Encoding]::UTF8
 $info.Arguments='-e "console.log(JSON.stringify(process.argv.slice(1)))" '+$CommandLine
 $p=[Diagnostics.Process]::Start($info)
 try {
  $actual=ConvertFrom-Json -InputObject $p.StandardOutput.ReadToEnd()
  $p.WaitForExit()
  if($p.ExitCode -ne 0 -or $actual.Count -ne $Expected.Count){throw "Unexpected argument count for $CommandLine"}
  for($i=0;$i -lt $Expected.Count;$i++){
   if($actual[$i] -cne $Expected[$i]){throw "Argument $i mismatch for $CommandLine"}
  }
 } finally {$p.Dispose()}
}

# Use code points so Windows PowerShell can read the script without a UTF-8 BOM.
$arabic=([string][char]0x645)+[char]0x643+[char]0x62a+[char]0x628
foreach($folder in 'C:\Apps','C:\Program Files',"D:\$arabic & Co (x64)"){
 $path="$folder\DiamondUAEWorker\46f1792e-6655-4e1a-beb7-a44cbd88ecfa\host.exe"
 foreach($verb in 'create','config'){
  $line=Get-DiamondScArguments $verb $path
  Assert-NativeArguments $line @($verb,'DiamondUAEWorker','binPath=',('"'+$path+'"'),'start=','delayed-auto','obj=','NT SERVICE\DiamondUAEWorker')
 }
}
Assert-NativeArguments (Get-DiamondScArguments sidtype) @('sidtype','DiamondUAEWorker','unrestricted')
Assert-NativeArguments (Get-DiamondScArguments failure) @('failure','DiamondUAEWorker','reset=','86400','actions=','restart/10000/restart/30000/restart/60000')
Assert-NativeArguments (Get-DiamondScArguments qc) @('qc','DiamondUAEWorker')
Assert-NativeArguments (Get-DiamondScArguments delete) @('delete','DiamondUAEWorker')
foreach($bad in '', 'host.exe','C:\Program Files\host.exe" start= auto "bad\host.exe', 'C:\App\other.exe'){
 $refused=$false
 try { [void](Get-DiamondScArguments config $bad) } catch { $refused=$true }
 if(!$refused){throw 'Invalid executable path accepted'}
}
Write-Output 'PASS 10 native argv vectors and 4 invalid path checks'

# A slash makes the service name invalid. SCM can never open a real service here.
# RC2 returned 1639 (invalid command line) before it could check this name.
$info=New-Object Diagnostics.ProcessStartInfo
$info.FileName=Join-Path $env:SystemRoot 'System32\sc.exe'
$info.UseShellExecute=$false
$info.RedirectStandardOutput=$true
$info.Arguments=(Get-DiamondScArguments config $path).Replace('config DiamondUAEWorker ','config DiamondUAEWorker/invalid ')
$p=[Diagnostics.Process]::Start($info)
try {
 [void]$p.StandardOutput.ReadToEnd()
 $p.WaitForExit()
 if($p.ExitCode -ne 123){throw "Unexpected sc.exe config result $($p.ExitCode)"}
} finally {$p.Dispose()}
Write-Output 'PASS sc.exe parsed config and rejected the intentionally invalid service name (123)'

# Test the independent configuration assertions without requiring elevation.
& {
 $registration=[pscustomobject]@{PathName='"'+$path+'"'; StartName='NT SERVICE\DiamondUAEWorker'; StartMode='Auto'}
 $settings=[pscustomobject]@{DelayedAutoStart=1}
 $calls=New-Object 'System.Collections.Generic.List[string]'
 function Invoke-DiamondSc([string]$Operation){$calls.Add($Operation)}
 function Get-CimInstance {$registration}
 function Get-ItemProperty {$settings}
 Assert-DiamondRegistration $path
 if($calls.Count -ne 1 -or $calls[0] -cne 'qc'){throw 'Missing sc.exe qc check'}
 function Assert-RefusedRegistration([string]$Message){
  try {Assert-DiamondRegistration $path} catch {
   if($_.Exception.Message -like "$Message*"){return}
   throw
  }
  throw 'Incorrect service registration was accepted'
 }
 $registration.PathName=$path
 Assert-RefusedRegistration 'Unexpected registered host path'
 $registration.PathName='"'+$path+'"'
 $registration.StartName='LocalSystem'
 Assert-RefusedRegistration 'Unexpected service identity'
 $registration.StartName='NT SERVICE\DiamondUAEWorker'
 $registration.StartMode='Manual'
 Assert-RefusedRegistration 'Expected delayed automatic startup'
 $registration.StartMode='Auto'
 $settings.DelayedAutoStart=0
 Assert-RefusedRegistration 'Expected delayed automatic startup'
}
Write-Output 'PASS simulated registration checks for qc, quoted path, service account and delayed auto-start'
