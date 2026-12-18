import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createGateway} from '../gateway/server.js';
import {localPlan} from '../src/core.js';

const context={activity:'task_split',seconds:180,situation:'中文🙂原话',tried:'',preference:''};
const payload={context,feedback:'',memories:[]};
async function fixture(t) {
  const received=[];
  const server=createGateway({MODEL_API_KEY:'test'},async(_url,options)=>{
    received.push(JSON.parse(JSON.parse(options.body).messages[1].content));
    return Response.json({choices:[{message:{content:JSON.stringify(localPlan(context))}}]});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return {server,url:'http://127.0.0.1:'+server.address().port+'/plan',received};
}

test('中文及表情在 UTF-8 字符内部跨 HTTP 分块仍逐字送达',async t=>{
  const {server,url,received}=await fixture(t);
  const body=Buffer.from(JSON.stringify(payload));
  for(const character of ['中','🙂']){
    for(let n=1;n<Buffer.byteLength(character);n++){
      const split=body.indexOf(character)+n;
      const status=await new Promise((resolve,reject)=>{
        const client=http.request(url,{method:'POST'},res=>{res.resume();resolve(res.statusCode);});
        client.on('error',reject);
        // 服务端消费首块后再发送余下字节，避免两次 write 在网络上传成一块。
        server.once('request',req=>req.once('data',()=>client.end(body.subarray(split))));
        client.write(body.subarray(0,split));
      });
      assert.equal(status,200);
      assert.equal(received.at(-1).context.situation,context.situation);
    }
  }
});

test('合法满字段中文修订计划可以送达模型',async t=>{
  const {url,received}=await fixture(t);
  const full={context:{...context,situation:'情'.repeat(2000),tried:'试'.repeat(2000),preference:'偏'.repeat(2000)},
    feedback:'反'.repeat(1000),memories:Array.from({length:3},()=>({text:'忆'.repeat(400),date:'2026-12-04'})),
    currentPlan:{activity:'task_split',mediaId:'quiet',reason:'因'.repeat(300),
      steps:Array.from({length:5},()=>({title:'题'.repeat(80),text:'步'.repeat(500)}))}};
  const body=JSON.stringify(full);
  assert.ok(Buffer.byteLength(body)>24000);
  assert.equal((await fetch(url,{method:'POST',body})).status,200);
  assert.equal(received[0].context.preference,full.context.preference);
  assert.deepEqual(received[0].currentPlan,full.currentPlan);
});

test('总量按原始字节计：恰好 96 KiB 接受，多一字节或非法 UTF-8 拒绝',async t=>{
  const {url,received}=await fixture(t);
  const json=Buffer.from(JSON.stringify(payload));
  const exact=Buffer.concat([json,Buffer.alloc(96*1024-json.length,0x20)]);
  const send=async body=>(await fetch(url,{method:'POST',body})).status;
  assert.equal(await send(exact),200);
  assert.equal(await send(Buffer.concat([exact,Buffer.from(' ')])),400);
  json[json.indexOf('中')]=0xff;
  assert.equal(await send(json),400);
  assert.equal(received.length,1);
});
