// 论文第 6.5 节。只创建内存会话和本机回环网关，外部模型由固定响应替代。
import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const folder = process.argv[2] && process.argv[2]!=='--verify' ? pathToFileURL(resolve(process.argv[2]) + '/')
                             : new URL('../../', import.meta.url);
const at = file => new URL('regulation/' + file, folder);
const {chatPayload, contextFor, feeling, readFeeling, suggested} = await import(at('src/checkin.js'));
const {Session} = await import(at('src/core.js'));
const {normalizeObservation, conflictText} = await import(at('src/observation.js'));
const {mountPractice, newPractice} = await import(at('src/practice.js'));
const {createGateway} = await import(at('gateway/server.js'));

// 只计入 13 组策略卡中的成对写作示范，排除提示词中另行说明字段格式的例子。
async function checkGuide() {
  const topics = ['两难','被忽视或不公平','失去或落空','自责','担忧与未知','多件事叠加或长期消耗',
    '事件与个人感受','纠正或拒绝','分享好事或小进展','对方已经试过','结束或感谢',
    '求办法且已有硬约束','用户愿意换角度'];
  const text = '小观，今天答辩终于结束了，我刚从教室出来。';
  const requests = [], rows = [];
  const server = createGateway({MODEL_API_KEY:'offline-test'}, async (_, options) => {
    requests.push(JSON.parse(options.body).messages);
    const content = JSON.stringify({action:'support',reply:'我在听。'});
    return Response.json({choices:[{message:{content}}]});
  });
  await new Promise(done => server.listen(0,'127.0.0.1',done));
  try {
    for (const share of [true,false]) for (const preference of ['listen','open','ideas']) {
      const body = chatPayload({basis:contextFor(null,feeling('anxious')), stage:'ready',
                                recent:[],text,preference,share});
      const res = await fetch('http://127.0.0.1:'+server.address().port+'/dialogue',
                              {method:'POST', body:JSON.stringify(body)});
      assert.equal(res.status,200);
      assert.equal((await res.json()).action,'support');
      assert.equal(requests.length,rows.length+1);
      const [prompt, message] = requests.at(-1);
      const input = JSON.parse(message.content);
      const effective = share ? preference : 'open';
      assert.equal(input.preference,effective);
      assert.equal(input.text,text);
      assert.equal(input.situation.includes('紧张'),share);
      const lines = prompt.content.split('\n');
      const included = topics.filter(t => lines.some(l => l.startsWith(t+'：')));
      assert.deepEqual(included,topics.slice(0,effective==='listen' ? 11 : 13));
      const examples = included.flatMap(topic => {
        const i = lines.findIndex(l => l.startsWith(topic+'：'));
        return lines.slice(i+1,i+3);
      });
      assert.ok(examples.every(l => l.includes('→') && !message.content.includes(l)));
      assert.equal(new Set(examples).size,2*included.length);
      rows.push({share,preference,effective,strategies:included.length,examples:examples.length});
    }
  } finally { await new Promise(done => server.close(done)); }
  return rows;
}

