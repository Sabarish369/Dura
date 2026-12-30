const assert = require('node:assert/strict');
const router = require('../main/router');
const {describe} = require('../main/quickActions');

for (const origin of ['user_voice', 'user_typed']) {
  const route = text => router.routeWithApproval(text, {origin,desktop:true});
  assert.equal(route('What is 15% of 240?')[0].quick.detail, '36');
  assert.equal(route('How many seconds are in 3 minutes?')[0].quick.detail, '180 seconds');
  assert.equal(route('Calculate 5 / 0')[0].quick.error, 'Division by zero is undefined.');
  assert.equal(route('Convert 10 km to kg')[0].quick.error, 'Choose units of the same kind.');
  const pair = route('Open GitHub and then open YouTube');
  assert.deepEqual(pair.map(step=>step.direct.name), ['navigateUrl','manageTabs']);
  assert.equal(route('Open Calculator and then open GitHub')[0].action,'launchApp');
  assert.equal(route('Open YouTube then open cmd')[0].lane,'clarify');
  assert.equal(route('Open YouTube then open unknownApp')[0].lane,'clarify');
  const draft = route('Send Alex a WhatsApp message saying I will open GitHub then open YouTube');
  assert.equal(draft.length,1);
  assert.equal(draft[0].desktopPlan.send,true);
  assert.doesNotMatch(JSON.stringify(describe(draft[0])), /Alex|YouTube/);
  assert.equal(route('Open Notepad, write a shopping list and save it.')[0].desktopPlan.kind,'note');
  assert.equal(route('Open WhatsApp and find John')[0].desktopPlan.recipient,'John');
}
assert.equal(router.routeWithApproval('Open GitHub then open Calculator',{origin:'user_typed',desktop:false})[0].lane,'clarify');
assert.equal(router.routeWithApproval('Open GitHub then open Calculator',{origin:'screen'})[0].lane,'blocked');
console.log('PASS local answers, launch sequences, previews, permissions and message boundaries');
