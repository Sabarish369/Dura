param([ValidateSet('switch','minimize','maximize')][string]$Operation,[int]$DuraPid,[long]$Expected)
$ErrorActionPreference='Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class FastWindow {
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int mode);
 [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
}
'@
$target=[FastWindow]::GetForegroundWindow()
[uint32]$owner=0
[void][FastWindow]::GetWindowThreadProcessId($target,[ref]$owner)
if($target.ToInt64() -ne $Expected){throw 'Focus changed'}
if(!$owner -or $owner -eq $DuraPid -or $target -eq [FastWindow]::GetShellWindow()){ throw 'No external window' }
if($Operation -eq 'switch'){
 $keys=New-Object -ComObject WScript.Shell
 if([FastWindow]::GetForegroundWindow() -ne $target){throw 'Focus changed'}
 $keys.SendKeys('%{TAB}')
}else{
 $mode=if($Operation -eq 'minimize'){6}else{3}
 if([FastWindow]::GetForegroundWindow() -ne $target){throw 'Focus changed'}
 [void][FastWindow]::ShowWindowAsync($target,$mode)
}
for($i=0;$i -lt 25;$i++){
 Start-Sleep -Milliseconds 50
 $active=[FastWindow]::GetForegroundWindow()
 if(($Operation -eq 'switch' -and $active -ne [IntPtr]::Zero -and $active -ne $target) -or
    ($Operation -eq 'minimize' -and [FastWindow]::IsIconic($target)) -or
    ($Operation -eq 'maximize' -and [FastWindow]::IsZoomed($target))){Write-Output 'OK';exit 0}
}
throw 'No observed change'
