const {AsyncLocalStorage}=require('async_hooks');
const scope=new AsyncLocalStorage();
const advice={
 vision_no_action:'No safe action was selected. Name the app and the control you want to use.',
 vision_clarification:'The target is unclear. Name one visible control.',
 vision_invalid_reply:'The vision planner returned an unsupported action.',
 vision_unverified:'The screen changed, but Dura could not verify the requested result. Check the app before retrying.',
 vision_navigation_unavailable:'No accessible control accepted the requested navigation.',
 vision_target_changed:'The app changed before dispatch. Select the control again.',
 action_not_authorized:'The proposed action did not match the requested control.',

 existing_text:'The field already contains text. Nothing was overwritten.',
 ambiguous_control:'Choose one uniquely named control.',
 invalid_text:'Enter a single line of text.',
 unverified_input:'Inspect the intended field before retrying.',
 type_not_delivered:'The target field did not change. Check the app before retrying.',
 stale_plan:'The screen changed while planning. Review the current window.',
 focus_changed:'The intended control lost focus. Check the active window.',
 number_unavailable:'Show numbers again and choose a displayed number.',
 stale_numbers:'The controls changed. Show numbers again.',
 foreground_unavailable:'Bring the app forward or name it explicitly.',
 ambiguous_window:'Bring one matching window forward.',
 control_not_found:'No matching accessible control. Try Show numbers.',
 control_covered:'Bring the control into view.',
 control_changed:'The app changed before the action. Inspect the control again.',
 overlay_failed:'Could not display the target marker.',
 effect_unverified:'Check the app before retrying. The action may have already run.',
 user_stop:'The user stopped the action.',
 helper_start_failed:'Check the Windows helper runtime.',app_not_found:'Check the installed app name.',
 app_crashed:'The app process exited. Open it manually and retry.',
 window_hidden_unrecoverable:'Show the app on this desktop and retry.',
 launch_denied:'Windows denied the launch.',launch_window_timeout:'Open the app and retry.',
 window_not_matched:'Focus one matching app window.',
 privacy_window_blocked:'This target window is protected.',
 gate_classifier_error:'Window classifier failed. Retry the action.',
 target_not_readable:'The target controls could not be read.',
 ocr_cue:'A private field was detected locally.',
 action_confirmation:'Confirm the requested action.',
 privacy_unclassified_sensitive:'The target could not be classified safely. Finish the private step.',
 password_element:'Enter the password privately.',otp_or_payment:'Finish verification or payment privately.',
 elevated_window:'Use a non-administrator window.',secure_desktop:'Finish the Windows security prompt.',
 uia_empty:'No accessible controls found. Show the target control.',
 uia_timeout:'Windows controls timed out. Wait for the page to load.',
 wrong_target_window:'Focus the intended app.',needs_cursor_control:'Allow cursor control or use the control manually.',
 vlm_disabled:'Visual control is disabled.',helper_error:'Check the Windows accessibility helper.',
 planner_unavailable:'Desktop planner unavailable. Check the Gemini key and planner setting.',
 gate_classifier_missing:'The requested action could not be classified.',user_denied:'The action was declined.',other:'Check the current window.'
};
function code(error='',c={}){
 const w=c.window||c;
 if(/no verified action available|no verified desktop change/i.test(error))return 'vision_no_action';
 if(/next target is unclear/i.test(error))return 'vision_clarification';
 if(/unverified navigation step|no accessible scroll area/i.test(error))return 'vision_navigation_unavailable';
 if(/screen changed|window changed|target moved|control changed/i.test(error))return 'vision_target_changed';
 if(/check the app before retrying|uncertain|could not verify/i.test(error))return 'effect_unverified';
 if(/control not available in this mode|allow cursor control/i.test(error))return 'needs_cursor_control';
 if(/unrequested key|action mismatch|not authorized/i.test(error))return 'action_not_authorized';
 if(w.secureDesktop||w.isSecureDesktop||/secure desktop/i.test(error))return 'secure_desktop';
 if(w.elevated||w.isElevated||/admin windows/i.test(error))return 'elevated_window';
 if(c.element?.isPassword||w.hasPassword||c.isPassword||/password/i.test(error))return 'password_element';
 if(c.otp||c.payment||w.otp||w.payment||w.isOTP||w.isPayment)return 'otp_or_payment';
 for(const [r,k] of [[/planner|desktop planning/,'planner_unavailable'],[/timed out|uia_timeout/,'uia_timeout'],[/no matching|uia_empty/,'uia_empty'],[/declined/,'user_denied'],[/cursor control/,'needs_cursor_control'],[/target|intended window/,'wrong_target_window'],[/(?:visual|vlm).*disabled/,'vlm_disabled'],[/helper|windows uia/,'helper_error'],[/declined|took over/,'user_denied'],[/classifier|untrusted/,'gate_classifier_missing']])if(r.test(String(error).toLowerCase()))return k;
 if(c.sensitive||c.locked)return 'privacy_unclassified_sensitive';
 if(w.blocked)return 'privacy_window_blocked';
 if(/paused: your turn/i.test(error))return 'target_not_readable';
 return c.sensitive||c.locked?'privacy_unclassified_sensitive':'other';
}
function processName(s){return /^[a-z0-9_.-]{1,50}(?:\.exe)?$/i.test(s||'')?s.replace(/\.exe$/i,'')+'.exe':'unknown'}
function record(event){scope.getStore()?.log?.append('model_turn',event)}
const rules={
 ocr_cue:'local OCR detected a private field',
 otp_or_payment:'the control requests verification or payment information',
 process_blocklist:'the app is on the protected process list',
 title_pattern:'the window matches a private title rule',
 wda_exclude_from_capture:'Windows protects this window from capture',
 uia_password_element:'a password field is present',
 incognito_window:'it is a private browsing window',
 own_window:'it belongs to Dura',
 unclassified_sensitive:'the target could not be verified as safe'
};
function privacy(w={},reasonCode='privacy_window_blocked',location='target'){
 const windowProcessName=processName(w.contentProcess||w.processName);
 const privacyRuleId=['ocr_cue','otp_or_payment'].includes(reasonCode)?reasonCode:reasonCode==='password_element'?'uia_password_element':
   Object.hasOwn(rules,w.privacyRuleId)?w.privacyRuleId:
   w.excludeFromCapture||[1,17].includes(w.displayAffinity)?'wda_exclude_from_capture':
   /^dura\.exe$/i.test(windowProcessName)?'own_window':'unclassified_sensitive';
 return {reasonCode,privacyRuleId,signals:[privacyRuleId],windowProcessName,location,
   detail:"I can't view "+windowProcessName+" because "+rules[privacyRuleId]+"."};
}
module.exports={privacy,scope,code,advice,processName,record};
