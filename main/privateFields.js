const sensitiveSelector='[autocomplete*="cc-" i],input[name*="mfa" i],input[id*="mfa" i],input[id*="2fa" i],input[name*="totp" i],input[id^="otp" i],input[id*="-otp" i],input[id*="_otp" i],input[id="totp" i],input[name*="cardnumber" i],input[name*="card_number" i],input[name*="cvv" i],input[name*="cvc" i],input[aria-label*="card number" i],input[aria-label*="security code" i],input[aria-label*="authentication code" i],input[placeholder*="verification code" i],input[name="2fa" i],input[aria-label*="one-time code" i],input[aria-label*="verification code" i],input[name^="otp" i],input[name$="otp" i],input[name*="_otp" i],input[name*="-otp" i],input[name*="otp_" i],input[name*="otp-" i],input[name*="otpcode" i],input[name*="otpinput" i],input[name*="verification_code" i],input[type=password i],[autocomplete~="current-password" i],[autocomplete~="new-password" i],[autocomplete~="one-time-code" i]';
function displayed(el){
  if(!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
  const r=el.getBoundingClientRect();
  return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.left<innerWidth&&r.top<innerHeight;
}
function privateTarget(el){
  if(!el)return false;
  const label=el.closest('label');
  if(label?.control?.matches(sensitiveSelector))return true;
  if(el.closest(sensitiveSelector))return true;
  const control=el.closest('input,textarea,select,button,[role=button],[role=textbox],[contenteditable]');
  if(!control)return false;
  if(control.closest('form[action*="payment" i],form[action*="checkout" i],form[action*="purchase" i]'))return true;
  if(control.matches('button,[role=button],input[type=submit]')){
    return /^(?:pay(?: now| with .+| [£€$₹].*)?|confirm (?:payment|purchase|transfer)|place (?:your )?order|submit payment|buy now|send money)$/i.test((control.getAttribute('aria-label')||control.innerText||control.getAttribute('value')||'').trim());
  }
  return /\b(?:password|passcode|otp|2fa|one[ -]?time code|verification code|card number|cvv|cvc|security code)\b/i.test(['aria-label','placeholder','name','id'].map(k=>control.getAttribute(k)).join(' '));
}
function hasSensitiveField(root=document,exposure=false){
  let active=root.activeElement;
  if(root===document&&window!==window.top&&!document.hasFocus()&&!exposure)return false;
  while(active){
    if(privateTarget(active))return true;
    active=active.shadowRoot?.activeElement;
  }
  if(!exposure)return false;
  // A whole-page accessibility tree or screenshot can reveal an unfocused value.
  for(const el of root.querySelectorAll('input,textarea,select,button,[contenteditable],[role=textbox],[role=button],'+sensitiveSelector)){
    if(privateTarget(el)&&el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return true;
  }
  for(const el of root.querySelectorAll('*'))if(el.shadowRoot&&hasSensitiveField(el.shadowRoot,true))return true;
  return false;
}

function loginForm(){
  const controls='input[type=email],input[autocomplete~=username],#identifierId,[data-identifier],form[action*="challenge"] button,form[action*="signin"] button';
  return [...document.querySelectorAll(controls)].some(displayed);
}
// Use the same predicates in both isolated worlds without exposing field values.
const source='const sensitiveSelector='+JSON.stringify(sensitiveSelector)+';'+displayed+'\n'+privateTarget+'\n'+hasSensitiveField;
module.exports={source,displayed,loginForm};
