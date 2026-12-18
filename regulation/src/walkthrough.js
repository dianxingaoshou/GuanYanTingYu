// Chat is the primary view for both personal check-ins and sample playback.
// Personal and sample conversations require separate grants and context.
import {MOODS, normalizeObservation} from './observation.js';
import {localDialogue, dialogueResult, explicitTopicChange} from './dialogue.js';
import {METHODS, LENGTHS, feeling, contextFor, activeMood, evidenceText, suggested,
  initialMessages, supportPreference, stylePreference, readFeeling, chatPayload, guidedResponse,
  activityCommand, demoPayload, attachedFeeling, resemblesKey} from './checkin.js';
import {mountChat, node} from './chat-ui.js';
import {mountMicrophone,spokenContext,voiceSummary} from './microphone.js';
import {demoInput, mountPractice} from './practice.js';
export {newDemoSession,compareRatings} from './practice.js';

export function mountWalkthrough(onReturn, mediaUrl, host={}) {
  const get=id=>document.getElementById('walk-'+id);
  const set=(id,value)=>{get(id).textContent=value;};
  const root=document.getElementById('walkthrough');
  let basis=null, demoProfile=null, profileState=host.profile, service=host.connection ?? {};
  let preference='open', recent=[], context='', turn=0, share=true, ticket=0, pending=false, generation=0;
  let proposed=null, demoService=null, demoShare=true, failed=false;
  const profileData=()=>basis?.demo?demoProfile:profileState;
  const profile=()=>profileData()?.card || null;
  const connection=()=>basis?.demo?demoService:service;
  const connected=()=>!!connection()?.active || (!basis?.demo && !!host.settings?.().cloud);
  const sharing=()=>basis?.demo?demoShare:share;
  const provider=()=>connected()?(connection()?.active?'DeepSeek':'共享网关'):'';
  const canConnect=()=>!!host.api && (!basis?.demo || !!basis.packet?.recognition);
  const reference=()=>!!basis.packet && !basis.personal && !basis.ignored;
  const mayConfirm=()=>reference() && !basis.accepted && !!MOODS[basis.packet.combined]?.self;
  const chat=mountChat({
    send,cancel:()=>cancel(true),correct,saveProfile,setConnection,advanced,more,leaveVoice:()=>mic.stop(),
    voice:{api:host.api,mediaUrl,warm:host.warm,settings:host.settings,demo:()=>!!basis?.demo,
      quiet:()=>profile()?.music==='quiet',practice:()=>practice},
    mood:()=>chat.mood(basis),profile:()=>chat.profile(profileData(),basis.demo),
    connect:connectDialog,
    reset:()=>chat.extra('开始新对话？',[
      '将清空当前对话、输入草稿和本轮自评。'+(practice.state.active?'当前练习也将结束。':'')+
      (basis.demo?'保留这条样例的原始结果。':'已保存的档案和活动记录不受影响。')],
      [['取消'],['开始新对话',()=>open(basis.demo?basis.packet:null,{demo:basis.demo,reset:true}),'primary']])
  });
  const practice=mountPractice({basis:()=>basis,profile,chat,mediaUrl,record:host.record,refresh:chips,
    onReturn,explain:why,transition:()=>{mic.stop();cancel();proposed=null;}});
  const mic=mountMicrophone({api:host.api,chat,send,cancel,provider,sharing,preview:renderMood,preference:()=>preference,
    prepare:()=>{if(practice.state.active) practice.suspend();}});
  function cancel(announce=false) {
    chat.voice.stop();
    ticket++;
    if(pending) {
      host.api?.cancelDialogue();
      pending=false;
      chat.busy(false);
      if(announce) chat.note('已停止等待本次回复。');
    }
  }
  function clearContext() {
    cancel();
    recent=[];
    context='';
    proposed=null;
    turn=0;
  }
  function status() {
    const state=connection();
    chat.status({demo:basis.demo,online:connected(),direct:state?.active,model:state?.model,profile:profile(),
      share:sharing(),canConnect:canConnect(),failed});
  }
  function connectDialog() {
    if(!canConnect()) return;
    const state=connection() ?? {active:false,reuse:service.active,node:service.node,configured:service.configured};
    chat.connect(state,sharing(),connected(),basis.demo);
  }
  function renderMood(preview=null) {
    if(!basis) return;
    const packet=preview?.packet || basis.packet, own=preview?null:basis.personal;
    const mood=preview?MOODS[packet.combined]:activeMood(basis);
    const showPacket=!!preview || reference();
    const source=basis.spoken?'本句语音 · C2':packet?.recognition?'C2 融合结果':'综合观察';
    set('source',preview?(preview.example?'语音样例':'本句语音')+' · C2 融合':
      own?'我现在的感受':showPacket?(basis.demo?'样例 · '+source:source):'此刻的心情');
    set('length',showPacket?(packet.end-packet.start).toFixed(1)+' 秒':'');
    get('modify').hidden=!!preview;
    set('modify-label',mood?'修改':'填写');
    set('face',mood?.emoji ?? '💬');
    set('label',mood?.label ?? '想说说吗？');
    get('label').title=mood?.label || '';
    set('state',preview?(preview.partial?'实时暂判':'整句结果'):own?'本人填写':basis.ignored?'已忽略':!mood?'自由对话':basis.demo?'演示':
      basis.accepted?'已确认':mayConfirm()?'待确认':'仅作参考');
    const channels=get('channels');
    channels.replaceChildren();
    channels.hidden=!showPacket;
    if(showPacket) {
      const show=packet.recognition?.modalities ?? ['audio','visual'];
      for(const [key,title] of [['audio','声音'],['visual','画面'],['text','文字']]) {
        if(!show.includes(key)) continue;
        const tone=MOODS[key==='text'?packet.recognition?.text:packet[key]];
        const wrap=node('div'), value=node('dd',tone?.label ?? '暂无结果');
        if(tone) value.prepend(node('span',tone.emoji));
        wrap.append(node('dt',title),value);
        channels.append(wrap);
      }
    }
    set('hint',showPacket && packet.conflict?'声音与文字有分歧，优先听你怎么说。':
      showPacket?'':own?(packet?'已按你的描述调整。原识别结果可在推荐依据中查看。':
      own.words && own.key!=='custom'?own.words:'随时可以改口，我们按你最新的感受来。'):
      basis.ignored?'已移除当前线索，你可以重新填写。':'可以直接说，也可以选个表情开始。');
    get('check').hidden=!!preview || !mayConfirm();
    if(!preview) get('stage').scrollTop=0;
  }

  function why() {
    const rec=suggested(basis,profile()), pkt=basis.packet, mood=activeMood(basis);
    const lines=[],buttons=[];
    if(pkt) {
      const names=evidenceText(pkt);
      lines.push((pkt.recognition?'C2 原始融合':'原始综合观察')+' · '+(MOODS[pkt.combined]?.label || '暂缓判断')+
        (names?'\n'+names+'。':'')+(pkt.conflict?'各通道存在分歧。':''));
      if(basis.ignored) lines.push('已忽略原结果，这条线索不参与本次调节。');
      if(basis.personal) lines.push('你填写的是「'+mood.label+'」。本次以这个感受为准。');
      else if(!basis.ignored && !basis.demo) lines.push(basis.accepted?'你已确认这条线索。':basis.spoken?
        '语音线索仅可随当句发送。若你没有确认，后续文字对话不会再附上它。':'未确认的结果仅在本机提供参考。');
      if((basis.ignored || basis.personal) && MOODS[pkt.combined]?.self)
        buttons.push(['恢复原结果',accept]);
      else if(!basis.ignored) buttons.push(['不采用',()=>correct(null)]);
    } else if(mood) lines.push('你填写的是「'+mood.label+'」。');
    const base=mood?.activity && METHODS[mood.activity]?'“'+mood.label+'”对应的建议是「'+METHODS[mood.activity]+'」。':'可以先从简短的感官练习开始。';
    const preferred=profile()?.activity && profile().activity!=='auto';
    lines.push(base+(preferred?'你的档案偏好是「'+METHODS[profile().activity]+'」，已优先推荐。':'')+
      (profile()?'练习时长为'+LENGTHS[rec.length]+'。':''));
    if(connected()) {
      const label=attachedFeeling({basis,share:sharing()});
      lines.push((label?'下一条文字消息将附带'+(basis.demo?'样例情境':'当前感受')+'「'+label+'」。':
        '下一条文字消息不会附带情绪标签。')+'语音对话单独设置。原片和识别分数不发送。');
    } else lines.push(basis.demo?'演示仅在本机运行。原片和转写不会进入对话服务。':
      '不会自动发送识别内容。你可以随时改变练习方式，困扰程度由你自己填写。');
    buttons.push(['知道了',null,'primary']);
    chat.extra('为什么推荐这项练习？',lines,buttons);
  }

  function updateMood(value,accepted=false) {
    clearContext();
    basis.personal=value;
    basis.accepted=accepted;
    basis.ignored=!value && !accepted && !!basis.packet;
    renderMood();
    practice.recommend();
    chips();
  }
  function accept() {
    if(!basis.packet || !MOODS[basis.packet.combined]?.self) return;
    updateMood(null,true);
    chat.message('符合我的感受','user');
    chat.message('好，我们就从「'+activeMood(basis).label+'」聊起。'+
      (preference==='listen'?'先从你想说的地方开始吧。':activeMood(basis).hint));
  }
  function correct(value) {
    updateMood(value);
    if(!value) {
      chat.note('已清除本次感受。之前的线索不会用于后续对话。');
      chat.message('谢谢你告诉我。可以换个表情，或者直接说说现在的感受。');
    } else {
      chat.message(value.emoji+'  '+value.label+(value.words && value.words!==value.label?' · '+value.words:''),'user');
      const extra=practice.state.active?'本轮练习仍由你控制，新推荐在下一轮生效。':
        preference==='listen'?'我会听你说，接下来你想从哪儿讲起？':value.hint;
      chat.message((basis.packet?'好，按你说的来，原来的识别结果保留。':'好，我听到了。')+extra);
    }
  }
  get('modify').onclick=()=>chat.mood(basis);
  get('accept').onclick=accept;
  get('dismiss').onclick=()=>correct(null);

  function chips() {
    if(!basis || root.hidden) return;
    const {phase,pre,selected,post,moreSteps,paused,muted}=practice.state;
    const say=(title,words=title)=>[title,()=>void send(words)];
    const items=[];
    if(phase==='active') {
      if(selected==='break') items.push(say('换一首'));
      if(selected!=='task_split') items.push(muted?say('打开声音'):say('关闭声音'));
      if(selected==='task_split') items.push(paused?say('继续'):say('再小一点'));
      if(moreSteps && !paused) items.push(say('下一步'));
      items.push(say('结束并复测'));
    } else if(phase==='assess') {
      if(post!==null) items.push(...['有帮助','没有变化','更不舒服','还不确定'].map(t=>say(t)));
      else items.push(['填写分数',()=>get('post').firstElementChild.focus()],say('跳过复测','跳过'));
    } else if(phase==='result') {
      items.push(['再试一次',()=>get('again').click()],say('想再聊聊','我只想说说'),[get('return').textContent,onReturn]);
    } else {
      if(proposed) items.push(['试试'+METHODS[proposed.activity],useProposed]);
      if(mayConfirm()) items.push(['符合我的感受',accept],['不太准',()=>chat.mood(basis)]);
      else if(reference() && basis.demo) items.push(['换成我的感受',()=>chat.mood(basis)]);
      else if(!activeMood(basis)) items.push(['😟  有点紧张',()=>correct(feeling('anxious'))],['😮‍💨  有点累',()=>correct(feeling('tired'))]);
      if(preference!=='listen') items.push(say('先听我说'));
      if(preference!=='ideas') items.push(say('给点建议'));
      if(!mayConfirm() && (activeMood(basis) || pre!=null)) items.push(['开始'+METHODS[selected],practice.start]);
    }
    chat.chips(items);
  }

  function useProposed() {
    if(!proposed) return;
    const choice=proposed;
    proposed=null;
    practice.select(choice.activity,choice.mediaId);
    chat.note('已选择「'+METHODS[choice.activity]+'」，由你决定何时开始。');
  }
  async function ask(text,spoken) {
    const {phase,selected}=practice.state;
    const sample=spoken?.example;
    const args={basis,selected,stage:phase,preference,recent,text,context,share:sharing(),step:practice.stepText()};
    if(sample) Object.assign(args,{stage:'ready',preference:'open',recent:[],context:'',share:false,step:''});
    // A hypothetical film mood must never be mistaken for the speaker's own.
    else if(spoken && basis.demo && !basis.personal) args.share=false;
    const payload=basis.demo?demoPayload(args,!!demoService?.active):chatPayload(args);
    const label=attachedFeeling(args);
    if(sample) payload.situation='本轮为虚构练习。';
    if(spoken && sharing()) payload.preference=sample?spoken.preference:preference;
    if(spoken) payload.spoken=spokenContext(spoken,!!label || !sharing());
    const channel=provider();
    const receipt=label?(basis.demo?'样例情境':'随附感受')+'「'+
      (Array.from(label).length>12?Array.from(label).slice(0,12).join('')+'…':label)+'」':
      payload.spoken?.tone?'参考本句 C2 · '+(payload.spoken.conflict?'有分歧，以原话为准':payload.spoken.tone):'未附情绪标签';
    const id=++ticket;
    pending=true;
    chat.busy(true);
    try {
      const response=await (basis.demo?host.api.demoDialogue(payload):host.api.dialogue(payload));
      if(ticket!==id) return;
      const answer=dialogueResult(response,payload);
      if(!sample) {
        if(answer.topicChanged) recent=[];
        context=answer.situation || (answer.topicChanged?'':context);
        recent=[...recent,{role:'user',text},{role:'assistant',text:answer.reply}].slice(-6);
      }
      failed=false;
      status();
      chat.message(answer.reply,'assistant',channel+' · '+receipt,{shared:channel==='共享网关'});
      if(!sample && answer.action==='choose' && phase==='ready' && preference!=='listen') proposed=answer;
      chips();
    } catch(err) {
      if(ticket!==id) return;
      failed=true;
      status();
      chat.note('这次没有收到有效的模型回复。'+(err.message || '请检查连接。')+' 可在小观头像旁管理连接。');
      if(sample) sampleGuide(text,spoken);
      else chat.message(guidedResponse({text,basis,profile:profile(),preference,turn:turn++,reported:false,selected,stage:phase}),'assistant','本地引导');
      return false;
    } finally {
      if(ticket===id) {pending=false;chat.busy(false);chat.down();}
    }
  }
  function sampleGuide(text,spoken) {
    const answer=spoken.changed?guidedResponse({text,basis:contextFor(),profile:null,preference:spoken.preference,
      turn:0,reported:false,selected:'grounding',stage:'ready'}):
      spoken.preference==='listen'?'你已经准备了很久，还是担心开口的那一刻。嗯，我在听，慢慢说。':
      spoken.preference==='ideas'?'要不我们只练开头这一句？先说说，你最想让老师记住什么。':
      '准备了这么久，开口那一下还是会担心。要不要跟我试一遍开场白？';
    chat.message(answer,'assistant','本地样例引导');
  }
  async function send(text,spoken=null) {
    if(!basis || !text.trim()) return;
    if(!spoken) mic.stop();
    if(resemblesKey(text)) {
      chat.note('这段文字可能包含密钥，已拦下，未发送。请使用连接窗口中的专用输入框。');
      connectDialog();
      return;
    }
    cancel();
    const detail=spoken?(spoken.example?'语音样例':'语音')+' · '+Number(spoken.seconds).toFixed(1)+' 秒 · '+
      (spoken.changed?'转写已修改':voiceSummary(spoken.packet)):'';
    chat.message(text,'user',detail);
    if(spoken?.example) {
      if(connected()) return ask(text,spoken);
      sampleGuide(text,spoken);
      return;
    }
    const audioAction=chat.voice.command(text);
    if(audioAction) {chat.note(audioAction);return;}
    const state=practice.state;
    const phrase=text.normalize('NFKC').trim().replace(/[。!]+$/u,'');
    if(mayConfirm() && /^(?:对|是的|没错|符合|符合我的感受|识别对了|是这样的)$/u.test(phrase)) {
      updateMood(null,true);
      chat.message('谢谢你确认。'+activeMood(basis).hint);
      return;
    }
    const direct=activityCommand(text,state.phase,state.paused);
    if(direct?.action==='start') {
      if(proposed) useProposed();
      practice.start();
      return;
    }
    const action=direct || localDialogue(text,practice.commandPhase(),state.selected);
    const change=readFeeling(text,activeMood(basis)?.key);
    const newReport=!!change.value && (change.value.key!==basis.personal?.key || change.rejected);
    if(action?.action==='choose' && newReport) updateMood(change.value);
    if(practice.execute(action)) {proposed=null;chips();return;}
    if(action?.action==='stop' && !change.value) {chat.note('好，先到这里。需要的时候随时可以再来。');return false;}
    if(state.phase==='assess' && /^\d+\s*分?$/u.test(phrase)) {
      chat.message('请选择 0 到 10 的整数，也可以说“跳过”。');
      return;
    }
    if(state.phase==='ready' && /^(?:我选|现在|困扰|开始前|我现在)?\s*(?:是|有)?\s*(?:10|[0-9])\s*分$/u.test(phrase)) {
      const value=Number(phrase.match(/\d+/u)[0]);
      get('pre').children[value].click();
      chat.note('已选择活动前困扰程度 '+value+' 分。');
      chips();
      return;
    }
    if(/^(?:再来一次|再试一次|重新开始)$/u.test(phrase) && state.phase==='result') {get('again').click();return;}
    if(newReport) updateMood(change.value);
    else if(change.rejected && !change.value) {
      updateMood(null);
      chat.message('好，之前的判断先放下。你可以告诉我真实的感受，或者点“我的心情”重新选。');
      return;
    }
    if(explicitTopicChange(text)!==null) clearContext();
    if(spoken && !basis.demo) {
      // Replace the previous unconfirmed cue even when the current turn has
      // no reliable polarity. A person's explicit correction always wins.
      basis.packet=spoken.packet;
      basis.spoken=true;
      basis.accepted=false;
      basis.ignored=false;
      renderMood();
      practice.recommend();
    }
    preference=supportPreference(text,spoken?.preference || preference);
    proposed=null;
    chips();
    if(connected()) return ask(text,spoken);
    else chat.message(guidedResponse({text,basis,profile:profile(),preference,turn:turn++,reported:newReport,
      selected:practice.state.selected,stage:state.phase}),'assistant','本地引导');
  }

  async function saveProfile(request) {
    clearContext();
    const seq=generation, demo=basis.demo;
    const result=demo?{card:request.card,saved:false}:await host.api.profile(request);
    if(!demo) profileState=result;
    if(seq!==generation) return;
    if(demo) demoProfile=result;
    chat.voice.syncQuiet();
    preference=stylePreference(profile());
    practice.recommend();
    status();
    chips();
    if(!result.card) chat.note('已删除档案，并恢复默认偏好。');
    else {
      const p=result.card, rec=suggested(basis,p);
      chat.note(demo?'正在试用演示档案。':result.saved?'档案已保存在这台电脑上。':'已应用偏好，仅保留到本次退出。');
      const name=p.name?p.name+'，':'';
      const intro=p.style==='listen'?'我会先听你说。等你想找办法了，我们再一起想。':
        p.style==='practical'?'我们可以从一个具体的小步骤开始。':'慢慢来，想说多少都可以。';
      const exercise=(practice.state.active?'下一轮':'本次')+'推荐「'+METHODS[rec.activity]+'」，时长'+LENGTHS[rec.length]+'。';
      const interest=p.interests?'我会记得你喜欢「'+p.interests+'」。':'';
      chat.message(name+intro+interest+(p.style==='listen'?'':exercise),'assistant','',{read:false});
    }
  }
  function syncConnection(state,shareMood=true) {
    mic.stop();
    clearContext();
    failed=false;
    service=state || {};
    share=shareMood;
    if(basis && !root.hidden) {status();chips();}
  }
  async function setConnection(request,shareMood) {
    if(!basis || !canConnect()) return false;
    cancel();
    const seq=generation, sample=basis.demo;
    const result=await host.api.connection({...request,scope:sample?'demo':'personal'});
    if(!result) return false;
    if(sample) {
      if(seq!==generation) return false;
      clearContext();
      failed=false;
      demoService=result.active?result:null;
      demoShare=shareMood;
      status();
      chips();
    } else {
      host.updateConnection?.(result);
      syncConnection(result,shareMood);
    }
    if(seq===generation) chat.note(!connected()?'已切回本地引导。':result.active?
      '本机 DeepSeek 网关已就绪。仅处理接下来发送的消息。':'共享网关的对话偏好已更新。仅处理接下来发送的消息。');
    return true;
  }
  function advanced(view) {
    mic.stop();
    if(!host.openView || basis.demo) return;
    if(practice.state.active) {
      chat.extra('还有一轮练习没有结束',['可以先完成或跳过复测，再打开活动工作台、记录和连接设置。'],[['继续本轮',null,'primary']]);
      return;
    }
    clearContext();
    chat.close();
    root.hidden=true;
    document.documentElement.classList.remove('walking');
    host.openView(view,{basis,selected:practice.state.selected,pre:practice.state.pre});
  }
  function more() {
    const items=[['我的心情',()=>chat.mood(basis)],['查看推荐依据',why]];
    if(canConnect()) items.push(['管理 DeepSeek 连接',connectDialog]);
    if(!basis.demo) items.push(['自选活动与详细设置',()=>advanced('home')],['调节记录与复测',()=>advanced('history')],
      ['已确认的偏好',()=>advanced('memory')],['连接与隐私',()=>advanced('settings')]);
    items.push([basis.demo?'返回演示中心':'返回识别页',onReturn]);
    items.push(['朗读设置与试听',()=>chat.voice.openSettings()]);
    chat.extra('更多选项',basis.demo?['演示不读写个人档案，不保存对话或复测。']:[],items,true);
  }

  function show(view) {
    root.hidden=false;
    document.documentElement.classList.add('walking');
    window.scrollTo(0,0);
    status();
    chips();
    chat.down();
    if(view==='profile') chat.profile(profileData(),basis.demo);
    if(view==='mood') chat.mood(basis);
  }
  function open(packet,options={}) {
    const demo=!!options.demo || packet?.source==='demo';
    const input=packet ? (demo && packet.recognition?demoInput(packet):normalizeObservation(packet)) : null;
    const own=options.feeling?feeling(options.feeling):null;
    if(basis && !basis.demo && !demo && !packet && !own && !options.reset && options.view!=='home') {
      show(options.view);
      return;
    }
    if(basis && !basis.demo && !options.reset && (practice.state.active || chat.hasDraft)) {
      show();
      chat.extra('切换到新的调节内容？',['当前有未完成的练习或草稿。切换后会结束这轮练习并清空当前对话。'],
        [['保留当前对话'],['切换',()=>open(packet,{...options,reset:true}),'primary']]);
      return;
    }
    close();
    basis=contextFor(input,own,demo);
    preference=stylePreference(profile());
    chat.reset(demo);
    chat.voice.syncQuiet();
    renderMood();
    show();
    practice.ready();
    // Opening a page or editing a profile must not announce a private
    // observation or name. These bubbles can be read explicitly.
    for(const message of initialMessages(basis,profile())) chat.message(message,'assistant','',{read:false});
    if(!demo && profileState?.notice) chat.note(profileState.notice);
    if(options.view==='profile' || options.view==='mood') show(options.view);
  }
  function close() {
    mic.stop();
    generation++;
    clearContext();
    endSample();
    failed=false;
    practice.close();
    root.hidden=true;
    basis=demoProfile=null;
    chat.reset(false);
    document.documentElement.classList.remove('walking');
  }
  function endSample() {
    if(demoService) void host.api.connection({scope:'demo',mode:'offline'}).catch(()=>{});
    demoService=null;
    demoShare=true;
  }
  function suspend() {
    if(!basis || root.hidden) return;
    mic.stop();
    cancel(true);
    if(basis.demo && demoService) {endSample();clearContext();status();}
    practice.suspend();
  }
  return {open,close,suspend,syncConnection,advanced,get visible(){return !root.hidden;},
    get personal(){return !!basis && !basis.demo;},get active(){return !!basis && practice.state.active;}};
}
