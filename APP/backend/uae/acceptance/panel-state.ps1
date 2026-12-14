# Shared checks for the retained installation, exported status and reboot evidence.
. "$PSScriptRoot\..\package\Config.ps1"

function Assert-WorkerIdentity($Record,[string]$ExpectedDevice,[switch]$WithInstance){
 if($Record.device -isnot [string] -or $Record.device -cne $ExpectedDevice){
  throw 'Device must be the exact installation UUID string'
 }
 if($WithInstance){
  $pattern='^'+[regex]::Escape($ExpectedDevice)+'\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z'
  if($Record.workerId -isnot [string] -or $Record.workerId -cnotmatch $pattern){
   throw 'Invalid execution identity'
  }
 }
}

function Assert-RetainedFixture($Config,[string]$ExpectedDevice){
 Assert-WorkerIdentity $Config $ExpectedDevice
 if($Config.Mode -cne 'DEMO' -or $Config.Url -cne 'http://127.0.0.1:54866/api/v1/tars-worker'){
  throw 'This script is restricted to the retained RC3 acceptance fixture'
 }
 if($Config.Secret -isnot [string] -or !$Config.Secret.StartsWith('AQAAANCMnd8')){
  throw 'Missing protected configuration blob'
 }
}

function Restore-PanelConfig([string]$Path,[byte[]]$Original){
 try {
  Stop-Service DiamondUAEWorker -ErrorAction Stop
 } finally {
  # A stop failure must not leave the temporary test credential on disk.
  [IO.File]::WriteAllBytes($Path,$Original)
  $sha=[Security.Cryptography.SHA256]::Create()
  try {
   $expected=[BitConverter]::ToString($sha.ComputeHash($Original)).Replace('-','')
   if((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -cne $expected){
    throw 'Panel configuration restoration hash mismatch'
   }
  } finally {$sha.Dispose()}
 }
 if((Get-Service DiamondUAEWorker -ErrorAction Stop).Status -ne 'Stopped'){
  throw 'Panel service still running'
 }
 Write-Host 'PASS service stopped and original encrypted configuration restored byte for byte'
}
