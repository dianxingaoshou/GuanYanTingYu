import {ACTIVITIES, MEDIA, Session, completeFollowup, localPlan, rating} from './core.js';
import {quietRestPlan, stopFeedbackReason} from './activity-intent.js';
import {AudioPlayer} from './audio.js';
import {GOALS, goalFor, goalAnswers} from './goals.js';
import {SCENES, relevantMemories, resolveScene, sceneLabel} from './memory.js';
import {organizerPlan} from './organizer.js';
import {mountOrganizer} from './organizer-ui.js';
import {MOODS, normalizeObservation, observationText} from './observation.js';
import {mountDialogue} from './dialogue-ui.js';
import {connectDesktop} from './qt-bridge.js';
import {mountWalkthrough} from './walkthrough.js';
import {FEELINGS} from './checkin.js';
const $=id=>document.getElementById(id), api=await connectDesktop();
let data=await api.load(), selected='task_split', session=null, request=0, busy=false, startedAt=0, savedElapsed=0, previousActivity=null;
let suggestedNeed = null, acceptedNeed = null;
let recovery = null, textOnly = false, spokenVersion = null, voiceAttempt = 0;
let transitioning = false, assessing = false, lastStepAction = {type:'', at:0};
const repeated = (type, at) => type === lastStepAction.type && Date.now() - at < 600;
let observation = null, adoptedObservation = false, observationRead = 0, pendingTaskAction = null;
let selfCheckIn = null;
let dialogue,walkthrough;
const pausedTasks = [];
const activityChoices = {...ACTIVITIES, unsure: {title:'我还不确定', short:'先回答一个问题', icon:'?'}};
const needs = {
  rest: {label:'先歇一歇', activity:'break', reason:'可以先留几分钟休息，手头的事暂时放一放。'},
  action: {label:'先做一小步', activity:'task_split', reason:'可以把卡点缩成眼前一个能开始的动作。'},
  attention: {label:'把注意力放回眼前', activity:'grounding', reason:'可以从看一眼周围的物品开始。'},
  reflect: {label:'想理清一件事',activity:'organizer',reason:'可以分开写下发生的事、自己的理解和下一步。'},
  undecided: {label:'还是说不清', activity:'break', reason:'可以先安静休息一会儿，等准备好了再决定。'}
};
const player=new AudioPlayer(text=>{$('audio-status').textContent=text;});
const dialogueVoice = new AudioPlayer(text=>{$('dialogue-voice-status').textContent=text;}, api.dialogueSpeech, active=>player.setDucked(active));
const sampleVoice = new AudioPlayer(text=>{$('voice-sample-status').textContent=text;}, api.dialogueSpeech);
window.speechSynthesis?.getVoices();
function notice(text) { $('notice').textContent=text; $('notice').hidden=!text; }
function safe(handler) { return async (...args)=>{try{await handler(...args);}catch(e){notice(e.message || '操作失败，请重试');}}; }
function on(id,event,handler) { $(id).addEventListener(event,safe(handler)); }
const organizerUI=mountOrganizer({api,getSession:()=>session,isCloud:()=>data.settings.cloud,
  changed:async()=>{notice('');renderSession();await save();}, notify:notice,
  finish:async action=>{pendingTaskAction=action;await end('completed','organizer_finished');}
});
function showObservation() {
  $('observation-review').hidden=!observation;
  $('observation-text').textContent=observation ? observationText(observation) : '';
  $('observation-status').textContent=adoptedObservation?'已选用，只会写入本次活动记录。':'请先核对。这是源文件中的观察线索。';
  $('adopt-observation').disabled=adoptedObservation || busy;
  $('dismiss-observation').disabled=busy;
  $('observation-file').disabled=busy;
  const card = $('check-in-card');
  card.hidden = !api.embedded || (!observation && !selfCheckIn);
  if (api.embedded) {
    const optional = (adoptedObservation || selfCheckIn || acceptedNeed) && selected !== 'organizer';
    $('setup').classList.toggle('has-activity',Boolean(optional));
    if ($('more-context')) {
      $('more-context').open = !optional;
      $('more-context').querySelector('summary').textContent = optional ? '补充情境与偏好（选填）' : '说说此刻的情况';
    }
  }
  if (card.hidden) return;
  const mood = MOODS[selfCheckIn ?? observation?.combined] ?? MOODS.uncertain;
  const c2 = observation?.recognition?.model === 'C2';
  $('check-in-face').textContent = mood.emoji;
  $('check-in-caption').textContent = selfCheckIn ? '你刚才选择的感受'
    : (c2 ? 'C2 识别结果' : '观察线索') + (adoptedObservation ? ' · 已采用' : ' · 待核对');
  $('check-in-title').textContent = selfCheckIn ? mood.self : mood.label;
  $('check-in-detail').textContent = observation ? observationText(observation)
    .replace(/^\S+ C2 · \S+\s+/u,'') : '你可以换一种方式，也可以先聊几句。';
  $('check-in-hint').textContent = observation && !adoptedObservation
    ? '符合你当下的感受吗？采用后只关联本次活动，困扰程度仍由你填写。'
    : mood.hint;
  $('check-in-accept').hidden = Boolean(selfCheckIn || adoptedObservation);
  $('check-in-accept').disabled = busy;
  $('check-in-ignore').disabled = busy;
  $('check-in-ignore').textContent = selfCheckIn || adoptedObservation ? '移除' : '忽略线索';
}
function clearObservation() {
  observationRead++;observation=null;adoptedObservation=false;selfCheckIn=null;
  $('observation-file').value='';showObservation();
}
on('observation-file','change',async()=>{
  const file=$('observation-file').files[0];
  clearObservation();
  const revision=observationRead;
  if(!file)return;
  if(file.size>10*1024*1024)throw Error('检测 JSON 超过 10 MB。请使用较短的结果文件或精简摘要。');
  const content=await file.text();
  if(revision!==observationRead)return;
  let parsed;
  try {parsed=JSON.parse(content.replace(/^\uFEFF/u,''));} catch {throw Error('检测文件不是有效的 JSON。');}
  observation=normalizeObservation(parsed);
  showObservation();notice('');
  if (api.embedded) { $('observation-import').open=false;window.scrollTo(0,0); }
});
function adoptObservation() {
  if (!observation || busy) return;
  adoptedObservation = true;
  if (api.embedded) chooseActivity(MOODS[observation.combined]?.activity ?? 'unsure');
  showObservation();
}
on('adopt-observation','click',adoptObservation);
on('check-in-accept','click',adoptObservation);
on('check-in-ignore','click',clearObservation);
on('dismiss-observation','click',clearObservation);
function show(view) {
  if (view !== 'home') dialogue?.interrupt();
  if (view !== 'settings' && !$('settings').hidden) {
    api.cancelDialogueSpeech();
    sampleVoice.stop('');
  }
  if (view !== 'home' && session?.record.status === 'ready' && session.record.activity === 'break') player.stop();
  document.querySelectorAll('.view').forEach(e=>e.hidden=e.id!==view);
  document.querySelectorAll('.nav').forEach(e=>e.classList.toggle('active',e.dataset.view===view));
  $('breadcrumb').textContent='你的调节空间 / '+({home:'本次调节',history:'记录与复测',memory:'我的偏好',settings:'连接与隐私'}[view]);
  if(view==='history') renderHistory(); if(view==='memory') renderMemory();
  window.scrollTo(0,0);
}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>show(b.dataset.view));
function element(tag,text,className) { const e=document.createElement(tag); if(text!==undefined)e.textContent=text; if(className)e.className=className; return e; }
function button(text,fn,className) { const b=element('button',text,className); b.onclick=safe(fn); return b; }
const summarizeMemory=button('用 AI 整理为偏好候选',async()=>{
  if(!data.settings.cloud)throw Error('AI 整理需要先允许并配置云端处理；也可以直接填写偏好。');
  const feedback=$('note').value.trim();if(!feedback)throw Error('请先写下这次的具体体验或偏好');
  const current=session,seq=++request;summarizeMemory.disabled=true;
  try{const result=await api.memory({activity:current.record.activity,situation:current.record.context.situation,feedback});
    if(seq!==request || session!==current)return;
    if(!result.text){notice('没有提取到明确偏好，可以保留自己的说法。');return;}
    $('note').value=result.text;notice('已生成候选，请先检查或修改；记录反馈后还需要在“我的偏好”确认。');
    current.event('memory_candidate_generated',{feedback,candidate:result.text});
  }finally{summarizeMemory.disabled=false;}
},'text-btn');$('note').after(summarizeMemory);
for(const [id,a] of Object.entries(activityChoices)) {
  const b=button('',()=>chooseActivity(id),'activity'); b.dataset.activity=id;
  b.append(element('span',a.icon,'icon'),element('b',a.title),element('small',a.short)); $('activity-options').append(b);
}
for (const [id, need] of Object.entries(needs)) {
  const option = button(need.label, () => {suggestedNeed = id; renderSelection();});
  option.dataset.need = id;
  $('need-options').append(option);
}
function fillSelect(select, options) {
  select.replaceChildren(...Object.entries(options).map(([value,label]) => {
    const option = element('option', label);
    option.value = value;
    return option;
  }));
}
function chooseActivity(activity, need = null) {
  clearRecovery();
  selected = activity;
  suggestedNeed = null;
  acceptedNeed = need;
  renderSelection();
}
function renderSelection() {
  document.querySelectorAll('[data-activity]').forEach(b=>{
    const active = b.dataset.activity === selected;
    b.classList.toggle('selected', active);
    b.setAttribute('aria-pressed', String(active));
    b.disabled = busy;
  });
  document.querySelectorAll('[data-need]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.need === suggestedNeed)));
  const unresolved = selected === 'unsure';
  $('need-panel').hidden = !unresolved;
  $('need-suggestion').hidden = !unresolved || !suggestedNeed;
  if (unresolved && suggestedNeed) {
    const need = needs[suggestedNeed];
    $('suggestion-text').textContent = `可以试试「${ACTIVITIES[need.activity].title}」。${need.reason}`;
  }
  $('plan').disabled = unresolved || busy;
  $('goal-picker').hidden = unresolved;
  updatePlanningCaption();
  const previousGoal = $('goal').value;
  fillSelect($('goal'), Object.fromEntries(Object.entries(GOALS)
    .filter(([,goal]) => goal.activity === selected).map(([id,goal]) => [id,goal.label])));
  if (goalFor(selected, previousGoal)) $('goal').value = previousGoal;
  updateSceneHint();
  showObservation();
}
on('use-suggestion','click',()=>{
  const need = needs[suggestedNeed];
  if (!need || selected !== 'unsure') return;
  chooseActivity(need.activity, suggestedNeed);
  $('situation').focus();
});
on('decline-suggestion','click',()=>{suggestedNeed = null; renderSelection(); $('need-options').querySelector('button').focus();});
for(const id of ['pre','post']) for(let i=0;i<=10;i++) {const o=element('option',`${i}${i===0?' · 完全不困扰':i===10?' · 非常困扰':''}`);o.value=i;$(id).append(o);}
for(const m of MEDIA){const o=element('option',m.title);o.value=m.id;$('media').append(o);}
const sceneOptions = Object.fromEntries(Object.entries(SCENES).map(([id, scene]) => [id, scene.label]));
fillSelect($('scene'), {auto:'按情境说明自动匹配', none:'本次不匹配偏好', ...sceneOptions});
fillSelect($('memory-filter'), {all:'全部情境', unset:'未标注情境', ...sceneOptions});
on('memory-filter','change',renderMemory);
on('scene','change',updateSceneHint);
on('situation','input',updateSceneHint);

function isSessionOnlyMemory(memory) {
  return data.settings.sessionOnlyMemoryIds.includes(memory.id) ||
    data.settings.sessionOnlyRecordIds.includes(memory.recordId);
}
function planningMemories(context) {
  if (!data.settings.persist) return [];
  return relevantMemories(data.memories.filter(memory => !isSessionOnlyMemory(memory)), context);
}
function updateSceneHint() {
  const sceneId = resolveScene($('scene').value, $('situation').value);
  const label = sceneLabel(sceneId);
  const count = planningMemories({activity:selected, sceneId}).length;
  $('scene-match').textContent = label
    ? `当前情境 · ${label}${count ? `，${count} 条已确认偏好可用于云端规划` : '，暂无可匹配的已确认偏好'}`
    : '未匹配到具体情境。可以手动选择，或继续不使用历史偏好。';
}
async function save() {
  if(session){const r=structuredClone(session.record); const idx=data.records.findIndex(x=>x.id===r.id); if(idx<0)data.records.unshift(r);else data.records[idx]=r;}
  try{await api.save({records:data.records,memories:data.memories});$('retry-save').hidden=true;}
  catch(e){$('retry-save').hidden=false;notice('本次记录尚未保存成功，请保留应用并在记录页重试。'+e.message);throw e;}
  updateDue();
}
function updateDue(){const n=data.records.filter(r=>r.followup?.status==='pending' && Date.parse(r.followup.dueAt)<=Date.now()).length;$('due-count').textContent=n?`(${n})`:'';}
function settingsUI(){
  $('gateway').value=data.settings.gateway;$('cloud').checked=data.settings.cloud;$('persist').checked=data.settings.persist;
  $('token').placeholder=data.settings.hasToken?(api.embedded?'本次运行已配置令牌':'已有加密令牌，留空保留'):'没有令牌';
  $('mode-badge').textContent=data.settings.cloud?'云端规划已启用':'本地固定流程';
  $('voice-mode').value = data.settings.voiceMode;
  updatePlanningCaption();
  updateSceneHint();
}
function updatePlanningCaption() {
  const chooseGuidance = data.settings.cloud && selected === 'grounding';
  $('guidance-choice').hidden = !chooseGuidance;
  const recorded = chooseGuidance && $('guidance-source').value === 'recorded';
  const planInfo = recorded ? '内置配音练习在本机准备。' : data.settings.cloud ? '已允许使用规划网关。' : '当前使用本地固定流程。';
  $('privacy-caption').textContent = planInfo + (data.settings.persist ? '从开启保存后新建的活动起，记录保存在本机。' : '记录仅在本次使用中保留。');
}
on('guidance-source','change',updatePlanningCaption);
on('voice-mode','change',()=>{
  api.cancelDialogueSpeech();
  sampleVoice.stop('保存后试听选定的音色。');
});
on('voice-sample','click',()=>{
  if ($('voice-mode').value !== data.settings.voiceMode) {
    $('voice-sample-status').textContent = '请先保存语音设置。';
    return;
  }
  api.cancelDialogueSpeech();
  return sampleVoice.speak('好呀，咱们先缓一缓。你想从哪一步开始？',{mode:data.settings.voiceMode,rate:0.96});
});
on('save-settings','click',async()=>{
  invalidate();sampleVoice.stop('');renderSelection();$('cancel-plan').hidden=true;
  data.settings=await api.configure({gateway:$('gateway').value,token:$('token').value,clearToken:$('clear-token').checked,cloud:$('cloud').checked,persist:$('persist').checked,voiceMode:$('voice-mode').value});
  if (walkthrough) {
    data.connection=await api.connection({mode:'status'});
    walkthrough.syncConnection(data.connection,false);
  }
  $('token').value='';$('clear-token').checked=false;settingsUI();renderSession();syncFeedback();notice('设置已保存。');
});
function context(){
  if(!goalFor(selected, $('goal').value))throw Error('请先确认活动和本次目标');
  const fallback = api.embedded && (adoptedObservation || selfCheckIn) && selected !== 'organizer'
    ? `我想试试${ACTIVITIES[selected].title}。` : '';
  const situation = $('situation').value.trim() || (acceptedNeed ? `当前选择：${needs[acceptedNeed].label}` : fallback);
  if(!situation)throw Error('请简单说说当前情况，或写下你希望获得的帮助');
  const pre = $('pre').value;
  return {activity:selected,goalId:$('goal').value,sceneId:resolveScene($('scene').value, situation),quietStart:acceptedNeed==='undecided',situation,tried:$('tried').value.trim(),preference:$('preference').value.trim(),seconds:Number($('duration').value),pre:pre === '' ? null : Number(pre)};
}
class PlanningGatewayError extends Error {}

async function plan(c,feedback='',currentPlan=null,forceLocal=false){
  const quiet = quietRestPlan(c.quietStart && !currentPlan ? {...c, preference:'只要安静休息'} : c, feedback);
  if (quiet) return {plan: quiet, source: 'local'};
  const currentStep = currentPlan ? session.record.index : 0;
  if(forceLocal || !data.settings.cloud || (currentPlan && session.record.offlineMode)) {
    return {plan:localPlan(c,feedback,currentPlan,currentStep),source:'local'};
  }
  const stepOutcomes = currentPlan ? session.record.stepOutcomes.slice(0,currentStep) : [];
  const memories = planningMemories(c);
  try {
    return await api.plan({context:c,feedback,currentPlan,currentStep,stepOutcomes,memories});
  } catch (error) {
    throw new PlanningGatewayError(String(error.message).replace(/^Error invoking remote method '[^']+': Error: /,'').slice(0,240));
  }
}
function clearRecovery() {
  recovery = null;
  $('recovery').hidden = true;
}
function offerRecovery(error, task) {
  recovery = task;
  notice('');
  const detail = task.session ? '当前步骤仍在，计时继续。' : '你填写的内容仍在，这次活动还没有开始。';
  $('recovery-detail').textContent = `${error.message}。${detail}`;
  $('keep-step').hidden = !task.session;
  $('recovery').hidden = false;
  $('retry-cloud').focus();
}
async function recoverPlan(forceLocal) {
  const pending = recovery;
  if (!pending) return;
  clearRecovery();
  if (!pending.session) return preparePlan(forceLocal);
  if (session === pending.session && session.matches(pending.token)) return adjust(pending.feedback, forceLocal, true);
}
on('retry-cloud','click',()=>recoverPlan(false));
on('use-local','click',()=>recoverPlan(true));
on('keep-step','click',()=>{
  const pending = recovery;
  clearRecovery();
  if (pending?.session === session && session.matches(pending.token)) notice('继续当前步骤，可随时再调整或结束。');
});

async function preparePlan(forceLocal=false, dialogueOptions=null){
  if (busy) return;
  clearRecovery();
  const c=context(), seq=++request; busy=true;notice('');renderSelection();$('cancel-plan').hidden=false;
  if (c.activity === 'grounding' && $('guidance-source').value === 'recorded') forceLocal = true;
  const imported = adoptedObservation ? observation : null;
  try{const result=c.activity==='organizer' ? {plan:organizerPlan(),source:'local'} : await plan(c,'',null,forceLocal);if(seq!==request || (dialogueOptions && !dialogueOptions.isCurrent()))return;
    if (dialogueOptions?.mediaId && c.activity === 'break') result.plan.mediaId=dialogueOptions.mediaId;
    session=new Session(c,result.plan,result.source);
    if (imported) session.record.observation=imported;
    if (selfCheckIn) session.record.selfCheckIn = selfCheckIn;
    clearObservation();
    if(c.activity==='organizer')session.record.workbench={facts:'',thought:'',perspective:'',perspectiveChoice:null,action:''};
    if (forceLocal) session.record.offlineMode = true;
    textOnly = false;spokenVersion = null;
    if(previousActivity){session.record.previousId=previousActivity.id;session.record.rootId=previousActivity.rootId;previousActivity=null;}
    $('setup').hidden=true;$('session').hidden=false;$('assessment').hidden=true;
    $('media').value=session.record.plan.mediaId; renderSession();window.scrollTo(0,0);await save();return session;
  } catch (error) {
    if (seq !== request) return;
    if (error instanceof PlanningGatewayError) offerRecovery(error, {});
    else throw error;
  } finally {
    if (seq === request) {busy=false;renderSelection();$('cancel-plan').hidden=true;}
  }
}
on('plan','click',()=>preparePlan());
on('cancel-plan','click',()=>{invalidate();renderSelection();$('cancel-plan').hidden=true;notice('已取消计划请求。');});
function progressItems(record) {
  return record.plan.steps.map((step, index) => {
    const outcome = record.stepOutcomes?.[index];
    const current = !outcome && record.status === 'running' && index === record.index;
    const status = outcome === 'completed' ? '已完成' : outcome === 'skipped' ? '已跳过' : current ? '当前步骤' : '未处理';
    const item = element('li', `${status} · ${step.title}`);
    if (current) item.setAttribute('aria-current', 'step');
    return item;
  });
}
function renderSession(){
  $('dialogue-demo').hidden = Boolean(session);
  $('resume-paused').hidden = !pausedTasks.length;
  if(!session)return;const r=session.record, running=r.status==='running',ready=r.status==='ready', step=r.plan.steps[r.index];
  if (api.embedded) {
    $('stop').before($('dialogue-launcher'));
    const tone = r.selfCheckIn ?? r.observation?.combined;
    const mood = MOODS[tone];
    $('session-cue').hidden = !mood;
    if (mood) $('session-cue').textContent = mood.emoji+'  '+(r.selfCheckIn ? mood.self : mood.label);
    $('session').classList.toggle('listening',r.activity==='break' || (running && r.activity==='grounding'));
  }
  const organizing = r.activity==='organizer';
  $('session-source').textContent=organizing?'整理工作台':r.source==='cloud'?'云端 AI 计划':'本地固定流程 · 非 AI 生成';
  $('step-label').textContent=ready?'等待你确认':`第 ${r.index+1} / ${r.plan.steps.length} 步`;
  $('step-title').textContent=ready?ACTIVITIES[r.activity].title:step.title;
  const goal = goalFor(r.activity, r.context.goalId);
  $('plan-goal').textContent = goal ? `本次目标 · ${goal.label}` : '';
  $('reason').textContent=r.plan.reason;$('step-text').textContent=ready?'看一看下面的计划。愿意尝试时，再点击开始。':step.text;
  $('plan-list').replaceChildren(...r.plan.steps.map(s=>element('li',s.title+'：'+s.text)));$('plan-list').hidden=!ready;
  $('task-progress').hidden = !running || r.activity !== 'task_split';
  $('progress-list').replaceChildren(...progressItems(r));
  $('start').hidden=!ready;for(const id of ['next','skip','finish','feedback-box'])$(id).hidden=!running;
  $('plan-actions').hidden=organizing && running;
  if (organizing) $('feedback-box').hidden=true;
  organizerUI.render(r);
  $('next').textContent=r.activity==='task_split'?'我完成了这一步':'这一步好了，继续';
  $('media-controls').hidden=!((running || ready) && r.activity==='break');
  $('preview-media').hidden=!ready;$('stop-preview').hidden=!ready;
  $('play-media').hidden=!running;$('stop-media').hidden=!running;
  $('preview-media').disabled=$('media').value==='quiet';
  $('voice-controls').hidden=!(running && r.activity==='grounding');
  $('sound-controls').hidden=!((running && r.activity==='grounding') || ((running || ready) && r.activity==='break'));
  renderVoiceControls();
  $('edit-step').value=step.text;updateFeedbackButton();updateTimer();
}
function updateFeedbackButton() {
  const feedback = $('feedback').value;
  const localControl = stopFeedbackReason(feedback) || (session && quietRestPlan(session.record.context, feedback));
  $('adjust').disabled = busy && !localControl;
}
on('feedback','input',updateFeedbackButton);
function elapsed(){if(session?.record.status==='running')session.record.elapsed=savedElapsed+Math.floor((Date.now()-startedAt)/1000);}
function updateTimer() {
  if (!session) return;
  const left = Math.max(0, session.record.context.seconds - session.record.elapsed);
  $('timer').textContent = left ? `${String(Math.floor(left/60)).padStart(2,'0')}:${String(left%60).padStart(2,'0')}` : '预留时间已到 · 由你决定结束';
}
setInterval(()=>{elapsed();updateTimer();updateDue();},1000);
async function startActivity(){
  const current=session;
  if (current?.record.status !== 'ready') return;
  player.stop();current.start();startedAt=Date.now();savedElapsed=0;renderSession();
  await save();
  if (session!==current || current.record.status !== 'running') return;
  return {played:current.record.activity==='break' ? Boolean(await playMedia()) : undefined};
}
on('start','click',startActivity);
function invalidate(){request++;busy=false;clearRecovery();organizerUI.clearSuggestions();api.cancel();voiceAttempt++;dialogue?.silence();player.stop();}
async function end(status,reason,{review=true}={}){
  if(!session)return;
  elapsed();invalidate();session.finish(status,reason);
  notice(status==='cancelled'?'活动已停止。':'');
  $('session').hidden=true;$('assessment').hidden=false;$('post').value='';$('helpfulness').value='';$('note').value='';$('followup').checked=false;
  syncFeedback();window.scrollTo(0,0);
  const goal = goalFor(session.record.activity, session.record.context.goalId);
  $('goal-check').hidden = !goal;
  $('goal-question').textContent = goal?.now ?? '';
  if (goal) fillSelect($('goal-result'), {'':'选填 · 暂不回答', ...goalAnswers(goal,'now')});
  else $('goal-result').replaceChildren();
  await save();
  if (review) dialogue?.startReview(status !== 'cancelled');
}
on('stop','click',()=>end('cancelled','user_stop'));
on('uncomfortable','click',()=>end('cancelled','uncomfortable'));
on('finish','click',()=>end('completed','user_finished'));
function syncFeedback() {
  for (const item of document.querySelectorAll('[data-help]')) {
    item.setAttribute('aria-pressed', String(item.dataset.help === $('helpfulness').value));
  }
  $('followup').disabled = !data.settings.persist || data.settings.sessionOnlyRecordIds.includes(session?.record.id);
  if ($('followup').disabled) $('followup').checked = false;
}
for (const item of document.querySelectorAll('[data-help]')) {
  item.onclick = () => { $('helpfulness').value=item.dataset.help; syncFeedback(); };
}
on('helpfulness','change',syncFeedback);
async function advance(completed){
  // 重入闸门：连点同一个按钮会把用户还没看到的步骤记成「已完成」；
  // 只看异步标志不够（保存很快），所以同一动作 600ms 内不重复生效。
  const type = completed ? 'complete' : 'skip';
  if(transitioning || repeated(type, lastStepAction.at) || session?.record.status!=='running')return;
  lastStepAction = {type, at: Date.now()}; transitioning=true; const current=session;
  try{
    elapsed();invalidate();current.next(completed);
    if(current.record.status==='completed'){await end('completed','steps_finished');}
    else{renderSession();await save();}
  }finally{transitioning=false;if(session?.record.status==='running')renderSession();}
}
on('next','click',()=>advance(true));on('skip','click',()=>advance(false));
async function adjust(feedback, forceLocal=false, retry=false){
  if(!session || session.record.status!=='running' || !feedback.trim())return;
  const stopReason = stopFeedbackReason(feedback);
  if (stopReason) {
    session.event('user_feedback', {text: feedback});
    await end('cancelled', stopReason);
    return;
  }
  const quiet = quietRestPlan(session.record.context, feedback);
  if (quiet) invalidate();
  else if (busy) return;
  clearRecovery();stopSpeech();const current=session, token=current.token(), seq=++request;busy=true;renderSession();
  if (!retry) current.event('user_feedback',{text:feedback});
  notice('正在根据你的反馈调整…');
  try{const result=await plan(current.record.context,feedback,current.record.plan,forceLocal);
    if(seq!==request || session!==current)return;
    if(current.revise(result.plan,token,crypto.randomUUID())){current.record.source=result.source;
      if (forceLocal) current.record.offlineMode = true;
      notice(current.record.activity==='task_split' && current.record.index>0?'后续步骤已调整，前面的进度已保留。':'计划已调整，请确认当前步骤。');renderSession();
      await save();
      if(seq!==request || session!==current)return;
      if(current.record.activity==='break'){
        $('media').value=current.record.plan.mediaId;
        await playMedia();
      }}
  } catch (error) {
    if (seq !== request) return;
    if (error instanceof PlanningGatewayError) offerRecovery(error, {session:current, token, feedback});
    else throw error;
  } finally {if(seq===request){busy=false;renderSession();}}
}
on('adjust','click',()=>adjust($('feedback').value));
document.querySelectorAll('[data-feedback]').forEach(b=>b.onclick=safe(()=>adjust(b.dataset.feedback)));
on('save-step','click',async()=>{const text=$('edit-step').value.trim();if(!text)throw Error('请先填写步骤');invalidate();const s=session.record.plan.steps[session.record.index];s.text=text;session.record.version++;session.event('step_edited_by_user',{index:session.record.index,text});renderSession();await save();});
on('switch','click',async()=>{previousActivity={id:session.record.id,rootId:session.record.rootId || session.record.id};await end('cancelled','switch');notice('已停止并记录上一项活动。可以填写本次反馈，再选择另一种活动；两条记录将建立关联。');});
async function playMedia(){
  const current = session;
  if (current?.record.status !== 'running') return;
  const token = current.token(), mediaId = $('media').value;
  const played = await player.play(mediaId);
  if (!played || session !== current || !current.matches(token)) return;
  current.record.plan.mediaId = mediaId;
  current.event('media_played', {mediaId});
  await save();
  return true;
}
on('media','change',()=>{
  if (session?.record.status === 'ready') player.stop('已选择声音，可以试听或开始活动。');
  $('preview-media').disabled=$('media').value==='quiet';
});
on('preview-media','click',async()=>{
  const current = session;
  if (current?.record.status !== 'ready') return;
  const mediaId = $('media').value;
  const played = await player.play(mediaId,{preview:true});
  if (played && current === session && current.record.status === 'ready') {
    current.event('media_previewed', {mediaId});
    await save();
  }
});
on('stop-preview','click',()=>{
  if (session?.record.status === 'ready') player.stop('试听已停止，活动尚未开始');
});
on('play-media','click',async()=>{
  if (busy) {
    invalidate();
    notice('已采用你选择的声音。');
    renderSession();
  }
  await playMedia();
});
async function stopMusic(){
  if (session?.record.status !== 'running') return;
  invalidate();
  session.record.plan.mediaId = 'quiet';
  $('media').value = 'quiet';
  notice('已关声，休息计时继续。');
  renderSession();
  session.event('media_stopped');
  await save();
  return true;
}
on('stop-media','click',stopMusic);
function setVolume(value) {
  $('volume').value = Math.min(50,Math.max(0,value));
  player.setVolume(Number($('volume').value)/100);
}
on('volume','input',()=>setVolume(Number($('volume').value)));
function stopSpeech(message) {
  voiceAttempt++;
  dialogue?.silence();
  api.cancelSpeech();
  player.stop(message);
}
function renderVoiceControls() {
  $('speak').hidden=textOnly;
  $('voice-options').hidden=textOnly;
  $('stop-voice').textContent=textOnly?'恢复语音':'只看文字';
  $('stop-voice').setAttribute('aria-pressed',String(textOnly));
  $('speak').textContent=spokenVersion===session?.record.version?'重听这一段':'朗读这一段';
}
on('speak','click',async()=>{
  const current=session;
  if (textOnly || current?.record.status !== 'running') return;
  const token=current.token();
  stopSpeech();
  const attempt=voiceAttempt;
  const rate=Number($('voice-rate').value);
  notice('');
  const mode = await player.speak(current.record.plan.steps[current.record.index].text,{mode:data.settings.voiceMode,rate});
  if (!mode || session!==current || !current.matches(token) || attempt!==voiceAttempt) return;
  spokenVersion=current.record.version;
  renderVoiceControls();
  current.event('speech_requested',{mode,rate,index:current.record.index});
  await save();
});
on('stop-voice','click',async()=>{
  textOnly=!textOnly;
  stopSpeech(textOnly?'已切换为文字，当前步骤继续。':'语音已恢复，点击朗读后才会播放。');
  renderVoiceControls();
  if (session?.record.status === 'running') {
    session.event('guidance_mode_changed', {mode:textOnly?'text':'voice',index:session.record.index});
    await save();
  }
});
function reset(){
  const handoff=pendingTaskAction;
  if (handoff && session) previousActivity={id:session.record.id,rootId:session.record.rootId||session.record.id};
  pendingTaskAction=null;
  $('pre').value='';
  dialogue?.resetReview();
  invalidate();session=null;$('feedback').value='';$('scene').value='auto';$('setup').hidden=false;$('session').hidden=true;$('assessment').hidden=true;
  if (handoff) {
    $('situation').value=handoff;$('tried').value='';$('preference').value='';
    chooseActivity('task_split');
  } else {
    if (api.embedded) {
      $('situation').value='';$('tried').value='';$('preference').value='';
      acceptedNeed = suggestedNeed = null;
    }
    renderSelection();
  }
  $('dialogue-demo').hidden = false;
  if (api.embedded) document.querySelector('.activity-label').append($('dialogue-launcher'));
  $('resume-paused').hidden = !pausedTasks.length;
  return Boolean(handoff);
}
async function saveAssessment({stay=false}={}){
  // 重入闸门：连点两次会写两条自评事件，并把 30 分钟复测时间重算一遍。
  if(assessing)return false;
  if (session?.record.endedAt == null || $('assessment').hidden) return false;
  if(!$('post').value || !$('helpfulness').value)throw Error('请填写自评与帮助程度');
  if($('followup').checked && !data.settings.persist)throw Error('稍后复测需要先在设置中允许本地保存');
  if($('followup').checked && data.settings.sessionOnlyRecordIds.includes(session.record.id))throw Error('这次活动仅在本次使用中可见，请取消稍后复测。');
  assessing=true;
  try{
    session.assess(Number($('post').value),$('helpfulness').value,$('followup').checked?30:0,$('goal-result').value);
    const note=$('note').value.trim();if(note){data.memories.push({id:crypto.randomUUID(),activity:session.record.activity,recordId:session.record.id,sceneId:session.record.context.sceneId,date:new Date().toISOString(),text:note,confirmed:false,source:session.record.events.some(e=>e.type==='memory_candidate_generated')?'ai_assisted_user_review':'user'});$('note').value='';}
    await save();const handoff=reset();
    notice(handoff?'已带入你确认的小行动。你可以修改，再准备任务拆解计划。':note?'本次反馈已记录。偏好候选可以在「我的偏好」里确认。':'本次反馈已记录。');if(!stay)show(handoff?'home':'history');
    return true;
  }finally{assessing=false;}
}
on('save-assessment','click',()=>saveAssessment());
async function skipAssessment(post=null){
  if(assessing)return false;
  if (session?.record.endedAt == null || $('assessment').hidden) return false;
  assessing=true;
  try{
    if (post != null) session.record.post=rating(post);
    session.event('assessment_skipped');await save();const handoff=reset();
    notice(handoff?'已带入你确认的小行动。你可以修改，再准备任务拆解计划。':post == null?'已保留活动记录，后自评为空。':'已保留你给出的分数，其余复测已跳过。');
    return true;
  }finally{assessing=false;}
}
on('skip-assessment','click',()=>skipAssessment());
on('retry-save','click',save);on('export','click',async()=>{if(await api.export())notice('记录已导出，不包含访问令牌。');});
function renderHistory(){
  $('history-list').replaceChildren();if(!data.records.length)$('history-list').append(element('p','还没有记录。从一次小小的尝试开始吧。','empty'));
  for(const r of data.records){
    const card=element('article',undefined,'panel record');
    card.append(element('div',new Date(r.createdAt).toLocaleString('zh-CN')+' · '+(r.activity==='organizer'?'整理工作台':r.source==='cloud'?'云端 AI':'本地固定流程'),'meta'),element('h3',ACTIVITIES[r.activity]?.title || r.activity),element('p',r.context.situation));
    if (r.observation) card.append(element('p',`已带入观察 · ${observationText(r.observation)}`,'muted'));
    if (Object.hasOwn(FEELINGS,r.reportedMood)) {
      const personal=FEELINGS[r.reportedMood];
      card.append(element('p','自己填写的感受　'+personal.emoji+' '+personal.label,'muted'));
    }
    if (MOODS[r.selfCheckIn]?.self) card.append(element('p',`自己选择的感受　${MOODS[r.selfCheckIn].emoji} ${MOODS[r.selfCheckIn].self}`,'muted'));
    if (r.workbench) {
      const summary=element('details');summary.append(element('summary','查看整理结果'));
      const draft=r.workbench;
      for (const [label,value] of [['已确认的事实',draft.facts],['当时的想法',draft.thought],['认可的表达',draft.perspective],['下一小步',draft.action]]) {
        if(value)summary.append(element('p',`${label} · ${value}`));
      }
      if(draft.perspectiveChoice==='skipped')summary.append(element('p','已跳过其他表达。'));
      card.append(summary);
    }
    card.append(element('div',`活动前自评 ${r.context.pre ?? '未填写'} → 活动后自评 ${r.post ?? '未填写'}`,'scores'));
    const feedback = {helpful:'😊 有帮助',same:'😐 没什么变化',worse:'😔 更不舒服',unsure:'🤔 还不确定'};
    if (feedback[r.helpfulness]) card.append(element('p',`你的反馈　${feedback[r.helpfulness]}`));
    const status = r.suspendedAt ? '已暂停' : ({ready:'待开始',running:'进行中',completed:'已结束',cancelled:'已中止'})[r.status];
    card.append(element('p',`状态：${status}`,'muted'));
    const goal = goalFor(r.activity, r.context.goalId);
    const scene = sceneLabel(r.context.sceneId);
    if (scene) card.append(element('p', `情境 · ${scene}`, 'muted'));
    if (goal) {
      card.append(element('p', `本次目标 · ${goal.label}`));
      card.append(element('p', `即时目标反馈 · ${goalAnswers(goal,'now')[r.goalOutcome] ?? '未填写'}`));
    }
    if(r.followup?.status==='pending'){
      const due=Date.parse(r.followup.dueAt)<=Date.now();card.append(element('p',`${due?'已到复测时间':'待复测'}：${new Date(r.followup.dueAt).toLocaleString('zh-CN')}`));
      const row=element('div',undefined,'row'), select=element('select');select.setAttribute('aria-label','稍后困扰度');
      const empty=element('option','请选择稍后困扰度');empty.value='';select.append(empty);
      for(let i=0;i<=10;i++){const o=element('option',String(i));o.value=i;select.append(o);}
      const helpful=element('select');helpful.setAttribute('aria-label','稍后帮助程度');
      for(const [value,label] of Object.entries({'':'请选择稍后帮助程度',helpful:'有帮助',same:'没变化',worse:'更不舒服',unsure:'不确定'})){const o=element('option',label);o.value=value;helpful.append(o);}
      const goalResult = element('select');
      if (goal) {
        const goalPanel = element('div', undefined, 'goal-followup');
        const label = element('label', goal.later);
        goalResult.id = `goal-followup-${r.id}`;
        label.htmlFor = goalResult.id;
        fillSelect(goalResult, {'':'选填 · 暂不回答', ...goalAnswers(goal,'later')});
        goalPanel.append(label, goalResult);card.append(goalPanel);
      }
      row.append(select,helpful,button('提交复测',async()=>{
        if(select.value==='' || !helpful.value)throw Error('请填写稍后自评和帮助程度');
        if (completeFollowup(r, Number(select.value), helpful.value, goalResult.value)) {
          // 保存时正在内存中的活动可能覆盖记录页的副本。
          if (session?.record.id === r.id) {
            session.record.followup = structuredClone(r.followup);
            session.record.events.push(r.events.at(-1));
          }
          await save();renderHistory();
        }
      }));card.append(row);
    }else if(r.followup?.status==='completed') {
      card.append(element('p',`稍后自评　${r.followup.post} / 10 · ${feedback[r.followup.helpfulness] ?? '已更新原活动'}`));
      if (goal) card.append(element('p', `稍后目标反馈 · ${goalAnswers(goal,'later')[r.followup.goalOutcome] ?? '未填写'}`));
    }
    const details=element('details'),summary=element('summary','查看计划与执行记录');details.append(summary);
    if (r.activity==='task_split' && r.stepOutcomes?.length) {
      const progress = element('ol');progress.append(...progressItems(r));details.append(progress);
    }
    for(const s of r.plan.steps)details.append(element('p',s.title+'：'+s.text));
    details.append(element('pre',JSON.stringify(r.events,null,2)));card.append(details);
    card.append(button('删除此记录及关联偏好',async()=>{if(!confirm('删除这条活动及关联偏好？此操作不可撤销。'))return;
      if(session?.record.id===r.id || pausedTasks.some(task=>task.record.id===r.id))throw Error('请先结束这项活动');data.records=data.records.filter(x=>x.id!==r.id);data.memories=data.memories.filter(x=>x.recordId!==r.id);await save();renderHistory();},'text-btn'));
    $('history-list').append(card);
  }
}
function renderMemory(){
  const filter = $('memory-filter').value;
  const entries = data.memories.filter(m => filter==='all' || (sceneLabel(m.sceneId) ? m.sceneId : 'unset')===filter);
  $('memory-list').replaceChildren();
  if (!entries.length) $('memory-list').append(element('p', filter==='all'?'活动结束后，可以写下下次希望记住的偏好。':'这个情境下没有偏好记录。','empty'));
  for (const m of entries) {
    const card=element('article',undefined,'panel record');
    const scene=sceneLabel(m.sceneId);
    const status=(!data.settings.persist || isSessionOnlyMemory(m)) ? '仅本次可见 · 不用于规划' :
      m.confirmed ? (scene?'已确认':'已确认，补充情境后用于规划') : '待确认 · 尚未用于规划';
    card.append(element('div',`${status} · ${new Date(m.date).toLocaleDateString('zh-CN')} · ${ACTIVITIES[m.activity].title}`,'meta'));
    const edit=element('textarea',m.text,'memory-edit');
    edit.maxLength=400;edit.setAttribute('aria-label','情境偏好');
    const scope=element('select');scope.id=`memory-scene-${m.id}`;
    fillSelect(scope, {'':'请选择情境',...sceneOptions});
    scope.value=scene?m.sceneId:'';
    const label=element('label','适用情境');label.htmlFor=scope.id;
    card.append(label,scope,edit);
    card.append(button(m.confirmed?'保存修改':'确认这条偏好',async()=>{
      if(!data.settings.persist)throw Error('跨次使用偏好需要允许本地保存');
      if(isSessionOnlyMemory(m))throw Error('这条偏好属于仅本次可见的活动，开启保存后新建活动的偏好可以跨次使用。');
      if(!edit.value.trim())throw Error('偏好内容不能为空');
      if(!sceneLabel(scope.value))throw Error('请选择这条偏好的适用情境');
      m.text=edit.value.trim();m.sceneId=scope.value;m.confirmed=true;m.confirmedAt=new Date().toISOString();
      await save();renderMemory();updateSceneHint();
    }));
    if(m.confirmed)card.append(button('取消确认',async()=>{
      m.confirmed=false;await save();renderMemory();updateSceneHint();
    },'text-btn'));
    card.append(button('删除',async()=>{
      if(!confirm('删除这条偏好？'))return;
      data.memories=data.memories.filter(x=>x.id!==m.id);await save();renderMemory();updateSceneHint();
    },'text-btn'));
    $('memory-list').append(card);
  }
}
async function launchFromDialogue({activity,mediaId,situation,isCurrent}) {
  if (session?.record.status === 'running') {
    if (session.record.activity === 'task_split') {
      if (!await pauseTask(activity)) return;
    } else {
      previousActivity = {id:session.record.id,rootId:session.record.rootId||session.record.id};
      await end('cancelled','dialogue_switch',{review:false});
      await skipAssessment();
    }
  } else if (session?.record.status === 'ready') {
    await end('cancelled','dialogue_switch',{review:false});
    await skipAssessment();
  }
  if (!isCurrent()) return;
  chooseActivity(activity);
  $('situation').value = situation;
  if (activity === 'grounding') $('guidance-source').value = 'recorded';
  // 云端用于理解和任务规划。音乐目录与内置配音均在本机执行。
  const current = await preparePlan(activity !== 'task_split',{mediaId,isCurrent});
  if (current && session === current && isCurrent()) return startActivity();
}

async function pauseTask(nextActivity) {
  if (session?.record.activity !== 'task_split' || session.record.status !== 'running') return false;
  elapsed();
  invalidate();
  const {record} = session;
  record.suspendedAt = new Date().toISOString();
  record.version++;
  session.event(nextActivity ? 'paused_for_activity' : 'paused_by_user',nextActivity ? {activity:nextActivity} : {});
  pausedTasks.push(session);
  previousActivity = {id:record.id,rootId:record.rootId||record.id};
  const saving = save();
  reset();
  await saving;
  return true;
}

async function resumeTask(hint = '') {
  const task = pausedTasks.findLast(candidate=>!hint || candidate.record.context.situation.includes(hint));
  if (!task) return false;
  invalidate();
  if (session?.record.status === 'running' && session.record.activity === 'task_split') {
    await pauseTask();
  } else if (session?.record.status === 'running' || session?.record.status === 'ready') {
    await end('cancelled','resume_task',{review:false});
  }
  if (session?.record.endedAt) await skipAssessment();
  const index = pausedTasks.indexOf(task);
  if (index < 0 || session) return false;
  session = task;
  pausedTasks.splice(index, 1);
  delete session.record.suspendedAt;
  session.record.version++;
  session.event('resumed_by_user');
  previousActivity = null;
  startedAt = Date.now();
  savedElapsed = session.record.elapsed;
  chooseActivity('task_split');
  $('setup').hidden = true;
  $('session').hidden = false;
  $('assessment').hidden = true;
  renderSession();
  await save();
  return true;
}

async function dialogueCommand(action, value) {
  switch (action) {
    case 'launch': return launchFromDialogue(value);
    case 'resume': return resumeTask(value);
    case 'pause': return pauseTask();
    case 'music':
      $('media').value = value;
      return playMedia();
    case 'mute':
      if (session?.record.activity === 'break') return stopMusic();
      return false;
    case 'volume_down': return setVolume(Number($('volume').value)-5);
    case 'volume_up': return setVolume(Number($('volume').value)+5);
    case 'next': return advance(true);
    case 'skip': return advance(false);
    case 'adjust': {
      const version = session?.record.version;
      await adjust(value);
      return session?.record.status === 'running' && version !== session.record.version;
    }
    case 'finish': return end('completed','dialogue_finish');
    case 'stop':
      if (session && ['ready','running'].includes(session.record.status)) await end('cancelled','dialogue_stop',{review:false});
      else invalidate();
      if (session?.record.endedAt) await skipAssessment();
      renderSelection();$('cancel-plan').hidden=true;
      return;
    case 'review':
      $('post').value = String(value.post);
      $('helpfulness').value = value.helpfulness;
      $('goal-result').value = value.goal ?? '';
      return saveAssessment({stay:true});
    case 'skip_review': return skipAssessment(value?.post);
  }
}

dialogue=mountDialogue({api,settings:()=>data.settings,
  state:()=>({record:session?.record,revision:request,goalQuestion:$('goal-question').textContent,
    musicPlayback:session?.record.status === 'running' && session.record.activity === 'break' &&
      player.voice && !player.voice.paused && !player.voice.ended && player.volume > 0 ? player.generation : null}),
  voice:dialogueVoice,command:dialogueCommand});
on('resume-paused','click',()=>resumeTask());
settingsUI();renderSelection();updateDue();
if (api.embedded) {
  $('observation-import').before($('check-in-card'));
  $('setup').append($('observation-import'));
  $('dialogue-demo').textContent = '体验模拟对话';
  $('dialogue-open').textContent = '活动语音对话';
  $('dialogue-open').classList.remove('primary');
  document.querySelector('.activity-label').append($('dialogue-launcher'));
  $('check-in-accept').textContent = '采用并推荐活动';
  const moreContext = element('details');
  moreContext.id = 'more-context';
  const situationLabel = document.querySelector('label[for=situation]');
  situationLabel.before(moreContext);
  moreContext.append(element('summary','说说此刻的情况'),situationLabel,$('situation'));
  const preferences = element('details');
  preferences.className = 'studio-options';
  preferences.append(element('summary','尝试、偏好与情境（选填）'),$('tried').closest('.two-col'),
    document.querySelector('label[for=scene]'),$('scene'),$('scene-match'));
  moreContext.append(preferences);
  $('situation').rows=2;
  const fields = $('duration').closest('.two-col');
  fields.classList.add('planning-fields');
  fields.prepend($('goal-picker'));
  document.querySelector('label[for=pre]').textContent='活动前困扰程度（选填）';
  const setupPanel = fields.closest('.panel');
  setupPanel.classList.add('planning-panel');
  setupPanel.querySelector('.panel-title').hidden=true;
  const cue = element('span','','badge');
  cue.id='session-cue';
  $('session-source').after(cue);
  const sessionTools=element('div',undefined,'session-tools');
  $('plan-actions').before(sessionTools);
  sessionTools.append($('media-controls'),$('voice-controls'),$('sound-controls'));
  const body = element('div',undefined,'plan-copy');
  $('step-label').before(body);
  body.append($('step-label'),$('step-title'),$('plan-goal'),$('reason'),$('step-text'),$('plan-list'));
  const symbols = {
    task_split:'M4 6h7M4 12h9M4 18h7m3-1 2 2 5-6M15 4h5v5m0-5-6 6',
    break:'M3 11v2m4-6v10m5-14v18m5-14v10m4-6v2',
    grounding:'M4 9V5h4m8 0h4v4m0 6v4h-4m-8 0H4v-4m11-3a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    organizer:'M4 5h6l2 3h8v11H4zM8 12h8m-8 3h5',
    unsure:'M21 11a9 9 0 0 1-10 9l-6 1 1-4a9 9 0 1 1 15-6M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 3h.01'
  };
  for (const [name,d] of Object.entries(symbols)) {
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    const path=document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',d);svg.append(path);
    document.querySelector('[data-activity="'+name+'"] .icon').replaceChildren(svg);
  }
  renderSelection();
  $('dialogue-read').checked = false;
  $('clear-token').parentElement.lastChild.textContent = '清除本次网关令牌';
  $('settings').querySelector('h1').textContent = '连接与隐私';
  $('history').querySelector('.intro p').textContent = '这里单独记录活动与自评。复测留空时不推断变化。';
  $('settings').querySelector('.panel > p').textContent =
    '每次启动默认离线。网关令牌只在本次运行中使用。检测摘要保留在本机，只有授权后才会向网关发送调节内容。';
  $('history').querySelector('h1').textContent = '调节记录与复测';
  $('memory').querySelector('h1').textContent = '我的偏好';
  $('history').append(button('回到情绪识别',()=>api.returnToRecognition(),'text-btn'));
  const locked=()=>session || busy || assessing || transitioning || pausedTasks.length;
  const advanced=(view,state)=>{
    if(!locked()) {
      clearObservation();
      if(state && view==='home') {
        const {basis,selected:activity,pre}=state;
        if(!basis.ignored && !basis.personal && basis.packet) {
          observation=basis.packet;
          adoptedObservation=basis.accepted;
        } else if(basis.personal && MOODS[basis.personal.key]?.self) selfCheckIn=basis.personal.key;
        chooseActivity(activity);
        $('pre').value=pre==null?'':String(pre);
        showObservation();
      }
    }
    show(view);
    notice('');
  };
  walkthrough=mountWalkthrough(()=>api.returnToRecognition(),undefined,{
    api,settings:()=>data.settings,profile:data.profile,connection:data.connection,warm:data.warmVoice,openView:advanced,
    updateConnection:state=>{
      data.connection=state;
      data.settings=state.settings;
      settingsUI();
    },
    record:async row=>{
      data.records.unshift(row);
      await save();
      return data.settings.persist;
    }
  });
  function enterChat(packet=null,options={}) {
    if(locked()) {
      show('home');
      notice('请先完成或停止当前活动与复测，再进入对话调节。原记录已保留。');
      return;
    }
    dialogue?.interrupt();
    sampleVoice.stop('');
    player.stop('');
    try {
      walkthrough.open(packet,options);
    } catch(error) {walkthrough.close();show('home');notice(error.message);}
  }
  const chatButton=button('返回对话',()=>enterChat(),'nav');
  chatButton.id='chat-return';
  document.querySelector('nav').prepend(chatButton);
  document.querySelector('[data-view=home]').textContent='自选活动';
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden) return;
    walkthrough.suspend();
    dialogue?.interrupt();
    player.stop('已暂停声音，回到调节页后可手动播放。');
    sampleVoice.stop('');
  });
  api.onOpen(({view, observation:packet, feeling, demo}) => {
    if(['settings','history','memory'].includes(view)) {
      if(walkthrough.visible && walkthrough.personal) walkthrough.advanced(view);
      else {if(walkthrough.visible) walkthrough.close();show(view);}
      return;
    }
    enterChat(packet,{view,feeling,demo});
  });
  if (data.notice) notice(data.notice);
  await api.ready();
}
