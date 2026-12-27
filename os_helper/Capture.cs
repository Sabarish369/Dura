using System.Runtime.InteropServices;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using Windows.Graphics.Imaging;
using Windows.Storage.Streams;
using System.Windows.Automation;
using WinRT;
partial class Program {
 [ComImport,Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IItem {IntPtr CreateForWindow(IntPtr h,ref Guid id);}
 [DllImport("d3d11")] static extern int D3D11CreateDevice(IntPtr a,int driver,IntPtr s,uint flags,IntPtr levels,uint count,uint sdk,out IntPtr dev,out int level,out IntPtr ctx);
 [DllImport("d3d11")] static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgi,out IntPtr device);
 [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(IntPtr h,int attr,out Box b,int bytes);
 [DllImport("user32")]static extern bool IsIconic(IntPtr h);
 [StructLayout(LayoutKind.Sequential)]struct Box{public int left,top,right,bottom;}
 static Box CheckFrame(IntPtr h,Window prior){
   var w=Info(h);
   if(w.blocked)throw new GuardStop("privacy_window_blocked");
   if(w.blocked||w.title.Length==0||w.title!=prior.title||w.pid!=prior.pid||IsIconic(h)||!IsWindowVisible(h)||DwmGetWindowAttribute(h,9,out var box,16)!=0)throw new InvalidOperationException("Paused: your turn");
   Protect(AutomationElement.FromHandle(h));return box;
 }
 static IDirect3DDevice Device(){
   IntPtr dev=0,ctx=0,dxgi=0,p=0;
   try{
     if(D3D11CreateDevice(0,1,0,32,0,0,7,out dev,out _,out ctx)<0)
       Marshal.ThrowExceptionForHR(D3D11CreateDevice(0,5,0,32,0,0,7,out dev,out _,out ctx));
     var id=new Guid("54EC77FA-1377-44E6-8C32-88FD5F44C84C");
     Marshal.ThrowExceptionForHR(Marshal.QueryInterface(dev,ref id,out dxgi));
     Marshal.ThrowExceptionForHR(CreateDirect3D11DeviceFromDXGIDevice(dxgi,out p));
     return MarshalInterface<IDirect3DDevice>.FromAbi(p);
   }finally{foreach(var ptr in new[]{dev,ctx,dxgi,p})if(ptr!=0)Marshal.Release(ptr);}
 }
 static object PointInfo(IntPtr h,Window w,System.Text.Json.JsonElement q){
   var b=CheckFrame(h,w);var rect=q.GetProperty("rect");
   var x=q.GetProperty("x").GetInt32();var y=q.GetProperty("y").GetInt32();
   if(b.left!=rect.GetProperty("x").GetInt32()||b.top!=rect.GetProperty("y").GetInt32()||b.right-b.left!=rect.GetProperty("width").GetInt32()||b.bottom-b.top!=rect.GetProperty("height").GetInt32()||x<b.left||x>=b.right||y<b.top||y>=b.bottom||GetAncestor(WindowFromPoint(new Pt{x=x,y=y}),2)!=h)throw new InvalidOperationException("Target moved or covered");
   return Read(AutomationElement.FromPoint(new System.Windows.Point(x,y)));
 }
 static IDirect3DDevice sharedDevice;
 static object Capture(IntPtr h,Window w,int max,System.Text.Json.JsonElement q){
   if(!GraphicsCaptureSession.IsSupported())throw new InvalidOperationException("Windows Graphics Capture unavailable");
   var device=sharedDevice??=Device();
   var id=new Guid("79C3F95B-31F7-4EC2-A464-632EF5D30760");
   var raw=GraphicsCaptureItem.As<IItem>().CreateForWindow(h,ref id);
   GraphicsCaptureItem item;
   try{item=GraphicsCaptureItem.FromAbi(raw);}finally{Marshal.Release(raw);}
   using var pool=Direct3D11CaptureFramePool.CreateFreeThreaded(device,DirectXPixelFormat.B8G8R8A8UIntNormalized,1,item.Size);
   using var session=pool.CreateCaptureSession(item);
   session.IsCursorCaptureEnabled=false;
   var b=CheckFrame(h,w);
   var arrived=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
   pool.FrameArrived+=(sender,args)=>arrived.TrySetResult(true);
   session.StartCapture();
   if(!arrived.Task.Wait(2000))throw new InvalidOperationException("Window capture timed out");
   using var frame=pool.TryGetNextFrame()??throw new InvalidOperationException("Window capture unavailable");
   session.Dispose();
   var width=b.right-b.left;var height=b.bottom-b.top;
   if(width<=0||height<=0||!CheckFrame(h,w).Equals(b)||width!=frame.ContentSize.Width||height!=frame.ContentSize.Height)throw new InvalidOperationException("Window bounds changed");
   using var bitmap=SoftwareBitmap.CreateCopyFromSurfaceAsync(frame.Surface).AsTask().GetAwaiter().GetResult();
   var label=q.TryGetProperty("label",out var l)?l.GetString():null;
   var point=Scan(bitmap,b,label);
   if(!CheckFrame(h,w).Equals(b))throw new GuardStop("wrong_target_window");
   if(q.TryGetProperty("localOnly",out var local)&&local.GetBoolean())
     return new {clean=true,point,rect=new{x=b.left,y=b.top,width,height,space="physical"}};
   using var stream=new InMemoryRandomAccessStream();
   var encoder=BitmapEncoder.CreateAsync(BitmapEncoder.PngEncoderId,stream).AsTask().GetAwaiter().GetResult();
   encoder.SetSoftwareBitmap(bitmap);
   encoder.BitmapTransform.ScaledWidth=(uint)Math.Min(width,Math.Clamp(max,1,1024));
   encoder.BitmapTransform.ScaledHeight=(uint)Math.Max(1,Math.Round(height*(double)encoder.BitmapTransform.ScaledWidth/width));
   encoder.FlushAsync().AsTask().GetAwaiter().GetResult();
   using var reader=new DataReader(stream.GetInputStreamAt(0));
   var bytes=new byte[(int)stream.Size];reader.LoadAsync((uint)bytes.Length).AsTask().GetAwaiter().GetResult();reader.ReadBytes(bytes);
   if(!CheckFrame(h,w).Equals(b))throw new InvalidOperationException("Paused: your turn");
   return new {clean=true,image=bytes,rect=new{x=b.left,y=b.top,width,height,space="physical"}};
 }
}