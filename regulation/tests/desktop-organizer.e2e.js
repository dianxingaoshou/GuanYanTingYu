import {_electron as electron, expect} from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createGateway} from '../gateway/server.js';
import {localPlan} from '../src/core.js';

const dir=path.resolve('.local/stage3-'+Date.now());
await fs.mkdir(dir,{recursive:true});
const sent=[];
let hold=false, release;
const suggestions={summary:['汇报时有个问题没答上来。'],perspective:['先把数据来源说明补完整。','一次回答不能说明整个项目的情况。'],action:['找一张图并核对数据来源。']};
const server=createGateway({MODEL_API_KEY:'test'},async(_url,options)=>{
  const input=JSON.parse(JSON.parse(options.body).messages[1].content);
  sent.push(input);
  if(hold)await new Promise(resolve=>{release=resolve;});
  const output=input.stage?{suggestions:suggestions[input.stage]}:localPlan(input.context,input.feedback);
  return Response.json({choices:[{message:{content:JSON.stringify(output)}}]});
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const env={...process.env,STUDIO_TEST_DATA:dir};delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.STUDIO_TEST_EXE;
let app;
try {
  app=await electron.launch(executablePath?{executablePath,args:[],env}:{args:['.'],env});
  const page=await app.firstWindow();
  const $=id=>page.locator('#'+id);
  const state=()=>page.evaluate(()=>window.desktop.load());
  const activity=id=>page.locator(`[data-activity="${id}"]`);
  const file=object=>({name:'detection.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(object))});
  const scores={positive:.1,negative:.7,neutral:.1,uncertain:.1};
  const originalExport={schema_version:1,session:{mode:'real'},user:{name:'不应进入记录的姓名'},utterances:[{text:'原始转写不得发送'}],self_reports:[{distress:9}],observations:[
    {modality:'audio',t_start:4,t_end:7,valid:true,quality:.8,scores},
    {modality:'visual',t_start:6,t_end:8,valid:true,quality:.1,scores}
  ]};
  await page.locator('[data-view="settings"]').click();await $('gateway').fill(`http://127.0.0.1:${server.address().port}`);
  await $('cloud').check();await $('persist').check();await $('save-settings').click();
  await expect($('mode-badge')).toHaveText('云端规划已启用');await page.locator('[data-view="home"]').click();
  await $('observation-import').locator('summary').click();
  await $('observation-file').setInputFiles(file({broken:true}));
  await expect($('notice')).toContainText('无法识别此格式');
  await $('observation-file').setInputFiles(file(originalExport));
  await expect($('observation-text')).toContainText('声音偏负向，画面此段未提供可用线索');
  await expect($('situation')).toHaveValue('');await expect($('pre')).toHaveValue('');
  await $('dismiss-observation').click();await expect($('observation-review')).toBeHidden();
  await $('observation-file').setInputFiles(file(originalExport));
  await $('adopt-observation').click();await expect($('observation-status')).toContainText('已选用');
  await page.screenshot({path:path.join(dir,'detection-review.png'),fullPage:true});

  await activity('organizer').click();
  await $('situation').fill('今天汇报没答上来，我担心老师认为我没准备好。');
  await $('plan').click();await $('start').click();
  await expect($('sound-controls')).toBeHidden();
  assert.equal(sent.length,0,'创建工作台不发云端请求');
  await $('organizer-suggest').click();
  await $('organizer-suggestions').getByRole('button',{name:suggestions.summary[0]}).click();
  assert.equal((await state()).records[0].workbench.facts,'','候选须经显式确认');
  await $('organizer-event').fill('老师让我补一下数据来源。');await $('organizer-thought').fill('我担心老师觉得我没有准备好。');
  await $('organizer-continue').click();
  await $('organizer-suggest').click();await expect($('organizer-suggestions').getByRole('button')).toHaveCount(2);
  assert.deepEqual(sent.at(-1),{stage:'perspective',facts:'老师让我补一下数据来源。',thought:'我担心老师觉得我没有准备好。'});
  await $('organizer-suggestions').getByRole('button',{name:suggestions.perspective[1]}).click();
  await $('organizer-continue').click();await expect($('organizer-next-action')).toBeVisible();
  await $('organizer-back').click();await $('organizer-back').click();
  await $('organizer-event').fill('老师请我在下次汇报说明图表的数据来源。');
  await $('organizer-continue').click();await expect($('organizer-expression')).toHaveValue('');
  await $('organizer-keep').click();await expect($('organizer-next-action')).toBeVisible();
  await $('organizer-suggest').click();await $('organizer-suggestions').getByRole('button',{name:suggestions.action[0]}).click();
  await $('organizer-action').fill('找到图 1 对应的数据文件。');
  await page.screenshot({path:path.join(dir,'organizer-action.png'),fullPage:true});
  await $('organizer-handoff').click();await expect($('goal-question')).toContainText('更清楚自己在意');
  await $('post').selectOption('5');await $('helpfulness').selectOption('same');await $('goal-result').selectOption('some');
  await $('save-assessment').click();await expect($('setup')).toBeVisible();
  await expect(activity('task_split')).toHaveAttribute('aria-pressed','true');
  await expect($('situation')).toHaveValue('找到图 1 对应的数据文件。');await expect($('pre')).toHaveValue('');
  const organized=(await state()).records[0];
  assert.equal(organized.workbench.perspectiveChoice,'kept');
  assert.equal(organized.workbench.action,'找到图 1 对应的数据文件。');assert.equal(organized.goalOutcome,'some');
  assert.equal(organized.observation.source,'session');
  assert.doesNotMatch(JSON.stringify({organized,sent}),/原始转写不得发送|不应进入记录的姓名/);
  await $('pre').selectOption('4');await $('plan').click();await expect($('start')).toBeVisible();
  await expect.poll(async()=> (await state()).records[0].previousId).toBe(organized.id);
  assert.equal((await state()).records[0].observation,undefined);
  assert.equal(sent.at(-1).context.observation,undefined);
  await $('stop').click();await $('skip-assessment').click();

  // 停止后不得写入迟到建议，关闭云端后可手动完成并跳过表达与行动。
  await activity('organizer').click();await $('situation').fill('现在只想整理一次组员讨论。');
  await $('plan').click();await $('start').click();
  hold=true;await $('organizer-suggest').click();await expect.poll(()=>Boolean(release)).toBe(true);
  await $('stop').click();await expect($('assessment')).toBeVisible();release();hold=false;
  assert.equal((await state()).records[0].status,'cancelled');
  await expect($('organizer-suggestions').getByRole('button')).toHaveCount(0);await $('skip-assessment').click();
  await page.locator('[data-view="settings"]').click();await $('cloud').uncheck();await $('save-settings').click();
  await expect($('mode-badge')).toHaveText('本地固定流程');await page.locator('[data-view="home"]').click();
  await $('plan').click();await $('start').click();await expect($('organizer-suggest')).toBeHidden();
  await $('organizer-event').fill('组员约明天再讨论分工。');await $('organizer-continue').click();
  await $('organizer-skip').click();await $('organizer-skip').click();
  await expect($('assessment')).toBeVisible();
  await expect.poll(async()=> (await state()).records[0].workbench.perspectiveChoice).toBe('skipped');
  assert.equal((await state()).records[0].workbench.action,'');
  console.log('PASS: observation import and opt-in, model suggestions with user confirmation, backward edits, task handoff, stop and manual organizer');
  console.log('Screenshots: '+dir);
} finally {
  if(release)release();
  if(app)await app.close();
  await new Promise(resolve=>server.close(resolve));
}
