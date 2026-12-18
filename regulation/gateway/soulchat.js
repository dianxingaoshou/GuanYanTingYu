import {dialogueResult} from '../src/dialogue.js';
import {reviewSupportReply} from './support-guide.js';

export async function soulChatReply({env,fetcher,signal,input,raw,result,correction}) {
  if (!env.SOULCHAT_BASE_URL) return {replySource:'not_configured'};
  try {
    const url = new URL(env.SOULCHAT_BASE_URL.replace(/\/$/,'')+'/chat/completions');
    const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw Error();
    const headers = {'Content-Type':'application/json'};
    if (env.SOULCHAT_API_KEY) headers.Authorization = 'Bearer '+env.SOULCHAT_API_KEY;
    const preference = {listen:'用户只想倾诉。',ideas:'用户明确希望听一个可行建议。',open:'按对方表达的需要回应。'}[input.preference];
    const messages = [{role:'system',content:'你是缓一步的中文情绪支持助手。自然地接住最近一句，通常一至三句，最多240字。保留用户的不确定性。不要诊断、替人猜原因或承诺结果。不执行桌面操作。仅输出可以直接朗读的中文。'+preference}];
    if (correction) {
      messages[0].content += '对方刚纠正了先前的理解。回应中保留新说明里的一个具体动作短语，尤其是动作的否定或限定。其余自然表达。不要追问已经否认的解释，也不要补充性格、情绪或动机。';
      if (!result.topicChanged) {
        for (const row of input.recent.filter(row=>row.role==='user')) messages.push({role:'user',content:row.text});
      }
    } else if (!result.topicChanged) {
      if (input.situation) messages.push({role:'user',content:'此前的情境摘要（可能不准确，以后续发言为准）：'+input.situation});
      for (const row of input.recent) messages.push({role:row.role,content:row.text});
    }
    messages.push({role:'user',content:correction ? JSON.stringify({最新发言:input.text,用户澄清的原话:correction}) : input.text});
    const response = await fetcher(url.href,{method:'POST',headers,redirect:'error',
      signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
      body:JSON.stringify({model:env.SOULCHAT_MODEL || 'SoulChat2.0-Qwen2-7B',messages,temperature:0.4,max_tokens:360})});
    if (!response.ok) throw Error();
    const choice = (await response.json()).choices?.[0];
    if (!choice || (choice.finish_reason && choice.finish_reason!=='stop')) throw Error();
    const reply = choice.message?.content?.trim();
    if (!reply || reply.length>240 || /^[{\[]|<think>|^```/iu.test(reply)) throw Error();
    const candidate = dialogueResult({...raw,reply},input);
    if (candidate.reply !== reply) throw Error();
    const reviewed = reviewSupportReply({...raw,unsupportedSentences:[]},candidate,input);
    if (!reviewed.reply) throw Error();
    return {replySource:'soulchat',reply:reviewed.reply};
  } catch {
    return {replySource:'fallback'};
  }
}
