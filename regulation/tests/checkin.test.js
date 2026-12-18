import assert from 'node:assert/strict';
import test from 'node:test';

import {FEELINGS, BASE_PROFILE, activeMood, contextFor, feeling, readFeeling,
  suggested, initialMessages, supportPreference, stylePreference, chatPayload, demoPayload,
  guidedResponse, activityCommand, attachedFeeling, resemblesKey} from '../src/checkin.js';
import {newPractice} from '../src/practice.js';
import {normalizeObservation} from '../src/observation.js';
import {dialogueRequest, localDialogue} from '../src/dialogue.js';

const packet=normalizeObservation({kind:'regulation-observation',schemaVersion:1,source:'file',start:0,end:7.8,
  audio:'positive',visual:'positive',combined:'negative',conflict:true,
  recognition:{model:'C2',modalities:['audio','visual','text'],text:'negative'}});
const input=()=>({basis:contextFor(packet),selected:'break',stage:'ready',preference:'listen',recent:[],text:'先听我说说'});
const profile={...BASE_PROFILE,name:'小蓝',scene:'presentation',interests:'看海、吉他',
  style:'practical',activity:'task_split',music:'quiet',duration:120};

test('first-person check-in, denial, correction, intent, quotes and emoji',()=>{
  for(const [text,key] of [
    ['我不开心','negative'],['现在我很难受','negative'],['我没生气，只是有点累','tired'],
    ['我不是生气，是委屈','hurt'],['其实我很紧张','anxious'],['识别错了，我现在很开心','positive'],
    ['我心情很好','positive'],['我其实不难过，我只是感觉很孤独','lonely'],
    ['识别结果不太准，我其实很迷茫','lost'],['我一点都不开心','negative'],
    ['我挺平静的','neutral'],['我还是说不清','unsure'],['今天压力很大','anxious']
  ]) assert.equal(readFeeling(text,'negative').value?.key,key,text);
  for(const [key,m] of Object.entries(FEELINGS)) assert.equal(readFeeling(m.emoji).value.key,key);
  for(const text of ['你为什么觉得我很烦？','我不是很生气','我没生气','我不紧张','我想开心一点',
    '我妈妈今天很难过','我朋友很焦虑','他说“他想哭”','背景音乐能换成开心的歌吗？','如果我很难过怎么办','我没有不开心'])
    assert.equal(readFeeling(text).value,null,text);
  for(const text of ['我并不低落','我不难过','识别错了','模型判断失误','不太准'])
    assert.equal(readFeeling(text,'negative').rejected,true,text);
  assert.equal(readFeeling('我不生气','negative').rejected,false);
});

test('personal description has priority over C2 without rewriting its packet',()=>{
  const original=structuredClone(packet);
  const b=contextFor(packet);
  assert.equal(activeMood(b).key,'negative');
  assert.equal(suggested(b).activity,'break');
  assert.match(initialMessages(b).join(''),/声音偏正向，画面偏正向，文字偏负向.*C2.*偏负向/u);
  b.personal=feeling('anxious','手里凉凉的');
  assert.equal(suggested(b).activity,'grounding');
  assert.equal(activeMood(b).emoji,'😟');
  assert.deepEqual(packet,original);
  b.personal=null;b.ignored=true;
  assert.equal(activeMood(b),null);
  assert.equal(suggested(b).cue,'');
  assert.equal(feeling(null,'五味杂陈').label,'五味杂陈');
  assert.equal(feeling('unknown'),null);
});

test('profile changes greeting, style, prompt, activity, duration and audio',()=>{
  const b=contextFor();
  const preview=initialMessages(b,profile).join('');
  assert.match(preview,/小蓝.*汇报/u);
  assert.equal(stylePreference(profile),'ideas');
  assert.equal(stylePreference({...profile,style:'listen'}),'listen');
  assert.equal(supportPreference('先听我说','ideas'),'listen');
  assert.equal(supportPreference('帮我想办法','listen'),'ideas');
  const rec=suggested(contextFor(packet),profile);
  assert.equal(rec.activity,'task_split');
  assert.equal(rec.media,'quiet');
  assert.equal(rec.length,120);
  assert.match(guidedResponse({basis:b,profile,text:'给点建议',preference:'ideas',turn:1,selected:rec.activity}),/开场白/);
  assert.match(guidedResponse({basis:b,profile:{...profile,scene:'none'},text:'给点建议',preference:'ideas',turn:0,selected:rec.activity}),/看海/);
});

test('visible turn label agrees with consent, corrections and exactly what each chat sends',()=>{
  const a=input();
  assert.equal(attachedFeeling(a),'');
  a.basis.accepted=true;
  assert.equal(attachedFeeling(a),'偏负向');
  a.basis.personal=feeling('anxious','马上要面试');
  assert.equal(attachedFeeling(a),'紧张');
  assert.ok(chatPayload(a).situation.includes(attachedFeeling(a)));
  assert.equal(attachedFeeling({...a,share:false}),'');
  const custom=feeling(null,'内心五味杂陈');
  a.basis.personal=custom;
  assert.equal(attachedFeeling(a),custom.label);
  a.basis=contextFor({...packet,source:'demo'},custom,true);
  assert.equal(attachedFeeling(a),'');
  assert.doesNotMatch(demoPayload(a,true).situation,/五味杂陈/);
  a.basis.personal=feeling('angry');
  assert.equal(attachedFeeling(a),'生气');
  assert.ok(demoPayload(a,true).situation.includes(attachedFeeling(a)));
  a.basis.ignored=true;
  assert.equal(attachedFeeling(a),'');
  assert.doesNotMatch(demoPayload(a,true).situation,/生气/);
});

