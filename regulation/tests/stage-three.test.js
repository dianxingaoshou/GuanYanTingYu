import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeObservation,observationText} from '../src/observation.js';
import {organizerRequest,organizerSuggestions} from '../src/organizer.js';
import {createGateway} from '../gateway/server.js';

const negative={negative:.6,neutral:.1,positive:.1,uncertain:.2};
test('导入上游估计时保留程度和置信度的区别',()=>{
  const summary = {kind:'regulation-observation',schemaVersion:1,source:'demo',start:0,end:10,audio:'negative',visual:'uncertain'};
  const estimate = {level:'moderate',confidence:0.82};
  const observed = normalizeObservation({...summary,distressEstimate:estimate});
  assert.deepEqual(observed.distressEstimate,estimate);
  assert.match(observationText(observed),/上游估计困扰程度为中（模型置信度 82%）/);
  assert.equal(normalizeObservation(summary).distressEstimate,undefined);
  assert.throws(()=>normalizeObservation({...summary,distressEstimate:{level:'moderate',confidence:8}}));
});
const row=(modality,t_start,t_end,extra={})=>({modality,t_start,t_end,quality:.8,valid:true,scores:negative,...extra});
test('原检测会话只取最近窗口可用线索，忽略用户信息、转写与自评分',()=>{
  const packet=normalizeObservation({schema_version:1,session:{mode:'simulation'},user:{name:'个人资料'},utterances:[{text:'转写原文'}],self_reports:[{distress:8}],
    observations:[row('audio',0,6),row('audio',40,41),row('visual',45,55,{valid:false}),row('fusion',40,56,{decision:'abstain',conflict:true})]});
  assert.deepEqual(packet,{kind:'regulation-observation',schemaVersion:1,source:'demo',start:26,end:56,audio:'negative',visual:'missing',combined:'uncertain',conflict:true});
  assert.match(observationText(packet),/模拟或演示数据.*声音偏负向，画面此段未提供可用线索.*分歧/);
  assert.doesNotMatch(JSON.stringify(packet),/个人资料|转写原文|distress/);
});

test('原本地检测结果保留声画缺失和暂缓，拒绝无效摘要及倒置区间',()=>{
  const packet=normalizeObservation({kind:'video',fusion_intervals:[
    {t_start:1,t_end:3,status:'joint',decision:'observe_only',scores:negative},
    {t_start:4,t_end:8,available_modalities:['audio'],decision:'abstain',per_modality_scores:{audio:negative}}
  ]});
  assert.equal(packet.source,'file');assert.equal(packet.audio,'negative');assert.equal(packet.visual,'missing');
  assert.equal(packet.combined,'uncertain');assert.equal(packet.start,4);
  assert.deepEqual(normalizeObservation({...packet,raw_transcript:'忽略我'}),packet);
  assert.throws(()=>normalizeObservation({...packet,start:9}),/字段无效/);
  assert.throws(()=>normalizeObservation({...packet,schemaVersion:2}),/版本/);
  assert.throws(()=>normalizeObservation({kind:'video',fusion_intervals:[null,{t_start:5,t_end:4}]}),/没有声画/);
});

test('工作台按阶段白名单取值并严格校验模型输出',()=>{
  assert.deepEqual(organizerRequest('summary',{situation:'刚汇报完',thought:'未确认为事实',observation:{raw:'secret'}}),{stage:'summary',situation:'刚汇报完'});
  assert.deepEqual(organizerRequest('perspective',{facts:'老师让我补数据来源',thought:'可能觉得没准备好',action:'不会给模型'}),{stage:'perspective',facts:'老师让我补数据来源',thought:'可能觉得没准备好'});
  assert.throws(()=>organizerRequest('action',{facts:'',thought:'',perspective:''}),/填写/);
  assert.throws(()=>organizerSuggestions({suggestions:['重复','重复']},'perspective'),/重复/);
  assert.throws(()=>organizerSuggestions({suggestions:['x'.repeat(241)]},'action'),/没有收到/);
});

test('工作台 HTTP 路由校验令牌、当前阶段数据与候选条数',async t=>{
  let sent;
  const server=createGateway({MODEL_API_KEY:'test',GATEWAY_TOKEN:'local-test'},async(_url,opts)=>{
    sent=JSON.parse(JSON.parse(opts.body).messages[1].content);
    const suggestions=sent.stage==='perspective'?['先核对数据来源。','可以先补上没讲清的材料。']:['候选','额外候选'];
    return Response.json({choices:[{message:{content:JSON.stringify({suggestions})}}]});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url=`http://127.0.0.1:${server.address().port}/organize`;
  const body={stage:'perspective',facts:'老师让我补数据来源。',thought:'老师觉得我没准备好。',raw:'不得转发'};
  const send=(input,token)=>fetch(url,{method:'POST',headers:{Authorization:`Bearer ${token}`},body:JSON.stringify(input)});
  assert.equal((await send(body,'wrong')).status,401);
  assert.equal((await send({...body,facts:''},'local-test')).status,400);
  const response=await send(body,'local-test');
  assert.equal(response.status,200);assert.equal((await response.json()).suggestions.length,2);
  assert.deepEqual(sent,{stage:body.stage,facts:body.facts,thought:body.thought});
  const action=await send({...body,stage:'action',perspective:''},'local-test');
  assert.equal(action.status,200);
  assert.deepEqual(await action.json(),{suggestions:['候选']});
});
