# Windows PowerShell 5.1 STA. Called by network.cjs in a fresh disposable fixture.
param([Parameter(Mandatory)][string]$Payload)
$ErrorActionPreference='Stop'
$fixture=Split-Path -Parent $PWD.Path
if((Split-Path -Parent $fixture) -ne $env:TEMP.TrimEnd('\') -or
   (Split-Path -Leaf $fixture) -cnotmatch '^RC4 link [a-zA-Z0-9]{6}$' -or
   (Split-Path -Leaf $PWD.Path) -cne 'DiamondUAEWorker' -or
   (Test-Path -LiteralPath 'config.json')){throw 'Expected fresh test directory'}
foreach($folder in $fixture,$PWD.Path){
 if((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link'}
}
$inputData=[Console]::In.ReadToEnd() | ConvertFrom-Json
if($inputData.Mode -cne 'DEMO' -or $inputData.Url -cnotmatch '^http://127\.0\.0\.1:\d+/api/v1/tars-worker$'){throw 'Expected local fixture'}
$env:ProgramData=$fixture
$script:restarts=0
function Restart-Service([string]$Name){
 if($Name -cne 'DiamondUAEWorker' -or $env:ProgramData -cne $fixture){throw 'Wrong target'}
 $script:restarts++
}
function Get-CimInstance { [pscustomobject]@{State='Stopped';ProcessId=0} }
# Load the unmodified packaged dialog and its sibling Config.ps1. Check disposes
# the maintenance window, so supply a test owner for the real modal dialog.
. "$Payload\Dashboard.ps1" -Check
if((Read-WorkerDeviceId $PWD.Path) -cne $inputData.Device){throw 'Device mismatch'}
$form=New-Object Windows.Forms.Form
$form.ShowInTaskbar=$false
$feedback=New-Object Windows.Forms.Label
$driver=New-Object Windows.Forms.Timer
$driver.Interval=150
$driver.Add_Tick({
 $dialog=[Windows.Forms.Application]::OpenForms | Where-Object Text -eq 'Worker configuration'
 if(!$dialog){return}
 $driver.Stop()
 try{
  if($script:cancel){$dialog.Close();return}
  $boxes=@($dialog.Controls | Where-Object {$_ -is [Windows.Forms.TextBox]})
  $modeBox=$dialog.Controls | Where-Object {$_ -is [Windows.Forms.ComboBox]}
  $save=$dialog.Controls | Where-Object Text -eq 'Save and restart service'
  if($boxes.Count -ne 2 -or $modeBox.SelectedItem -cne 'DISCOVERY' -or !$save){throw 'Unexpected controls'}
  ($boxes | Where-Object {-not $_.UseSystemPasswordChar}).Text=$inputData.Url
  ($boxes | Where-Object UseSystemPasswordChar).Text=$inputData.Secret
  $modeBox.SelectedItem='DEMO'
  $save.PerformClick()
 }catch{$script:driverFailed=$true;$dialog.Close()}
})
try{
 $script:cancel=$false
 $driver.Start()
 Show-Configuration
 if($script:driverFailed -or $restarts -ne 1 -or $feedback.Text -cne 'Configuration saved and service restarted.'){throw 'Dashboard save failed'}
 $saved=[IO.File]::ReadAllText("$data\config.json")
 if($saved.Contains($inputData.Secret)){throw 'Unprotected credential'}
 $script:cancel=$true
 $driver.Start()
 Show-Configuration
 if($script:driverFailed -or $restarts -ne 1 -or [IO.File]::ReadAllText("$data\config.json") -cne $saved){throw 'Cancel changed saved config'}
 'PASS packaged WinForms Save and cancel. SCM calls simulated.'
}finally{$driver.Dispose();$feedback.Dispose();$form.Dispose()}
