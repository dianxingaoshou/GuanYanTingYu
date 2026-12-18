import test from 'node:test';
import assert from 'node:assert/strict';
import {Session,completeFollowup,localPlan,validatePlan} from '../src/core.js';
import {quietRestPlan, stopFeedbackReason} from '../src/activity-intent.js';
const context={activity:'task_split',pre:6,seconds:180,situation:'报告写不出来',tried:'查过资料',preference:'少说一点'};
test('停止使迟到计划失效，也不会被当成完成',()=>{const s=new Session(context,localPlan(context));s.start();const token=s.token();s.finish('cancelled');assert.equal(s.revise(localPlan(context),token,'c1'),false);assert.equal(s.record.status,'cancelled');assert.equal(s.record.post,null);});
test('计划重试不能重复执行，步骤推进使旧计划失效',()=>{const s=new Session(context,localPlan(context));s.start();let token=s.token();assert.equal(s.revise(localPlan(context),token,'c1'),true);assert.equal(s.revise(localPlan(context),s.token(),'c1'),false);token=s.token();s.next(true);assert.equal(s.revise(localPlan(context),token,'c2'),false);});
test('时间经过不推断用户完成，跳过不记录完成',()=>{const s=new Session(context,localPlan(context));s.start();s.record.elapsed=999;assert.equal(s.record.status,'running');s.next(false);assert.equal(s.record.events.at(-1).type,'step_skipped');});
test('非法媒体、活动、过长步骤及自评被拒绝',()=>{const plan=localPlan(context);assert.throws(()=>validatePlan({...plan,mediaId:'../../secret'},context.activity));assert.throws(()=>validatePlan({...plan,activity:'break'},context.activity));assert.throws(()=>new Session({...context,pre:11},plan));assert.throws(()=>validatePlan({...plan,steps:[{title:'a',text:'a'.repeat(501)}]},context.activity));});
test('复测保留零分，未结束不能写结果',()=>{const s=new Session(context,localPlan(context));assert.throws(()=>s.assess(0,'helpful'));s.start();s.finish('completed');s.assess(0,'helpful',30);assert.equal(s.record.post,0);assert.equal(s.record.followup.status,'pending');});

test('组合句中的不适和停止可本地处理，否定、假设、引用和只关闭声音不会中止活动', () => {
  assert.equal(stopFeedbackReason('这个声音让我不舒服，请停下'), 'uncomfortable');
  assert.equal(stopFeedbackReason('这个声音太响了，请停下！'), 'feedback_stop');
  assert.equal(stopFeedbackReason('我不想继续了'), 'feedback_stop');
  assert.equal(stopFeedbackReason('请结束这次休息'), 'feedback_stop');
  for (const text of ['我没有不舒服，不要停止', '如果我不舒服，请停下', '他刚才说，停下', '我只是举例：“请停下”', '请把声音关掉，我只想安静休息', '请停下声音，我想继续休息']) {
    assert.equal(stopFeedbackReason(text), null, text);
  }
});

test('本地休息预选钢琴，减少打扰预选静音，修订保留用户已选的音轨', () => {
  const rest = {...context, activity:'break', goalId:'recover'};
  const plan = localPlan(rest);
  assert.equal(plan.mediaId, 'piano');
  for (const mediaId of ['guitar', 'quiet', 'dream']) {
    assert.equal(localPlan(rest, '请少说一点', {...plan, mediaId}).mediaId, mediaId);
  }
  assert.equal(localPlan({...rest, goalId:'reduce_sound'}).mediaId, 'quiet');
  for (const retired of ['brown','pink','waves']) {
    const oldPlan = {...plan, mediaId:retired};
    assert.equal(validatePlan(oldPlan,'break').mediaId,'quiet');
    assert.equal(localPlan(rest,'请少说一点',oldPlan).mediaId,'quiet');
  }
});

