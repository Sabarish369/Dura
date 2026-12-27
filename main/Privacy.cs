using System;
using System.Text;
using System.Windows.Automation;
using System.Runtime.InteropServices;
using System.Threading;
using System.Diagnostics;
partial class DuraGuard {
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h,int n);
 [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint f,bool inherit,uint access);
 [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr d);
 [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(System.Drawing.Point p);
 [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flag);
 [DllImport("user32.dll")] static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
 [DllImport("user32.dll")] static extern void keybd_event(byte key,byte scan,uint flags,UIntPtr extra);
 static string Act(string name,string value){
   var target=GetForegroundWindow();
   if(target.ToInt64()==overlay||Sensitive())return "PRIVATE";
   var root=AutomationElement.FromHandle(target);
   if(name=="osGetActiveApp")return "App: "+Process.GetProcessById(root.Current.ProcessId).ProcessName;
   if(name=="osClick"){
     string[] xy=value.Split(',');
     int x=int.Parse(xy[0]),y=int.Parse(xy[1]);
     if(GetAncestor(WindowFromPoint(new System.Drawing.Point(x,y)),2)!=target)return "FAILED";
     var item=AutomationElement.FromPoint(new System.Windows.Point(x,y));
     if(item==null||item.Current.IsPassword)return "PRIVATE";
     if(!SetCursorPos(x,y)||target!=GetForegroundWindow())return "FAILED";
     mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);
   }else if(name=="osType"){
     var el=AutomationElement.FocusedElement;
     if(el==null||el.Current.ControlType!=ControlType.Edit||el.Current.IsPassword||target!=GetForegroundWindow())return "FAILED";
     var pattern=(ValuePattern)el.GetCurrentPattern(ValuePattern.Pattern);
     if(pattern.Current.IsReadOnly)return "FAILED";
     pattern.SetValue(value);
   }else if(name=="osKeyPress"){
     if(target!=GetForegroundWindow())return "FAILED";
     byte key=byte.Parse(value);keybd_event(key,0,0,UIntPtr.Zero);keybd_event(key,0,2,UIntPtr.Zero);
   }else return "FAILED";
   return "OK";
 }
 static long overlay;
 static bool Sensitive(){
   var desktop=OpenInputDesktop(0,false,1);
   if(desktop==IntPtr.Zero)return true;
   CloseDesktop(desktop);
   if(GetForegroundWindow().ToInt64()==overlay)return false;
   var a=AutomationElement.FocusedElement;
   if(a==null)return false;
   var p=a.Current;
   if(p.ProcessId==Process.GetCurrentProcess().Id)return false;
   if(p.IsPassword)return true;
   var name=(p.Name+" "+p.AutomationId).ToLowerInvariant();
   if(p.ControlType==ControlType.Edit&&(name.Contains("one-time")||name.Contains("otp")||name.Contains("verification code")||name.Contains("password")))return true;
   var window=AutomationElement.FromHandle(GetForegroundWindow());
   return window!=null&&window.Current.ClassName=="Credential Dialog Xaml Host";
 }
 [STAThread] static void Main(string[] args){
   Console.InputEncoding=new UTF8Encoding(false);Console.OutputEncoding=new UTF8Encoding(false);
   if(args.Length>0&&args[0].StartsWith("--")){try{Console.WriteLine(Request(args));}catch{Console.WriteLine("FAILED");}return;}
   var esc=new Thread(EscWatch);esc.IsBackground=true;esc.Start();
   if(args.Length>0)long.TryParse(args[0],out overlay);
   Console.InputEncoding=Encoding.UTF8;
   var monitor=new Thread(()=>{bool? last=null;while(true){
     try{bool value=Sensitive();if(value!=last){Console.WriteLine(value?"LOCK":"SAFE");last=value;}}catch{}
     Thread.Sleep(250);
   }});
   monitor.IsBackground=true;monitor.Start();
   string query;
   while((query=Console.ReadLine())!=null){
     try{
       string[] parts=query.Split(' ');
       query=Encoding.UTF8.GetString(Convert.FromBase64String(parts[1]));
       if(parts[0]!="switchApp"){Console.WriteLine(Act(parts[0],query));continue;}
       if(String.IsNullOrWhiteSpace(query)){Console.WriteLine("FAILED");continue;}
     }catch{Console.WriteLine("FAILED");continue;}
     IntPtr h=IntPtr.Zero;int count=0;
     foreach(var p in Process.GetProcesses()){
       try{if(p.MainWindowHandle!=IntPtr.Zero&&(p.ProcessName.Equals(query,StringComparison.OrdinalIgnoreCase)||p.MainWindowTitle.IndexOf(query,StringComparison.OrdinalIgnoreCase)>=0)){h=p.MainWindowHandle;count++;}}catch{}
     }
     if(count==1){ShowWindowAsync(h,9);Console.WriteLine(SetForegroundWindow(h)?"FOCUSED":"FAILED");}else Console.WriteLine("FAILED");
   }
 }
}