function checkChoices() {
  const methods = ['break','grounding','task_split'];
  const inputs = ['negative','neutral','positive'].map((combined,i) => [contextFor({combined}),methods[i]]);
  const packet = {combined:'negative'};
  const keys = [['negative','tired','hurt','lonely'],['anxious','angry','neutral','unsure'],['lost','positive']];
  keys.forEach((group,i) => group.forEach(key => inputs.push([contextFor(packet,feeling(key)),methods[i]])));
  inputs.push([contextFor(packet,feeling(null,'五味杂陈')),'grounding'],
              [contextFor({combined:'uncertain'}),'grounding'],[contextFor(),'grounding']);
  const options = [null,...methods];
  const changes = options.map(() => options.map(() => 0));
  const source = {manual:0,profile:0,default:0};
  // 在原 256 组结果内配对。每对均固定档案偏好和刷新建议后的手选。
  const negative = new Map();
  const reports = [];
  const presets = new Set(keys.flat());
  for (const [basis,def] of inputs) for (const [i,p] of options.entries()) {
    const profile = {activity:p ?? 'auto'};
    const advice = suggested(basis,profile).activity;
    assert.equal(advice,p ?? def);
    for (const [j,m] of options.entries()) {
      const actual = newPractice(basis,profile,null,m).record.activity;
      assert.equal(actual,m ?? p ?? def);
      if (basis.packet?.combined==='negative') {
        const setting = i*options.length+j;
        if (!basis.personal) negative.set(setting,{advice,actual});
        else if (presets.has(basis.personal.key)) reports.push({setting,advice,actual});
      }
      source[m ? 'manual' : p ? 'profile' : 'default']++;
      if (!p && !m) { changes[i][j] = null; continue; }
      // 只移除当前生效的最高优先项，其余条件保持不变。
      const reduced = newPractice(basis,m ? profile : {activity:'auto'},null,null).record.activity;
      assert.equal(reduced,m ? p ?? def : def);
      if (actual !== reduced) changes[i][j]++;
    }
  }
  assert.equal(negative.size,options.length**2);
  assert.equal(reports.length,presets.size*negative.size);
  const paired = {unchanged:0,adviceOnly:0,activityOnly:0,both:0};
  for (const {setting,advice,actual} of reports) {
    const initial = negative.get(setting);
    const sameAdvice = advice===initial.advice;
    const sameActivity = actual===initial.actual;
    if (sameAdvice) paired[sameActivity ? 'unchanged' : 'activityOnly']++;
    else paired[sameActivity ? 'adviceOnly' : 'both']++;
  }
  return {inputs:inputs.length,source,changes,paired};
}

// 仅替换页面控件和持久化接口，调用实际的开始、结束、评分与反馈提交逻辑。
class Widget {
  dataset = {};
  children = [];
  setAttribute(k,v) {this[k]=v;}
  replaceChildren(...args) {this.children=args;}
  append(...args) {this.children.push(...args);}
  prepend(...args) {this.children.unshift(...args);}
  click() {if (!this.disabled) this.onclick?.();}
}

// 表 25 从第 5.1 节给定的 R4 摘要开始，无需加载识别模型。
async function checkTrace(get) {
  const packet = normalizeObservation({
    kind:'regulation-observation',schemaVersion:1,source:'file',start:0,end:8,
    audio:'missing',visual:'positive',combined:'negative',conflict:true,
    recognition:{model:'C2',modalities:['visual','text'],text:'negative'}
  });
  assert.equal(conflictText(packet),'画面与文字有分歧');
  const basis = contextFor(packet);
  let saved, message;
  const practice = mountPractice({
    basis:()=>basis,profile:()=>({music:'quiet',activity:'auto'}),
    chat:{voice:{stop(){}},message(t){message=t;},note(){}},
    record:async r=>{saved=r;return true;},refresh(){},transition(){}
  });
  const send = (action,value)=>assert.ok(practice.execute({action,value}));
  try {
    practice.ready();
    assert.equal(practice.state.selected,'break');
    basis.personal = readFeeling('我其实很紧张').value;
    assert.equal(basis.personal.key,'anxious');
    practice.recommend();
    assert.equal(practice.state.selected,'grounding');
    practice.select('task_split');
    get('walk-pre').children[6].click();
    // 只观察原 start 方法的接收对象，以便读取界面未公开的步骤和版本号。
    const start = mock.method(Session.prototype,'start');
    let row;
    try {
      practice.start();
      assert.equal(start.mock.callCount(),1);
      row = start.mock.calls[0].this.record;
    } finally { start.mock.restore(); }
    const state = (phase,k,v)=>assert.deepEqual([practice.state.phase,row.index,row.version],[phase,k,v]);
    state('active',0,1);
    assert.deepEqual([row.reportedMood,row.activity,row.context.pre],['anxious','task_split',6]);
    const before = structuredClone(row.plan.steps);
    assert.equal(before.length,3);
    send('next'); state('active',1,2);
    send('adjust'); state('active',1,3);
    assert.deepEqual([row.plan.steps[0],row.plan.steps[2]],[before[0],before[2]]);
    assert.notDeepEqual(row.plan.steps[1],before[1]);
    for (const action of ['pause','resume']) {
      send(action); state('active',1,3);
      assert.equal(practice.state.paused,action==='pause');
    }
    send('skip'); state('active',2,4);
    send('finish'); state('assess',2,5);
    send('score',4); send('answer','helpful');
    await Promise.resolve();
    state('result',2,5);
    assert.match(message,/帮到了你/);
    assert.deepEqual(saved.stepOutcomes,['completed','skipped']);
    assert.equal(Object.hasOwn(saved,'observation'),false);
    assert.deepEqual([saved.version,saved.post,saved.helpfulness],[5,4,'helpful']);
    get('walk-again').click();
    const {phase,selected,pre} = practice.state;
    assert.deepEqual([phase,selected,pre],['ready','grounding',null]);
  } finally { practice.close(); }
}

