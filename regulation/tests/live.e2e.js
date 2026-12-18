// 显式执行才调用真实模型（约7次）；不在 npm test 或 CI 中自动运行。
// 只使用下方虚构情境，测试档案与用户真实记录隔离；不输出密钥。
import {_electron as electron, expect} from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createGateway} from '../gateway/server.js';
import {validatePlan} from '../src/core.js';

if (!process.env.MODEL_API_KEY) throw Error('请先在本机 .env 配置 MODEL_API_KEY');
const report={at:new Date().toISOString(),model:process.env.MODEL_NAME,syntheticInputs:true,checks:[]};
const dir=path.resolve('.local/live-'+Date.now());await fs.mkdir(dir,{recursive:true});
const server=createGateway();let app;
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url=`http://127.0.0.1:${server.address().port}`;
const context={activity:'task_split',situation:'虚构测试：明天要交实验报告，结果分析还没写。我一直修改格式，不知道从哪里开始。',tried:'已有三张结果图，尚未写观察。',preference:'少说一点，一次只给一个能开始的小动作。',pre:6,seconds:300};
const record=(name,start,details)=>{const row={name,seconds:Number(((performance.now()-start)/1000).toFixed(2)),...details};report.checks.push(row);console.log(JSON.stringify(row));};
try {
  const env={...process.env,STUDIO_TEST_DATA:dir};
  delete env.ELECTRON_RUN_AS_NODE;delete env.MODEL_API_KEY;delete env.TTS_API_KEY;delete env.GATEWAY_TOKEN;
  app=await electron.launch({args:['.'],env});
  const page=await app.firstWindow();page.setDefaultTimeout(50000);
  await page.locator('#plan').waitFor();
  await page.locator('[data-view="settings"]').click();
  await page.locator('#gateway').fill(url);
  if(process.env.GATEWAY_TOKEN)await page.locator('#token').fill(process.env.GATEWAY_TOKEN);
  await page.locator('#cloud').check();await page.locator('#persist').check();await page.locator('#save-settings').click();
  await page.getByText('设置已保存。',{exact:true}).waitFor();
  await page.locator('[data-view="home"]').click();
  await page.locator('#situation').fill(context.situation);await page.locator('#tried').fill(context.tried);await page.locator('#preference').fill(context.preference);
  await page.locator('#scene').selectOption('report');
  await page.locator('#pre').selectOption('6');await page.locator('#duration').selectOption('300');
  let start=performance.now();await page.locator('#plan').click();await page.locator('#start').waitFor();
  assert.equal(await page.locator('#session-source').textContent(),'云端 AI 计划');
  let saved=await page.evaluate(()=>window.desktop.load());
  assert.equal(saved.records[0].context.goalId,'start_task');
  assert.equal(saved.records[0].context.sceneId,'report');
  validatePlan(saved.records[0].plan,'task_split');record('desktop_real_plan',start,{plan:saved.records[0].plan});
  const initialPlan=JSON.stringify(saved.records[0].plan);
  await page.locator('#start').click();
  start=performance.now();await page.locator('#feedback').fill('这一步还是太大。请只让我找到一张图，先不要写观察。');await page.locator('#adjust').click();
  await expect.poll(async()=>{
    const state=await page.evaluate(()=>window.desktop.load());
    return state.records[0]?.events.some(e=>e.type==='plan_revised');
  },{timeout:50000}).toBe(true);
  saved=await page.evaluate(()=>window.desktop.load());
  assert.notEqual(JSON.stringify(saved.records[0].plan),initialPlan,'反馈应改变计划');
  assert.ok(saved.records[0].events.some(e=>e.type==='plan_revised'));
  record('desktop_real_revision',start,{plan:saved.records[0].plan});
  await page.screenshot({path:path.join(dir,'real-plan.png'),fullPage:true});
  await page.locator('#finish').click();
  await page.locator('#note').fill('这次写报告，拆小步骤后更容易开始，但我不喜欢执行时一直有语音。');
  start=performance.now();await page.getByRole('button',{name:'用 AI 整理为偏好候选'}).click();
  await page.getByText('已生成候选，请先检查或修改；记录反馈后还需要在“我的偏好”确认。',{exact:true}).waitFor();
  record('desktop_real_memory',start,{candidate:await page.locator('#note').inputValue()});
  await page.locator('#post').selectOption('5');await page.locator('#helpfulness').selectOption('helpful');
  await page.locator('#goal-result').selectOption('some');await page.locator('#save-assessment').click();
  await page.locator('#history .record').waitFor();saved=await page.evaluate(()=>window.desktop.load());
  assert.equal(saved.records[0].post,5);assert.equal(saved.records[0].goalOutcome,'some');assert.equal(saved.memories[0].confirmed,false);
  assert.equal(saved.memories[0].sceneId,'report');
  // 验证安静休息走固定卡，感官注意走真实模型。
  for(const [activity,situation,preference] of [
    ['break','虚构测试：实验卡住，想休息三分钟。','不想听声音，只要安静休息。'],
    ['grounding','虚构测试：汇报前有点紧张，想把注意力带回现在。','保持睁眼，提示简短。']]){
    start=performance.now();const response=await fetch(url+'/plan',{method:'POST',headers:{'Content-Type':'application/json',...(process.env.GATEWAY_TOKEN?{Authorization:'Bearer '+process.env.GATEWAY_TOKEN}:{})},
      body:JSON.stringify({context:{...context,activity,situation,preference,tried:'',seconds:180},feedback:'',memories:[]}),signal:AbortSignal.timeout(45000)});
    assert.equal(response.status,200,`${activity} HTTP ${response.status}`);
    const body=await response.json();validatePlan(body.plan,activity);
    if(activity==='break'){
      assert.equal(body.source,'local');assert.equal(body.plan.mediaId,'quiet');assert.equal(body.plan.steps.length,1);
    } else assert.equal(body.source,'cloud');
    record(activity==='break'?'local_quiet_rest':'real_grounding',start,{plan:body.plan});
  }
  // 工作台从待核对摘要、两条候选表达进入行动，全部使用虚构资料。
  await page.locator('[data-view="home"]').click();await page.locator('[data-activity="organizer"]').click();
  await page.locator('#situation').fill('虚构测试：汇报时有一题没答上，老师请我补充数据来源。我担心自己准备得不够。');
  await page.locator('#pre').selectOption('5');await page.locator('#plan').click();await page.locator('#start').click();
  const requestSuggestion=async(stage,count)=>{
    const start=performance.now();await page.locator('#organizer-suggest').click();
    const candidates=page.locator('#organizer-suggestions button');
    await expect(candidates).toHaveCount(count,{timeout:45000});
    record('organizer_'+stage,start,{suggestions:await candidates.allTextContents()});
    return candidates;
  };
  await requestSuggestion('summary',1);
  await page.locator('#organizer-event').fill('汇报时有一个问题没答上，老师请我补充数据来源。');
  await page.locator('#organizer-thought').fill('我担心老师觉得我准备得不够。');await page.locator('#organizer-continue').click();
  await requestSuggestion('perspective',2);
  await page.locator('#organizer-keep').click();
  const suggested=await requestSuggestion('action',1);await suggested.first().click();
  await page.screenshot({path:path.join(dir,'organizer-live.png'),fullPage:true});
  await page.locator('#organizer-action').fill('找到图表的数据来源。');await page.locator('#organizer-continue').click();
  await expect(page.locator('#goal-question')).toContainText('更清楚自己在意');
  await page.locator('#post').selectOption('5');await page.locator('#helpfulness').selectOption('same');await page.locator('#save-assessment').click();
  await expect.poll(async()=> (await page.evaluate(()=>window.desktop.load())).records[0].post).toBe(5);
  const organized=(await page.evaluate(()=>window.desktop.load())).records[0];
  assert.equal(organized.workbench.perspectiveChoice,'kept');assert.equal(organized.workbench.action,'找到图表的数据来源。');
  report.status='passed';
} catch(error) {
  report.status='failed';
  // 只写错误类型和安全的断言/网关信息，避免第三方内容带出配置。
  report.error=String(error.message).replaceAll(process.env.MODEL_API_KEY,'[redacted]').slice(0,1500);
  console.error(report.error);process.exitCode=1;
} finally {
  if(app)await app.close();await new Promise(r=>server.close(r));
  await fs.writeFile(path.join(dir,'report.json'),JSON.stringify(report,null,2));
  console.log('Live test '+report.status+'; report: '+path.join(dir,'report.json'));
}
