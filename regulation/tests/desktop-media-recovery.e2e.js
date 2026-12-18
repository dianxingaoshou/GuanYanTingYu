import {_electron as electron, expect} from '@playwright/test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {localPlan} from '../src/core.js';

const dir=path.resolve('.local/stage2-'+Date.now());
await fs.mkdir(dir,{recursive:true});
const requests=[];
let disconnected=false, speechPending=false, releaseSpeech;
const sampleRate=8000, sampleCount=3200;
const wave=Buffer.alloc(44 + sampleCount*2);
wave.write('RIFF');wave.writeUInt32LE(wave.length-8,4);wave.write('WAVEfmt ',8);
wave.writeUInt32LE(16,16);wave.writeUInt16LE(1,20);wave.writeUInt16LE(1,22);
wave.writeUInt32LE(sampleRate,24);wave.writeUInt32LE(sampleRate*2,28);wave.writeUInt16LE(2,32);wave.writeUInt16LE(16,34);
wave.write('data',36);wave.writeUInt32LE(sampleCount*2,40);
const server=http.createServer(async(req,res)=>{
  if(req.url==='/plan' && disconnected){req.socket.destroy();return;}
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const body=JSON.parse(Buffer.concat(chunks).toString());
  requests.push({route:req.url,body});
  if(req.url==='/speech' && speechPending)await new Promise(resolve=>{releaseSpeech=resolve;});
  if(res.destroyed)return;
  res.setHeader('Content-Type','application/json');
  if(req.url==='/speech'){res.end(JSON.stringify({mime:'audio/wav',audio:wave.toString('base64')}));return;}
  const plan=localPlan(body.context,body.feedback);
  if(body.context.activity==='break')plan.mediaId='carefree';
  res.end(JSON.stringify({plan,source:'cloud'}));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
function seedMemory(id,sceneId,text,confirmed=true){return {id,sceneId,text,confirmed,activity:'task_split',date:'2026-11-20T00:00:00.000Z'};}
await fs.writeFile(path.join(dir,'studio.json'), JSON.stringify({records:[],memories:[
  seedMemory('report','report','写报告时要简短提示'),seedMemory('coding','experiment','调试时想把报错先保存下来'),
  seedMemory('candidate','report','未确认提示',false),seedMemory('legacy',undefined,'早期偏好')
],settings:{persist:true,cloud:true,gateway:`http://127.0.0.1:${server.address().port}`,token:'',voiceMode:'gateway'}}));
const env={...process.env,STUDIO_TEST_DATA:dir};delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.STUDIO_TEST_EXE;
let app;
try {
  app=await electron.launch(executablePath?{executablePath,args:[],env}:{args:['.'],env});
  let page=await app.firstWindow();
  const control=id=>page.locator('#'+id);
  const state=()=>page.evaluate(()=>window.desktop.load());
  const stopAndReset=async()=>{await control('stop').click();await control('skip-assessment').click();await expect(control('setup')).toBeVisible();};
  await control('situation').fill('报告的结果分析写不出来');await control('pre').selectOption('6');
  await expect(control('scene-match')).toContainText('写作与报告，1 条');
  await control('plan').click();await expect(control('start')).toBeVisible();
  assert.deepEqual(requests.at(-1).body.memories.map(m=>m.text),['写报告时要简短提示']);
  assert.equal(requests.at(-1).body.context.sceneId,'report');
  await control('start').click();

  // 调节期间断开网络。保留当前卡、计时和进度，用户可决定重试或改用本地。
  const original=await control('step-text').textContent();
  disconnected=true;
  await control('feedback').fill('这一步太大，请缩小');await control('adjust').click();
  await expect(control('recovery')).toBeVisible();
  await expect(control('recovery-detail')).toContainText('计时继续');
  await expect(control('step-text')).toHaveText(original);
  await control('keep-step').click();await expect(control('recovery')).toBeHidden();
  await control('adjust').click();await expect(control('recovery')).toBeVisible();
  disconnected=false;
  await control('retry-cloud').click();await expect(control('step-title')).toHaveText('只找到一个入口');
  await expect(control('session-source')).toHaveText('云端 AI 计划');
  disconnected=true;
  await control('adjust').click();await expect(control('recovery')).toBeVisible();
  await control('use-local').click();await expect(control('step-title')).toHaveText('只找到一个入口');
  await expect.poll(async()=> (await state()).records[0]?.offlineMode).toBe(true);
  await stopAndReset();

  // 初始计划断网时保留表单，用户明确选择本地后才进入计划预览。
  await page.locator('[data-activity="break"]').click();
  await control('situation').fill('午休，想找一段背景声放松');await control('plan').click();
  await expect(control('recovery')).toBeVisible();await expect(control('keep-step')).toBeHidden();
  await expect(control('situation')).toHaveValue('午休，想找一段背景声放松');
  await control('retry-cloud').click();await expect(control('recovery')).toBeVisible();
  await control('use-local').click();await expect(control('start')).toBeVisible();
  await expect.poll(async()=> (await state()).records[0]?.source).toBe('local');
  await expect(control('media')).toHaveValue('piano');
  assert.deepEqual(await control('media').locator('option').evaluateAll(items=>items.map(o=>o.value)),
    ['piano','guitar','carefree','bossa','dream','quiet']);
  for (const id of ['carefree','bossa','dream']) {
    await control('media').selectOption(id);
    await control('preview-media').click();
    await expect(control('audio-status')).toContainText('正在试听');
    await control('stop-preview').click();
    await expect(control('audio-status')).toContainText('试听已停止');
  }
  await control('media').selectOption('guitar');await control('preview-media').click();
  await expect(control('audio-status')).toContainText('正在试听');
  await expect(control('audio-status')).toHaveText('试听结束，活动尚未开始',{timeout:8500});
  let record=(await state()).records[0];
  assert.equal(record.status,'ready');assert.equal(record.elapsed,0);assert.equal(record.plan.mediaId,'piano');
  assert.equal(record.events.some(e=>e.type==='media_previewed'),true);
  assert.equal(record.events.some(e=>e.type==='media_played'),false);
  await control('preview-media').click();await control('stop-preview').click();
  await expect(control('audio-status')).toHaveText('试听已停止，活动尚未开始');
  await control('start').click();await expect(control('audio-status')).toHaveText('正在播放纯音乐');
  await control('media').selectOption('piano');await control('play-media').click();
  await expect.poll(async()=> (await state()).records[0].plan.mediaId).toBe('piano');
  await stopAndReset();

  // 使用测试音轨验证逐段回放和迟到语音中断。真实语音供应商另行验证。
  disconnected=false;
  await page.locator('[data-activity="grounding"]').click();
  await control('situation').fill('汇报前有点紧张，想看看眼前的东西');
  await control('plan').click();await control('start').click();
  await expect(control('session-source')).toContainText('本地固定流程');
  await control('edit-step').fill('先看看手边的杯子，注意一下它的颜色。');
  await control('save-step').click();
  await control('voice-rate').selectOption('0.8');
  const step=await control('step-text').textContent();
  await control('speak').click();
  await expect(control('audio-status')).toHaveText('已播完，等待你决定下一步');
  await expect(control('speak')).toHaveText('重听这一段');
  await expect(control('step-text')).toHaveText(step);
  await expect.poll(async()=> (await state()).records[0].events.filter(e=>e.type==='speech_requested').length).toBe(1);
  assert.equal((await state()).records[0].events.find(e=>e.type==='speech_requested').rate,0.8);
  speechPending=true;await control('speak').click();
  await expect.poll(()=>Boolean(releaseSpeech)).toBe(true);
  await control('stop-voice').click();
  await expect(control('audio-status')).toHaveText('已切换为文字，当前步骤继续。');
  releaseSpeech();speechPending=false;
  await expect(control('speak')).toBeHidden();
  await page.waitForTimeout(450);
  await expect(control('audio-status')).toHaveText('已切换为文字，当前步骤继续。');
  await control('skip').click();await expect(control('step-label')).toHaveText('第 2 / 3 步');
  await control('stop-voice').click();await expect(control('speak')).toHaveText('朗读这一段');
  await control('speak').click();
  await expect(control('audio-status')).toHaveText('正在播放中文引导配音');
  await expect.poll(async()=> (await state()).records[0].events.some(e=>e.type==='speech_requested' && e.mode==='recording')).toBe(true);
  await control('edit-step').fill('可以看看手边的书。它是什么颜色的？现在休息一会儿。');
  await control('save-step').click();
  await page.locator('[data-view="settings"]').click();
  await expect(control('voice-mode')).toHaveValue('gateway');
  await control('voice-mode').selectOption('system');await control('save-settings').click();
  await page.getByText('设置已保存。',{exact:true}).waitFor();
  await page.locator('[data-view="home"]').click();
  const localChinese = await page.evaluate(()=>speechSynthesis.getVoices().some(v=>v.localService && /zh/i.test(v.lang)));
  await control('speak').click();
  if (localChinese) {
    await expect(control('audio-status')).toHaveText(/正在播放系统语音|已播完，等待你决定下一步/);
    await expect.poll(async()=> (await state()).records[0].events.some(e=>e.type==='speech_requested' && e.mode==='system')).toBe(true);
  } else {
    await expect(control('audio-status')).toHaveText('未找到本机中文语音，当前文字仍可阅读。');
  }
  console.log(`System Chinese voice ${localChinese ? 'started playback' : 'unavailable; text fallback verified'}`);
  await stopAndReset();

  await page.locator('[data-view="memory"]').click();await control('memory-filter').selectOption('report');
  await expect(control('memory-list').locator('article')).toHaveCount(2);
  await control('memory-list').getByRole('button',{name:'取消确认'}).click();
  await expect(control('memory-list').getByRole('button',{name:'确认这条偏好'})).toHaveCount(2);
  await page.locator('[data-view="home"]').click();await page.locator('[data-activity="task_split"]').click();
  await control('situation').fill('还是在写报告，找不到下一步');await control('plan').click();
  await expect(control('start')).toBeVisible();
  assert.deepEqual(requests.at(-1).body.memories,[]);
  await stopAndReset();
  const testSituation='调试代码时找不到下一步';
  const newPreference='写代码时只看一条提示';
  async function checkPlan(expected) {
    await page.locator('[data-view="home"]').click();
    await page.locator('[data-activity="task_split"]').click();
    await control('situation').fill(testSituation);
    const hint=await control('scene-match').innerText();
    const before=requests.length;
    await control('plan').click();
    await expect(control('start')).toBeVisible();
    const plans=requests.slice(before).filter(r=>r.route==='/plan');
    assert.equal(plans.length,1);
    assert.deepEqual({hint,memories:plans[0].body.memories.map(m=>m.text)},{
      hint:'当前情境 · 实验与编程，'+(expected.length?'1 条已确认偏好可用于云端规划':'暂无可匹配的已确认偏好'),
      memories:expected
    });
  }
  await page.locator('[data-view="settings"]').click();
  for(const enabled of [false,true]){
    await control('persist').setChecked(enabled);await control('save-settings').click();
    await expect.poll(async()=>(await state()).settings.persist).toBe(enabled);
  }
  assert.ok((await state()).memories.some(m=>m.id==='coding' && m.confirmed));
  await checkPlan([]);
  await control('start').click();await control('finish').click();
  await control('post').selectOption('2');await control('helpfulness').selectOption('helpful');
  await control('note').fill(newPreference);await control('save-assessment').click();
  await page.locator('[data-view="memory"]').click();
  await control('memory-filter').selectOption('experiment');
  await control('memory-list').getByRole('button',{name:'确认这条偏好',exact:true}).click();
  await expect.poll(async()=>(await state()).memories.find(m=>m.text===newPreference)?.confirmed).toBe(true);
  await checkPlan([newPreference]);
  await app.close();
  app=await electron.launch(executablePath?{executablePath,args:[],env}:{args:['.'],env});
  page=await app.firstWindow();
  assert.deepEqual((await state()).memories.map(m=>m.text),[newPreference]);
  await checkPlan([newPreference]);
  console.log('PASS: contextual memory and revocation, gateway disconnect and local recovery, audio preview, voice rate and replay, late speech suppression');
}finally{
  if(releaseSpeech)releaseSpeech();
  if(app)await app.close();
  await new Promise(resolve=>server.close(resolve));
}
