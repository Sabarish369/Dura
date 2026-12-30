using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Text.Json;
using System.Windows.Automation;
partial class Program {
 [DllImport("user32")]static extern uint MapVirtualKeyW(uint key,uint mode);
 static long Pack(Pt p)=>((long)p.y<<32)|(uint)p.x;
 static void ReportTakeover(bool key){
   ThreadPool.QueueUserWorkItem(_=>Console.WriteLine(JsonSerializer.Serialize(new{type="takeover",kind=key?"key":"mouse",t=Stopwatch.GetTimestamp()})));
 }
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
   var action=q.GetProperty("action").GetString();if(action is not ("click" or "focus" or "press" or "type" or "wheel"))throw new InvalidOperationException("Unsupported drive action");
   var threshold=Math.Clamp(q.GetProperty("threshold").GetInt32(),0,64);
   int paused=0;uint tid=0;bool ready=false;
   using var started=new ManualResetEventSlim();
   if(!GetCursorPos(out Pt anchor))throw new InvalidOperationException("Cursor unavailable");
   var original=anchor;
   long position=Pack(anchor);
   IntPtr Filter(bool key,int code,IntPtr m,IntPtr ptr){
     if(code>=0&&(!key||(int)m is 256 or 260)){
       var kind=key?"key":(int)m==512?"move":"mouse";
       double delta=0;
       var packed=Interlocked.Read(ref position);
       if(kind=="move")delta=Math.Sqrt(Math.Pow(Marshal.ReadInt32(ptr)-(int)packed,2)+Math.Pow(Marshal.ReadInt32(ptr,4)-(int)(packed>>32),2));
       if(isPhysicalInput(kind,Marshal.ReadInt32(ptr,key?8:12),delta,threshold)&&Interlocked.Exchange(ref paused,1)==0)
         ReportTakeover(key);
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
     if(!started.Wait(1500)||!ready)throw new InvalidOperationException("Input monitoring unavailable");
     bool desktopKey=q.GetProperty("op").GetString()=="desktopKey";
     if(GetForegroundWindow()!=h&&(desktopKey||!SetForegroundWindow(h)))throw new InvalidOperationException("Windows refused foreground access");
     void CheckInput(){
       if(GetForegroundWindow()!=h||Volatile.Read(ref paused)!=0)throw new InvalidOperationException("Paused: you took over");
     }
     void RestorePointer(Pt expected){
       if(Volatile.Read(ref paused)!=0||!GetCursorPos(out var actual)||Pack(actual)!=Pack(expected)||GetForegroundWindow()!=h)return;
       if(GetSystemMetrics(78)<=0||GetSystemMetrics(79)<=0)return;
       int Axis(int v,int axis)=>(int)Math.Round((v-GetSystemMetrics(axis)+0.5)*65536/GetSystemMetrics(axis+2));
       var restore=new INPUT{x=Axis(original.x,76),y=Axis(original.y,77),flags=0xc001};
       // A failed restore must never cause a retry of the click.
       SendInput(1,new[]{restore},Marshal.SizeOf<INPUT>());
     }
     if(action!="click"){
       var frame=desktopKey?DesktopBounds():CheckFrame(h,w);
       CheckInput();
       if(action=="focus")return new{dispatched=true};
       var arg=q.GetProperty("arg").GetString();
       if(action=="wheel"){
         if(arg is not ("up" or "down"))throw new InvalidOperationException("Invalid scroll");
         if(!GetCursorPos(out var pt))throw new InvalidOperationException("Cursor unavailable");
         bool moved=GetAncestor(WindowFromPoint(pt),2)!=h;
         if(moved){
           int Axis(int v,int axis)=>(int)Math.Round((v-GetSystemMetrics(axis)+0.5)*65536/GetSystemMetrics(axis+2));
           var center=new Pt{x=(frame.left+frame.right)/2,y=(frame.top+frame.bottom)/2};
           if(GetAncestor(WindowFromPoint(center),2)!=h)throw new GuardStop("wrong_target_window");
           CheckInput();
           var centerMove=new INPUT{x=Axis(center.x,76),y=Axis(center.y,77),flags=0xc001};
           if(SendInput(1,new[]{centerMove},Marshal.SizeOf<INPUT>())!=1)throw new InvalidOperationException("Move failed");
           if(!GetCursorPos(out pt))throw new InvalidOperationException("Cursor unavailable");
           Interlocked.Exchange(ref position,Pack(pt));
           Thread.Sleep(100);
           Interlocked.Exchange(ref position,Pack(center));
         }
         CheckInput();
         if(!GetCursorPos(out pt)||GetAncestor(WindowFromPoint(pt),2)!=h)throw new GuardStop("wrong_target_window");
         var wheel=new INPUT{mouse=new MouseData{flags=0x0800,data=unchecked((uint)(arg=="up"?360:-360))}};
         var scrolled=SendInput(1,new[]{wheel},Marshal.SizeOf<INPUT>())==1;
         if(moved)RestorePointer(pt);
         return new{dispatched=scrolled};
       }
       void SendPair(INPUT down,INPUT up){
         CheckInput();
         uint count=SendInput(2,new[]{down,up},Marshal.SizeOf<INPUT>());
         if(count==1)SendInput(1,new[]{up},Marshal.SizeOf<INPUT>());
         if(count!=2)throw new InvalidOperationException("Windows refused keyboard input");
       }
       if(desktopKey){
         if(action!="press"||arg is not ("Win" or "Win+D" or "Alt+Tab")||Info(h).blocked)throw new GuardStop("wrong_target_window");
         var current=AutomationElement.FocusedElement;
         if(current!=null)GuardField(current);
         CheckInput();
         INPUT Shortcut(int v,bool up)=>new INPUT{type=1,x=v|((int)MapVirtualKeyW((uint)v,0)<<16),y=(v==91?1:0)|(up?2:0)};
         int modifierKey=arg=="Alt+Tab"?18:91;
         if(arg=="Win")SendPair(Shortcut(91,false),Shortcut(91,true));
         else{
           int next=arg=="Win+D"?68:9;
           var keys=new[]{Shortcut(modifierKey,false),Shortcut(next,false),Shortcut(next,true),Shortcut(modifierKey,true)};
           uint count=SendInput(4,keys,Marshal.SizeOf<INPUT>());
           if(count!=4){
             if(count==2)SendInput(1,new[]{keys[2]},Marshal.SizeOf<INPUT>());
             if(count>0)SendInput(1,new[]{keys[3]},Marshal.SizeOf<INPUT>());
             throw new InvalidOperationException("Incomplete shortcut");
           }
         }
         return new{dispatched=true};
       }
       var focused=AutomationElement.FocusedElement;
       if(focused==null)throw new GuardStop("wrong_target_window");
       GuardField(focused);
       void CheckFocus(){
         CheckInput();
         if(!q.TryGetProperty("focusId",out var expected)||expected.GetString()!=Id(focused)||
            !focused.Current.HasKeyboardFocus||!Automation.Compare(focused,AutomationElement.FocusedElement))
           throw new GuardStop("focus_changed","The intended control lost focus.");
         var top=focused;
         for(int i=0;i<MaxTreeDepth&&top!=null;i++){
           var handle=(IntPtr)top.Current.NativeWindowHandle;
           if(handle!=0&&GetAncestor(handle,2)==h)return;
           top=TreeWalker.RawViewWalker.GetParent(top);
         }
         throw new GuardStop("wrong_target_window");
       }
       CheckFocus();
       if(action=="type"){
         if(string.IsNullOrEmpty(arg)||arg.Length>512||arg.Any(char.IsControl))throw new InvalidOperationException("Invalid text");
         var role=focused.Current.ControlType;
         if(role!=ControlType.Edit&&role!=ControlType.Document&&!focused.TryGetCurrentPattern(ValuePattern.Pattern,out _))
           throw new InvalidOperationException("Focus an editable control first");
         var before=ReadText(focused);
         foreach(char ch in arg){
           CheckInput();
           if(!focused.Current.HasKeyboardFocus||!Automation.Compare(focused,AutomationElement.FocusedElement))throw new GuardStop("wrong_target_window");
           GuardField(focused);
           SendPair(new INPUT{type=1,x=ch<<16,y=4},new INPUT{type=1,x=ch<<16,y=6});
         }
         return VerifyText(focused,before,arg,false,CheckFocus);
       }
       int vk=arg switch{"Esc"=>27,"Home"=>36,"End"=>35,"PageUp"=>33,"PageDown"=>34,"Left"=>37,"Up"=>38,"Right"=>39,"Down"=>40,"Enter"=>13,"Ctrl+F"=>70,"Win"=>91,"Alt+Tab"=>9,_=>0};
       if(vk==0)throw new InvalidOperationException("Unsupported navigation key");
       INPUT Key(int v,bool upFlag)=>new INPUT{type=1,x=v|((int)MapVirtualKeyW((uint)v,0)<<16),y=((v>=33&&v<=40)||v==91?1:0)|(upFlag?2:0)};
       int modifier=arg=="Ctrl+F"?17:arg=="Alt+Tab"?18:0;
       if(modifier==0)SendPair(Key(vk,false),Key(vk,true));
       else{
         CheckInput();
         var keys=new[]{Key(modifier,false),Key(vk,false),Key(vk,true),Key(modifier,true)};
         uint count=SendInput(4,keys,Marshal.SizeOf<INPUT>());
         if(count!=4){
           if(count==2)SendInput(1,new[]{keys[2]},Marshal.SizeOf<INPUT>());
           if(count>0)SendInput(1,new[]{keys[3]},Marshal.SizeOf<INPUT>());
           throw new InvalidOperationException("Incomplete shortcut");
         }
       }
       return new{dispatched=true};
     }
     void Verify(){
       var n=(Node)PointInfo(h,w,q);
       if(n.id!=q.GetProperty("id").GetString()||n.name!=q.GetProperty("name").GetString()||n.automationId!=q.GetProperty("automationId").GetString()||!n.enabled||GetForegroundWindow()!=h)throw new InvalidOperationException("Target changed");
       if(Volatile.Read(ref paused)!=0)throw new InvalidOperationException("Paused: you took over");
     }
     if(GetSystemMetrics(78)<=0||GetSystemMetrics(79)<=0)throw new InvalidOperationException("Invalid desktop dimensions");
     int Map(int value,int axis)=>(int)Math.Round((value-GetSystemMetrics(axis)+0.5)*65536/GetSystemMetrics(axis+2));
     var move=new INPUT{x=Map(q.GetProperty("x").GetInt32(),76),y=Map(q.GetProperty("y").GetInt32(),77),flags=0xc001};
     void PauseAwareWait(int ms){
       for(int i=0;i<ms;i+=10){if(Volatile.Read(ref paused)!=0)throw new InvalidOperationException("Paused: you took over");Thread.Sleep(10);}
     }
     PauseAwareWait(100);Verify();
     if(SendInput(1,new[]{move},Marshal.SizeOf<INPUT>())!=1)throw new InvalidOperationException("Windows refused pointer move");
     if(!GetCursorPos(out anchor))throw new InvalidOperationException("Cursor unavailable");
     Interlocked.Exchange(ref position,Pack(anchor));
     PauseAwareWait(80);Verify();
     if(!GetCursorPos(out var actual)||Math.Abs(actual.x-q.GetProperty("x").GetInt32())>2||Math.Abs(actual.y-q.GetProperty("y").GetInt32())>2||GetAncestor(WindowFromPoint(actual),2)!=h||GetForegroundWindow()!=h||Volatile.Read(ref paused)!=0)throw new InvalidOperationException("Pointer position changed");
     // One atomic pair. Never hold a key or mouse button between calls.
     bool secondary=q.TryGetProperty("rightClick",out var right)&&right.ValueKind==JsonValueKind.True;
     bool swapped=(GetSystemMetrics(23)!=0)^secondary;
     var down=new INPUT{flags=swapped?8u:2u};
     var up=new INPUT{flags=swapped?16u:4u};
     uint sent=SendInput(2,new[]{down,up},Marshal.SizeOf<INPUT>());
     if(sent==1)SendInput(1,new[]{up},Marshal.SizeOf<INPUT>());
     if(sent!=2)throw new InvalidOperationException("Windows refused click");
     if(q.TryGetProperty("doubleClick",out var twice)&&twice.GetBoolean()){
       PauseAwareWait(45);Verify();
       if(!GetCursorPos(out var second)||Math.Abs(second.x-actual.x)>2||Math.Abs(second.y-actual.y)>2)throw new GuardStop("wrong_target_window");
       sent=SendInput(2,new[]{down,up},Marshal.SizeOf<INPUT>());
       if(sent==1)SendInput(1,new[]{up},Marshal.SizeOf<INPUT>());
       if(sent!=2)throw new InvalidOperationException("Second click refused");
     }
     RestorePointer(actual);
     return new{dispatched=true};
   }finally{PostThreadMessageW(tid,18,0,0);thread.Join(500);}
 }
}