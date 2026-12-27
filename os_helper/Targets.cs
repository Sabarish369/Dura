using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
partial class Program {
 [DllImport("dwmapi",EntryPoint="DwmGetWindowAttribute")] static extern int Cloak(IntPtr h,int attr,out int value,int bytes);
 [DllImport("kernel32",CharSet=CharSet.Unicode,ExactSpelling=true)] static extern int GetApplicationUserModelId(IntPtr p,ref uint size,StringBuilder id);
 static string Identity(int pid){
   var p=OpenProcess(4096,false,pid);if(p==0)return "";
   try{uint n=512;var s=new StringBuilder(512);return GetApplicationUserModelId(p,ref n,s)==0?s.ToString():"";}
   finally{CloseHandle(p);}
 }
 static string Rule(Window w){
   if(!w.blocked)return null;
   if(w.processName.Equals("Dura",StringComparison.OrdinalIgnoreCase))return "own_window";
   if(denied.Contains(w.processName,StringComparer.OrdinalIgnoreCase)||
      Regex.IsMatch(w.processName,@"^(msedge|brave|firefox|opera|consent|cmd|powershell|pwsh|WindowsTerminal|CredentialUIBroker)$",RegexOptions.IgnoreCase))return "process_blocklist";
   if(w.excludeFromCapture||w.displayAffinity is 1 or 17)return "wda_exclude_from_capture";
   return w.privacyRuleId??"unclassified_sensitive";
 }
 // Discovery reads identity metadata only. Info (title, elevation and affinity)
 // runs exclusively for the requested handle after a process identity match.
 static object Targets(JsonElement q){
   var windows=new List<object>();
   var launch=q.TryGetProperty("launchKey",out var key);
   var probe=launch?LaunchConfig(key.GetString()):default;
   var selected=q.TryGetProperty("hwnd",out var requested);
   EnumWindows((h,arg)=>{
     try{
       if(selected&&requested.GetString()!=h.ToString())return true;
       var visible=IsWindowVisible(h);
       var cloaked=Cloak(h,14,out var cloak,4)!=0||cloak!=0;
       if(!launch&&(!visible||cloaked))return true;
       var cls=ClassName(h);
       if(cls is "Progman" or "WorkerW" or "Shell_TrayWnd" or "Shell_SecondaryTrayWnd")return true;
       GetWindowThreadProcessId(h,out var pid);
       using var proc=Process.GetProcessById(pid);
       var processName=proc.ProcessName;
       if(processName.Equals("Dura",StringComparison.OrdinalIgnoreCase))return true;
       IntPtr content=h;int contentPid=pid;
       if(processName=="ApplicationFrameHost"){
         EnumChildWindows(h,(c,param)=>{
           GetWindowThreadProcessId(c,out int id);
           if(id!=pid&&IsWindowVisible(c)&&ClassName(c)=="Windows.UI.Core.CoreWindow"){
             content=c;contentPid=id;return false;
           }
           return true;
         },0);
       }
       using var child=Process.GetProcessById(contentPid);
       var contentProcess=child.ProcessName;
       if(contentProcess.Equals("Dura",StringComparison.OrdinalIgnoreCase))return true;
       var aumid=Identity(contentPid);
       if(launch&&!AppMatches(probe,contentProcess,aumid,cls))return true;
       string privacyRuleId=null;bool elevated=false;
       if(selected){
         if(pid!=q.GetProperty("pid").GetInt32()||contentPid!=q.GetProperty("contentPid").GetInt32())return true;
         var w=Info(h);var inner=content==h?w:Info(content);
         if(w.pid!=pid||inner.pid!=contentPid)return true;
         privacyRuleId=Rule(w)??Rule(inner);elevated=w.elevated||inner.elevated;
       }
       windows.Add(new {hwnd=h.ToString(),pid,processName,active=h==GetForegroundWindow(),className=cls,
          visible,cloaked,minimized=IsIconic(h),otherMonitor=OffPrimary(h),contentProcess,contentPid,aumid,elevated,blocked=privacyRuleId!=null,privacyRuleId,policyChecked=selected});
     }catch{}
     return true;
   },0);
   if(launch&&!selected)return LaunchSample(windows,probe,q);
   return new {windows};
 }
}
