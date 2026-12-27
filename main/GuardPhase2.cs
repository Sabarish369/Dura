using System;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Web.Script.Serialization;
partial class DuraGuard {
 [DllImport("user32.dll")] static extern short GetAsyncKeyState(int v);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w,out int pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll")] static extern bool PostMessage(IntPtr w,int m,IntPtr p,IntPtr l);
 [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr p,uint mask,out IntPtr t);
 [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr t,int code,out int value,int len,out int used);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
 [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int mask,bool inherit,int pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h,int code,StringBuilder value,int len,out int needed);
 [DllImport("kernel32.dll")]static extern IntPtr CreateJobObject(IntPtr options,string name);
 [DllImport("kernel32.dll")]static extern bool SetInformationJobObject(IntPtr job,int kind,IntPtr data,int size);
 [DllImport("kernel32.dll")]static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
 [DllImport("ntdll.dll")]static extern int NtQueryInformationProcess(IntPtr process,int kind,[Out] IntPtr[] info,int length,out int used);
 static int Parent(IntPtr process){
   var info=new IntPtr[6];int used;
   return NtQueryInformationProcess(process,0,info,info.Length*IntPtr.Size,out used)==0?info[5].ToInt32():-1;
 }
 static void RunJob(){
   IntPtr job=CreateJobObject(IntPtr.Zero,null);
   if(job==IntPtr.Zero)return;
   int size=IntPtr.Size==8?144:112;
   var data=Marshal.AllocHGlobal(size);
   try{
     Marshal.Copy(new byte[size],0,data,size);Marshal.WriteInt32(data,16,0x2000);
     if(!SetInformationJobObject(job,9,data,size))return;
     int parent=Parent(Process.GetCurrentProcess().Handle);if(parent<=0)return;
     string line;
     while((line=Console.ReadLine())!=null){
       int pid;if(!int.TryParse(line,out pid)||pid<=0)continue;
       var child=OpenProcess(0x1101,false,pid);if(child==IntPtr.Zero)continue;
       try{
         if(Parent(child)==parent&&!AssignProcessToJobObject(job,child))Console.WriteLine("UNAVAILABLE");
       }finally{CloseHandle(child);}
     }
   }finally{Marshal.FreeHGlobal(data);CloseHandle(job);}
 }
 static void EscWatch(){
   var sw=new Stopwatch();bool sent=false;
   while(true){
     if(GetAsyncKeyState(27)<0){
       if(!sw.IsRunning)sw.Start();
       if(!sent&&sw.ElapsedMilliseconds>=1000){Console.WriteLine("KILL");sent=true;}
     }else{sw.Reset();sent=false;}
     Thread.Sleep(20);
   }
 }
 static bool SafeDesktop(){
   IntPtr h=OpenInputDesktop(0,false,1);if(h==IntPtr.Zero)return false;
   try{var s=new StringBuilder(128);int needed;return GetUserObjectInformation(h,2,s,256,out needed)&&s.ToString().Equals("Default",StringComparison.OrdinalIgnoreCase);}
   finally{CloseDesktop(h);}
 }
 static bool Elevated(int pid){
   IntPtr h=OpenProcess(4096,false,pid),t;
   if(h==IntPtr.Zero)return true;
   try{
     if(!OpenProcessToken(h,8,out t))return true;
     try{int v,n;return !GetTokenInformation(t,20,out v,4,out n)||v!=0;}finally{CloseHandle(t);}
   }finally{CloseHandle(h);}
 }
 static string Inspect(){
   var h=GetForegroundWindow();int pid;GetWindowThreadProcessId(h,out pid);
   if(!SafeDesktop()||pid<=0||Elevated(pid))return "{\"elevated\":true}";
   var p=Process.GetProcessById(pid);
   var s=new StringBuilder(4096);GetWindowText(h,s,s.Capacity);
   if(s.Length>=4095||GetForegroundWindow()!=h)return "{}";
   return new JavaScriptSerializer().Serialize(new {hwnd=h.ToInt64().ToString(),pid=pid,processName=p.ProcessName,title=s.ToString(),start=p.StartTime.ToFileTime().ToString(),elevated=false});
 }
 delegate IntPtr MouseProc(int code,IntPtr msg,IntPtr data);
 [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int type,MouseProc callback,IntPtr mod,uint thread);
 [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
 [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h,int n,IntPtr w,IntPtr l);
 [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);
 static bool Confirm(string label){
   if(!SafeDesktop()||label.Length>500||label.IndexOfAny(new char[]{'\r','\n'})>=0)return false;
   using(var f=new Form()){
     f.TopMost=true;f.ShowInTaskbar=false;f.FormBorderStyle=FormBorderStyle.None;f.StartPosition=FormStartPosition.Manual;
     f.BackColor=Color.Black;f.ForeColor=Color.White;f.Font=new Font("Segoe UI",11);
     var area=Screen.PrimaryScreen.WorkingArea;f.Width=Math.Min(area.Width-20,620);
     var title=new Label{AutoSize=false,Left=22,Top=16,Width=f.Width-44,Text=label,UseMnemonic=false};
     title.Height=title.GetPreferredSize(new Size(title.Width,0)).Height+8;
     f.Height=title.Bottom+62;if(f.Height>area.Height)return false;
     f.Left=area.Left+(area.Width-f.Width)/2;f.Top=area.Bottom-f.Height-115;
     var b=new Button{Left=f.Width-164,Top=title.Bottom,Height=40,Width=142,Text="Confirm",BackColor=Color.White,ForeColor=Color.Black,FlatStyle=FlatStyle.Flat};
     var no=new Button{Left=22,Top=b.Top,Width=100,Height=40,Text="Cancel",FlatStyle=FlatStyle.Flat};
     f.Controls.AddRange(new Control[]{title,b,no});no.Click+=(s,e)=>f.Close();f.CancelButton=no;
     using(var shape=new System.Drawing.Drawing2D.GraphicsPath()){
       shape.AddArc(0,0,38,38,180,90);shape.AddArc(f.Width-38,0,38,38,270,90);
       shape.AddArc(f.Width-38,f.Height-38,38,38,0,90);shape.AddArc(0,f.Height-38,38,38,90,90);
       shape.CloseFigure();f.Region=new Region(shape);
     }
     var sw=Stopwatch.StartNew();bool approved=false,down=false;
     MouseProc cb=(n,w,l)=>{
       if(n>=0&&(w.ToInt32()==513||w.ToInt32()==514)){
         var pt=new Point(Marshal.ReadInt32(l),Marshal.ReadInt32(l,4));
         bool real=(Marshal.ReadInt32(l,12)&3)==0&&f.Visible&&WindowFromPoint(pt)==b.Handle&&sw.ElapsedMilliseconds<10000;
         if(w.ToInt32()==513)down=real;
         else{if(real&&down){approved=true;f.BeginInvoke(new Action(f.Close));}down=false;}
       }
       return CallNextHookEx(IntPtr.Zero,n,w,l);
     };
     var hook=SetWindowsHookEx(14,cb,GetModuleHandle(null),0);
     if(hook==IntPtr.Zero)return false;
     try{
       using(var timer=new System.Windows.Forms.Timer{Interval=100}){
         timer.Tick+=(s,e)=>{long v=10-sw.ElapsedMilliseconds/1000;if(v<=0)f.Close();else b.Text="Confirm ("+v+")";};
         timer.Start();f.ShowDialog();
       }
     }finally{UnhookWindowsHookEx(hook);GC.KeepAlive(cb);}
     return approved&&SafeDesktop();
   }
 }
 static string Request(string[] args){
   if(args[0]=="--volume")return SafeDesktop()?Volume.Execute(args[1]):"FAILED";
   if(args[0]=="--inspect")return Inspect();
   if(args[0]=="--confirm")return Confirm(Console.ReadLine())?"CONFIRMED":"CANCEL";
   if(args[0]=="--close"){
     var expected=Console.ReadLine();var now=Inspect();
     if(now!=expected||!now.Contains("\"elevated\":false"))return "FAILED";
     var id=new JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(now);
     var hwnd=new IntPtr(long.Parse((string)id["hwnd"]));
     return hwnd==GetForegroundWindow()&&PostMessage(hwnd,16,IntPtr.Zero,IntPtr.Zero)?"OK":"FAILED";
   }
   return "FAILED";
 }
}