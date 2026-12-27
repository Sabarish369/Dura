using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Text.Json;
using System.Windows.Automation;
partial class Program {
 delegate IntPtr Hook(int code,IntPtr msg,IntPtr data);
 [DllImport("user32")]static extern IntPtr SetWindowsHookExW(int type,Hook proc,IntPtr mod,uint tid);
 [DllImport("user32")]static extern bool UnhookWindowsHookEx(IntPtr hook);
 [DllImport("user32")]static extern IntPtr CallNextHookEx(IntPtr hook,int code,IntPtr msg,IntPtr data);
 [DllImport("user32")]static extern int GetMessageW(out Message msg,IntPtr h,uint first,uint last);
 [DllImport("user32")]static extern bool PeekMessageW(out Message msg,IntPtr h,uint first,uint last,uint remove);
 [DllImport("user32")]static extern bool PostThreadMessageW(uint tid,uint msg,IntPtr w,IntPtr l);
 [DllImport("kernel32")]static extern uint GetCurrentThreadId();
 [DllImport("user32")]static extern bool GetCursorPos(out Pt p);
 [DllImport("user32")]static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32")]static extern uint SendInput(uint count,INPUT[] inputs,int size);
 [DllImport("user32")]static extern int GetSystemMetrics(int metric);
 [StructLayout(LayoutKind.Sequential)]struct Message{public IntPtr h;public uint msg;public IntPtr w,l;public uint time;public Pt p;public uint priv;}
 // INPUT aligns its union on a pointer boundary (offset 8 on x64).
 [StructLayout(LayoutKind.Sequential)]struct MouseData{public int x,y;public uint data,flags,time;public IntPtr extra;}
 [StructLayout(LayoutKind.Sequential)]struct INPUT{
   public uint type;public MouseData mouse;
   public int x{get=>mouse.x;set=>mouse.x=value;}
   public int y{get=>mouse.y;set=>mouse.y=value;}
   public uint flags{get=>mouse.flags;set=>mouse.flags=value;}
 }
 static bool isPhysicalInput(string kind,int flags,double delta,int threshold)=> (flags&(kind=="key"?18:3))==0&&(kind!="move"||delta>threshold);
 static object Drive(IntPtr h,Window w,JsonElement q){
   var action=q.GetProperty("action").GetString();if(action is not ("click" or "focus" or "press"))throw new InvalidOperationException("Unsupported drive action");
   var threshold=Math.Clamp(q.GetProperty("threshold").GetInt32(),0,64);
   int paused=0;uint tid=0;bool ready=false;
   using var started=new ManualResetEventSlim();
   if(!GetCursorPos(out Pt anchor))throw new InvalidOperationException("Cursor unavailable");
   IntPtr Filter(bool key,int code,IntPtr m,IntPtr ptr){
     if(code>=0&&(!key||(int)m is 256 or 260)){
       var kind=key?"key":(int)m==512?"move":"mouse";
       double delta=0;
       if(kind=="move")delta=Math.Sqrt(Math.Pow(Marshal.ReadInt32(ptr)-anchor.x,2)+Math.Pow(Marshal.ReadInt32(ptr,4)-anchor.y,2));
       if(isPhysicalInput(kind,Marshal.ReadInt32(ptr,key?8:12),delta,threshold)&&Interlocked.Exchange(ref paused,1)==0)
         Console.WriteLine(JsonSerializer.Serialize(new{type="takeover",kind=key?"key":"mouse",t=Stopwatch.GetTimestamp()}));
     }
     return CallNextHookEx(0,code,m,ptr);
   }
   var thread=new Thread(()=>{
     tid=GetCurrentThreadId();PeekMessageW(out _,0,0,0,0);
     Hook mouse=(c,m,p)=>Filter(false,c,m,p),keyboard=(c,m,p)=>Filter(true,c,m,p);
     var mh=SetWindowsHookExW(14,mouse,0,0);var kh=SetWindowsHookExW(13,keyboard,0,0);
     try{ready=mh!=0&&kh!=0;started.Set();if(ready)while(GetMessageW(out _,0,0,0)>0){}}
     finally{if(mh!=0)UnhookWindowsHookEx(mh);if(kh!=0)UnhookWindowsHookEx(kh);GC.KeepAlive(mouse);GC.KeepAlive(keyboard);}
   }){IsBackground=true};
   thread.Start();
   try{
     started.Wait();if(!ready)throw new InvalidOperationException("Input monitoring unavailable");
     if(GetForegroundWindow()!=h&&!SetForegroundWindow(h))throw new InvalidOperationException("Windows refused foreground access");
     if(action is "focus" or "press"){
       CheckFrame(h,w);
       if(GetForegroundWindow()!=h||Volatile.Read(ref paused)!=0)throw new InvalidOperationException("Paused: you took over");
       if(action=="focus")return new{dispatched=true};
       var key=q.GetProperty("arg").GetString() switch{
         "Esc"=>27,"Home"=>36,"End"=>35,"PageUp"=>33,"PageDown"=>34,"Left"=>37,"Up"=>38,"Right"=>39,"Down"=>40,_=>0};
       if(key==0)throw new InvalidOperationException("Unsupported navigation key");
       // KEYBDINPUT shares the mouse union. Its first DWORD is wVk + zero scan, second is dwFlags.
       int ext=key==27?0:1;
       var upKey=new INPUT{type=1,x=key,y=ext|2};
       var pressed=SendInput(2,new[]{new INPUT{type=1,x=key,y=ext},upKey},Marshal.SizeOf<INPUT>());
       if(pressed==1)SendInput(1,new[]{upKey},Marshal.SizeOf<INPUT>());
       if(pressed!=2)throw new InvalidOperationException("Windows refused navigation key");
       return new{dispatched=true};
     }
     void Verify(){
       var n=(Node)PointInfo(h,w,q);
       if(n.id!=q.GetProperty("id").GetString()||n.name!=q.GetProperty("name").GetString()||n.automationId!=q.GetProperty("automationId").GetString()||!n.enabled||GetForegroundWindow()!=h)throw new InvalidOperationException("Target changed");
       if(Volatile.Read(ref paused)!=0)throw new InvalidOperationException("Paused: you took over");
     }
     int Map(int value,int axis)=>(int)Math.Round((value-GetSystemMetrics(axis)+0.5)*65536/GetSystemMetrics(axis+2));
     var move=new INPUT{x=Map(q.GetProperty("x").GetInt32(),76),y=Map(q.GetProperty("y").GetInt32(),77),flags=0xc001};
     void PauseAwareWait(int ms){
       for(int i=0;i<ms;i+=10){if(Volatile.Read(ref paused)!=0)throw new InvalidOperationException("Paused: you took over");Thread.Sleep(10);}
     }
     PauseAwareWait(100);Verify();
     if(SendInput(1,new[]{move},Marshal.SizeOf<INPUT>())!=1)throw new InvalidOperationException("Windows refused pointer move");
     GetCursorPos(out anchor);
     PauseAwareWait(80);Verify();
     if(anchor.x!=q.GetProperty("x").GetInt32()||anchor.y!=q.GetProperty("y").GetInt32())throw new InvalidOperationException("Pointer position changed");
     // One atomic pair. Never hold a key or mouse button between calls.
     var up=new INPUT{flags=4};
     uint sent=SendInput(2,new[]{new INPUT{flags=2},up},Marshal.SizeOf<INPUT>());
     if(sent==1)SendInput(1,new[]{up},Marshal.SizeOf<INPUT>());
     if(sent!=2)throw new InvalidOperationException("Windows refused click");
     return new{dispatched=true};
   }finally{PostThreadMessageW(tid,18,0,0);thread.Join();}
 }
}