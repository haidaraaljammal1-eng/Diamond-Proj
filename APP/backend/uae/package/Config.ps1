function Read-WorkerDeviceId([string]$Directory){
 # Get-Content decorates strings with provider properties in Windows PowerShell 5.1.
 # ConvertTo-Json would serialize those properties alongside the UUID.
 $id=[System.IO.File]::ReadAllText((Join-Path $Directory 'device.txt')).Trim()
 if($id -notmatch '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'){
  throw 'Invalid worker device UUID'
 }
 return $id
}
function Save-WorkerConfig([string]$url,[string]$mode,[SecureString]$secret){
 $name="DiamondUAEWorker"
 $data=Join-Path $env:ProgramData $name
 $device=Read-WorkerDeviceId $data
  Add-Type -AssemblyName System.Security

  if($url -notmatch '^https://[a-z0-9.-]+(:[0-9]+)?/api/v1/tars-worker$|^http://127\.0\.0\.1:[0-9]+/api/v1/tars-worker$'){throw 'Invalid URL'}

  if((Test-Path -LiteralPath "$PSScriptRoot\discovery-only") -and ($mode -cne 'DISCOVERY' -or !$url.StartsWith('https://'))){throw 'HTTPS discovery only'}
  if($mode -cnotin 'DISCOVERY','LIVE_READ_ONLY','DEMO'){throw 'Mode unavailable'}
  if($mode -eq 'DEMO' -and !$url.StartsWith('http://127.0.0.1:')){throw 'Use isolated local test backend'}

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
