function Save-WorkerConfig([string]$url,[string]$mode,[SecureString]$secret){
 $name="DiamondUAEWorker"
 $data=Join-Path $env:ProgramData $name
 $device=Get-Content "$data\device.txt"
  Add-Type -AssemblyName System.Security

  if($url -notmatch '^https://[a-z0-9.-]+(:[0-9]+)?/api/v1/tars-worker$|^http://127\.0\.0\.1:[0-9]+/api/v1/tars-worker$'){throw 'Invalid URL'}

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
