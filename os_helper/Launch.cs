using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows.Automation;
partial class Program {
 [DllImport("user32")] static extern bool ShowWindowAsync(IntPtr hwnd,int cmd);
 [DllImport("user32")] static extern IntPtr MonitorFromWindow(IntPtr hwnd,uint flags);
 [DllImport("user32",CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls,string title);
 static bool OffPrimary(IntPtr h)=>MonitorFromWindow(h,0)!=MonitorFromWindow(IntPtr.Zero,1);
 static readonly Dictionary<int,Process> trackedApps=new();
 static readonly Lazy<JsonElement> launchApps=new(()=>JsonSerializer.Deserialize<JsonElement>(
   File.ReadAllText(Path.Combine(AppContext.BaseDirectory,"..","config","apps.json"))));
 static JsonElement LaunchConfig(string key)=>launchApps.Value.GetProperty(key);
 static bool Includes(JsonElement cfg,string field,string value)=>cfg.TryGetProperty(field,out var list)&&
   list.EnumerateArray().Any(x=>string.Equals(x.GetString(),value,StringComparison.OrdinalIgnoreCase));
 static bool AppMatches(JsonElement cfg,string name,string id,string cls){
   if(Includes(cfg,"excludeProcesses",name)||name.Equals("Dura",StringComparison.OrdinalIgnoreCase))return false;
   bool byClass=cls!=null&&Includes(cfg,"classes",cls);
   if(cls!=null&&cfg.TryGetProperty("classRequired",out var required)&&required.GetBoolean())return byClass;
   return byClass||Includes(cfg,"processes",name)||Includes(cfg,"processes",name+".exe")||
     (!string.IsNullOrEmpty(id)&&(Includes(cfg,"aumids",id)||cfg.TryGetProperty("family",out var family)&&
       string.Equals(id.Split('!')[0],family.GetString(),StringComparison.OrdinalIgnoreCase)));
 }
 static object LaunchSample(List<object> windows,JsonElement cfg,JsonElement q){
   int launcher=q.TryGetProperty("launcherPid",out var l)?l.GetInt32():0;
   var processes=new List<object>();var exits=new List<object>();
   bool wer=false,launcherAlive=false;
   foreach(var pair in trackedApps.ToArray()){
     try{
       if(!pair.Value.HasExited)continue;
       exits.Add(new{pid=pair.Key,exitCode=pair.Value.ExitCode});
     }catch{}
     pair.Value.Dispose();trackedApps.Remove(pair.Key);
   }
   foreach(var p in Process.GetProcesses()){
     bool keep=false;
     try{
       if(launcher>0 && p.Id==launcher)launcherAlive=true;
       var name=p.ProcessName;
       if(name.Equals("WerFault",StringComparison.OrdinalIgnoreCase))wer=true;
       if(!AppMatches(cfg,name,"",null)&&(!cfg.TryGetProperty("family",out _)||!AppMatches(cfg,name,Identity(p.Id),null)))continue;
       long cpu=0,memory=0;
       try{cpu=p.TotalProcessorTime.Ticks;memory=p.WorkingSet64;}catch{}
       processes.Add(new{pid=p.Id,name,cpu,memory});
       if(!trackedApps.ContainsKey(p.Id)&&trackedApps.Count<64){
         try{_=p.Handle;trackedApps[p.Id]=p;keep=true;}catch{}
       }
     }catch{}finally{if(!keep)p.Dispose();}
   }
   return new{windows,processes,launcherAlive,exits,wer};
 }
 static object LaunchRepair(JsonElement q){
   var cfg=LaunchConfig(q.GetProperty("launchKey").GetString());
   var kind=q.GetProperty("repair").GetString();
   if(kind=="tray"){
     using var app=Process.GetProcessById(q.GetProperty("pid").GetInt32());
     if(app.HasExited||Elevated(app.Id)||!AppMatches(cfg,app.ProcessName,Identity(app.Id),null)||
        denied.Contains(app.ProcessName,StringComparer.OrdinalIgnoreCase))throw new GuardStop("privacy_window_blocked");
     var bar=FindWindow("Shell_TrayWnd",null);
     if(bar==0)return new{requested=false};
     var root=AutomationElement.FromHandle(bar);
     var label=cfg.GetProperty("label").GetString();
     var buttons=root.FindAll(TreeScope.Descendants,new AndCondition(
       new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Button),
       new PropertyCondition(AutomationElement.NameProperty,label)));
     if(buttons.Count!=1)return new{requested=false};
     var button=buttons[0];var c=button.Current;
     // Never invoke a pinned launcher or a similarly named item in another app.
     if(c.IsPassword||!c.IsEnabled||c.IsOffscreen||app.HasExited||
        !(c.ClassName=="SystemTray.NormalButton"||c.ClassName=="SystemTray.IconView"||
          c.ClassName=="Taskbar.TaskListButtonAutomationPeer"&&c.AutomationId.Contains(Identity(app.Id))&&Identity(app.Id).Length>0))
       return new{requested=false};
     if(!button.TryGetCurrentPattern(InvokePattern.Pattern,out var pattern))return new{requested=false};
     ((InvokePattern)pattern).Invoke();return new{requested=true};
   }
   var h=(IntPtr)long.Parse(q.GetProperty("hwnd").GetString());
   var w=Info(h);
   if(w.blocked)throw new GuardStop("privacy_window_blocked");
   var content=Content(h,w);var inner=Info(content);
   if(inner.blocked)throw new GuardStop("privacy_window_blocked");
   if(w.pid!=q.GetProperty("pid").GetInt32()||inner.pid!=q.GetProperty("contentPid").GetInt32()||
      !AppMatches(cfg,inner.processName,Identity(inner.pid),ClassName(h)))return new{requested=false};
   Protect(AutomationElement.FromHandle(h));
   if(content!=h)Protect(AutomationElement.FromHandle(content));
   if(Info(h).blocked||Info(content).blocked||Info(h).pid!=w.pid||Info(content).pid!=inner.pid)throw new GuardStop("privacy_window_blocked");
   if(kind=="restore")return new{requested=ShowWindowAsync(h,9)};
   if(kind=="primary"&&OffPrimary(h))return new{requested=SetWindowPos(h,0,32,32,0,0,0x15)};
   return new{requested=false};
 }
}
