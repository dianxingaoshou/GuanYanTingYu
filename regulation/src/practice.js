// The conversation and the exercise panel drive this one session and one player.
import {MEDIA, Session, localPlan} from './core.js';
import {AudioPlayer} from './audio.js';
import {normalizeObservation} from './observation.js';
import {METHODS, LENGTHS, FEELINGS, suggested, contextFor} from './checkin.js';
import {symbol, choices} from './chat-ui.js';
import {dialogueLines} from './dialogue.js';

const GOAL={break:'recover', grounding:'refocus', task_split:'start_task'};
const HELP={helpful:['😊','有帮助'], same:['😐','没有变化'], worse:['😔','更不舒服'], unsure:['🤔','还不确定']};
const scale=Array.from({length:11},(_,i)=>[i,String(i)]);
const tracks=MEDIA.filter(m=>m.file).map(m=>m.id);
export function demoInput(raw) {
  const input=normalizeObservation(raw);
  if(input.source!=='demo' || input.recognition?.model!=='C2') throw Error('请从演示中心选择一条 C2 实测结果。');
  return input;
}

export function newPractice(basis,profile,pre=null,selected=null,track=null) {
  const plan=suggested(basis,profile);
  const activity=selected ?? plan.activity;
  if(!Object.hasOwn(GOAL,activity)) throw Error('请选择可用的练习。');
  const context={activity,goalId:GOAL[activity],sceneId:'none',seconds:plan.length,pre,
    situation:basis.demo?'实测样例演示':'对话调节 · '+METHODS[activity],preference:'',tried:''};
  const content=localPlan(context);
  if(activity==='break') content.mediaId=track || plan.media;
  const session=new Session(context,content);
  // Never copy chat, profile, or custom descriptions into activity history.
  const row=session.record;
  if(basis.accepted && !basis.ignored && basis.packet && !basis.personal)
    row.observation=structuredClone(basis.packet);
  if(basis.personal && Object.hasOwn(FEELINGS,basis.personal.key)) row.reportedMood=basis.personal.key;
  row.offlineMode=true;
  return session;
}

export function newDemoSession(raw,pre=null,selected=null) {
  return newPractice(contextFor(demoInput(raw),null,true),null,pre,selected);
}
export function compareRatings(record) {
  const {context:{pre},post}=record;
  if(pre==null || post==null) return '缺少一项或两项自评，暂不比较变化';
  if(post===pre) return '两次困扰自评相同';
  return '困扰自评'+(post<pre?'下降 ':'上升 ')+Math.abs(post-pre)+' 分';
}

