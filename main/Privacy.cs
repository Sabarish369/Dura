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
     var live=AutomationElement.FromPoint(new System.Windows.Point(x,y));
     if(live==null||live.Current.IsPassword||!Automation.Compare(item,live)||Sensitive())return "PRIVATE";
     if(target!=GetForegroundWindow()||GetAncestor(WindowFromPoint(new System.Drawing.Point(x,y)),2)!=target)return "FAILED";
     mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);
   }else if(name=="osType"){
     var el=AutomationElement.FocusedElement;
     if(el==null||el.Current.ControlType!=ControlType.Edit||el.Current.IsPassword||target!=GetForegroundWindow())return "FAILED";
     var pattern=(ValuePattern)el.GetCurrentPattern(ValuePattern.Pattern);
     if(pattern.Current.IsReadOnly)return "FAILED";
     if(Sensitive()||!Automation.Compare(el,AutomationElement.FocusedElement)||target!=GetForegroundWindow())return "PRIVATE";
     pattern.SetValue(value);
   }else if(name=="osKeyPress"){
     if(target!=GetForegroundWindow())return "FAILED";
     if(Sensitive()||target!=GetForegroundWindow())return "PRIVATE";
     byte key=byte.Parse(value);keybd_event(key,0,0,UIntPtr.Zero);keybd_event(key,0,2,UIntPtr.Zero);
   }else return "FAILED";
   return "OK";
 }
 static long overlay;
 static bool Sensitive(){return LockReason()!=null;}
 static string LockReason(){
   var desktop=OpenInputDesktop(0,false,1);
   if(desktop==IntPtr.Zero)return "secure_desktop";
   CloseDesktop(desktop);
   var foreground=GetForegroundWindow();
   if(foreground.ToInt64()==overlay)return null;
   if(foreground==IntPtr.Zero)return "focus_unavailable";
   var window=AutomationElement.FromHandle(foreground);
   if(window==null)return "window_unavailable";
   if(window.Current.ClassName=="Credential Dialog Xaml Host")return "credential_dialog";
   var a=AutomationElement.FocusedElement;
   if(a==null)return "focus_unavailable";
   var p=a.Current;
   if(p.IsPassword)return "password_field";
   if(p.ControlType!=ControlType.Edit)return null;
   var name=(p.Name+" "+p.AutomationId).ToLowerInvariant();
   if(name.Contains("password")||name.Contains("passcode"))return "password_field";
   if(System.Text.RegularExpressions.Regex.IsMatch(name,@"one[ -]?time|(?<![a-z])otp|verification code|2fa"))return "otp_field";
   if(System.Text.RegularExpressions.Regex.IsMatch(name,@"card[ _-]?number|\bcvv\b|\bcvc\b|security code"))return "payment_field";
   return null;
 }
 [STAThread] static void Main(string[] args){
   Console.InputEncoding=new UTF8Encoding(false);Console.OutputEncoding=new UTF8Encoding(false);
   if(args.Length==1&&args[0]=="--job"){RunJob();return;}
   if(args.Length>0&&args[0].StartsWith("--")){try{Console.WriteLine(Request(args));}catch{Console.WriteLine("FAILED");}return;}
   var esc=new Thread(EscWatch);esc.IsBackground=true;esc.Start();
   if(args.Length>0)long.TryParse(args[0],out overlay);
   Console.InputEncoding=Encoding.UTF8;
   var monitor=new Thread(()=>{while(true){
     string reason;try{reason=LockReason();if(reason=="focus_unavailable"||reason=="window_unavailable"){Thread.Sleep(60);reason=LockReason();}}catch{reason="uia_unavailable";}
     Console.WriteLine(reason==null?"SAFE":"LOCK:"+reason);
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
