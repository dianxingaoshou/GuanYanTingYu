import test from 'node:test';
import assert from 'node:assert/strict';
import {createGateway,modelOptions,validateRequest} from '../gateway/server.js';
import {localPlan} from '../src/core.js';
const context={activity:'task_split',pre:6,seconds:180,situation:'测试情境',tried:'',preference:''};
const payload={context,feedback:'',memories:[],currentPlan:null};
test('没有活动前自评时省略模型输入，显式零分保留',()=>{
  const planContext = pre => validateRequest({...payload,context:{...context,pre}}).context;
  assert.equal(Object.hasOwn(planContext(null),'pre'),false);
  assert.equal(Object.hasOwn(planContext(undefined),'pre'),false);
  assert.equal(planContext(0).pre,0);
  assert.throws(()=>planContext(-1));
});
test('DeepSeek 短计划关闭思考，其他供应商不附加专用参数',()=>{
  assert.deepEqual(modelOptions({}),{model:'deepseek-flash',thinking:{type:'disabled'}});
  assert.deepEqual(modelOptions({MODEL_BASE_URL:'https://example.com/v1',MODEL_NAME:'custom'}),{model:'custom'});
});
async function setup(t,env={},fetcher){const server=createGateway(env,fetcher);await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));return `http://127.0.0.1:${server.address().port}`;}
test('真实HTTP网关校验令牌、来源与模型配置',async t=>{const url=await setup(t,{GATEWAY_TOKEN:'test'});let r=await fetch(url+'/plan',{method:'POST',body:JSON.stringify(payload)});assert.equal(r.status,401);r=await fetch(url+'/plan',{method:'POST',headers:{Authorization:'Bearer test'},body:JSON.stringify(payload)});assert.equal(r.status,503);r=await fetch(url+'/plan',{method:'POST',headers:{Authorization:'Bearer test',Origin:'https://other.test'},body:JSON.stringify(payload)});assert.equal(r.status,403);});
test('云端响应校验通过才交付计划，供应商密钥不返回客户端',async t=>{let sent;const url=await setup(t,{MODEL_API_KEY:'secret'},async(_u,opts)=>{sent=JSON.parse(opts.body);return Response.json({choices:[{message:{content:JSON.stringify(localPlan(context))}}]});});const r=await fetch(url+'/plan',{method:'POST',body:JSON.stringify(payload)});assert.equal(r.status,200);const body=await r.json();assert.equal(body.source,'cloud');assert.equal(JSON.stringify(body).includes('secret'),false);assert.equal(JSON.parse(sent.messages[1].content).context.situation,'测试情境');});
test('模型注入未知媒体和畸形JSON都失败关闭',async t=>{const url=await setup(t,{MODEL_API_KEY:'secret'},async()=>Response.json({choices:[{message:{content:JSON.stringify({...localPlan(context),mediaId:'bad'})}}]}));const r=await fetch(url+'/plan',{method:'POST',body:JSON.stringify(payload)});assert.equal(r.status,502);});
test('偏好候选仅返回文本，不直接写入记录',async t=>{const url=await setup(t,{MODEL_API_KEY:'secret'},async()=>Response.json({choices:[{message:{content:JSON.stringify({text:'写报告时希望少说一点'})}}]}));const r=await fetch(url+'/memory',{method:'POST',body:JSON.stringify({activity:'task_split',situation:'写报告',feedback:'一直说话会分心'})});assert.equal(r.status,200);assert.deepEqual(await r.json(),{text:'写报告时希望少说一点'});});
test('语音未配置时明确失败，不伪造播放结果',async t=>{const url=await setup(t);const r=await fetch(url+'/speech',{method:'POST',body:JSON.stringify({text:'看看身边'})});assert.equal(r.status,503);});

const spokenTurn={phase:'choose',text:'答辩刚结束。',recent:[],preference:'listen',
  spoken:{source:'microphone',tone:'偏负向',conflict:false}};
const answer = content => Response.json({choices:[{message:{content:JSON.stringify(content)}}]});

