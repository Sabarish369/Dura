using System;
using System.Runtime.InteropServices;
static class Volume {
 [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator {}
 [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface Devices {void Skip(); void GetDefaultAudioEndpoint(int flow,int role,out Device device);}
 [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface Device {void Activate(ref Guid id,uint ctx,IntPtr options,[MarshalAs(UnmanagedType.IUnknown)] out object obj);}
 [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface Endpoint {
   void Register();void Unregister();void Count();void SetDb();
   void SetScalar(float value,IntPtr ctx);void GetDb();void GetScalar(out float value);void A();void B();void C();void D();void SetMute([MarshalAs(UnmanagedType.Bool)]bool value,IntPtr ctx);void GetMute([MarshalAs(UnmanagedType.Bool)]out bool muted);
 }
 [DllImport("user32.dll")]static extern void keybd_event(byte key,byte scan,uint flags,UIntPtr extra);
 public static string Execute(string arg){
   Device d;object obj;var id=typeof(Endpoint).GUID;
   ((Devices)new Enumerator()).GetDefaultAudioEndpoint(0,1,out d);
   d.Activate(ref id,23,IntPtr.Zero,out obj);
   var endpoint=(Endpoint)obj;float read;
   if(arg=="probe"){endpoint.GetScalar(out read);return "READY";}
   if(arg.StartsWith("key:")){
     string[] a=arg.Split(':');int presses;
     if(a.Length!=3||!int.TryParse(a[2],out presses)||presses<1||presses>100)return "FAILED";
     byte key=byte.Parse(a[1]);if(key<173||key>179)return "FAILED";
     for(int i=0;i<presses;i++){keybd_event(key,0,1,UIntPtr.Zero);keybd_event(key,0,3,UIntPtr.Zero);System.Threading.Thread.Sleep(45);}
     return "OK";
   }
   if(arg=="read"){endpoint.GetScalar(out read);return Math.Round(read*100).ToString();}
   if(arg=="unmute"||arg=="mute"){
     bool muted;endpoint.SetMute(arg=="mute",IntPtr.Zero);endpoint.GetMute(out muted);return muted==(arg=="mute")?"OK":"FAILED";
   }
   int level;if(!int.TryParse(arg,out level)||level<0||level>100)return "FAILED";
   float target=level/100f;
   endpoint.SetScalar(target,IntPtr.Zero);endpoint.GetScalar(out read);
   return Math.Abs(read-target)<0.001?"OK":"FAILED";
 }
}