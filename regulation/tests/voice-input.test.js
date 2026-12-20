import test from 'node:test';
import assert from 'node:assert/strict';
import {voicePacket,voiceSummary,spokenContext,voiceReceipt} from '../src/microphone.js';
import {dialogueRequest} from '../src/dialogue.js';
import {chatPayload,contextFor,feeling} from '../src/checkin.js';
import {speechParts,voiceMode} from '../src/reply-voice.js';
import {deviceLabel} from '../src/voice-space.js';

const packet=Object.freeze({kind:'regulation-observation',schemaVersion:1,source:'session',start:0,end:5,
  audio:'positive',visual:'missing',combined:'positive',conflict:true,
  recognition:{model:'C2',modalities:['audio','text'],text:'negative'}});
const base={text:'我怕上台忘词。',basis:contextFor(),recent:[],preference:'open'};
const input=chatPayload(base);

test('温柔音色按句接续，短句和数字保留，演示朗读仍在本机',()=>{
  const first='想到明天要上台，开口那一下还是让你有点担心。';
  const rest='我们可以试一句开场白。接下来再看一眼提纲，把话接回来。';
  assert.equal(speechParts(first+rest).join(''),first+rest);
  assert.equal(speechParts(first+rest)[0],first);
  assert.deepEqual(speechParts('上午 9.30。要不就先练一句？'),['上午 9.30。要不就先练一句？']);
  assert.equal(voiceMode({demo:true,voiceName:'serena'}),'serena');
});

test('沉浸陪伴的收音标记只在真实设备监听时开启，样例与回复均不开麦',()=>{
  for(const phase of ['opening','prepare','listen','review','processing','wait','speaker','repeat','tail','paused','done']){
    assert.match(deviceLabel(phase,true),/样例.*不开麦/);
    assert.equal(deviceLabel(phase,false).includes('正在收音'),phase==='listen');
  }
  assert.match(deviceLabel('paused',false),/已关.*暂停/);
});

test('整句语音只附上本句融合方向与分歧标记',()=>{
  const clean=voicePacket({...packet,profile:'private',scores:[.6,.4],transcript:'private'});
  assert.deepEqual(clean,packet);
  const spoken=spokenContext({packet:clean,share:true,example:false});
  const body=dialogueRequest({...input,spoken:{...spoken,pcm:'private',path:'private',packet}});
  assert.deepEqual(body.spoken,{source:'microphone',tone:'偏正向',conflict:true});
  assert.doesNotMatch(JSON.stringify(body),/private|recognition|audio|pcm|transcript/);
  assert.match(voiceSummary(clean),/🙂.*声音偏正向.*文字偏负向.*有分歧/u);
  assert.equal(dialogueRequest(input).spoken,undefined);
});

test('不拿视频、导入文件、演示或损坏的判断充当本句语音',()=>{
  assert.equal(voicePacket(null),null);
  for(const item of [{source:'file'},{source:'demo'},{visual:'negative'},{combined:'happy'},{recognition:null},
    {recognition:{...packet.recognition,modalities:['audio','visual','text']}}])
    assert.equal(voicePacket({...packet,...item}),null);
  for(const spoken of [{source:'file'},{source:'example',tone:'害怕',conflict:true},{source:'microphone',tone:'中性',conflict:1}])
    assert.throws(()=>dialogueRequest({...input,spoken}));
});

test('本人纠正或不授权、改写转写时不向模型附加 C2 推断',()=>{
  const spoken={packet,share:true};
  for(const [msg,own] of [[spoken,true],[{...spoken,share:false},false],[{...spoken,packet:null},false]])
    assert.deepEqual(spokenContext(msg,own),{source:'microphone'});
  const personal=chatPayload({...base,basis:contextFor(packet,feeling('anxious'))});
  assert.match(personal.situation,/紧张/);
  assert.doesNotMatch(personal.situation,/正向/);
  assert.equal(chatPayload({...base,basis:contextFor(packet)}).situation,'');
  assert.deepEqual(spokenContext({...spoken,example:true}),{source:'example',tone:'偏正向',conflict:true});
});

test('回执只显示实际发送的方向，未发送时区分原因',()=>{
  const input={packet,share:true};
  assert.match(voiceReceipt(input,spokenContext(input)),/参考本句 C2 · 偏正向.*有分歧/);
  for(const [meta,reason] of [[{changed:true},'修改'],[{ignored:true},'忽略'],[{share:false},'未开启'],[{},'线索不足']]) {
    const receipt=voiceReceipt({...input,...meta},{source:'microphone'});
    assert.ok(receipt.includes(reason));
    assert.doesNotMatch(receipt,/偏正向|参考本句 C2/);
  }
});