export function mountPractice({basis,profile,chat,mediaUrl,record,refresh,onReturn,explain,transition}) {
  const get=key=>document.getElementById('walk-'+key);
  const set=(key,value)=>{get(key).textContent=value;};
  const player=new AudioPlayer(message=>set('audio',message),undefined,undefined,mediaUrl);
  let current=null, phase='ready',selected,pre,post,help,track,interval,started,muted,pausedAt=null;
  const running=()=>current?.record.status==='running';
  const seconds=()=>Math.max(0,((pausedAt ?? performance.now())-started)/1000);
  const guide=()=>suggested(basis(),profile());
  const stepText=()=>running()?current.record.plan.steps[current.record.index].text:'';
  const commandPhase=()=>phase==='active'?'running':phase==='assess'?post==null?'review_score':'review_help':'choose';

  function stage(key) {
    phase=key;
    for(const id of ['ready','active','assess','result']) get(id).hidden=key!==id;
    get('stage').scrollTop=0;
    refresh();
  }
  function prepare() {
    if(phase!=='ready') return;
    const title=MEDIA.find(item=>item.id===track)?.title.split(' · ')[0];
    const text=selected==='break'?(track==='quiet'?'给自己一段安静的时间，随时可以开启声音。':title+'，可以随时换曲或关闭声音。'):
      selected==='grounding'?(track==='quiet'?'跟着文字观察身边的事物，留意身体的感受。':'跟随简短的中文语音，把注意力带回眼前。'):
      '把想做的事拆小，找到现在能开始的第一步。';
    set('instruction',text);
    get('brief').dataset.mode=selected;
    set('method',selected==='break'?(track==='quiet'?'留一点安静':'听一段音乐'):
      selected==='grounding'?'回到此刻':'从一小步开始');
    set('recommend',guide().activity===selected?'推荐练习':'自选练习');
    set('start','开始'+METHODS[selected]+' · '+LENGTHS[guide().length]);
    for(const b of get('options').children) b.setAttribute('aria-pressed',String(b.value===selected));
    refresh();
  }
  function recommend() {
    if(phase!=='ready') return;
    const rec=guide();
    selected=rec.activity;
    track=rec.media;
    const list=[selected,...Object.keys(GOAL).filter(id=>id!==selected)];
    choices(get('options'),list.map(id=>[id,METHODS[id],symbol(id)]),id=>{
      selected=id;
      prepare();
    },selected);
    prepare();
  }
  function ready() {
    clearInterval(interval);
    player.stop('');
    current=null;
    pre=post=help=pausedAt=null;
    muted=false;
    choices(get('pre'),scale,value=>{pre=value;});
    set('return',basis().demo?'返回演示中心':'返回识别页');
    phase='ready';
    recommend();
    stage('ready');
  }
  function select(activity,media=null) {
    if(!Object.hasOwn(GOAL,activity)) return;
    if(phase==='result') ready();
    if(phase!=='ready') return;
    selected=activity;
    if(media && MEDIA.some(m=>m.id===media)) track=media;
    prepare();
  }

  function quiet(message) {
    chat.voice.stop();
    muted=true;
    player.stop(message);
    set('silence',selected==='break'?'播放声音':'重新朗读');
  }
  function updateTimer() {
    if(!running()) return;
    const elapsed=seconds(),total=current.record.context.seconds;
    const left=Math.ceil(Math.max(0,total-elapsed));
    get('clock').value=Math.min(elapsed,total);
    const pad=n=>String(n).padStart(2,'0');
    set('timer',pausedAt!==null?'已暂停':left ? pad(Math.floor(left/60))+':'+pad(left%60) : '可以复测了');
    if(!left) {
      clearInterval(interval);
      if(selected!=='task_split') quiet('预留时间已到，可继续或进入复测。');
    }
  }
  async function sound() {
    if(!running() || selected==='task_split') return;
    chat.voice.stop();
    muted=false;
    set('silence','关闭声音');
    const active=current,token=current.token();
    const ok=selected==='break'?await player.play(get('track').value):await player.speak(stepText());
    if(active!==current || !current.matches(token) || muted) return;
    if(ok) current.event(selected==='break'?'media_played':'speech_requested');
    else quiet(get('audio').textContent || '可按文字继续。');
  }
  function changeTrack(id) {
    if(!running() || selected!=='break') return;
    track=id;
    get('track').value=id;
    current.record.plan.mediaId=id;
    if(id==='quiet') quiet('安静休息中，随时可以选择曲目。');
    else void sound();
    refresh();
  }
  function resumeSound() {
    if(selected==='break' && get('track').value==='quiet') changeTrack('piano');
    else void sound();
  }
  function step() {
    const {index,plan}=current.record;
    set('step-name',(plan.steps.length>1?(index+1)+' / '+plan.steps.length+'    ':'')+plan.steps[index].title);
    set('step-text',stepText());
    get('next').hidden=index+1>=plan.steps.length;
    if(!muted) void sound();
    refresh();
  }
  get('track').replaceChildren(...MEDIA.map(m=>{
    const option=new Option(m.title.split(' · ')[0],m.id);
    option.title=m.title;
    return option;
  }));
  get('track').onchange=()=>changeTrack(get('track').value);
  get('volume').oninput=()=>player.setVolume(Number(get('volume').value)/100);
  get('silence').onclick=()=>{
    if(muted || player.voice?.ended) resumeSound();
    else quiet('已关闭声音，仍可按文字继续。');
    refresh();
  };
  get('why').onclick=explain;
  function start() {
    if(current || phase!=='ready') return;
    transition();
    current=newPractice(basis(),profile(),pre,selected,track);
    current.start();
    started=performance.now();
    get('music').hidden=get('credit').hidden=selected!=='break';
    get('sound').hidden=selected==='task_split';
    set('activity',METHODS[selected]);
    get('clock').max=current.record.context.seconds;
    get('track').value=current.record.plan.mediaId;
    stage('active');
    muted=track==='quiet';
    if(muted) quiet('按偏好保持安静，可手动打开声音。');
    step();
    updateTimer();
    interval=setInterval(updateTimer,200);
    const intro=selected==='break'?(muted?'我们就安静坐一会儿。':'音乐可以随时调小。想换首曲子，告诉我“换一首”就好。'):
      selected==='grounding'?'按自己的节奏来。准备好后可以回复“下一步”。':'我们只看眼前这一步。觉得难的话，可以跟我说“再小一点”。';
    chat.message(intro,'assistant','',{read:selected==='task_split'});
  }
  function next(completed=true) {
    if(!running()) return;
    if(get('next').hidden) return assess(false);
    transition();
    if(pausedAt!==null) pause(false);
    current.next(completed);
    step();
  }
  function pause(value) {
    if(!running() || selected!=='task_split') return;
    if(value && pausedAt===null) pausedAt=performance.now();
    if(!value && pausedAt!==null) {started+=performance.now()-pausedAt;pausedAt=null;}
    get('next').disabled=value;
    updateTimer();
    refresh();
  }
  get('start').onclick=start;
  get('next').onclick=()=>next(true);
  function enable() {
    get('submit').disabled=post==null || !help;
    refresh();
  }
  function assess(stopped) {
    if(!running()) return;
    transition();
    clearInterval(interval);
    player.stop('');
    current.record.elapsed=Math.floor(seconds());
    current.finish(stopped?'cancelled':'completed',stopped?'user_stop':'user_finished');
    get('next').disabled=false;
    const before=pre==null?'活动前未填写自评。':'活动前的困扰自评为 '+pre+' 分。';
    set('before',(stopped?'已停止。':'')+before+'按此刻的感受选择。');
    choices(get('post'),scale,value=>{post=value;enable();});
    choices(get('help'),Object.entries(HELP).map(([k,[emoji,name]])=>[k,name,emoji]),value=>{help=value;enable();});
    enable();
    stage('assess');
    chat.message(stopped?'已经停下了。现在的困扰程度是 0 到 10 里的几分？你也可以说“跳过”。':
      dialogueLines.review,'assistant','',{read:!stopped && !muted});
  }
  get('finish').onclick=()=>assess(false);
  get('stop').onclick=()=>assess(true);

  async function summarize(skip) {
    if(phase!=='assess' || !current || (!skip && (post==null || !help))) return;
    transition();
    if(skip) current.event('assessment_skipped');
    else current.assess(post,help);
    const row=current.record;
    if(basis().ignored || basis().personal) delete row.observation;
    if(!basis().personal) delete row.reportedMood;
    else if(Object.hasOwn(FEELINGS,basis().personal.key)) row.reportedMood=basis().personal.key;
    else delete row.reportedMood;
    set('complete',skip?'本次已跳过复测':'复测完成');
    set('summary',METHODS[selected]+'   ·   '+row.elapsed+' 秒   ·   '+(row.status==='cancelled'?'已中止':'已结束'));
    set('before-score',row.context.pre ?? '未填写');
    set('after-score',row.post ?? '未填写');
    set('delta',compareRatings(row));
    set('response',skip?'':'本次反馈　'+HELP[row.helpfulness].join('  '));
    set('storage',basis().demo?'演示自评仅作对比，不写入个人记录。':'正在更新本次活动记录…');
    const prompt=skip?'本次不作比较。想再聊一会儿也可以。':
      help==='worse' || (pre!=null && post>pre)?'现在可以先放下练习。有什么地方让你更不舒服吗？':
      help==='helpful'?'你觉得刚才哪一点帮到了你？':'谢谢你说出真实的感受。想继续聊，还是换一种方式？';
    stage('result');
    chat.message(prompt);
    if(!basis().demo && record) {
      try {
        const saved=await record(structuredClone(row));
        if(current?.record===row) set('storage',saved?'已保存到本机的调节记录。':'活动仅在本次运行可见，聊天内容不保存。');
      } catch {
        if(current?.record===row) set('storage','记录尚未保存，请到调节记录页重试。');
      }
    }
  }
  get('submit').onclick=()=>void summarize(false);
  get('skip').onclick=()=>void summarize(true);
  get('again').onclick=()=>{ready();chat.message('可以换一种练习，也可以先聊聊刚才的感受。');};
  get('return').onclick=onReturn;

  function execute(action) {
    if(!action) return false;
    const kind=action.action;
    if(phase==='assess') {
      if(kind==='skip_review' || kind==='stop') {void summarize(true);return true;}
      if(kind==='score') {
        get('post').children[action.value].click();
        chat.message(dialogueLines.helpful);
        return true;
      }
      if(kind==='answer' && post!==null && HELP[action.value]) {
        help=action.value;
        void summarize(false);
        return true;
      }
      return false;
    }
    if(kind==='choose' && !running()) {
      select(action.activity,action.mediaId);
      chat.message('好，选好了「'+METHODS[selected]+'」。开始前可以给困扰打个分，也可以直接说“开始”。');
      return true;
    }
    if(!running()) return false;
    if(kind==='finish' || kind==='stop') {assess(kind==='stop');return true;}
    if(kind==='next' || kind==='skip') {
      next(kind==='next');
      if(running()) chat.message(stepText());
      return true;
    }
    if(kind==='choose' && action.activity==='break' && selected==='break') {
      const id=action.mediaId || tracks[(tracks.indexOf(track)+1)%tracks.length];
      changeTrack(id);
      chat.message(id==='quiet'?'好的，我们安静坐一会儿。':'换成了「'+MEDIA.find(m=>m.id===id).title.split(' · ')[0]+'」。');
      return true;
    }
    if(kind==='choose') {
      chat.message('可以换成「'+METHODS[action.activity]+'」。先结束这轮，复测后点“再试一次”就能改选。');
      return true;
    }
    if(kind==='adjust' && selected==='task_split') {
      transition();
      const r=current.record;
      current.revise(localPlan(r.context,'再小一点',r.plan,r.index),current.token(),crypto.randomUUID());
      step();
      chat.message(stepText());
      return true;
    }
    if((kind==='pause' || kind==='resume') && selected==='task_split') {
      pause(kind==='pause');
      chat.note(kind==='pause'?'计时已暂停，回复“继续”可恢复。':'已恢复计时。');
      return true;
    }
    if(['volume_up','volume_down','mute','replay'].includes(kind) && selected!=='task_split') {
      if(kind==='mute') quiet('已关闭声音，仍可按文字继续。');
      else if(kind==='replay') resumeSound();
      else {
        const level=Math.min(50,Math.max(0,Number(get('volume').value)+(kind==='volume_up'?5:-5)));
        get('volume').value=level;
        player.setVolume(level/100);
        chat.note('练习音量已调至 '+level+'%。');
      }
      refresh();
      return true;
    }
    return false;
  }
  function close() {
    clearInterval(interval);
    player.stop('');
    current?.finish('cancelled','exit');
    current=null;
    get('next').disabled=false;
  }
  function suspend() {
    if(running() && selected!=='task_split') quiet('已暂停声音，可手动恢复。');
    refresh();
  }
  function prepareReply(automatic) {
    if(!running() || selected==='task_split') return true;
    if(automatic && muted) return false;
    if(selected==='grounding' && !muted && !player.voice?.ended) {
      if(automatic) return false;
      quiet('已暂停引导。点“重新朗读”可再听这一步。');
    }
    return true;
  }
  return {ready,close,select,recommend,start,execute,suspend,stepText,commandPhase,prepareReply,
    duck:value=>{if(selected==='break') player.setDucked(value);},
    get state(){return {phase,selected,pre,post,help,track,muted,paused:pausedAt!==null,
      moreSteps:!get('next').hidden,active:phase==='active' || phase==='assess'};}};
}