async function checkReview() {
  const controls = new Map();
  const get = id => {
    if (!controls.has(id)) controls.set(id,new Widget());
    return controls.get(id);
  };
  globalThis.document = {getElementById:get,createElement:()=>new Widget(),createElementNS:()=>new Widget()};
  globalThis.Option = Widget;
  await checkTrace(get);
  controls.clear();
  let message, row;
  const practice = mountPractice({
    basis:()=>contextFor({combined:'negative'}),profile:()=>({music:'quiet',activity:'auto'}),
    chat:{voice:{stop(){}},message(text){message=text;},note(){}},
    record:async value=>{row=value;return true;},refresh(){},transition(){}
  });
  const levels = [null,...Array.from({length:11},(_,i)=>i)];
  const outcomes = {skip:0,pause:0,helpful:0,alternative:0};
  const signals = {scoreOnly:0,feedbackOnly:0,both:0,neither:0};
  const feedbackOnly = {lower:0,equal:0,missing:0};
  const replies = {skip:'不作比较',pause:'先放下练习',helpful:'帮到了你',alternative:'换一种方式'};
  for (const pre of levels) for (const post of levels) {
    for (const h of (post===null ? [null] : ['helpful','same','worse','unsure'])) {
      message=row=null;
      practice.ready();
      if (pre!==null) get('walk-pre').children[pre].click();
      practice.select('task_split');
      practice.start();
      assert.ok(practice.execute({action:'finish'}));
      if (post===null) assert.ok(practice.execute({action:'skip_review'}));
      else {
        assert.ok(practice.execute({action:'score',value:post}));
        assert.ok(practice.execute({action:'answer',value:h}));
      }
      await Promise.resolve();
      assert.equal(practice.state.phase,'result');
      assert.deepEqual([row.context.pre,row.post,row.helpfulness],[pre,post,h]);
      const rise = pre!==null && post!==null && post>pre, worse=h==='worse';
      const observed = Object.keys(replies).filter(k=>message.includes(replies[k]));
      const expected = h===null?'skip':(rise||worse)?'pause':h==='helpful'?'helpful':'alternative';
      assert.deepEqual(observed,[expected]);
      outcomes[observed[0]]++;
      if (h===null) continue;
      signals[rise ? (worse?'both':'scoreOnly') : (worse?'feedbackOnly':'neither')]++;
      if (worse&&!rise) feedbackOnly[pre===null?'missing':post<pre?'lower':'equal']++;
    }
  }
  practice.close();
  return {outcomes,signals,feedbackOnly};
}

const result = {guide:await checkGuide(),choices:checkChoices(),review:await checkReview()};
const ref = new URL('regulation-data.json',import.meta.url);
if (process.argv.includes('--verify')) {
  assert.deepEqual(result,JSON.parse(readFileSync(ref,'utf8')));
  console.log('调节实验回放与绘图数据逐项一致。');
} else console.log(JSON.stringify(result,null,2));
