# Windows PowerShell 5.1 can split an argument containing both \" and spaces.
# Supply the Windows command line once, without a shell or a second PS binding pass.
function Get-DiamondScArguments {
 param(
  [Parameter(Mandatory)][ValidateSet('create','config','qc','sidtype','failure','delete')][string]$Operation,
  [string]$ExecutablePath
 )
 $name='DiamondUAEWorker'
 switch($Operation){
  {$_ -in 'create','config'} {
   if($ExecutablePath -notmatch '^[A-Za-z]:\\[^"\r\n]+\\host\.exe\z'){
    throw 'Expected an absolute, unquoted Diamond host path'
   }
   # Outer quotes group the argument. Escaped inner quotes stay in ImagePath.
   # The virtual account takes a NULL password. Omit the password option.
   return '{0} {1} binPath= "\"{2}\"" start= delayed-auto obj= "NT SERVICE\{1}"' -f $Operation,$name,$ExecutablePath
  }
  'sidtype' { return "sidtype $name unrestricted" }
  'failure' { return "failure $name reset= 86400 actions= restart/10000/restart/30000/restart/60000" }
  'qc'      { return "qc $name" }
  'delete'  { return "delete $name" }
 }
}

function Invoke-DiamondSc {
 param([Parameter(Mandatory)][string]$Operation,[string]$ExecutablePath)
 $info=New-Object System.Diagnostics.ProcessStartInfo
 $info.FileName=Join-Path $env:SystemRoot 'System32\sc.exe'
 $info.UseShellExecute=$false
 $info.Arguments=Get-DiamondScArguments -Operation $Operation -ExecutablePath $ExecutablePath
 $process=[System.Diagnostics.Process]::Start($info)
 try {
  $process.WaitForExit()
  if($process.ExitCode -ne 0){
   throw "sc.exe $Operation failed for DiamondUAEWorker (exit $($process.ExitCode))"
  }
 } finally {
  $process.Dispose()
 }
}

function Assert-DiamondRegistration {
 param([Parameter(Mandatory)][string]$ExecutablePath)
 Invoke-DiamondSc qc
 # Use typed fields for assertions so localized sc.exe labels are immaterial.
 $svc=Get-CimInstance Win32_Service -Filter "Name='DiamondUAEWorker'" -ErrorAction Stop
 if(!$svc -or $svc.PathName -cne ('"'+$ExecutablePath+'"')){throw 'Unexpected registered host path or quoting'}
 if($svc.StartName -ne 'NT SERVICE\DiamondUAEWorker'){throw 'Unexpected service identity'}
 $settings=Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\DiamondUAEWorker' -ErrorAction Stop
 if($svc.StartMode -ne 'Auto' -or $settings.DelayedAutoStart -ne 1){throw 'Expected delayed automatic startup'}
}
