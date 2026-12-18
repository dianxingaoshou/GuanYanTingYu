// Test-only provider for check_chat.py. Exercises the real gateway, including its
// input schema, DeepSeek request builder, local authorization and response checks.
import {appendFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';

if(!process.env.STUDIO_TEST_FILE) throw Error('Run scripts.check_chat');
globalThis.fetch=async(url,options)=>{
  // No real provider traffic. Only the test credential is accepted.
  if(url!=='https://api.deepseek.com/chat/completions' || options.headers.Authorization!=='Bearer offline-test-value')
    throw Error('Unexpected destination or credentials');
  const {model,messages,thinking,response_format}=JSON.parse(options.body);
  const input=JSON.parse(messages[1].content);
  appendFileSync(process.env.STUDIO_TEST_FILE,JSON.stringify({model,thinking,response_format,input})+'\n');
  if(input.text==='模拟超时') await delay(1800,null,{signal:options.signal});
  if(input.text==='模拟接口故障') return new Response('',{status:502});
  const result=input.spoken?.source==='example' && input.preference==='ideas'
    ? {action:'support',reply:'准备这么久，临到上台还是怕忘词，这份担心挺磨人的。可以先把开场第一句和几个关键词记牢，真卡住时看一眼提纲，把话接回来。'}
    : input.text==='我想试一种别的办法'
    ? {action:'choose',activity:'break',mediaId:'guitar',reply:'愿意听一段轻柔的吉他吗？'}
    : {action:'support',reply:input.text==='模拟超时'?'这条迟到的结果不应出现。':'你最想先聊哪一部分？',situation:'正在准备一次表达。'};
  return Response.json({choices:[{message:{content:JSON.stringify(result)}}]});
};
await import('../regulation/gateway/desktop-service.js');
