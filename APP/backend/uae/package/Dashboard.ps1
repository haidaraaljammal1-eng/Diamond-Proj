param([switch]$Check)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing,System.Security
[Windows.Forms.Application]::EnableVisualStyles()
$admin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators')
if(!$Check -and !$admin){[void][Windows.Forms.MessageBox]::Show('Open Dashboard.ps1 in elevated Windows PowerShell.','Diamond UAE Worker');return}
$name='DiamondUAEWorker'
$data=Join-Path $env:ProgramData $name
$form=New-Object Windows.Forms.Form
$form.Text='Diamond UAE Worker   /   Maintenance'
$form.StartPosition='CenterScreen'
$form.ClientSize=New-Object Drawing.Size(940,680)
$form.FormBorderStyle='FixedSingle'
$form.MaximizeBox=$false
$form.BackColor=[Drawing.Color]::FromArgb(246,245,241)
$form.Font=New-Object Drawing.Font('Segoe UI',10)
function Add-Widget($parent,$type,$caption,$x,$y,$w,$h){
 $item=New-Object "Windows.Forms.$type"
 $item.SetBounds($x,$y,$w,$h)
 $item.Text=$caption
 $parent.Controls.Add($item)
 return $item
}
$title=Add-Widget $form Label 'DIAMOND     /     UAE WORKER                                          1.0.0-rc.5' 0 0 940 62
$title.BackColor=[Drawing.Color]::FromArgb(30,39,48)
$title.ForeColor=[Drawing.Color]::Wheat
$title.Font=New-Object Drawing.Font('Segoe UI Semibold',15)
$title.TextAlign='MiddleCenter'
$deviceLabel=Add-Widget $form Label '' 24 78 900 26
$fields=[ordered]@{
 Service='Service';mode='Operating mode';connectivity='Diamond API';lastHeartbeat='Last API heartbeat (UTC)';
 browser='Chromium probe';region='Network region';session='Portal session';job='Current job';
 ok='Acknowledged successes';failed='Acknowledged failures';uncertain='Reconciliation required';error='Last error';
 CPU='Host CPU';Memory='Host + engine memory';Disk='Free disk';Started='Host started (local)'
}
$labels=@{}
$i=0
foreach($k in $fields.Keys){
 $x=24+($i%4)*226
 $y=110+([Math]::Floor($i/4)*70)
 $label=Add-Widget $form Label $fields[$k] $x $y 211 21
 $label.ForeColor=[Drawing.Color]::SlateGray
 $value=Add-Widget $form Label '-' $x ($y+21) 211 35
 $value.BackColor=[Drawing.Color]::White
 $value.TextAlign='MiddleLeft'
 $value.AutoEllipsis=$true
 $labels[$k]=$value
 $i++
}
$null=Add-Widget $form Label 'Recent activity    /    current engine instance' 24 394 700 24
$history=Add-Widget $form ListBox '' 24 420 890 144
$history.Font=New-Object Drawing.Font('Consolas',10)
$feedback=Add-Widget $form Label 'Waiting for runtime status' 24 630 890 40
$feedback.ForeColor=[Drawing.Color]::DarkSlateGray
function Show-Configuration {
 $editor=New-Object Windows.Forms.Form
 $editor.Text='Worker configuration'
 $editor.StartPosition='CenterParent'
 $editor.ClientSize=New-Object Drawing.Size(530,295)
 $editor.Font=$form.Font
 $null=Add-Widget $editor Label 'Diamond API URL including /api/v1/tars-worker' 18 15 490 24
 $url=Add-Widget $editor TextBox '' 18 43 495 28
 $null=Add-Widget $editor Label 'Mode' 18 82 100 24
 $m=Add-Widget $editor ComboBox '' 18 108 495 28
 $m.DropDownStyle='DropDownList'
 $m.Items.AddRange(@('DISCOVERY','LIVE_READ_ONLY','DEMO'))
 $m.SelectedIndex=0
 $null=Add-Widget $editor Label 'Dedicated API credential (required)' 18 144 490 24
 $secret=Add-Widget $editor TextBox '' 18 170 495 28
 $secret.UseSystemPasswordChar=$true
 $apply=Add-Widget $editor Button 'Save and restart service' 280 223 232 40
 $apply.DialogResult='OK'
 try{
  if($editor.ShowDialog($form) -eq 'OK'){
   if(!$secret.Text){throw 'Missing credential'}
   $secure=ConvertTo-SecureString $secret.Text -AsPlainText -Force
   $secret.Clear()
   Save-WorkerConfig $url.Text $m.SelectedItem $secure
   $feedback.Text='Configuration saved and service restarted.'
  }
 }finally{$secret.Clear();$editor.Dispose()}
}
. "$PSScriptRoot\Config.ps1"
$buttons=@()
$actions=[ordered]@{Start='Start';Stop='Stop';Restart='Restart';TestAPI='Test API';Browser='Test browser';Export='Export ZIP';Configure='Configure'}
foreach($a in $actions.Keys){
 $button=Add-Widget $form Button $actions[$a] (24+128*$buttons.Count) 576 121 38
 $button.Tag=$a
 $buttons+=$button
 $button.Add_Click({
  try{
   if($this.Tag -eq 'Configure'){Show-Configuration;return}
   $script:action=$this.Tag
   $feedback.Text="Running $action..."
   foreach($b in $buttons){$b.Enabled=$false}
   $script:task=[PowerShell]::Create()
   [void]$task.AddCommand("$PSScriptRoot\Admin.ps1").AddArgument($action)
   $script:work=$task.BeginInvoke()
  }catch{$feedback.Text='Action failed. Check administrator rights, endpoint and service state.'}
 })
}
function Update-Panel {
 if($script:work -and $work.IsCompleted){
  try{
   $null=$task.EndInvoke($work)
   if($task.HadErrors){throw 'Action failed'}
   $feedback.Text=if($action -eq 'Export'){'Exported Diamond-status.zip to your TEMP directory.'}else{"$action completed."}
  }catch{$feedback.Text='Action failed. Check service state and the last error.'}
  finally{$task.Dispose();$script:work=$null;foreach($b in $buttons){$b.Enabled=$true}}
 }
 foreach($v in $labels.Values){$v.Text='  -'}
 $history.Items.Clear()
 $service=Get-CimInstance Win32_Service -Filter "Name='$name'"
 if(!$service){$deviceLabel.Text='Service is not installed';return}
 $deviceLabel.Text="Device    $(Get-Content "$data\device.txt")"
 $labels.Service.Text="  $($service.State)"
 $labels.Disk.Text='  {0:N1} GB' -f ((Get-PSDrive -Name $data.Substring(0,1)).Free/1GB)
 if(!$service.ProcessId){return}
 $proc=Get-Process -Id $service.ProcessId
 $labels.Started.Text='  '+$proc.StartTime.ToString('yyyy-MM-dd HH:mm:ss')
 $now=[DateTime]::UtcNow
 if($last -and $last.id -eq $proc.Id){
  $labels.CPU.Text='  {0:N1} %' -f (100*($proc.CPU-$last.cpu)/[Math]::Max(.01,($now-$last.time).TotalSeconds)/[Environment]::ProcessorCount)
 }
 $script:last=@{id=$proc.Id;cpu=$proc.CPU;time=$now}
 $file=Get-Item "$data\state\health.json" -ErrorAction SilentlyContinue
 if(!$file -or $file.LastWriteTime -lt $proc.StartTime -or $file.LastWriteTimeUtc -lt $now.AddSeconds(-90)){
  $labels.connectivity.Text='  STALE';return
 }
 $h=Get-Content $file.FullName -Raw | ConvertFrom-Json
 $labels.Memory.Text='  {0:N0} MB' -f ($proc.WorkingSet64/1MB+$h.memoryMB)
 foreach($field in 'mode','connectivity','lastHeartbeat','browser','region','session','job','ok','failed','uncertain','error'){
  $s=[string]$h.$field
  if($s -match '^[A-Z0-9_ .:-]{1,48}$'){$labels[$field].Text="  $s"}
 }
 foreach($line in $h.activity){if($line -cmatch '^[A-Z0-9_ .:-]{1,120}$'){[void]$history.Items.Insert(0,$line)}}
 if(!$work -and $feedback.Text -eq 'Waiting for runtime status'){$feedback.Text='Counters cover this engine instance. Browser test runs in the administrator session.'}
}
$timer=New-Object Windows.Forms.Timer
$timer.Interval=3000
$timer.Add_Tick({try{Update-Panel}catch{$feedback.Text='Runtime status unavailable.'}})
try{
 Update-Panel
 if($Check){Write-Output "WinForms widgets $($form.Controls.Count)";return}
 $timer.Start()
 [void]$form.ShowDialog()
}finally{$timer.Dispose();$form.Dispose()}
