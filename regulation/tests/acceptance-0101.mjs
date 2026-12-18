import { _electron as electron, expect } from '@playwright/test';
import { createGateway } from '../gateway/server.js';
import { MEDIA } from '../src/core.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

function test(text,want,extra={}) {return {text,want,...extra};}
const offline = [
 ['考前压力，点播和控制',[
  test('数学快考试了，作业还没写完','idle'),test('来点音乐听一听','piano'),test('换成爵士','bossa'),test('小声一点','bossa',{quieter:true}),test('关音乐','quiet'),test('放首欢快的','carefree'),test('结束并复测','review'),test('跳过','skipped')]],
 ['复述、假设、犹豫与否定',[
  test('如果我说来点音乐，会马上播吗？','idle'),test('老师说「放首欢快的」','idle'),test('我还没决定听音乐还是继续复习','idle'),test('我不想听音乐','idle'),test('放一首舒缓的钢琴曲','piano'),test('停一下','stop')]],
 ['日常口语直接点播', [test('帮我放首轻音乐吧','music')]],
 ['带情境的点播',[test('作业写得有点烦，给我放点音乐吧','music')]],
 ['礼貌点播',[test('能给我放点音乐吗？','music')]],
 ['明确风格与转写',[test('来电音乐听听','piano'),test('换一首梦幻的','dream'),test('换成吉他','guitar')]],
 ['用户礼貌要求停播',[test('来点音乐','piano'),test('把音乐关了吧','quiet')]],
 ['复测时主动提出点播',[test('注意力练习','grounding'),test('结束并复测','review'),test('我不想打分，来点音乐听听','music')]],
 ['任务暂停后恢复原步骤',[test('任务拆解','task_split'),test('我完成了这一步','task_split',{index:1}),test('放首欢快的','carefree'),test('继续刚才的任务','task_split',{index:1}),test('停一下','stop')]],
 ['新话题带明确点播',[test('实验报告先不管了，放首欢快的','carefree')]],
 ['零分是有效的活动后自评',[test('注意力练习','grounding'),test('结束并复测','review'),test('零分','review'),test('有帮助','review'),test('有一点改善','assessed')]]
];
const mock = [
 ['提议后同意',[test('我想歇一会儿，你有什么提议','offer'),test('可以','guitar',{direct:true})]],
 ['提议后口语同意',[test('我想歇一会儿，你有什么提议','offer'),test('可以啊，就听这个吧','guitar',{direct:true})]],
 ['拒绝后旧提议失效',[test('我想歇一会儿，你有什么提议','offer'),test('我不想听音乐，只想聊聊','idle'),test('可以','idle')]],
 ['等待旧回复时插入点播',[test('我还没想好怎么开口','pending'),test('来点音乐听一听','piano',{direct:true,late:true})]]
];
const live = [
 ['考试情境，倾诉后明确点播',[test('数学快考试了，作业还没写完，我只想说说，先别给建议','support'),test('来点音乐听一听','piano',{direct:true}),test('关音乐','quiet')]],
 ['搁置报告并谈健身',[test('实验报告先不管了，我觉得健身好累，但我又很在乎这件事','support'),test('其实是每次练完都要赶最后一班地铁，这让我很烦','support'),test('帮我想个办法','support')]],
 ['带情境的点播（联网）',[test('作业写得有点烦，给我放点音乐吧','music',{direct:true})]],
 ['礼貌点播（联网）',[test('能给我放点音乐吗？','music',{direct:true})]],
 ['音乐中撤回（联网）',[test('来点音乐','piano',{direct:true}),test('把音乐关了吧','quiet')]]
];
const repeat = [
  ['停播复核一',[test('放首欢快的','carefree'),test('把音乐关了吧','quiet'),test('关音乐','quiet',{direct:true})]],
  ['停播复核二',[test('换成爵士','bossa'),test('把音乐关了吧','quiet'),test('关音乐','quiet',{direct:true})]]
];

