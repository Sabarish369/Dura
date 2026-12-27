using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using A=System.Windows.Automation.AutomationElement;

partial class Program {
 sealed class GuardStop(string reason,string message="Paused: your turn"):InvalidOperationException(message){
   public string Code{get;}=reason;
 }
 [DllImport("user32")]static extern bool IsZoomed(IntPtr h);
 [DllImport("user32")]static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);
 [DllImport("user32")]static extern bool GetWindowRect(IntPtr h,out Box box);
 delegate bool Visitor(IntPtr h, IntPtr p);
 [DllImport("user32")] static extern bool EnumWindows(Visitor cb,IntPtr arg);
 [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
 [StructLayout(LayoutKind.Sequential)] struct Pt {public int x,y;}
 [DllImport("user32")] static extern IntPtr WindowFromPoint(Pt pt);
 [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
 [DllImport("user32")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
 [DllImport("user32")] static extern bool GetWindowDisplayAffinity(IntPtr h,out uint flag);
 [DllImport("kernel32")] static extern IntPtr OpenProcess(int access,bool inherit,int pid);
 [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
 [DllImport("advapi32")] static extern bool OpenProcessToken(IntPtr p,int mask,out IntPtr token);
 [DllImport("advapi32")] static extern bool GetTokenInformation(IntPtr token,int kind,out int elevated,int length,out int size);
 [DllImport("user32")] static extern IntPtr OpenInputDesktop(int flags,bool inherit,int access);
 [DllImport("user32")] static extern bool CloseDesktop(IntPtr d);
 static bool Elevated(int pid){
   var h=OpenProcess(4096,false,pid);if(h==0)return true;
   try{if(!OpenProcessToken(h,8,out var t))return true;
     try{return !GetTokenInformation(t,20,out var e,4,out _)||e!=0;}finally{CloseHandle(t);}
   }finally{CloseHandle(h);}
 }
 record Window(string hwnd,int pid,string title,string processName,bool active,bool elevated,uint? displayAffinity,bool excludeFromCapture,bool blocked,string privacyRuleId=null);
 static string[] denied;static Regex[] titles;
 static Window Info(IntPtr h){
   GetWindowThreadProcessId(h,out var pid);
   using var proc=Process.GetProcessById(pid);
   var name=proc.ProcessName;var buf=new StringBuilder(4096);
   GetWindowText(h,buf,4096);var title=buf.ToString();
   var elevated=Elevated(pid);uint? flag=GetWindowDisplayAffinity(h,out var f)?f:null;
   var blocked=elevated||flag!=0||title.Length>=4095||denied.Contains(name,StringComparer.OrdinalIgnoreCase)||titles.Any(t=>t.IsMatch(title))||
     Regex.IsMatch(name,@"^(msedge|brave|firefox|opera|Dura|consent|cmd|powershell|pwsh|WindowsTerminal|CredentialUIBroker)$",RegexOptions.IgnoreCase);
   return new(h.ToString(),pid,blocked?"":title,name,h==GetForegroundWindow(),elevated,flag,flag==17,blocked,blocked&&titles.Any(t=>t.IsMatch(title))?(Regex.IsMatch(title,"InPrivate|Incognito|Private[ -]Browsing",RegexOptions.IgnoreCase)?"incognito_window":"title_pattern"):null);
 }
 static readonly Dictionary<string,AutomationPattern> patterns=new(){
   ["Scroll"]=ScrollPattern.Pattern,["set_range"]=RangeValuePattern.Pattern,["Invoke"]=InvokePattern.Pattern,["Value"]=ValuePattern.Pattern,["Toggle"]=TogglePattern.Pattern,["ExpandCollapse"]=ExpandCollapsePattern.Pattern,
   ["Selection"]=SelectionPattern.Pattern,["Select"]=SelectionItemPattern.Pattern,["Window"]=WindowPattern.Pattern,["Text"]=TextPattern.Pattern
 };
 record Node(string id,string name,string controlType,string automationId,double[] rect,string[] patterns,string state,bool enabled,double? value=null,double? min=null,double? max=null);
 static Dictionary<string,(A el,Node data)> cache=new();
 static Window bound;
 static string Id(A el)=>string.Join(".",el.GetRuntimeId());
 static Node Read(A el){
   var c=el.Current;if(c.IsPassword)throw new GuardStop("password_element");
   var type=c.ControlType?.ProgrammaticName?.Split('.').Last()??"Unknown";
   var name=type is "Edit" or "Document"?"":c.Name??"";
   var r=c.BoundingRectangle;var p=new List<string>();var state="";
   foreach(var pair in patterns){
     if(!el.TryGetCurrentPattern(pair.Value,out var value)||value==null)continue;
     if(value is ValuePattern val&&val.Current.IsReadOnly)continue;
     p.Add(pair.Key);
     if(value is TogglePattern toggle)state=toggle.Current.ToggleState.ToString();
     if(value is ExpandCollapsePattern exp)state=exp.Current.ExpandCollapseState.ToString();
     if(value is SelectionItemPattern sel)state=sel.Current.IsSelected?"Selected":"Unselected";
   }
   return new(Id(el),name[..Math.Min(180,name.Length)],type,c.AutomationId,r.IsEmpty?[]:[r.X,r.Y,r.Width,r.Height],p.ToArray(),state,c.IsEnabled);
 }
 static void Protect(A root){
   if(root.Current.IsPassword||root.FindFirst(TreeScope.Descendants,new PropertyCondition(A.IsPasswordProperty,true))!=null)
     throw new GuardStop("password_element");
 }
 static object Handle(JsonElement q){
   var op=q.GetProperty("op").GetString();
   if(op=="clock")return new {frequency=Stopwatch.Frequency};
   var desktop=OpenInputDesktop(0,false,1);if(desktop==0)throw new GuardStop("secure_desktop","Can't control admin windows. Your turn.");
   CloseDesktop(desktop);
   if(op=="targets")return Targets(q);
   if(op=="launchRepair")return LaunchRepair(q);
   if(op=="list"){
     var windows=new List<Window>();
     EnumWindows((hwnd,_)=>{if(IsWindowVisible(hwnd))try{var info=Info(hwnd);if(info.title.Length>0||info.active||info.blocked)windows.Add(info);}catch{}return true;},0);
     return new {windows};
   }
   var clock=Stopwatch.StartNew();var h=(IntPtr)long.Parse(q.GetProperty("hwnd").GetString());var w=Info(h);
   if(w.elevated)throw new GuardStop("elevated_window","Can't control admin windows. Your turn.");
   if(w.blocked||!IsWindowVisible(h))throw new GuardStop(w.blocked?"privacy_window_blocked":"wrong_target_window");
   var content=Content(h,w);var root=A.FromHandle(h);Protect(root);if(content!=h)Protect(A.FromHandle(content));
   if(op=="snap"){
     if(w.pid!=q.GetProperty("pid").GetInt32()||w.title!=q.GetProperty("title").GetString()||IsIconic(h)||IsZoomed(h))throw new InvalidOperationException("Window changed");
     int x=q.GetProperty("x").GetInt32(),y=q.GetProperty("y").GetInt32(),width=q.GetProperty("width").GetInt32(),height=q.GetProperty("height").GetInt32();
     if(width<240||height<180||!SetWindowPos(h,0,x,y,width,height,0x14))throw new InvalidOperationException("Window positioning refused");
     Thread.Sleep(100);
     if(!GetWindowRect(h,out var r)||r.left!=x||r.top!=y||r.right-x!=width||r.bottom-y!=height)throw new InvalidOperationException("Window placement unverified");
     return new {dispatched=true};
   }
   if(op=="tree")return Snapshot(content==h?root:A.FromHandle(content),w,content,clock);
   if(op=="drive" && bound!=null && bound.pid==w.pid && bound.title==w.title && bound.hwnd==w.hwnd)return Drive(h,w,q);
   if(op=="point" && bound!=null && bound.pid==w.pid && bound.title==w.title && bound.hwnd==w.hwnd)return PointInfo(h,w,q);
   if(op=="capture" && bound!=null && bound.pid==w.pid && bound.title==w.title && bound.hwnd==w.hwnd)return Capture(h,w,q.GetProperty("width").GetInt32(),q);
   if(bound==null||w.pid!=bound.pid||w.hwnd!=bound.hwnd||w.title!=bound.title||!cache.TryGetValue(q.GetProperty("id").GetString(),out var hit))
     throw new InvalidOperationException("Window changed. Inspect again.");
   var target=hit.el;var current=Read(target);
   if(current.id!=hit.data.id||current.name!=hit.data.name||current.controlType!=hit.data.controlType||current.automationId!=hit.data.automationId||!current.enabled||target.Current.IsOffscreen)
      throw new InvalidOperationException("Control changed. Inspect again.");
   if(op=="visible"){
      var r=current.rect;
      if(r.Length!=4)return new {visible=false,rect=r};
      var pt=new Pt{x=(int)(r[0]+r[2]/2),y=(int)(r[1]+r[3]/2)};
      var top=GetAncestor(WindowFromPoint(pt),2);
      if(top!=h)return new {visible=false,rect=r};
      var box=CheckFrame(h,w);
      return new {visible=true,rect=r,bounds=new{x=box.left,y=box.top,width=box.right-box.left,height=box.bottom-box.top,space="physical"}};
   }
   if(op=="matches"){
      var text=q.GetProperty("value").GetString();
      var actual=target.TryGetCurrentPattern(ValuePattern.Pattern,out var v)?((ValuePattern)v).Current.Value:((TextPattern)target.GetCurrentPattern(TextPattern.Pattern)).DocumentRange.GetText(-1);
      return new {matches=actual.TrimEnd('\r','\n')==text.TrimEnd('\r','\n')};
   }
   if(op!="act")throw new InvalidOperationException("Unknown UIA operation");
   var kind=q.GetProperty("pattern").GetString();if(kind=="SetValue")kind="Value";
   if(!current.patterns.Contains(kind))throw new InvalidOperationException("Unsupported UIA pattern");
   var obj=target.GetCurrentPattern(patterns[kind]);cache.Clear();
   switch(obj){
     case RangeValuePattern range:{
       if(current.controlType!="Slider"||range.Current.IsReadOnly)throw new InvalidOperationException("Invalid slider");
       var x=range.Current;var next=Math.Clamp(q.GetProperty("value").GetDouble(),x.Minimum,x.Maximum);
       var step=x.SmallChange;
       if(double.IsFinite(step)&&step>0)next=Math.Clamp(x.Minimum+Math.Round((next-x.Minimum)/step)*step,x.Minimum,x.Maximum);
       range.SetValue(next);double actual=range.Current.Value;
       for(int j=0;j<8&&Math.Abs(actual-next)>0.001;j++){Thread.Sleep(40);actual=range.Current.Value;}
       if(!double.IsFinite(actual)||Math.Abs(actual-next)>0.001)throw new InvalidOperationException("Slider readback mismatch");
       return new {dispatched=true,verified=true,value=actual};
     }
     case InvokePattern i:
       if(w.processName.Equals("explorer",StringComparison.OrdinalIgnoreCase)){
         bool safe=false;
         dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
         foreach(dynamic view in shell.Windows()){
           if((long)view.HWND!=h.ToInt64())continue;
           dynamic entry=view.Document.Folder.ParseName(current.name);
           if(entry!=null&&entry.IsFolder&&!entry.IsLink&&entry.IsFileSystem&&(string)entry.Name==current.name)safe=true;
         }
         if(!safe)throw new InvalidOperationException("Could not verify an Explorer folder.");
       }
       i.Invoke();break;
     case ScrollPattern scroll:
       if(!scroll.Current.VerticallyScrollable)throw new InvalidOperationException("No vertical scroll available");
       scroll.Scroll(ScrollAmount.NoAmount,q.GetProperty("value").GetString()=="up"?ScrollAmount.LargeDecrement:ScrollAmount.LargeIncrement);break;
     case TogglePattern t:t.Toggle();break;
     case SelectionItemPattern item:item.Select();break;
     case ExpandCollapsePattern e:if(q.GetProperty("expand").GetBoolean())e.Expand();else e.Collapse();break;
     case ValuePattern val:
       if(current.controlType is not ("Edit" or "Document"))throw new InvalidOperationException("Unsupported text target");
       if(!string.IsNullOrWhiteSpace(val.Current.Value))throw new InvalidOperationException("Text field is not empty");
       GuardField(target);
       val.SetValue(q.GetProperty("value").GetString());break;
     default:throw new InvalidOperationException("Unsupported UIA pattern");
   }
   return new {dispatched=true};
 }
 static void Reply(bool ok,object result,string error=null,string reasonCode=null)=>Console.WriteLine(JsonSerializer.Serialize(new {ok,result,error,reasonCode,qpc=Stopwatch.GetTimestamp()}));
 [MTAThread] static void Main(string[] args){
   if(args.SequenceEqual(new[]{"--tree-test"})){Fixture();return;}
   if(args.SequenceEqual(new[]{"--filter-test"})){
     foreach(var kind in new[]{"key","mouse","move"})foreach(int flags in new[]{0,1,2,16,18,3})foreach(int delta in new[]{0,4,5}){
       bool injected=kind=="key"?flags is 2 or 16 or 18 or 3:flags is 1 or 2 or 18 or 3;
       if(isPhysicalInput(kind,flags,delta,4)!=(!injected&&(kind!="move"||delta>4)))throw new Exception("Filter mismatch");
     }
     Console.WriteLine("PASS 54 physical input cases");return;
   }
   Console.InputEncoding=new UTF8Encoding(false);Console.OutputEncoding=new UTF8Encoding(false);
   try{
     var cfg=JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory,"..","config","os_privacy.json"))).RootElement;
     cues=cfg.GetProperty("ocrCues").Deserialize<string[]>().Select(x=>new Regex(x,RegexOptions.IgnoreCase,TimeSpan.FromMilliseconds(80))).ToArray();
     denied=cfg.GetProperty("processBlocklist").Deserialize<string[]>();
     titles=cfg.GetProperty("titleRegex").Deserialize<string[]>().Select(x=>new Regex(x,RegexOptions.IgnoreCase,TimeSpan.FromMilliseconds(60))).ToArray();
     if(!cfg.GetProperty("blockPasswordElements").GetBoolean()||cfg.GetProperty("excludeCaptureFlag").GetString()!="WDA_EXCLUDEFROMCAPTURE")throw new Exception();
   }catch{Reply(false,null,"Privacy configuration unavailable");return;}
   Reply(true,new {frequency=Stopwatch.Frequency});
   while(Console.ReadLine() is string line){
     try{using var doc=JsonDocument.Parse(line);Reply(true,Handle(doc.RootElement));}
     catch(ElementNotAvailableException){Reply(false,null,"UIA control disappeared");}
     catch(GuardStop e){Reply(false,null,e.Message,e.Code);}
     catch(InvalidOperationException e){Reply(false,null,e.Message);}
     catch(Exception e){Reply(false,null,"Windows UIA failed: "+e.GetType().Name);}
   }
 }
}