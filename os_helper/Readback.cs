using System.Diagnostics;
using System.Windows.Automation;
using A=System.Windows.Automation.AutomationElement;

partial class Program {
 // Field contents stay in this process. Only a verification status leaves it.
 static string ReadText(A target){
   GuardField(target);
   string text;
   if(target.TryGetCurrentPattern(ValuePattern.Pattern,out var value)){
     var v=(ValuePattern)value;
     if(v.Current.IsReadOnly)throw new GuardStop("unverified_input","The field is read-only.");
     text=v.Current.Value;
   }else if(target.TryGetCurrentPattern(TextPattern.Pattern,out var doc)){
     text=((TextPattern)doc).DocumentRange.GetText(4097);
   }else throw new GuardStop("unverified_input","The field cannot be read back safely.");
   if(text==null||text.Length>4096)throw new GuardStop("unverified_input","The field is too long to verify safely.");
   return text.Replace("\r\n","\n").TrimEnd('\r','\n');
 }
 static int Occurrences(string text,string needle){
   int count=0;
   for(int i=0;(i=text.IndexOf(needle,i,StringComparison.Ordinal))>=0;i+=needle.Length)count++;
   return count;
 }
 static string TextResult(string before,string after,string typed,bool exact){
   if(before==after)return "unchanged";
   if(exact)return after==typed?"verified":"unverified_input";
   // A previous copy of the same text cannot prove delivery of a new one.
   return Occurrences(after,typed)>Occurrences(before,typed)?"verified":"unverified_input";
 }
 static object VerifyText(A target,string before,string typed,bool exact,Action check){
   var timer=Stopwatch.StartNew();
   var status="unchanged";
   try{
     do{
       check();
       status=TextResult(before,ReadText(target),typed,exact);
       if(status=="verified")return new{dispatched=true,verified=true};
       Thread.Sleep(timer.ElapsedMilliseconds<300?40:90);
     }while(timer.ElapsedMilliseconds<1250);
   }catch(GuardStop){throw;}
    catch(Exception){status="unverified_input";}
   return new{dispatched=true,verified=false,reasonCode=status=="unchanged"?"type_not_delivered":"unverified_input"};
 }
 static void TestReadback(){
   if(TextResult("Old","Old","Old",false)!="unchanged"||
      TextResult("Old","Old!","Old",false)!="unverified_input"||
      TextResult("Old","OldOld","Old",false)!="verified"||
      TextResult("","A🌍","A🌍",true)!="verified"||
      TextResult("","AB","A",true)!="unverified_input"||
      TextResult("","autocorrect","typed",false)!="unverified_input")
     throw new Exception("Readback check failed");
   Console.WriteLine("PASS bounded text comparison, repeated content and Unicode");
 }
}
