using System.Text.RegularExpressions;
using Windows.Media.Ocr;
using Windows.Graphics.Imaging;
using System.Windows.Automation;
partial class Program {
 static Regex[] cues;
 static bool Sensitive(string text)=>cues.Any(r=>r.IsMatch(text??""));
 static void GuardField(AutomationElement target){
   var field=target.Current;
   if(field.IsPassword)throw new GuardStop("password_element");
   if(Sensitive(string.Join(" ",field.Name,field.HelpText,field.AutomationId,field.LabeledBy?.Current.Name)))
     throw new GuardStop("otp_or_payment");
   if(field.HasKeyboardFocus){
     var focused=AutomationElement.FocusedElement;
     if(focused==null||!Automation.Compare(target,focused))throw new GuardStop("wrong_target_window");
     if(focused.Current.IsPassword)throw new GuardStop("password_element");
   }
 }
 // Never serialize recognized words. Only a unique exact match leaves this function.
 static object Scan(SoftwareBitmap bitmap,Box b,string label){
   var engine=OcrEngine.TryCreateFromUserProfileLanguages();
   if(engine==null)throw new GuardStop("target_not_readable","OCR language unavailable");
   using var gray=SoftwareBitmap.Convert(bitmap,BitmapPixelFormat.Gray8);
   var result=engine.RecognizeAsync(gray).AsTask().GetAwaiter().GetResult();
   if(string.IsNullOrWhiteSpace(result.Text))throw new GuardStop("target_not_readable","No readable labels");
   if(Sensitive(Regex.Replace(result.Text,@"\s+"," ")))throw new GuardStop("ocr_cue");
   if(string.IsNullOrWhiteSpace(label))return null;
   var lines=result.Lines.Where(x=>string.Equals(x.Text.Trim(),label.Trim(),StringComparison.OrdinalIgnoreCase)).ToArray();
   if(lines.Length!=1||lines[0].Words.Count==0)return null;
   var r=lines[0].Words[0].BoundingRect;
   return new{x=b.left+(int)(r.X+r.Width/2),y=b.top+(int)(r.Y+r.Height/2)};
 }
}