test('a credential pasted as a custom mood cannot become model context',()=>{
  const a=input();
  for(const secret of ['sk-'+'x'.repeat(32),'MODEL_API_KEY=placeholder','deepseek_api_key = fake']) {
    assert.ok(resemblesKey(secret));
    a.basis.personal=feeling(null,secret);
    assert.equal(attachedFeeling(a),'');
    assert.equal(chatPayload(a).situation,'');
  }
  assert.equal(resemblesKey('想听一段音乐'),false);
});

test('gateway gets only a confirmed mood, controlled preference and limited new chat context',()=>{
  const a=input();
  assert.equal(dialogueRequest(chatPayload(a)).situation,'');
  a.basis.accepted=true;
  assert.match(chatPayload(a).situation,/偏负向/);
  a.basis.personal=feeling('anxious','这是不附带的文字');
  a.profile=profile;
  a.recent=Array.from({length:9},(_,i)=>({role:i%2?'assistant':'user',text:String(i),raw:packet}));
  const request=dialogueRequest(chatPayload(a));
  assert.match(request.situation,/紧张/);
  assert.equal(request.preference,'listen');
  assert.equal(request.recent.length,6);
  assert.equal(request.recent[0].text,'3');
  assert.doesNotMatch(JSON.stringify(request),/识别|偏负向|小蓝|看海|不附带的文字|C2|regulation-observation|recognition|transcript|audio|visual/);
  const unshared=chatPayload({...a,share:false});
  assert.equal(unshared.situation,'');
  assert.equal(unshared.preference,'open');
  a.basis.personal=null;
  a.basis.ignored=true;
  assert.equal(chatPayload(a).situation,'');
  assert.equal(chatPayload({...a,stage:'active'}).activity,'break');
});

test('sample never uses personal chat and needs explicit consent for its isolated role play',()=>{
  const a=input();
  a.basis=contextFor({...packet,source:'demo'},null,true);
  assert.throws(()=>chatPayload(a));
  assert.throws(()=>demoPayload(a));
  const request=dialogueRequest(demoPayload(a,true));
  assert.match(request.situation,/虚构.*偏负向/u);
  assert.doesNotMatch(JSON.stringify(request),/C2|recognition|modalities|audio|visual|偏正向|7\.8/u);
  a.basis.personal=feeling('angry','不发送的描述');
  assert.match(demoPayload(a,true).situation,/生气/);
  assert.doesNotMatch(demoPayload(a,true).situation,/不发送的描述/);
  assert.doesNotMatch(demoPayload({...a,share:false},true).situation,/生气/);
  a.basis.personal=feeling(null,'秘密描述');
  assert.doesNotMatch(demoPayload(a,true).situation,/秘密描述/);
  assert.throws(()=>demoPayload(input(),true));
});

test('records distinguish accepted cues from self-report and exclude chat and profile fields',()=>{
  const b=contextFor(packet);
  assert.equal(newPractice(b,null).record.observation,undefined);
  b.accepted=true;
  const before=newPractice(b,null,0);
  assert.equal(before.record.context.pre,0);
  assert.deepEqual(before.record.observation,packet);
  b.personal=feeling('anxious','手里凉凉的');
  const after=newPractice(b,profile,6,'break');
  assert.equal(after.record.plan.mediaId,'quiet');
  assert.equal(after.record.context.seconds,120);
  assert.equal(after.record.observation,undefined);
  assert.equal(after.record.reportedMood,'anxious');
  assert.doesNotMatch(JSON.stringify(after.record),/小蓝|看海|手里凉凉的|presentation|profile/);
  b.personal=feeling(null,'不保存的私人说明');
  assert.doesNotMatch(JSON.stringify(newPractice(b,null).record),/私人说明|reportedMood/);
});

test('chat exercise commands stay phase-aware and avoid executing quotes and hypotheticals',()=>{
  assert.equal(activityCommand('换一首','active').activity,'break');
  assert.equal(activityCommand('下一步','active').action,'next');
  assert.equal(activityCommand('开始','ready').action,'start');
  assert.equal(activityCommand('继续','active',true).action,'resume');
  assert.equal(activityCommand('换一首','ready'),null);
  assert.equal(activityCommand('如果换一首呢','active'),null);
  assert.equal(activityCommand('不要结束','active'),null);
  assert.equal(localDialogue('结束并复测','running','break').action,'finish');
  assert.equal(localDialogue('零分','review_score').value,0);
  assert.equal(localDialogue('更不舒服','review_help').value,'worse');
});
