import assert from 'node:assert/strict';
import test from 'node:test';

import {MOODS,normalizeObservation,observationText} from '../src/observation.js';
import {newDemoSession,compareRatings} from '../src/walkthrough.js';
import {bundledSpeech} from '../src/audio.js';

function clip(combined='negative') {
  // Minimal bridge shape for a clip with conflicting signals.
  return {kind:'regulation-observation',schemaVersion:1,source:'demo',start:0,end:7.765,
    audio:'positive',visual:'positive',combined,conflict:true,
    recognition:{model:'C2',modalities:['audio','visual','text'],text:'negative'}};
}

test('C2 result keeps the fused direction, not a majority vote or a distress estimate',()=>{
  const raw=clip();
  const result=normalizeObservation({...raw,
    transcript:'do not copy',path:'local.mp4',scores:[1,2,3],distressEstimate:{level:'high'},
    recognition:{...raw.recognition,transcript:'do not copy',privateScores:{}}});
  assert.deepEqual(result,raw);
  const description=observationText(result);
  assert.match(description,/😔 C2 · 偏负向/);
  assert.match(description,/声音偏正向，画面偏正向，文字偏负向/);
  assert.doesNotMatch(description,/困扰|0\.9|local\.mp4|do not copy/);
});

test('reject malformed or inconsistent packets and validate at the file boundary',()=>{
  const raw=clip();
  for(const invalid of [
    {schemaVersion:2},{source:'unknown'},{end:0},{start:NaN},{end:Infinity},{combined:'missing'},
    {recognition:{...raw.recognition,model:'other'}},
    {recognition:{...raw.recognition,modalities:['audio','visual']}},
    {recognition:{...raw.recognition,modalities:['audio','audio','visual','text']}},
    {recognition:{...raw.recognition,text:'verbatim sentence'}}
  ]) assert.throws(()=>normalizeObservation({...raw,...invalid}));
  const packet={...raw,source:'file'};
  const summary={kind:'video',foundation_clip:{route:'light_mer_c2',label:'negative',status:'ok'},
    regulation_observation:packet};
  assert.deepEqual(normalizeObservation(summary),packet);
  assert.throws(()=>normalizeObservation({...summary,regulation_observation:raw}));
  assert.throws(()=>normalizeObservation({...summary,regulation_observation:{...packet,combined:'neutral'}}));
  assert.throws(()=>normalizeObservation({...summary,foundation_clip:{...summary.foundation_clip,status:'error'}}));
});

test('do not create a text cue if the user chose audio only',()=>{
  const input={...clip(),visual:'missing',recognition:{model:'C2',modalities:['audio'],text:'missing'}};
  assert.doesNotMatch(observationText(normalizeObservation(input)),/画面|文字/);
  assert.throws(()=>normalizeObservation({...input,visual:'positive'}));
});

test('demo recommendations for the three C2 categories use the studio offline planner',()=>{
  for (const [tone,key] of [['negative','break'],['neutral','grounding'],['positive','task_split']]) {
    const session=newDemoSession(clip(tone));
    const row=session.record;
    assert.equal(row.observation.combined,tone);
    assert.equal(MOODS[tone].activity,key);
    assert.equal(row.plan.activity,key);
    assert.equal(row.offlineMode,true);
    assert.equal(row.source,'local');
    assert.equal(row.context.seconds,30);
    assert.equal(row.context.pre,null);
    assert.equal(row.post,null);
    assert.equal(row.followup,null);
    if(key==='grounding') assert.deepEqual(row.plan.steps.map(s=>bundledSpeech(s.text)),
      ['guide-look','guide-feel','guide-return']);
  }
});

test('activity can be changed without mutating the model decision or crossing demo and personal modes',()=>{
  const session=newDemoSession(clip(),3,'task_split');
  assert.equal(session.record.activity,'task_split');
  assert.equal(session.record.observation.combined,'negative');
  assert.throws(()=>newDemoSession({...clip(),source:'session'}));
  assert.throws(()=>newDemoSession({...clip(),source:'file'}));
  assert.throws(()=>newDemoSession({...clip(),recognition:null}));
  assert.throws(()=>newDemoSession(clip(),null,'unknown'));
  assert.throws(()=>newDemoSession(clip(),11));
});

test('zero, increase, decrease, equal, stop and skip all preserve the actual user input',()=>{
  for (const [pre,post,delta] of [[0,0,'两次困扰自评相同'],[0,3,'困扰自评上升 3 分'],
    [6,0,'困扰自评下降 6 分'],[null,1,'缺少一项或两项自评，暂不比较变化'],
    [2,null,'缺少一项或两项自评，暂不比较变化']]) {
    const session=newDemoSession(clip(),pre);
    session.start();
    assert.throws(()=>session.assess(3,'helpful'));
    session.finish(post===3?'cancelled':'completed');
    if(post!=null) session.assess(post,'unsure');
    assert.equal(compareRatings(session.record),delta);
    assert.equal(session.record.context.pre,pre);
    assert.equal(session.record.post,post);
    assert.equal(session.record.followup,null);
  }
});
