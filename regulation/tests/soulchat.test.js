import assert from 'node:assert/strict';
import test from 'node:test';
import {createGateway} from '../gateway/server.js';

test('纠正必须能从本轮发言逐字核对，旧助手猜测不作为专用模型的事实',async t=>{
  const current='我想澄清一下，当时我是在找门禁卡。';
  const oldGuess='你好像在为迟到而生气。';
  const oldFact='早晨在楼下站了一会儿。';
  let quote='我是在找门禁卡', messages, grounded=true;
  const server=createGateway({MODEL_API_KEY:'test',SOULCHAT_BASE_URL:'https://trial.example/v1'},async(url,options)=>{
    const special=url.startsWith('https://trial.example/');
    if(!special && JSON.parse(options.body).messages[0].content.startsWith('逐项审查候选回复')) {
      return Response.json({choices:[{message:{content:JSON.stringify({anchor:'找门禁卡',evidence:'找门禁卡',unsupported:grounded?[]:['猜测的感受']})}}]});
    }
    if(special) messages=JSON.parse(options.body).messages;
    const content=special?'原来你当时在找门禁卡。':JSON.stringify({action:'support',reply:'原来你是在找门禁卡。',situation:oldGuess,correctedQuote:quote});
    return Response.json({choices:[{finish_reason:'stop',message:{content}}]});
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  const send=async()=> (await fetch('http://127.0.0.1:'+server.address().port+'/dialogue',{method:'POST',
    body:JSON.stringify({phase:'choose',supportModel:'soulchat',situation:oldGuess,text:current,
      recent:[{role:'user',text:oldFact},{role:'assistant',text:oldGuess}]})})).json();
  const corrected=await send();
  assert.equal(corrected.replySource,'soulchat');
  assert.equal(corrected.situation,current);
  assert.ok(messages.some(row=>row.content===oldFact));
  assert.ok(messages.every(row=>!row.content.includes(oldGuess)));
  assert.ok(messages.at(-1).content.includes(current));
  grounded=false;
  const fallback=await send();
  assert.equal(fallback.replySource,'fallback');
  assert.equal(fallback.reply,'原来你是在找门禁卡。');
  quote='模型自行推测';
  await send();
  assert.ok(messages.some(row=>row.role==='assistant' && row.content===oldGuess));
  assert.equal(messages.at(-1).content,current);
});

test('SoulChat 需勾选且仅负责陪聊文字，失败可识别并回退',async t=>{
  const env={MODEL_API_KEY:'base-test',SOULCHAT_API_KEY:'special-test'};
  const special=[];
  let action='support', fail=false, topicChanged=false;
  const server=createGateway(env,async(url,options)=>{
    const body=JSON.parse(options.body);
    const candidate=url.startsWith('https://trial.example/');
    if(candidate){
      special.push(body);
      assert.equal(options.headers.Authorization,'Bearer special-test');
      if(fail)return new Response(null,{status:503});
    }
    const content=candidate?'你愿意从今天说起，我听着。':JSON.stringify({action,topicChanged,
      activity:action==='choose'?'break':null,situation:'当前话题',reply:'我们可以接着聊。'});
    return Response.json({choices:[{finish_reason:'stop',message:{content}}]});
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  const send=async supportModel=>{
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/dialogue',{method:'POST',
      body:JSON.stringify({supportModel,text:'今天有点难受。',phase:'choose',recent:[{role:'user',text:'先前的话题'}]})});
    assert.equal(r.status,200);return r.json();
  };
  assert.equal((await send('soulchat')).replySource,'not_configured');
  env.SOULCHAT_BASE_URL='https://trial.example/v1';
  assert.equal((await send()).replySource,undefined);
  action='choose';assert.equal((await send('soulchat')).activity,'break');
  assert.equal(special.length,0);
  action='support';topicChanged=true;
  const data=await send('soulchat');
  assert.equal(data.replySource,'soulchat');
  assert.equal(data.reply,'你愿意从今天说起，我听着。');
  assert.equal(special[0].messages.some(m=>m.content.includes('先前的话题')),false);
  fail=true;
  const fallback=await send('soulchat');
  assert.equal(fallback.replySource,'fallback');
  assert.equal(fallback.reply,'我们可以接着聊。');
});
