using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text.Json;
using System.Text.RegularExpressions;
using A=System.Windows.Automation.AutomationElement;
using System.Windows.Automation;
using Windows.Graphics.Capture;
using Windows.Graphics.Imaging;
using Windows.Storage.Streams;
using WinRT;

partial class Program {
 [DllImport("user32")]static extern bool EnumDisplayMonitors(IntPtr dc,IntPtr clip,MonitorVisitor visitor,IntPtr data);
 delegate bool MonitorVisitor(IntPtr monitor,IntPtr dc,ref Box rect,IntPtr data);
 [ComImport,Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IMonitorItem {
   IntPtr CreateForWindow(IntPtr h,ref Guid id);
   IntPtr CreateForMonitor(IntPtr monitor,ref Guid id);
 }
 static GraphicsCaptureItem MonitorItem(IntPtr monitor){
   var id=new Guid("79C3F95B-31F7-4EC2-A464-632EF5D30760");
   var raw=GraphicsCaptureItem.As<IMonitorItem>().CreateForMonitor(monitor,ref id);
   try{return GraphicsCaptureItem.FromAbi(raw);}finally{Marshal.Release(raw);}
 }
 static Box DesktopBounds(){
   int x=GetSystemMetrics(76),y=GetSystemMetrics(77);
   return new Box{left=x,top=y,right=x+GetSystemMetrics(78),bottom=y+GetSystemMetrics(79)};
 }
 static Dictionary<IntPtr,Box> Displays(){
   var result=new Dictionary<IntPtr,Box>();
   if(!EnumDisplayMonitors(0,0,(IntPtr h,IntPtr dc,ref Box r,IntPtr data)=>{result.Add(h,r);return true;},0)||result.Count==0)
     throw new GuardStop("target_not_readable","No available displays.");
   return result;
 }
 static bool Shell(IntPtr h)=>ClassName(h) is "Progman" or "WorkerW" or "Shell_TrayWnd" or "Shell_SecondaryTrayWnd";
 static bool OwnSurface(Window w)=>w.processName.Equals("Dura",StringComparison.OrdinalIgnoreCase)&&w.displayAffinity==17;
 record Surface(string hwnd,int pid,Box box,bool masked,bool shell,bool active,string processName);
 static List<Surface> Layout(){
   var list=new List<Surface>();
   bool failed=false;
   EnumWindows((h,_)=>{
     if(!IsWindowVisible(h)||IsIconic(h))return true;
     try{
       if(Cloak(h,14,out int flag,4)!=0)throw new GuardStop("target_not_readable");
       if(flag!=0)return true;
       if(!GetWindowRect(h,out var b))throw new GuardStop("target_not_readable");
       if(b.right<=b.left||b.bottom<=b.top)return true;
       var w=Info(h);
       if(OwnSurface(w))return true;
       bool shell=Shell(h)&&w.processName.Equals("explorer",StringComparison.OrdinalIgnoreCase);
       bool masked=w.blocked||!shell&&w.title.Length==0||
         Regex.IsMatch(w.processName,@"^(codex|chrome|vivaldi|dura|electron)$",RegexOptions.IgnoreCase);
       var process=w.processName;
       if(!masked){
         try{
           if(!shell){
             var content=Content(h,w);
             if(content!=h){
               var child=Info(content);
               if(child.blocked)throw new GuardStop("privacy_window_blocked");
               process=child.processName;
             }
           }
           Protect(A.FromHandle(h));
           foreach(var view in HostedViews(h))Protect(A.FromHandle(view));
         }catch{masked=true;}
       }
       list.Add(new Surface(w.hwnd,w.pid,b,masked,shell,w.active,masked?"":process));
     }catch{failed=true;return false;}
     return true;
   },0);
   if(failed)throw new GuardStop("target_not_readable","Windows could not verify the visible desktop.");
   return list;
 }
 static object DesktopPoint(JsonElement q,bool invoke){
   var p=new Pt{x=q.GetProperty("x").GetInt32(),y=q.GetProperty("y").GetInt32()};
   var h=GetAncestor(WindowFromPoint(p),2);
   if(h==0||!Shell(h)||h.ToString()!=q.GetProperty("target").GetString())throw new GuardStop("wrong_target_window");
   var w=Info(h);
   if(w.blocked||w.processName!="explorer"||w.pid!=q.GetProperty("pid").GetInt32())throw new GuardStop("privacy_window_blocked");
   Protect(A.FromHandle(h));
   var el=A.FromPoint(new System.Windows.Point(p.x,p.y));
   GuardField(el);
   var item=Read(el);
   if(!item.enabled||string.IsNullOrWhiteSpace(item.name)||!item.patterns.Contains("Invoke")||item.controlType is not ("Button" or "ListItem" or "MenuItem" or "Hyperlink"))
     throw new GuardStop("target_not_readable","This desktop item has no accessible action.");
   if(invoke){
     if(q.GetProperty("id").GetString()!=item.id||q.GetProperty("name").GetString()!=item.name||q.GetProperty("automationId").GetString()!=item.automationId||
        GetAncestor(WindowFromPoint(p),2)!=h||!Info(h).Equals(w))throw new GuardStop("wrong_target_window");
     ((InvokePattern)el.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
     return new{dispatched=true};
   }
   return item;
 }
 static void Mask(byte[] pixels,Box desktop,Box region){
   int width=desktop.right-desktop.left;
   int x1=Math.Max(0,region.left-desktop.left-8),x2=Math.Min(width,region.right-desktop.left+8);
   int y1=Math.Max(0,region.top-desktop.top-8),y2=Math.Min(desktop.bottom-desktop.top,region.bottom-desktop.top+8);
   if(x1>=x2||y1>=y2)return;
   for(int y=y1;y<y2;y++)Array.Clear(pixels,4*(y*width+x1),4*(x2-x1));
 }
 static void DesktopTest(){
   var desktop=new Box{left=-160,top=-50,right=160,bottom=50};
   var pixels=Enumerable.Repeat((byte)255,320*100*4).ToArray();
   Mask(pixels,desktop,new Box{left=-170,top=-35,right=-90,bottom=0});
   if(pixels[4*320*20]!=0||pixels[4*(320*20+150)]!=255||pixels[4*(320*99)]!=255)throw new Exception("Monitor mask mismatch");
   Mask(pixels,desktop,new Box{left=140,top=30,right=250,bottom=200});
   if(pixels[^1]!=0)throw new Exception("Monitor edge mismatch");
   Console.WriteLine("PASS negative desktop offsets and protected region clipping");
   foreach(var (h,b) in Displays()){
     var item=MonitorItem(h);
     if(item.Size.Width!=b.right-b.left||item.Size.Height!=b.bottom-b.top)throw new Exception("Display bounds mismatch");
   }
   Console.WriteLine("PASS Windows monitor bindings and physical geometry");
 }
 static Dictionary<IntPtr,WindowFeed> monitors=new();
 static object Metadata(List<Surface> windows)=>windows.Select(s=>new{s.hwnd,s.pid,s.masked,s.shell,s.active,s.processName,
   x=s.box.left,y=s.box.top,width=s.box.right-s.box.left,height=s.box.bottom-s.box.top});
 static object DesktopFrame(){
   var desktop=DesktopBounds();
   int width=desktop.right-desktop.left,height=desktop.bottom-desktop.top;
   if(width<=0||height<=0||(long)width*height>34000000)throw new GuardStop("target_not_readable","Desktop resolution is too large.");
   var displays=Displays();
   if(monitors.Count>0&&(displays.Count!=monitors.Count||displays.Any(p=>!monitors.TryGetValue(p.Key,out var feed)||!feed.Bounds.Equals(p.Value))))
     throw new GuardStop("wrong_target_window","Display configuration changed.");
   var before=Layout();
   var pixels=new byte[width*height*4];
   bool updated=false;
   try{
     foreach(var (h,b) in displays){
       bool first=!monitors.TryGetValue(h,out var source);
       if(first)monitors[h]=source=new WindowFeed(null,b,MonitorItem(h),sharedDevice??=Device());
       using var frame=source.Next(first);
       if(frame==null)continue;
       updated=true;
       int w=b.right-b.left,ht=b.bottom-b.top;
       if(frame.ContentSize.Width!=w||frame.ContentSize.Height!=ht||b.left<desktop.left||b.top<desktop.top||b.right>desktop.right||b.bottom>desktop.bottom)
         throw new GuardStop("wrong_target_window","Display geometry changed.");
       using var bitmap=SoftwareBitmap.CreateCopyFromSurfaceAsync(frame.Surface).AsTask().GetAwaiter().GetResult();
       var bytes=new byte[w*ht*4];
       try{
         bitmap.CopyToBuffer(bytes.AsBuffer());
         for(int row=0;row<ht;row++)System.Buffer.BlockCopy(bytes,row*w*4,pixels,((row+b.top-desktop.top)*width+b.left-desktop.left)*4,w*4);
       }finally{Array.Clear(bytes);}
     }
     if(!updated)return new{idle=true,windows=Metadata(before)};
     scanned.Clear();
     var after=Layout();
     if(!desktop.Equals(DesktopBounds()))throw new GuardStop("wrong_target_window");
     foreach(var s in before.Concat(after))if(s.masked||!after.Contains(s)||!before.Contains(s))Mask(pixels,desktop,s.box);
     using var image=SoftwareBitmap.CreateCopyFromBuffer(pixels.AsBuffer(),BitmapPixelFormat.Bgra8,width,height,BitmapAlphaMode.Ignore);
     using var stream=new InMemoryRandomAccessStream();
     var encoder=BitmapEncoder.CreateAsync(BitmapEncoder.PngEncoderId,stream).AsTask().GetAwaiter().GetResult();
     encoder.SetSoftwareBitmap(image);
     double scale=Math.Min(1,Math.Min(1920d/width,1080d/height));
     encoder.BitmapTransform.ScaledWidth=(uint)Math.Max(1,Math.Round(width*scale));
     encoder.BitmapTransform.ScaledHeight=(uint)Math.Max(1,Math.Round(height*scale));
     encoder.FlushAsync().AsTask().GetAwaiter().GetResult();
     stream.Seek(0);
     var decoder=BitmapDecoder.CreateAsync(stream).AsTask().GetAwaiter().GetResult();
     using var reduced=decoder.GetSoftwareBitmapAsync().AsTask().GetAwaiter().GetResult();
     Scan(reduced,desktop,null);
     using var reader=new DataReader(stream.GetInputStreamAt(0));
     var data=new byte[(int)stream.Size];
     reader.LoadAsync((uint)data.Length).AsTask().GetAwaiter().GetResult();
     reader.ReadBytes(data);
     return new{clean=true,image=data,rect=new{x=desktop.left,y=desktop.top,width,height,space="physical"},
       windows=Metadata(after)};
   }finally{Array.Clear(pixels);}
 }
}
