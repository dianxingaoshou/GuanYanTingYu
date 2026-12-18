import {goalFor, goalAnswer} from './goals.js';
import {guidance} from './guidance.js';

export const MAX_PLAN_STEPS = 5;
const HELPFULNESS = ['helpful','same','worse','unsure'];

export const ACTIVITIES = {
  task_split: {title: '任务拆解陪练', short: '找到能开始的一小步', icon: '↗'},
  break: {title: '声音休息', short: '给自己留一点安静', icon: '≈'},
  grounding: {title: '简短语音引导', short: '把注意力带回此刻', icon: '◎'},
  organizer: {title: '整理一下这件事', short: '分开事实、想法与下一步', icon: '◇'}
};
export const MEDIA = [
  {id: 'piano', title: '舒缓钢琴 · Meditation Impromptu 02', description: '钢琴独奏，旋律舒展', file: 'meditation-impromptu-02.ogg'},
  {id: 'guitar', title: '温柔弦乐 · Windswept', description: '吉他与弦乐，节奏平稳', file: 'windswept.ogg'},
  {id: 'carefree', title: '欢快弹拨 · Carefree', description: '尤克里里、马林巴与钟琴，明亮跳跃', file: 'carefree.ogg'},
  {id: 'bossa', title: '轻摇律动 · Bossa Antigua', description: '巴萨诺瓦风格，吉他、贝斯与鼓', file: 'bossa-antigua.ogg'},
  {id: 'dream', title: '梦幻慢拍 · Dream Culture', description: '钢琴与轻打击乐，带延展的回响', file: 'dream-culture.ogg'},
  {id: 'quiet', title: '安静休息', description: '无声音'}
];
// 老版本的网关或活动记录可能仍引用已撤下的合成声音。
function activeMediaId(id) {
  return ['brown','pink','waves'].includes(id) ? 'quiet' : id;
}
export function rating(value) {
  if (!Number.isInteger(value) || value < 0 || value > 10) throw Error('请填写 0–10 的自评');
  return value;
}
export function validatePlan(raw, activity) {
  if (!raw || raw.activity !== activity || !ACTIVITIES[activity]) throw Error('计划的活动类型不匹配');
  if (!Array.isArray(raw.steps) || raw.steps.length < 1 || raw.steps.length > MAX_PLAN_STEPS) throw Error('计划需要 1–5 个步骤');
  for (const step of raw.steps) {
    if (typeof step.title !== 'string' || !step.title.trim() || step.title.length > 80 ||
        typeof step.text !== 'string' || !step.text.trim() || step.text.length > 500) throw Error('计划步骤格式无效');
  }
  if (typeof raw.reason !== 'string' || raw.reason.length > 300) throw Error('计划理由格式无效');
  const mediaId = activeMediaId(raw.mediaId);
  if (!MEDIA.some(m => m.id === mediaId)) throw Error('计划包含未知音频');
  return {activity, reason: raw.reason, mediaId,
    steps: raw.steps.map(s => ({title: s.title, text: s.text}))};
}
const SMALLER_STEP = {title: '只找到一个入口', text: '挑一个最能推进目标的子问题，先确认需要什么信息或做哪项决定。'};
const FIRST_STEP = {title: '确认一个具体卡点', text: '用一句话写下最先卡住的地方。选一个你现在能检查的小问题，先不解决全部。'};
const REMAINING_STEP = {title: '确认还剩什么', text: '记下一件还没解决的事。如果已经做到想做的部分，可以在这里结束。'};
const FOLLOWING_STEPS = [
  {title: '做一个可以检查的小动作', text: '选一个能直接推进这个卡点的动作。可以先核对一个关键信息，或写下你需要做的一个决定。'},
  {title: '看看下一步', text: '记录刚才做到了什么。你可以继续，也可以在这里结束，之后再处理剩下的部分。'}
];
export function localPlan(context, feedback = '', currentPlan = null, currentStep = 0) {
  const {activity, situation} = context;
  const smaller = /太大|小一点|缩小/.test(feedback);
  const start = Number.isInteger(currentStep) && currentStep > 0 ? currentStep : 0;
  let steps;
  if (activity === 'task_split') {
    if (currentPlan && /已经做过|已经完成/.test(feedback)) {
      const later = currentPlan.steps.slice(start + 1);
      steps = later.length ? later : [{...REMAINING_STEP}];
    } else if (currentPlan) {
      // 修订只返回当前及之后的步骤：前面的进度由 Session.revise 原样保留，
      // 否则"太大/少说"改写过第 0 步后会与已处理文本不同，被当成新步骤塞回计划。
      steps = currentPlan.steps.slice(start).map(({title, text}) => ({title, text}));
      if (!steps.length) steps = [{...REMAINING_STEP}];
      if (smaller) steps[0] = {...SMALLER_STEP};
    } else {
      steps = [smaller ? {...SMALLER_STEP} : {...FIRST_STEP}, ...FOLLOWING_STEPS.map(step => ({...step}))];
    }
  } else if (activity === 'grounding') {
    steps = guidance.map(({title,text}) => ({title,text}));
  } else steps = [{title: '留一点休息时间', text: '暂时放下手头任务，选择舒服的姿势。声音可以随时切换或关闭，时间到了也由你决定何时结束。'}];
  if (/少说|太啰嗦/.test(feedback)) steps = steps.map(s => ({...s, text: s.text.split('。')[0] + '。'}));
  const defaultMedia = activity === 'break' && context.goalId !== 'reduce_sound' ? 'piano' : 'quiet';
  const previousMedia = activeMediaId(currentPlan?.mediaId);
  const mediaId = activity === 'break' && MEDIA.some(track => track.id === previousMedia) ? previousMedia : defaultMedia;
  return {activity, mediaId, reason: '本地固定流程，不代表大模型理解或生成。' + (situation ? '可以直接修改步骤内容。' : ''), steps};
}
export class Session {
  constructor(context, plan, source = 'local') {
    const pre = context.pre == null ? null : rating(context.pre);
    if (context.goalId && !goalFor(context.activity, context.goalId)) throw Error('调节目标与活动不匹配');
    this.record = {id: crypto.randomUUID(), createdAt: new Date().toISOString(), context: {...structuredClone(context), pre},
      activity: context.activity, source, status: 'ready', version: 1, plan: validatePlan(plan, context.activity),
      index: 0, stepOutcomes: [], events: [], post: null, helpfulness: null, goalOutcome: null, followup: null, elapsed: 0};
    this.commands = new Set();
    this.event('plan_created', {plan: structuredClone(this.record.plan), source});
  }
  event(type, data = {}) { this.record.events.push({at: new Date().toISOString(), type, ...data}); }
  start() { if (this.record.status !== 'ready') throw Error('活动已开始或结束'); this.record.status = 'running'; this.event('started'); }
  token() { return {id: this.record.id, version: this.record.version}; }
  matches(token) { return this.record.status === 'running' && token.id === this.record.id && token.version === this.record.version; }
  revise(plan, token, commandId) {
    if (!this.matches(token) || this.commands.has(commandId)) return false;
    const validated = validatePlan(plan, this.record.activity);
    const keep = this.record.activity === 'task_split' ? this.record.index : 0;
    const stepsBefore = this.record.plan.steps.slice(0, keep);
    const visitedText = new Set(stepsBefore.map(step => step.text.trim()));
    const upcoming = validated.steps.filter(step => !visitedText.has(step.text.trim())).slice(0, MAX_PLAN_STEPS - keep);
    if (!upcoming.length) throw Error('这次调整只是重复已处理的步骤。你可以重试或直接改写当前步骤。');

    this.commands.add(commandId);
    this.record.plan = {...validated, steps: [...stepsBefore, ...upcoming]};
    this.record.index = keep;
    this.record.stepOutcomes = this.record.stepOutcomes.slice(0, keep);
    this.record.version++;
    this.event('plan_revised', {plan: structuredClone(this.record.plan), preservedSteps: keep});
    return true;
  }
  next(completed = false) {
    if (this.record.status !== 'running') return false;
    this.record.stepOutcomes[this.record.index] = completed ? 'completed' : 'skipped';
    this.event(completed ? 'step_completed_by_user' : 'step_skipped', {
      index: this.record.index, title: this.record.plan.steps[this.record.index].title
    });
    this.record.version++;
    if (this.record.index < this.record.plan.steps.length - 1) this.record.index++;
    else this.finish('completed');
    return true;
  }
  finish(status = 'cancelled', reason = 'user') {
    if (!['ready', 'running'].includes(this.record.status)) return;
    this.record.status = status; this.record.version++; this.event(status, {reason});
    this.record.endedAt = new Date().toISOString();
  }
  assess(post, helpfulness, followupMinutes = 0, outcome = null) {
    if (!['completed', 'cancelled'].includes(this.record.status)) throw Error('请先结束活动');
    if (!HELPFULNESS.includes(helpfulness)) throw Error('请选择帮助程度');
    const checkedOutcome = goalAnswer(this.record, 'now', outcome);
    this.record.post = rating(post); this.record.helpfulness = helpfulness;
    this.record.goalOutcome = checkedOutcome;
    if (followupMinutes) this.record.followup = {status: 'pending', dueAt: new Date(Date.now()+followupMinutes*60000).toISOString()};
    this.event('assessment', {post, helpfulness, goalOutcome: checkedOutcome});
  }
}

export function completeFollowup(record, post, helpfulness, outcome) {
  if (record.followup?.status !== 'pending') return false;
  if (!HELPFULNESS.includes(helpfulness)) throw Error('请选择稍后帮助程度');
  const checkedOutcome = goalAnswer(record, 'later', outcome);
  const at = new Date().toISOString();
  record.followup = {...record.followup, status: 'completed', post: rating(post), helpfulness, goalOutcome: checkedOutcome, completedAt: at};
  record.events.push({at, type: 'followup_completed', goalOutcome: checkedOutcome});
  return true;
}