const groups={offline,mock,live,repeat};
const choice=process.argv[2] ?? 'local';
const modes=choice==='local'?['offline','mock','repeat']:choice==='all'?Object.keys(groups):[choice];
if(modes.some(m=>!Object.hasOwn(groups,m))) throw Error('模式可选 local、all、offline、mock、live、repeat');
if(modes.includes('live') && !process.env.MODEL_API_KEY) throw Error('live 需要配置 MODEL_API_KEY。离线验收请用 local。');
const root=fileURLToPath(new URL('../',import.meta.url));
const output=path.join(root,'.local','desktop-acceptance');
await fs.mkdir(output,{recursive:true});
const dir=await fs.mkdtemp(path.join(output,'run-'));
const report=path.join(dir,'report.json');
const exe=process.env.STUDIO_TEST_EXE?path.resolve(process.env.STUDIO_TEST_EXE):null;
if(exe) await fs.access(exe);
const metadata={startedAt:new Date().toISOString(),commit:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
  target:exe?path.basename(exe):'source',node:process.version,modes,planned:modes.reduce((n,m)=>n+groups[m].reduce((k,[,steps])=>k+steps.length,0),0)};
const results=[];
console.log('逐轮验收报告',report);
for(const mode of modes){
  let calls=0,release;
  const server=createGateway(mode==='live'?{...process.env,GATEWAY_TOKEN:''}:{MODEL_API_KEY:'test'},async(url,opt)=>{
    calls++;
    if(mode==='live') return fetch(url,opt);
    if(mode==='repeat') throw Error('停播复核不应调用模型');
    const req=JSON.parse(JSON.parse(opt.body).messages[1].content);
    if(req.text==='我还没想好怎么开口') await new Promise(resolve=>{release=resolve;});
    const payload=req.text==='我想歇一会儿，你有什么提议'?
      {action:'choose',activity:'break',mediaId:'guitar',reply:'要听一会儿吉他吗？',situation:'考前休息'}:
      {action:'support',reply:'你可以慢慢说。',situation:'考前休息'};
    return Response.json({choices:[{message:{content:JSON.stringify(payload)}}]});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    for(const [name,steps] of groups[mode]) {
      const row={mode,name,planned:steps.length,steps:[]};results.push(row);
      const env={...process.env,STUDIO_TEST_DATA:await fs.mkdtemp(path.join(dir,'profile-'))};
      for(const key of ['ELECTRON_RUN_AS_NODE','MODEL_API_KEY','GATEWAY_TOKEN','TTS_API_KEY','SOULCHAT_API_KEY']) delete env[key];
      let app;
      try {
        app=await electron.launch(exe ? {executablePath:exe,args:[],env} : {args:['.'],cwd:root,env});
        const page=await app.firstWindow();
        const id=x=>page.locator('#'+x);
        await page.waitForFunction(()=>typeof document.getElementById('dialogue-open')?.onclick === 'function');
        await page.evaluate(()=>{
          window.qaMedia=[];
          const play=HTMLMediaElement.prototype.play;
          HTMLMediaElement.prototype.play=function(...args){
            if(this.loop && !window.qaMedia.includes(this)) window.qaMedia.push(this);
            return play.apply(this,args);
          };
        });
        if(mode!=='offline'){
          await page.locator('[data-view="settings"]').click();
          await id('gateway').fill('http://127.0.0.1:'+server.address().port);
          await id('cloud').check();await id('save-settings').click();
          await page.getByText('设置已保存。',{exact:true}).waitFor();
          await page.locator('[data-view="home"]').click();
        }
        await id('dialogue-open').click();await id('dialogue-read').uncheck();
        const snap=()=>page.evaluate(async()=>{
          const all=(await window.desktop.load()).records;
          const r=all.find(i=>i.status==='running'&&!i.suspendedAt)??all[0];
          const playing=window.qaMedia.filter(m=>!m.paused && !m.ended && m.currentTime>0 && m.volume>0).map(m=>m.currentSrc.split('/').pop());
          return {playing,volume:Number(document.getElementById('volume').value),
            visible:!document.getElementById('session').hidden,review:!document.getElementById('assessment').hidden,
            reply:document.querySelector('#dialogue-log .assistant:last-of-type p')?.textContent??'',
            status:document.getElementById('dialogue-status').textContent,timer:document.getElementById('timer').textContent,
            record:r?{activity:r.activity,status:r.status,media:r.plan.mediaId,pre:r.context.pre,post:r.post,goal:r.goalOutcome,index:r.index,events:r.events.map(e=>e.type)}:null};
        });
        for(const s of steps){
          row.currentStep=s.text;
          const before=await snap(), n=calls;
          const count=await page.locator('#dialogue-log .assistant').count();
          await id('dialogue-reply').fill(s.text);await id('dialogue-reply').press('Enter');
          if(s.want==='pending'){
            await page.waitForFunction(()=>document.getElementById('dialogue-status').textContent.includes('正在理解'));
            await expect.poll(()=>typeof release,{timeout:5000}).toBe('function');
          }else {
            await page.waitForFunction(c=>document.querySelectorAll('#dialogue-log .assistant').length>c,count,{timeout:45000});
            if(s.late) {release?.();release=null;}
            await delay(420);
          }
          const actual=await snap(), r=actual.record;
          if(s.want==='quiet'){
            await page.waitForFunction(previous=>{const now=document.getElementById('timer').textContent;return /^\d\d:\d\d$/.test(now) && now<previous;},actual.timer,{timeout:4000});
            actual.timerAfter=(await snap()).timer;
          }
          const matchingTrack=MEDIA.find(t=>t.id===s.want)?.file;
          let ok;
          if(matchingTrack || s.want==='music') {
            ok=r?.status==='running' && r.activity==='break' && r.pre===null && actual.playing.length===1 &&
              actual.playing[0]===(matchingTrack??MEDIA.find(t=>t.id===r.media)?.file);
          }else if(s.want==='quiet') ok=r?.status==='running' && r.media==='quiet' && !actual.playing.length;
          else if(s.want==='stop') ok=r?.status==='cancelled' && !actual.playing.length && !actual.visible;
          else if(s.want==='review') ok=actual.review&&!actual.playing.length;
          else if(s.want==='skipped') ok=r?.events.includes('assessment_skipped') && r.pre===null && r.post===null && !actual.review;
          else if(s.want==='assessed') ok=r?.post===0 && r.goal==='some' && r.pre===null && !actual.review;
          else if(s.want==='offer') ok=!actual.visible && !r && actual.reply.includes('现在开始吗');
          else if(s.want==='support') ok=!r && !actual.visible && !!actual.reply && !/现在开始吗|打个分|穿鞋|走两步|云端对话暂不可用/.test(actual.reply+actual.status) && calls>n;
          else if(s.want==='pending') ok=actual.status.includes('正在理解');
          else if(s.want==='idle') ok=!r && !actual.visible && !actual.playing.length;
          else ok=r?.activity===s.want && r.status==='running' && r.pre===null && !actual.playing.length;
          if(s.direct || mode==='repeat') ok=ok && calls===n;
          if(s.index!=null) ok=ok && r?.index===s.index;
          if(s.quieter) ok=ok && actual.volume<before.volume;
          row.steps.push({...s,ok:!!ok,calls:calls-n,actual});
        }
        delete row.currentStep;
      }catch(e){row.error=String(e.message).slice(0,400);}
      finally{release?.();release=null;await app?.close();}
      row.ok=!row.error && row.steps.length===steps.length && row.steps.every(s=>s.ok);
      console.log((row.ok?'PASS ':'FAIL ')+name+' '+row.steps.filter(s=>!s.ok).map(s=>s.text).join(' / ')+(row.error??''));
      await fs.writeFile(report,JSON.stringify({...metadata,finishedAt:new Date().toISOString(),passed:results.flatMap(r=>r.steps).filter(s=>s.ok).length,results},null,2));
      if(!row.ok) process.exitCode=1;
    }
  } finally {await new Promise(resolve=>server.close(resolve));}
}
console.log('通过',results.flatMap(r=>r.steps).filter(s=>s.ok).length+'/'+metadata.planned,'报告',report);