test('明确只想安静时使用一张纯休息卡，普通音乐选择仍可继续', () => {
  const rest = {...context, activity:'break', situation:'写代码累了', preference:'可以试试低沉的背景声'};
  assert.equal(quietRestPlan(rest), null);
  const quiet = quietRestPlan(rest, '背景声让我更烦，请把声音关掉。我只想安静休息，不想改做别的练习。');
  assert.equal(validatePlan(quiet, 'break').mediaId, 'quiet');
  assert.equal(quiet.steps.length, 1);
  assert.match(quiet.steps[0].text, /桌面倒计时/);
  for (const situation of ['我只想安静休息三分钟', '虚构情境：刚结束实验，想安静坐一会儿', '只要安静休息，我不想做练习']) {
    assert.equal(quietRestPlan({...rest, situation, preference:''}).mediaId, 'quiet', situation);
  }
  assert.equal(quietRestPlan({...rest, situation:'我不想安静休息', preference:''}), null);
  assert.equal(quietRestPlan({...rest, situation:'朋友说：“只想安静休息”', preference:''}), null);
  assert.equal(quietRestPlan({...rest, preference:'只要安静休息'}, '改播爵士音乐'), null);
  assert.equal(quietRestPlan(context, '我只想安静休息'), null);
});

test('任务修订保留完成和跳过的步骤，并排除模型重复提出的已处理卡片', () => {
  const original = localPlan(context);
  const session = new Session(context, original);
  session.start();session.next(true);session.next(false);
  const current = session.token();
  const revised = {...original, steps: [original.steps[0], {title:'只打开一张图',text:'找到一张结果图即可。'}]};
  assert.equal(session.revise(revised,current,'revise-1'),true);
  assert.equal(session.record.index,2);
  assert.deepEqual(session.record.stepOutcomes,['completed','skipped']);
  assert.deepEqual(session.record.plan.steps.slice(0,2),original.steps.slice(0,2));
  assert.equal(session.record.plan.steps[2].title,'只打开一张图');
  assert.throws(()=>session.revise({...original,steps:[original.steps[0]]},session.token(),'revise-2'),/重复已处理/);
  assert.deepEqual(session.record.plan.steps.slice(0,2),original.steps.slice(0,2));
  assert.equal(session.revise(revised,current,'late'),false);
  session.next(true);
  assert.deepEqual(session.record.stepOutcomes,['completed','skipped','completed']);
});

test('本地修订只返回当前及之后的步骤，不重复也不回退已处理步骤', () => {
  const original = localPlan(context);
  const session = new Session(context, original);
  session.start();session.next(true);
  const revised = localPlan(context, '请少说一点', session.record.plan, session.record.index);
  assert.deepEqual(revised.steps.map(step => step.title), original.steps.slice(1).map(step => step.title));
  assert.equal(session.revise(revised, session.token(), 'local-1'), true);
  assert.equal(session.record.index, 1);
  assert.equal(session.record.plan.steps.length, 3);
  assert.deepEqual(session.record.stepOutcomes, ['completed']);
  assert.equal(session.record.plan.steps[0].title, original.steps[0].title);
  assert.equal(session.record.plan.steps[1].title, original.steps[1].title);
});

test('最后一步请求缩小只替换当前步骤，计划不会变长', () => {
  const original = localPlan(context);
  const session = new Session(context, original);
  session.start();session.next(true);session.next(false);
  const revised = localPlan(context, '这一步太大', session.record.plan, session.record.index);
  assert.equal(revised.steps.length, 1);
  assert.equal(session.revise(revised, session.token(), 'local-2'), true);
  assert.equal(session.record.index, 2);
  assert.equal(session.record.plan.steps.length, 3);
  assert.deepEqual(session.record.stepOutcomes, ['completed', 'skipped']);
  assert.equal(session.record.plan.steps[2].title, '只找到一个入口');
});

test('即时和稍后目标反馈独立保存，缺失或旧记录不会生成目标成绩', () => {
  const s = new Session({...context,goalId:'start_task'},localPlan(context));
  s.start();s.finish('completed');
  assert.throws(()=>s.assess(5,'same',30,'invalid'),/目标复测选项无效/);
  assert.equal(s.record.post,null);
  s.assess(5,'same',30,'some');
  assert.throws(()=>completeFollowup(s.record,5,'same','worse'),/目标复测选项无效/);
  assert.equal(s.record.followup.status,'pending');
  assert.equal(completeFollowup(s.record,3,'unsure','no'),true);
  assert.equal(s.record.goalOutcome,'some');
  assert.equal(s.record.followup.goalOutcome,'no');
  assert.equal(completeFollowup(s.record,2,'helpful','yes'),false);

  const legacy = new Session(context,localPlan(context));
  legacy.start();legacy.finish('completed');legacy.assess(4,'same',30);
  delete legacy.record.goalOutcome;
  assert.equal(completeFollowup(legacy.record,3,'same',''),true);
  assert.equal(legacy.record.followup.goalOutcome,null);
});
