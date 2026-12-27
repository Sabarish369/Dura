const sensitiveSelector='[autocomplete*="cc-" i],input[name*="mfa" i],input[id*="mfa" i],input[id*="2fa" i],input[name*="totp" i],input[id^="otp" i],input[id*="-otp" i],input[id*="_otp" i],input[id="totp" i],input[name*="cardnumber" i],input[name*="card_number" i],input[name*="cvv" i],input[name*="cvc" i],input[aria-label*="card number" i],input[aria-label*="security code" i],input[aria-label*="authentication code" i],input[placeholder*="verification code" i],input[name="2fa" i],input[aria-label*="one-time code" i],input[aria-label*="verification code" i],input[name^="otp" i],input[name$="otp" i],input[name*="_otp" i],input[name*="-otp" i],input[name*="otp_" i],input[name*="otp-" i],input[name*="otpcode" i],input[name*="otpinput" i],input[name*="verification_code" i],input[type=password i],[autocomplete~="current-password" i],[autocomplete~="new-password" i],[autocomplete~="one-time-code" i]';
function displayed(el){
  if(!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
  const r=el.getBoundingClientRect();
  return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.left<innerWidth&&r.top<innerHeight;
}
function hasSensitiveField(root=document){
  for(const el of root.querySelectorAll(sensitiveSelector)){
    if(el===root.activeElement||displayed(el))return true;
  }
  for(const form of root.querySelectorAll('form[action*="payment" i],form[action*="checkout" i],form[action*="purchase" i]')){
    if([...form.querySelectorAll('input,button,select')].some(displayed))return true;
  }
  for(const el of root.querySelectorAll('button,[role=button],input[type=submit]')){
    if(displayed(el)&&/^(?:pay(?: now| with .+| [£€$₹].*)?|confirm (?:payment|purchase|transfer)|place (?:your )?order|submit payment|buy now|send money)$/i.test((el.getAttribute('aria-label')||el.innerText||el.value||'').trim()))return true;
  }
  for(const el of root.querySelectorAll('*'))if(el.shadowRoot&&hasSensitiveField(el.shadowRoot))return true;
  return false;
}

function loginForm(){
  const controls='input[type=email],input[autocomplete~=username],#identifierId,[data-identifier],form[action*="challenge"] button,form[action*="signin"] button';
  return [...document.querySelectorAll(controls)].some(displayed);
}
// Use the same predicates in both isolated worlds without exposing field values.
const source='const sensitiveSelector='+JSON.stringify(sensitiveSelector)+';'+displayed+'\n'+hasSensitiveField;
module.exports={source,displayed,loginForm};
