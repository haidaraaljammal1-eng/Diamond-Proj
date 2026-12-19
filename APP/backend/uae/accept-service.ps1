#Requires -RunAsAdministrator
# Developer machine only. Uses the dedicated RC2 test cluster, never an ERP database.
param([Parameter(Mandatory)][string]$Payload,[Parameter(Mandatory)][string]$Expected)
$ErrorActionPreference='Stop'
if(Get-Service DiamondUAEWorker -ErrorAction SilentlyContinue){throw 'Fresh service acceptance requires an unused machine'}
$env:DIAMOND_TEST_PAYLOAD=(Resolve-Path -LiteralPath $Payload).Path
$pg='C:\Program Files\PostgreSQL\12\bin'
$base=(Resolve-Path ../../../UAE-build-scratch/rc2-db).Path
if(Test-Path "$base\postmaster.pid"){throw 'Test cluster must be stopped'}
# Check prerequisites before prompting for an installation.
if(!(Test-Path "$pg\pg_ctl.exe") -or !(Get-Command node.exe -ErrorAction SilentlyContinue)){throw 'Missing developer tools'}
& "$env:DIAMOND_TEST_PAYLOAD\Install.ps1" -Expected $Expected -StageOnly
if(!(Get-Service DiamondUAEWorker -ErrorAction SilentlyContinue)){throw 'Installation cancelled'}
$identity=([Security.Principal.NTAccount]'NT SERVICE\DiamondUAEWorker').Translate([Security.Principal.SecurityIdentifier]).Value
$data=Join-Path $env:ProgramData DiamondUAEWorker
function Assert-WorkerAcl([string]$Path,[bool]$Writable){
 $acl=Get-Acl -LiteralPath $Path
 if($Path -eq $data -and !$acl.AreAccessRulesProtected){throw 'ProgramData ACL inheritance was not removed'}
 $rights=0
 foreach($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){
  if($rule.AccessControlType -ne 'Allow'){continue}
  $sid=$rule.IdentityReference.Value
  if($sid -notin 'S-1-5-18','S-1-5-32-544',$identity){throw "Unexpected principal on $Path"}
  if($sid -eq $identity){$rights=$rights -bor [int]$rule.FileSystemRights}
 }
 $modify=[int][Security.AccessControl.FileSystemRights]::Modify
 $read=[int][Security.AccessControl.FileSystemRights]::ReadAndExecute
 if(($rights -band $read) -ne $read){throw "Missing service read access on $Path"}
 if($Writable){
  if(($rights -band $modify) -ne $modify){throw 'State is not writable by the service'}
 }elseif($rights -band (-bnot ($read -bor [int][Security.AccessControl.FileSystemRights]::Synchronize))){
  throw "Excess service permissions on $Path"
 }
}
Assert-WorkerAcl $data $false
Assert-WorkerAcl "$data\state" $true
& "$pg\pg_ctl.exe" -D $base -l "$base\acceptance.log" -o "-h 127.0.0.1 -p 56944" start
if($LASTEXITCODE){throw 'Unable to start isolated cluster'}
try{
 $actual=(& "$pg\psql.exe" -h 127.0.0.1 -p 56944 -U postgres -d postgres -Atc 'show data_directory')
 if(!$actual -or [IO.Path]::GetFullPath($actual) -ne $base){throw 'Wrong test cluster'}
 $prev='rc2_'+[guid]::NewGuid().ToString('N'); & "$pg\psql.exe" -h 127.0.0.1 -p 56944 -U postgres -d postgres -c "alter database haidara_test rename to $prev"; if($LASTEXITCODE){throw 'database in use'}; & "$pg\createdb.exe" -h 127.0.0.1 -p 56944 -U postgres -T postgres haidara_test; if($LASTEXITCODE){throw 'isolated database unavailable'};
 $pg='C:\Program Files\PostgreSQL\12\bin';$env:NODE_ENV='test';$env:DATABASE_URL='postgresql://postgres@127.0.0.1:56944/haidara_test';$env:TEST_DATABASE_URL=$env:DATABASE_URL;$env:RUN_INTEGRATION='true';$env:SCHEDULER_ENABLED='false';$env:TARS_PORTAL_ENABLED='true';$env:TARS_PORTAL_DRY_RUN_DEFAULT='false';foreach($k in 'TARS_SECRET_KEY','JWT_ACCESS_SECRET','JWT_REFRESH_SECRET','COOKIE_SECRET','TWO_FACTOR_ENCRYPTION_KEY'){[Environment]::SetEnvironmentVariable($k,[guid]::NewGuid().ToString())};
 $env:FILE_STORAGE_DIR=Join-Path $env:TEMP ('uae-acceptance-'+[guid]::NewGuid())
 $env:DIAMOND_TEST_SCM='true'
 node --import tsx --import tests/helpers/integration-bootstrap.ts --test tests/uae-packaged.test.ts
 if($LASTEXITCODE){throw 'Service test failed'}
 Assert-WorkerAcl "$data\config.json" $false
 if((Get-Service DiamondUAEWorker).Status -ne 'Stopped'){throw 'Service did not stop'}
 $prefix=Join-Path $env:ProgramFiles 'DiamondUAEWorker\'
 $remaining=Get-CimInstance Win32_Process | Where-Object {
  $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)
 }
 if($remaining){throw 'Worker process tree did not terminate'}
 Write-Output 'Service stopped. Data ACLs and process cleanup verified.'
}finally{
 & "$pg\pg_ctl.exe" -D $base -m fast stop
 Write-Host "The installation is retained for inspection. Run Admin.ps1 Remove after acceptance."
}
