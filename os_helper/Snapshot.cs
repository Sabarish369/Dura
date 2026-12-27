using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;
using A=System.Windows.Automation.AutomationElement;
partial class Program {
 [DllImport("user32")]static extern bool EnumChildWindows(IntPtr h,Visitor cb,IntPtr arg);
 [DllImport("user32",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder b,int n);
 static string ClassName(IntPtr h){var b=new StringBuilder(256);GetClassName(h,b,b.Capacity);return b.ToString();}
 static IntPtr Content(IntPtr h,Window w){
   if(ClassName(h) is "Progman" or "WorkerW" or "Shell_TrayWnd" or "Shell_SecondaryTrayWnd")throw new InvalidOperationException("Wrong target window");
   if(w.processName!="ApplicationFrameHost")return h;
   IntPtr found=0;
   EnumChildWindows(h,(c,unused)=>{
     if(!IsWindowVisible(c))return true;
     GetWindowThreadProcessId(c,out int pid);
     try{using var p=Process.GetProcessById(pid);if(p.ProcessName=="SystemSettings"&&!Elevated(pid)){found=c;return false;}}catch{}
     return true;
   },0);
   if(found==0&&w.title=="Settings")throw new InvalidOperationException("Wrong target window");
   return found==0?h:found;
 }
 static readonly Dictionary<string,AutomationProperty> available=new(){
   ["Scroll"]=A.IsScrollPatternAvailableProperty,["Invoke"]=A.IsInvokePatternAvailableProperty,["Value"]=A.IsValuePatternAvailableProperty,
   ["Toggle"]=A.IsTogglePatternAvailableProperty,["ExpandCollapse"]=A.IsExpandCollapsePatternAvailableProperty,
   ["Selection"]=A.IsSelectionPatternAvailableProperty,["Select"]=A.IsSelectionItemPatternAvailableProperty,
   ["Window"]=A.IsWindowPatternAvailableProperty,["Text"]=A.IsTextPatternAvailableProperty,["set_range"]=A.IsRangeValuePatternAvailableProperty
 };
 static Node Cached(A el){
   var c=el.Cached;
   if(c.IsPassword)throw new GuardStop("password_element");
   var type=c.ControlType?.ProgrammaticName?.Split('.').Last()??"Unknown";
   var name=type is "Edit" or "Document"?"":c.Name??"";
   var r=c.BoundingRectangle;
   object Prop(AutomationProperty p)=>el.GetCachedPropertyValue(p,true);
   var p=available.Where(x=>Prop(x.Value) is true).Select(x=>x.Key).ToList();
   if(Prop(ValuePattern.IsReadOnlyProperty) is true)p.Remove("Value");
   string state=p.Contains("Toggle")?Prop(TogglePattern.ToggleStateProperty).ToString():
     p.Contains("Select")?(Prop(SelectionItemPattern.IsSelectedProperty) is true?"Selected":"Unselected"):
     p.Contains("ExpandCollapse")?Prop(ExpandCollapsePattern.ExpandCollapseStateProperty).ToString():"";
   double? value=null,min=null,max=null;
   if(type=="Slider"&&p.Contains("set_range")&&Prop(RangeValuePattern.IsReadOnlyProperty) is false&&
      Prop(RangeValuePattern.ValueProperty) is double v&&Prop(RangeValuePattern.MinimumProperty) is double lo&&Prop(RangeValuePattern.MaximumProperty) is double hi&&double.IsFinite(v)&&double.IsFinite(lo)&&double.IsFinite(hi)){
      value=v;min=lo;max=hi;state=$"{{value: {v}, min: {lo}, max: {hi}}}";
   }else p.Remove("set_range");
   return new(string.Join(".", (int[])Prop(A.RuntimeIdProperty)),name[..Math.Min(180,name.Length)],type,c.AutomationId,r.IsEmpty?[]:[r.X,r.Y,r.Width,r.Height],p.ToArray(),state,c.IsEnabled,value,min,max);
 }
 static bool WalkLimited<T>(T root,Func<T,IEnumerable<T>> children,Action<T> visit,Stopwatch clock){
   bool truncated=false;int count=0;
   void Walk(T parent,int depth){
     foreach(var el in children(parent)){
       if(depth>8){truncated=true;return;}
       if(count>=500||clock.ElapsedMilliseconds>=400){truncated=true;return;}
       count++;visit(el);Walk(el,depth+1);
     }
   }
   Walk(root,1);return truncated;
 }
 static void Fixture(){
   int count=0;var clock=Stopwatch.StartNew();
   bool truncated=WalkLimited(0,i=>i==0?Enumerable.Range(1,2000):Enumerable.Empty<int>(),i=>count++,clock);
   if(!truncated||count!=500||clock.ElapsedMilliseconds>=400)throw new Exception("Tree cap failed");
   Console.WriteLine($"PASS 2000 mock nodes, {count} retained, truncated, {clock.ElapsedMilliseconds} ms");
 }
 static object Snapshot(A root,Window w,IntPtr content,Stopwatch clock){
   cache.Clear();bound=null;
   var resolve_window=clock.ElapsedMilliseconds;
   var req=new CacheRequest{TreeScope=TreeScope.Subtree,TreeFilter=new AndCondition(Automation.ControlViewCondition,new PropertyCondition(A.IsOffscreenProperty,false))};
   foreach(var p in new[]{A.NameProperty,A.AutomationIdProperty,A.RuntimeIdProperty,A.IsPasswordProperty,A.IsOffscreenProperty,A.IsEnabledProperty,A.ControlTypeProperty,A.BoundingRectangleProperty,ValuePattern.IsReadOnlyProperty,TogglePattern.ToggleStateProperty,SelectionItemPattern.IsSelectedProperty,ExpandCollapsePattern.ExpandCollapseStateProperty,RangeValuePattern.MinimumProperty,RangeValuePattern.MaximumProperty,RangeValuePattern.ValueProperty,RangeValuePattern.IsReadOnlyProperty}.Concat(available.Values))req.Add(p);
   if(root.Current.IsPassword)throw new GuardStop("password_element");
   var tree=root.GetUpdatedCache(req);
   var build_cache=clock.ElapsedMilliseconds-resolve_window;
   var truncated=WalkLimited(tree,parent=>parent.CachedChildren?.Cast<A>()??Enumerable.Empty<A>(),el=>{
     var n=Cached(el);if(n.rect.Length>0||n.patterns.Length>0)cache[n.id]=(el,n);
   },clock);
   bound=w;
   var nodes=cache.Values.Select(v=>v.data).ToArray();
   var serialize=clock.ElapsedMilliseconds-build_cache-resolve_window;
   return new {window=w,nodes,truncated,line=truncated?"(truncated)":"",reasonCode=nodes.Length==0?(truncated?"uia_timeout":"uia_empty"):null,
     target=new{hwnd=content.ToString(),processName=content==IntPtr.Parse(w.hwnd)?w.processName:"SystemSettings",className=ClassName(content)},timings=new{resolve_window,build_cache,serialize}};
 }
}