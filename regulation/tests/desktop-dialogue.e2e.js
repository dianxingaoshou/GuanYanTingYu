import {_electron as electron,expect} from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createGateway} from '../gateway/server.js';
import {localPlan} from '../src/core.js';

const directory = path.resolve('.local/dialogue-'+Date.now());
await fs.mkdir(directory,{recursive:true});
let pendingReply;
let dialogueCalls = 0;
let planCalls = 0;
const supportCalls = [];
const server = createGateway({MODEL_API_KEY:'test'}, async (_url,options)=>{
  const request = JSON.parse(JSON.parse(options.body).messages[1].content);
  if (request.phase) {
    dialogueCalls++;
    if (request.text === '等等，我还需要想一下') await new Promise(resolve=>{pendingReply=resolve;});
    const response = request.text === '我想歇一会儿，你有什么提议' ? {
      action:'choose',activity:'break',mediaId:'guitar',reply:'听会儿吉他怎么样？',situation:'考前想歇一会儿'
    } : request.text === '那几拍老让我跟丢刚刚读到的地方' && request.canAskMusic ? {
      action:'ask_music',reply:'想调整一下吗？'
    } : request.situation.includes('健身') ? {
      action:'support',reply:request.preference==='listen' ? '健身这件事确实让你很累。你可以继续说。'
        : '你挺看重健身，但每次都练一小时也会累。可以先看看是不是原来的安排太费力。',
      situation:'健身很累，但也觉得它重要。'
    } : {action:'clarify',reply:'你想试试先做一小步吗？',situation:'实验记录需要补图。'};
    if (response.action === 'support') supportCalls.push(request);
    return Response.json({choices:[{message:{content:JSON.stringify(response)}}]});
  }
  planCalls++;
  const plan = localPlan(request.context,request.feedback);
  return Response.json({choices:[{message:{content:JSON.stringify(plan)}}]});
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const env = {...process.env,STUDIO_TEST_DATA:directory};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath = process.env.STUDIO_TEST_EXE;
let app;
let page;
try {
  app = await electron.launch(executablePath ? {executablePath,args:[],env} : {args:['.'],env});
  page = await app.firstWindow();
  const id = name=>page.locator('#'+name);
  const records = ()=>page.evaluate(async()=> (await window.desktop.load()).records);
  const answer = async text=>{
    await id('dialogue-reply').fill(text);
    await id('dialogue-reply').press('Enter');
  };
  const latest = ()=>page.locator('#dialogue-log .assistant').last();
  await page.waitForFunction(()=>typeof document.getElementById('dialogue-open')?.onclick === 'function');
  // 未配置云端、未导入检测结果、未填自评时也能直接点播。
  await id('dialogue-open').click();
  await expect(id('soulchat')).toBeHidden();
  await id('dialogue-read').uncheck();
  await page.evaluate(()=>{
    const play=HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play=function(...args){
      if (this.loop) window.testMusic=this;
      return play.apply(this,args);
    };
  });
  const isAudible=()=>page.evaluate(()=>Boolean(window.testMusic && !window.testMusic.paused &&
    window.testMusic.currentTime>0 && window.testMusic.volume>0));
  await answer('来点音乐听一听');
  await expect(id('audio-status')).toHaveText('正在播放纯音乐');
  await expect(latest()).toContainText('舒缓钢琴');
  assert.equal((await records())[0].context.pre,null);
  const initialVolume=Number(await id('volume').inputValue());
  await answer('这个公式看了三遍还是没懂，真烦');
  await expect(latest()).toContainText('我在听');
  const complaint='这首挺好，可我现在看公式，脑子更乱了。';
  await answer('音乐没问题，是公式让我分心');
  await expect(latest()).toContainText('我在听');
  await expect.poll(isAudible).toBe(true);
  await answer(complaint);
  await expect(latest()).toContainText('调轻一点');
  assert.equal(Number(await id('volume').inputValue()),initialVolume);
  await expect.poll(isAudible).toBe(true);
  await answer('嗯');
  await expect(latest()).toContainText('先照旧');
  assert.equal(Number(await id('volume').inputValue()),initialVolume);
  await answer('换成爵士');
  await expect(latest()).toContainText('轻摇');
  await answer(complaint);
  await expect(latest()).toContainText('调轻一点');
  await answer('第二个……算了，别关，小声点就好');
  await expect(id('volume')).toHaveValue(String(initialVolume-5));
  await expect.poll(isAudible).toBe(true);
  await answer('换成吉他');
  await expect(latest()).toContainText('弦乐');
  await answer('公式本来就绕，这段伴奏又让我跟丢了');
  await expect(latest()).toContainText('调轻一点');
  await answer('那就第二个吧');
  await expect(latest()).toContainText('计时继续');
  await expect.poll(isAudible).toBe(false);
  await answer('换成爵士');
  await expect(latest()).toContainText('轻摇');
  await answer(complaint);
  await expect(latest()).toContainText('调轻一点');
  await id('media').selectOption('guitar');
  await id('play-media').click();
  await answer('第二个吧');
  await expect(latest()).toContainText('我在听');
  await expect.poll(isAudible).toBe(true);
  await answer(complaint);
  await expect(latest()).toContainText('调轻一点');
  await answer('就这么放着吧，我只是看不懂这道题，有点烦');
  await expect(latest()).toContainText('我在听');
  await expect.poll(isAudible).toBe(true);
  await answer('换成爵士');
  await expect(latest()).toContainText('轻摇');
  await answer('我只想吐槽，这首让我分心');
  await expect(latest()).toContainText('我在听');
  await answer(complaint);
  await expect(latest()).toContainText('我在听');
  await answer('停一下');
  await expect(latest()).toContainText('已停止');
  await id('dialogue-close').click();
  await page.locator('[data-view="settings"]').click();
  await id('gateway').fill('http://127.0.0.1:'+server.address().port);
  await id('cloud').check();
  await id('save-settings').click();
  await page.getByText('设置已保存。',{exact:true}).waitFor();
  await page.locator('[data-view="home"]').click();

  await id('dialogue-open').click();
  await answer('我想歇一会儿，你有什么提议');
  await expect(latest()).toContainText('现在开始吗');
  await expect(id('session')).toBeHidden();
  const callsAtOffer = dialogueCalls;
  await answer('可以啊，就听这个吧');
  await expect(id('audio-status')).toHaveText('正在播放纯音乐');
  await expect(latest()).toContainText('温柔弦乐');
  assert.equal(dialogueCalls,callsAtOffer);
  await answer('那几拍老让我跟丢刚刚读到的地方');
  await expect(latest()).toContainText('调轻一点');
  await expect.poll(isAudible).toBe(true);
  await answer('先关了，我想安静看会儿');
  await expect(latest()).toContainText('计时继续');
  await expect.poll(isAudible).toBe(false);
  assert.equal((await records())[0].status,'running');
  await answer('停一下');
  await expect(latest()).toContainText('已停止');
  await id('dialogue-read').check();
  await id('dialogue-close').click();

  await id('dialogue-demo').click();
  await expect(id('soulchat')).not.toBeChecked();
  await id('soulchat').check();
  await expect(latest()).toContainText('报告还没写完');
  await expect(id('dialogue-voice-status')).toHaveText('正在播放对话配音');
  await id('dialogue-read').uncheck();
  await answer('我有点不知道怎么开始，手边的实验记录还缺一张图。');
  await expect(latest()).toContainText('先做一小步吗');
  await expect(latest()).toContainText('未配置 SoulChat');
  assert.equal(dialogueCalls,callsAtOffer+2);
  await answer('我不是因为报告没写完，是刚才开会的事');
  await expect(latest()).toContainText(/按你刚才|先做一小步/);
  await answer('任务拆解');
  await expect(id('step-label')).toHaveText('第 1 / 3 步');
  const first = (await records())[0];
  assert.equal(first.context.pre,null);
  assert.match(first.context.situation,/开会/);
  await answer('我完成了这一步');
  await expect(id('step-label')).toHaveText('第 2 / 3 步');
  const current = await id('step-text').textContent();

  await answer('我想先听点欢快的');
  await expect(id('audio-status')).toHaveText('正在播放纯音乐');
  await expect(latest()).toContainText('欢快');
  await expect.poll(async()=> (await records())[0].plan.mediaId).toBe('carefree');
  const pause = (await records()).find(record=>record.id===first.id);
  assert.equal(pause.index,1);
  assert.equal(pause.stepOutcomes[0],'completed');
  assert.ok(pause.suspendedAt);
  await answer('换一首舒缓的');
  await expect(latest()).toContainText('舒缓钢琴');
  await answer('把音乐关了吧');
  await expect(latest()).toContainText('计时继续');
  await answer('继续刚才的任务');
  await expect(id('step-text')).toHaveText(current);
  await expect(latest()).toContainText('接着刚才');
  assert.equal((await records()).find(record=>record.id===first.id).suspendedAt,undefined);

  await answer('注意力练习');
  await expect(latest()).toContainText('咱们先歇');
  await id('dialogue-read').check();
  await answer('再说一遍');
  await expect(id('dialogue-voice-status')).toHaveText('正在播放中文引导配音');
  await id('dialogue-read').uncheck();
  await answer('跳过这一步');
  await expect(id('step-label')).toHaveText('第 2 / 3 步');
  await answer('结束并复测');
  await expect(latest()).toContainText('零到十分');
  await answer('四分');
  await expect(latest()).toContainText('有帮助');
  await answer('有一点帮助');
  await expect(latest()).toContainText('把注意力放回眼前');
  await answer('有一点改善');
  await expect(latest()).toHaveText('缓一步本次反馈已记录。');
  const guide = (await records())[0];
  assert.equal(guide.post,4);
  assert.equal(guide.goalOutcome,'some');

  await answer('注意力练习');
  await expect(id('step-label')).toHaveText('第 1 / 3 步');
  await answer('结束并复测');
  await expect(latest()).toContainText('零到十分');
  await answer('零分');
  await expect(latest()).toContainText('有帮助');
  const reviewedId=(await records())[0].id;
  await answer('先不填了，能给我放点音乐吗？');
  await expect(id('audio-status')).toHaveText('正在播放纯音乐');
  const previous=(await records()).find(record=>record.id===reviewedId);
  assert.equal(previous.post,0);
  assert.equal(previous.helpfulness,null);
  assert.ok(previous.events.some(event=>event.type==='assessment_skipped'));
  await answer('停一下');
  await expect(latest()).toContainText('已停止');

  await answer('等等，我还需要想一下');
  await expect.poll(()=>Boolean(pendingReply)).toBe(true);
  await answer('停一下');
  await expect(latest()).toContainText('已停止');
  pendingReply();
  await expect(latest()).toContainText('已停止');
  await id('dialogue-close').click();
  await expect(id('setup')).toBeVisible();
  await expect(id('resume-paused')).toBeVisible();
  await id('resume-paused').click();
  await expect(id('step-text')).toHaveText(current);
  await id('stop').click();
  await id('skip-assessment').click();

  await id('dialogue-demo').click();
  await answer('任务拆解');
  await expect(id('step-label')).toHaveText('第 1 / 3 步');
  await answer('我完成了这一步');
  await expect(id('step-label')).toHaveText('第 2 / 3 步');
  const report = (await records())[0];
  const plansBeforeChat = planCalls;
  await answer('实验报告先不管了，我感觉健身好累，但是健身又很好，我该怎么办');
  await expect(id('dialogue-topic')).toContainText('健身');
  await expect(id('dialogue-topic')).not.toContainText('报告');
  await expect(id('dialogue-demo-label')).toBeHidden();
  await expect(latest()).toContainText('看重健身');
  await expect(id('session')).toBeHidden();
  assert.equal(supportCalls[0].text.includes('报告'),false);
  assert.deepEqual(supportCalls[0].recent,[]);
  assert.equal((await records()).find(item=>item.id===report.id).index,1);
  assert.ok((await records()).find(item=>item.id===report.id).suspendedAt);
  await answer('我只想聊聊，先别给建议');
  await expect(latest()).toContainText('你可以继续说');
  assert.equal(supportCalls.at(-1).preference,'listen');
  await answer('每次其实最累的是练完之后还要赶地铁');
  await expect.poll(()=>supportCalls.length).toBe(3);
  assert.equal(supportCalls.at(-1).preference,'listen');
  assert.equal(supportCalls.at(-1).recent.some(item=>item.text.includes('报告')),false);
  await answer('帮我想个办法');
  await expect(latest()).toContainText('原来的安排');
  assert.equal(supportCalls.at(-1).preference,'ideas');
  assert.equal(planCalls,plansBeforeChat);
  await answer('回到刚才的实验报告');
  await expect(latest()).toContainText('接着刚才');
  assert.equal((await records()).find(item=>item.id===report.id).suspendedAt,undefined);
  await expect(id('step-label')).toHaveText('第 2 / 3 步');
  console.log('PASS: cloud dialogue, corrected context, direct choice, task pause and resume, local music, bundled speech, text review, late response cancellation, manual resume');
} catch (error) {
  if (page) {
    console.error('Dialogue calls:',dialogueCalls,'Status:',await page.locator('#dialogue-status').textContent());
    console.error((await page.pageErrors()).map(error=>error.message));
  }
  throw error;
} finally {
  pendingReply?.();
  await app?.close();
  await new Promise(resolve=>server.close(resolve));
}
