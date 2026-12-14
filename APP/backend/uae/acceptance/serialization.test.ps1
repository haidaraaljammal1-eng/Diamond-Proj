# Windows PowerShell 5.1 regression test. Never touches the installed service or ProgramData.
$ErrorActionPreference='Stop'
if($PSVersionTable.PSVersion.Major -ne 5 -or $PSVersionTable.PSVersion.Minor -ne 1){
 throw 'Run this regression with Windows PowerShell 5.1 (powershell.exe)'
}
. "$PSScriptRoot\panel-state.ps1"
function Expect-Rejection([scriptblock]$Action,[string]$Expected){
 try{ & $Action }catch{
  if($_.Exception.Message -like "$Expected*"){return}
  throw
 }
 throw "Expected rejection: $Expected"
}
$oldData=$env:ProgramData
$testRoot=Join-Path $env:TEMP ('RC3 serialization '+[guid]::NewGuid())
$directory=Join-Path $testRoot DiamondUAEWorker
New-Item -ItemType Directory -Path $directory | Out-Null
$deviceFile=Join-Path $directory device.txt
$file=Join-Path $directory config.json
$marker=Join-Path $directory rc3-boot-test.json
$expected=[guid]::NewGuid().ToString()
$endpoint='http://127.0.0.1:54866/api/v1/tars-worker'
$secret=ConvertTo-SecureString ([guid]::NewGuid().ToString()) -AsPlainText -Force
$script:restarts=0
$script:stopError=$false
function Restart-Service([string]$Name){
 if($Name -cne 'DiamondUAEWorker' -or $env:ProgramData -cne $testRoot){throw 'Wrong test target'}
 $script:restarts++
}
function Stop-Service([string]$Name){
 if($Name -cne 'DiamondUAEWorker'){throw 'Wrong stop target'}
 if($script:stopError){throw 'Test stop failure'}
}
function Get-Service { [pscustomobject]@{Status='Stopped'} }

try{
 $env:ProgramData=$testRoot
 $expected | Set-Content -LiteralPath $deviceFile
 $old=@{Device=(Get-Content -LiteralPath $deviceFile)}|ConvertTo-Json -Compress|ConvertFrom-Json
 if($old.Device -is [string] -or $old.Device.value -cne $expected -or !$old.Device.PSPath){
  throw 'Expected to reproduce the Windows PowerShell provider wrapper'
 }
 Expect-Rejection {Assert-WorkerIdentity $old $expected} 'Device must be'
 'PASS reproduced and rejected the RC3 extended object with matching inner value'

 foreach($content in @($expected,"  $expected  ","$expected ")){
  [IO.File]::WriteAllText($deviceFile,($content+[Environment]::NewLine))
  Save-WorkerConfig $endpoint DEMO $secret
  $raw=[IO.File]::ReadAllText($file)
  if($raw -match 'PSChildName|PSPath|PSDrive|PSParentPath|PSProvider|ReadCount'){throw 'File metadata leaked'}
  $saved=$raw|ConvertFrom-Json
  Assert-RetainedFixture $saved $expected
 }
 if($script:restarts -ne 3){throw 'Unexpected restart count'}
 $original=[IO.File]::ReadAllBytes($file)
 $hash=(Get-FileHash $file).Hash
 foreach($invalid in @('', 'not-a-uuid','00000000-0000-0000-0000-000000000000',($expected+[Environment]::NewLine+$expected))){
  [IO.File]::WriteAllText($deviceFile,$invalid)
  Expect-Rejection {Save-WorkerConfig $endpoint DEMO $secret} 'Invalid worker device UUID'
 }
 if($script:restarts -ne 3 -or (Get-FileHash $file).Hash -cne $hash){throw 'Invalid input changed state'}
 'PASS primitive UUID round trip, protected config, missing metadata and invalid IDs'

 $expected|Set-Content -LiteralPath $deviceFile
 $id=Read-WorkerDeviceId $directory
 $instance=$id+'.'+[guid]::NewGuid().ToString()
 $health=@{device=$id;workerId=$instance;mode='DEMO'} | ConvertTo-Json | ConvertFrom-Json
 Assert-WorkerIdentity $health $expected -WithInstance
 $status=$health|Select-Object device,mode|ConvertTo-Json|ConvertFrom-Json
 Assert-WorkerIdentity $status $expected
 @{device=$id;previous=$health.workerId;boot=[datetime]::UtcNow.ToString('o')}|ConvertTo-Json|Set-Content $marker
 $before=Get-Content $marker -Raw|ConvertFrom-Json
 Assert-WorkerIdentity @{device=$before.device;workerId=$before.previous} $expected -WithInstance
 Expect-Rejection {Assert-WorkerIdentity @{device=[guid]::NewGuid().ToString()} $id} 'Device must be'
 Expect-Rejection {Assert-WorkerIdentity @{device=$id;workerId="[object Object].$expected"} $id -WithInstance} 'Invalid execution identity'
 'PASS export, reboot marker and service health identities'

 $boot=[datetimeoffset]::Parse($before.boot).UtcDateTime
 Expect-Rejection {Clear-PreparedBoot $directory $id $boot.AddDays(1)} 'Boot time changed'
 Expect-Rejection {Clear-PreparedBoot $directory ([guid]::NewGuid().ToString()) $boot} 'Device must be'
 if(!(Test-Path -LiteralPath $marker)){throw 'Invalid cancellation removed marker'}
 Clear-PreparedBoot $directory $id $boot
 Clear-PreparedBoot $directory $id $boot
 if((Test-Path -LiteralPath $marker) -or (Get-FileHash $file).Hash -cne $hash){throw 'Cancellation failed'}
 'PASS cancellation, retry, different boot and wrong device with unchanged config'

 foreach($script:stopError in $false,$true){
  try{
   try{[IO.File]::WriteAllText($file,'temporary');throw 'Simulated network failure'}
   finally{Restore-PanelConfig $file $original}
  }catch{
   $reason=if($script:stopError){'Test stop failure'}else{'Simulated network failure'}
   if($_.Exception.Message -cne $reason){throw}
  }
  if((Get-FileHash $file).Hash -cne $hash){throw 'Configuration was not restored'}
 }
 'PASS exact encrypted byte restoration on network and stop failures'
}finally{
 $env:ProgramData=$oldData
 $secret.Dispose()
 foreach($testFile in $file,$marker,$deviceFile){
  if(Test-Path -LiteralPath $testFile){Remove-Item -LiteralPath $testFile}
 }
 [IO.Directory]::Delete($directory)
 [IO.Directory]::Delete($testRoot)
}
