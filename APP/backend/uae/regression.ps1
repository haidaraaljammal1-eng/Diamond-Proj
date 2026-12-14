$ErrorActionPreference='Stop'
$pg='C:\Program Files\PostgreSQL\12\bin'
$env:NODE_ENV='test'
$env:DATABASE_URL='postgresql://postgres@127.0.0.1:56944/haidara_test'
$env:TEST_DATABASE_URL=$env:DATABASE_URL
$env:RUN_INTEGRATION='true'
$env:SCHEDULER_ENABLED='false'
$env:TARS_PORTAL_DRY_RUN_DEFAULT='false'
foreach($k in 'TARS_SECRET_KEY','JWT_ACCESS_SECRET','JWT_REFRESH_SECRET','COOKIE_SECRET','TWO_FACTOR_ENCRYPTION_KEY'){[Environment]::SetEnvironmentVariable($k,[guid]::NewGuid().ToString())}
# Only the disposable cluster initialized locally for this regression.
$base=(Resolve-Path ../../../UAE-build-scratch/rc2-db).Path
$actual=(& "$pg\psql.exe" -h 127.0.0.1 -p 56944 -U postgres -d postgres -Atc 'show data_directory')
if(!$actual -or [IO.Path]::GetFullPath($actual) -ne $base){throw 'Wrong test cluster'}
$results=New-Item -ItemType Directory -Path (Join-Path $env:TEMP ('Diamond-regression-'+[guid]::NewGuid()))
Write-Output $results.FullName
$failures=0
foreach($file in @('unit')+@(Get-ChildItem tests/integration/tars*.test.ts | ForEach-Object Name)){
 $prev='rc2_'+[guid]::NewGuid().ToString('N'); & "$pg\psql.exe" -h 127.0.0.1 -p 56944 -U postgres -d postgres -c "alter database haidara_test rename to $prev"; if($LASTEXITCODE){throw 'database in use'}; & "$pg\createdb.exe" -h 127.0.0.1 -p 56944 -U postgres -T postgres haidara_test; if($LASTEXITCODE){throw 'isolated database unavailable'};
 $env:TARS_PORTAL_ENABLED='true'
 $env:TARS_LEGACY_FIXTURES='true'
 $env:STRIPE_SECRET_KEY=''
 $env:LEGACY_CARD_LINK_ENABLED='false'
 $params=@('--import','tsx','--test','--test-concurrency=1')
 if($file -eq 'unit'){$params+='tests/unit/tars*.test.ts'}
 else{
  if($file -eq 'tars-integration.test.ts'){
   $env:TARS_PORTAL_ENABLED='false'
   $env:STRIPE_SECRET_KEY='sk_test_integration_fake'
   $env:LEGACY_CARD_LINK_ENABLED='true'
   $params=@('--require','./tests/fixtures/uae-offline-account.cjs')+$params
  }
  $params+="tests/integration/$file"
 }
 $log=Join-Path $results.FullName "$file.log"
 node @params > $log
 $rc=$LASTEXITCODE
 if($rc){$failures++}
 $summary=($file+' exit='+$rc+' '+((Get-Content $log | Select-String ' (pass|fail|cancelled|skipped|tests) [0-9]+$' | ForEach-Object Line)-join ' '))
 $summary | Tee-Object -FilePath ../../rc2-regression.log -Append
}
exit $failures