test('语音按本句线索调整口吻，有分歧时只按原话回复', async t=>{
  const calls=[];
  const url=await setup(t,{MODEL_API_KEY:'test'},async (_,opts)=>{
    calls.push(JSON.parse(opts.body).messages);
    return answer({action:'support',reply:'你说，我听着。'});
  });
  const cues=[spokenTurn.spoken,{...spokenTurn.spoken,tone:'偏正向'},{...spokenTurn.spoken,conflict:true},{source:'microphone'}];
  for (const spoken of cues) {
    const response=await fetch(url+'/dialogue',{method:'POST',body:JSON.stringify({...spokenTurn,spoken})});
    assert.equal(response.status,200);
    const [system,user]=calls.at(-1);
    assert.deepEqual(JSON.parse(user.content).spoken,spoken);
    assert.doesNotMatch(system.content,/答辩刚结束/);
  }
  assert.match(calls[0][0].content,/先留一点余地/);
  assert.match(calls[1][0].content,/轻快些/);
  assert.match(calls[2][0].content,/有分歧，只回应最新原话/);
  assert.doesNotMatch(calls[3][0].content,/轻快些|先留一点余地/);
});

test('语音格式错误限一次修复，沿用原句和情绪，不转发错误草稿', async t=>{
  const calls=[];
  const url=await setup(t,{MODEL_API_KEY:'test'},async (_,opts)=>{
    calls.push(JSON.parse(opts.body).messages);
    return answer(calls.length===1 ? {action:'support',reply:'错误草稿',topicChanged:true,situation:''}
      : {action:'clarify',reply:'刚从答辩室出来，想说说刚才的事吗？'});
  });
  const response=await fetch(url+'/dialogue',{method:'POST',body:JSON.stringify(spokenTurn)});
  assert.equal(response.status,200);
  assert.equal((await response.json()).action,'clarify');
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0][1],calls[1][1]);
  assert.doesNotMatch(JSON.stringify(calls[1]),/错误草稿/);
});

test('语音修复不接受活动指令，HTTP 拒绝或文字对话不重试',async t=>{
  for(const [failure,turn,count] of [
    [()=>answer({action:'choose',activity:'unknown',reply:'执行活动。'}),{...spokenTurn,preference:'open'},2],
    [()=>new Response(null,{status:401}),spokenTurn,1],
    [()=>new Response(null,{status:429}),spokenTurn,1],
    [()=>answer({reply:''}),{...spokenTurn,spoken:undefined},1]
  ]) {
    let calls=0;
    const url=await setup(t,{MODEL_API_KEY:'test'},async ()=>{
      calls++;
      return calls===1?failure():answer({action:'choose',activity:'break',reply:'播放。'});
    });
    const response=await fetch(url+'/dialogue',{method:'POST',body:JSON.stringify(turn)});
    assert.equal(response.status,502);
    assert.equal(calls,count);
  }
});

test('网关对明确的安静休息直接返回纯休息卡，不依赖模型生成', async t => {
  let providerCalls = 0;
  const url = await setup(t, {MODEL_API_KEY:'test'}, async () => { providerCalls++; throw Error('Unexpected model call'); });
  for (const [preference, feedback] of [['只要安静休息', ''], ['可以试试背景声', '请把声音关掉']]) {
    const response = await fetch(url+'/plan', {method:'POST',body:JSON.stringify({
      ...payload, context:{...context, activity:'break', preference}, feedback
    })});
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.source, 'local');
    assert.equal(body.plan.mediaId, 'quiet');
    assert.equal(body.plan.steps.length, 1);
  }
  assert.equal(providerCalls, 0);
});

test('修订网关只转发确认的目标和有效的历史步骤状态', async t => {
  let sent;
  const currentPlan = localPlan(context);
  const url=await setup(t,{MODEL_API_KEY:'test'},async(_url,opts)=>{
    sent=JSON.parse(JSON.parse(opts.body).messages[1].content);
    return Response.json({choices:[{message:{content:JSON.stringify(currentPlan)}}]});
  });
  const request = { ...payload, context:{...context,goalId:'start_task'}, currentPlan, currentStep:2,
    stepOutcomes:['completed','skipped'], feedback:'缺少材料，调一下下一步' };
  const send = patch => fetch(url+'/plan',{method:'POST',body:JSON.stringify({...request,...patch})});
  assert.equal((await send({})).status,200);
  assert.equal(sent.context.goal,'更容易开始一小步');
  assert.equal(sent.currentStep,2);
  assert.deepEqual(sent.stepOutcomes,['completed','skipped']);
  assert.equal(sent.stepsRemaining,3);
  assert.equal((await send({stepOutcomes:['completed','skipped','completed']})).status,400);
  assert.equal((await send({context:{...request.context,goalId:'recover'}})).status,400);
});
