param([Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$Expected,[string]$Setup,[switch]$VerifyOnly,[switch]$StageOnly)
$ErrorActionPreference='Stop'
function Test-Publisher($file){
 $s=Get-AuthenticodeSignature -LiteralPath $file
 if($s.Status -notin 'Valid','NotSigned'){throw "Invalid signature $file"}
}
function Test-Payload($root){
 $manifest=Join-Path $root SHA256SUMS
 if((Get-FileHash -LiteralPath $manifest).Hash -ne $Expected){throw 'Manifest mismatch'}
 $items=@{}
 foreach($line in Get-Content -LiteralPath $manifest -Encoding UTF8){
  if($line -notmatch '^([0-9a-f]{64})  (.+)$'){throw 'Invalid manifest'}
  $items[$Matches[2].Replace('/','\')]=$Matches[1]
 }
 foreach($item in Get-ChildItem -LiteralPath $root -Recurse -Force){
  if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse point'}
  if($item.PSIsContainer -or $item.FullName -eq $manifest){continue}
  $key=$item.FullName.Substring($root.Length+1)
  if(!$items.ContainsKey($key) -or (Get-FileHash -LiteralPath $item.FullName).Hash -ne $items[$key]){throw "Unexpected or modified $key"}
  $items.Remove($key)
  if($item.Extension -in '.exe','.dll','.ps1','.node'){Test-Publisher $item.FullName}
 }
 if($items.Count){throw 'Missing files'}
}
if($Setup){Test-Publisher $Setup}
Write-Host "Diamond UAE Worker 1.0.0-rc.2 | unsigned internal publisher | manifest SHA256 $Expected"
Test-Payload $PSScriptRoot
Write-Host "Payload verified"
if($VerifyOnly){return}
if(!([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators') -or ![Environment]::Is64BitProcess){throw 'Open elevated 64-bit PowerShell'}
if((Read-Host 'Type INSTALL to install or upgrade the delayed automatic Windows service') -cne 'INSTALL'){throw 'Cancelled'}
$name='DiamondUAEWorker'
$base=Join-Path $env:ProgramFiles $name
$data=Join-Path $env:ProgramData $name
$dest=Join-Path $base ([guid]::NewGuid().ToString())
$svc=Get-Service $name -ErrorAction SilentlyContinue
if(!$svc -and (Test-Path -LiteralPath $data)){throw 'Existing data directory. Inspect ownership before installation.'}
New-Item -ItemType Directory -Path $dest -Force | Out-Null
Get-ChildItem -LiteralPath $PSScriptRoot -Force | Copy-Item -Destination $dest -Recurse -Force
Test-Payload $dest
function Invoke-ServiceConfig {
 & "$env:SystemRoot\System32\sc.exe" @args
 if($LASTEXITCODE){throw 'Service configuration failed'}
}
$bin='\"'+$dest+'\host.exe\"'
if($svc){
 $old=(Get-CimInstance Win32_Service -Filter "Name='$name'").PathName
 if($old -notmatch ('^"'+[regex]::Escape($base)+'\\[0-9a-f-]{36}\\host.exe"$')){throw 'Unexpected service path'}
 Stop-Service $name
 Set-Content -LiteralPath "$base\previous.txt" -Value $old
 Invoke-ServiceConfig config $name binPath= $bin start= delayed-auto
}else{
 Invoke-ServiceConfig create $name binPath= $bin start= delayed-auto obj= "NT SERVICE\$name"
 Invoke-ServiceConfig sidtype $name unrestricted
 New-Item -ItemType Directory -Path $data | Out-Null
 & icacls.exe $data /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "NT SERVICE\$( $name ):(OI)(CI)RX"
 if($LASTEXITCODE){throw 'ACL failed'}
 New-Item -ItemType Directory -Path "$data\state" | Out-Null
 & icacls.exe "$data\state" /grant "NT SERVICE\$( $name ):(OI)(CI)M"
 if($LASTEXITCODE){throw 'State ACL failed'}
 [guid]::NewGuid().ToString() | Set-Content "$data\device.txt"
}
Invoke-ServiceConfig failure $name reset= 86400 actions= restart/10000/restart/30000/restart/60000
Write-Host "Admin utility $dest\Admin.ps1"
Write-Host "Maintenance panel $dest\Dashboard.ps1"
if($StageOnly){return}
if(Test-Path "$data\config.json"){Start-Service $name}else{& "$dest\Admin.ps1" Configure}
