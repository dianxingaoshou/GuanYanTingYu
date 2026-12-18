import test from 'node:test';
import assert from 'node:assert/strict';
import {createGateway} from '../gateway/server.js';
import {reflectFeeling} from '../gateway/support-guide.js';

test('倾听保留原句中的否定和程度，连续回应不重复邀请，尊重不想解释',()=>{
  const input={text:'看到公告我并没有觉得失落。',preference:'listen',recent:[]};
  assert.equal(reflectFeeling(input,'失落'),'看到公告，你并没有觉得失落。我听着。');
  input.recent=[{role:'assistant',text:'我听着。'}];
  assert.equal(reflectFeeling(input,'失落'),'看到公告，你并没有觉得失落。');
  input.text='我有点开心，不想解释。';
  assert.equal(reflectFeeling(input,'有点开心'),'你有点开心。我们先不追问为什么。');
});

test('倾诉和求建议走同一网关；示范与用户发言分开，生成依据不返回桌面',async t=>{
  const calls=[];
  const server=createGateway({MODEL_API_KEY:'test'},async (_url,options)=>{
    calls.push(JSON.parse(options.body).messages);
    return Response.json({choices:[{message:{content:JSON.stringify({action:'support',reply:'好，我听着。',evidence:['测试文本'],calculation:'内部依据'})}}]});
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  for(const preference of ['listen','ideas']){
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/dialogue',{method:'POST',body:JSON.stringify({phase:'choose',preference,text:'测试文本',recent:[]})});
    assert.equal(res.status,200);
    const data=await res.json();
    assert.equal(data.reply,'好，我听着。');
    assert.equal(data.evidence,undefined);
    assert.equal(data.calculation,undefined);
  }
  assert.doesNotMatch(calls[0][0].content,/求办法且已有硬约束/);
  assert.match(calls[1][0].content,/求办法且已有硬约束/);
  assert.doesNotMatch(calls[0][0].content,/测试文本/);
  assert.equal(JSON.parse(calls[0][1].content).text,'测试文本');
});

test('陪聊只干预有问题的句子，整段误解最多重写一次',async t=>{
  const cases=[
    {text:'花架搬走了。',draft:'你是怎么发现的？',want:'你是怎么发现的？'},
    {text:'爷爷想歇一会儿，我就是想说说。',preference:'listen',draft:'好，你慢慢说。那一刻大概挺不是滋味的。',want:'好，你慢慢说。'},
    {text:'陪爷爷走过去，他想歇一会儿。',draft:'原来爷爷想歇脚。你看到这事心里大概也不太好受。',want:'原来爷爷想歇脚。'},
    {text:'画展换展厅了。',draft:'换到哪一间了？你一定很讨厌改动。',unsupported:['你一定很讨厌改动。'],want:'换到哪一间了？'},
    {text:'是因为我那天想赶回家给猫喂药。',draft:'你还惦记着回去给猫喂药。这下肯定赶得上了。',want:'你还惦记着回去给猫喂药。'},
    {text:'我看到换人的公告松了口气。',draft:'原来你一直害怕上台。',retry:'看到公告时，你松了口气。',want:'看到公告时，你松了口气。'},
    {text:'校刊又换了。',draft:'你每天都很想念那里。',retry:'你每天都很想念那里。',want:'嗯，我听着。'},
    {text:'长椅被挪走了。',draft:'你每天都很想念那里。',retry:'ERROR',want:'嗯，我听着。'},
  ];
  const calls=[];
  const server=createGateway({MODEL_API_KEY:'test'},async (_url,options)=>{
    const messages=JSON.parse(options.body).messages;
    const {text}=JSON.parse(messages[1].content);
    const item=cases.find(c=>c.text===text);
    const reply=messages.length>2 ? item.retry : item.draft;
    calls.push(text);
    if(reply==='ERROR') return new Response(null,{status:503});
    return Response.json({choices:[{message:{content:JSON.stringify({action:'support',reply,unsupportedSentences:item.unsupported,eventOnly:!text.includes('因为'),
      feelingQuote:text.includes('松了口气')?'松了口气':'',situation:text})}}]});
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  for(const item of cases){
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/dialogue',{method:'POST',body:JSON.stringify({phase:'choose',text:item.text,preference:item.preference,recent:[]})});
    assert.equal(res.status,200);
    assert.equal((await res.json()).reply,item.want);
    assert.equal(calls.filter(text=>text===item.text).length,item.retry?2:1);
  }
});

test('感受可以直接回应，缘由须来自当前话题的用户发言',async t=>{
  const text='结果出来了，我松了口气。';
  const reply='是因为奶奶也能来了。';
  const server=createGateway({MODEL_API_KEY:'test'},async()=>Response.json({choices:[{message:{
    content:JSON.stringify({action:'support',feelingQuote:'松了口气',causeQuote:'奶奶也能来',reply,situation:reply})
  }}]}));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  for(const role of ['assistant','user']){
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/dialogue',{method:'POST',
      body:JSON.stringify({phase:'choose',text,recent:[{role,text:'奶奶也能来。'}]})});
    assert.equal(res.status,200);
    const data=await res.json();
    if(role==='user') assert.equal(data.reply,reply);
    else {
      assert.match(data.reply,/松了口气/u);
      assert.doesNotMatch(data.reply,/奶奶/u);
      assert.equal(data.situation,text);
    }
  }
});

test('单句解释打算时，网关不会把愿望改写成已经办到',async t=>{
  let everydayIntention=true;
  const server=createGateway({MODEL_API_KEY:'test'},async()=>Response.json({choices:[{message:{
    content:JSON.stringify({action:'support',everydayIntention,reply:'你一定能按时赶回去。',situation:'已经赶回家了。'})
  }}]}));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  for(const text of ['是因为我那天想赶回家给猫喂药。','因为我希望明天见到她。']){
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/dialogue',{method:'POST',
      body:JSON.stringify({phase:'choose',text,recent:[]})});
    assert.equal(res.status,200);
    const data=await res.json();
    assert.doesNotMatch(data.reply,/一定|已经|按时/u);
    assert.equal(data.situation,text);
    everydayIntention=false;
  }
});
