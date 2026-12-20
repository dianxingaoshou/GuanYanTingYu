// Half duplex. All provisional results stay in this renderer. Only the final,
// explicitly started utterance can become a turn in the chat.
import {MOODS,normalizeObservation} from './observation.js';
import {mountSpace} from './voice-space.js';

const $=id=>document.getElementById(id);
const mic=id=>$('mic-'+id);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const endpointHints={
  natural:'停顿约 1.6 秒收句，开头短句多等一会。每句最长 25 秒。',
  patient:'停顿约 2.8 秒再收句，适合边想边说。每句最长 25 秒。',
  manual:'停顿不会发送。点「说完了」收句，满 25 秒先核对转写。'
};

export function voicePacket(raw) {
  if(!raw?.recognition) return null;
  try {
    const packet=normalizeObservation(raw);
    return packet.source==='session' && packet.visual==='missing' &&
      !packet.recognition.modalities.includes('visual')?packet:null;
  } catch {return null;}
}

export function spokenContext({packet,example,share},own=false) {
  const source=example?'example':'microphone';
  const tone=packet?.recognition && MOODS[packet.combined]?.label;
  return !own && share && tone ? {source,tone,conflict:!!packet.conflict} : {source};
}

export function voiceReceipt(spoken, sent) {
  if(sent?.tone) return '参考本句 C2 · '+sent.tone+(sent.conflict?' · 有分歧，以原话为准':'');
  const reason=spoken.changed?'已修改转写':spoken.ignored?'已忽略本句线索':
    !spoken.share?'未开启本句分享':'线索不足';
  return '未附情绪标签 · '+reason;
}

function voiceDetails(packet) {
  const mood=key=>MOODS[key]?.label || '不足';
  const items=['声音'+mood(packet.audio),'文字'+mood(packet.recognition.text)];
  if(packet.conflict) items.push('有分歧');
  return items;
}

export function voiceSummary(packet) {
  if(!packet) return '暂无可靠情绪线索';
  const {emoji,label}=MOODS[packet.combined];
  return ['C2 '+emoji+' '+label,...voiceDetails(packet)].join('  ·  ');
}

export function mountMicrophone({api,chat,send,cancel,provider,sharing,ownMood,prepare,preview,preference}) {
  if(!api?.onVoice || !api.voiceInput) return {stop(){}};
  const open=$('talk-mic'), room=mic('room'), edit=mic('edit'), next=mic('next'), device=mic('device');
  const offline=api.replayOnly===true;
  let serial=0, scan=0, call=null, phase='', sample=null, draft=null;
  const space=mountSpace({api,voice:chat.voice,stop});
  const bars=Array.from({length:24},()=>document.createElement('i'));
  mic('wave').replaceChildren(...bars);
  const put=(id,text)=>{mic(id).textContent=text;};
  function showCue(packet,partial=false) {
    if(!packet) {put('cue',voiceSummary(null));return;}
    const mood=MOODS[packet.combined], badge=document.createElement('b');
    const face=document.createElement('span');
    face.textContent=mood.emoji;
    badge.append(partial?'暂判 · C2 ':'C2 ',face,' '+mood.label);
    const detail=voiceDetails(packet).join(' · ');
    mic('cue').replaceChildren(badge,document.createTextNode('　'+detail));
  }
  const valid=run=>run===call && !$('walkthrough').hidden && !document.hidden;
  function ready() {
    mic('start').disabled=!device.value || !mic('permit').checked || device.disabled;
  }
  const endpoint=()=>mic('endpoint').querySelector('input:checked').value;
  mic('endpoint').onchange=()=>put('device-note',endpointHints[endpoint()]);
  async function refresh() {
    const id=++scan, previous=device.value;
    device.disabled=mic('refresh').disabled=true;
    mic('permit').checked=false;
    ready();
    put('device-note','正在查找输入设备…');
    try {
      const data=await api.microphones();
      if(scan!==id) return;
      device.replaceChildren(...data.devices.map(d=>new Option((d.recent?'上次可用 · ':d.default?'默认 · ':'')+d.name+' · '+d.host,d.id)));
      if(!device.length) device.add(new Option('未发现可用输入设备',''));
      if(previous && data.devices.some(d=>d.id===previous)) device.value=previous;
      device.disabled=!device.value;
      mic('example').disabled=!data.example;
      mic('endpoint').hidden=!device.value;
      put('device-note',device.value?endpointHints[endpoint()]:
        '可以先用样例体验。连接麦克风后，点“刷新设备”。');
    } catch {
      if(scan!==id) return;
      device.replaceChildren(new Option('暂时无法读取设备',''));
      mic('endpoint').hidden=true;
      put('device-note','请检查麦克风权限，稍后再刷新。');
    } finally {
      if(scan===id) {mic('refresh').disabled=false;ready();}
    }
  }
  open.hidden=offline;
  $('talk-immerse').hidden=false;
  if(offline) {
    $('talk-immerse').title='离线回放语音样例与实测结果';
    for(const el of [device,mic('device-note'),mic('endpoint'),mic('start'),mic('loop').parentElement,mic('permit').parentElement,
      mic('panel').querySelector('.mic-field'),mic('panel').querySelector('.mic-modes')]) el.hidden=true;
    mic('panel').querySelector('.mic-intro strong').textContent='明天就要上台答辩了…';
    mic('play-reply').parentElement.hidden=false;
    mic('review').checked=true;
    mic('example').classList.add('primary');
    put('example','播放语音样例');
    put('retry','重播发言');
  }
  open.onclick=()=>configure(false);
  $('talk-immerse').onclick=()=>configure(true);
  function configure(immersive) {
    space.select(immersive);
    chat.panel('mic-panel',offline?'沉浸陪伴 · 实测回放':'和小观语音对话');
    const route=provider(), mayShare=!!route && sharing();
    put('route',route?'转写文字将作为消息发送给 '+route+'。':'当前使用本地引导，可在头像旁连接 DeepSeek。');
    mic('sharing').hidden=!mayShare;
    mic('share').checked=mayShare;
    mic('support').hidden=!!route && !mayShare;
    mic(preference()).checked=true;
    if(offline) {
      put('route','播放一段合成发言，跟随原声查看 C2 实测结果。全程不开麦。');
      put('info','仅在本页体验。可修改转写或取消采用本句线索。需要实时开麦时请使用桌面版。');
      if(chat.voice.prefersQuiet) mic('play-reply').checked=false;
      return;
    }
    put('info','本机分析声音和文字，原音不上传。'+
      (mayShare?(ownMood?.()?'当前自报感受优先。可在「我的心情」清除后切回 C2。':'自报感受优先。'):route?'当前不附带情绪线索。':'')+
      (chat.voice.enabled?'朗读时自动关麦。':'当前仅文字回复，可在顶部开启朗读。'));
    void refresh();
  }
  mic('permit').onchange=ready;
  device.onchange=()=>{mic('permit').checked=false;ready();};
  mic('refresh').onclick=refresh;
  function sampleStop() {
    if(sample) sample.pause();
    sample=null;
  }
  function layout(active) {
    room.hidden=!active;
    for(const id of ['talk-form','talk-chips','talk-privacy']) $(id).hidden=active;
    $('walkthrough').classList.toggle('in-call',active);
    chat.down();
  }
  function state(name,status,action='') {
    phase=room.dataset.phase=name;
    put('status',status);
    edit.hidden=name!=='review';
    mic('words').hidden=!edit.hidden;
    mic('retry').hidden=name!=='review';
    mic('use').hidden=name!=='review' || !draft?.packet;
    mic('trace').hidden=!call?.trace || !call?.accepted || !['review','done'].includes(name);
    next.hidden=!action;
    next.disabled=false;
    next.textContent=action;
    if(name!=='listen') bars.forEach(bar=>bar.removeAttribute('data-height'));
    if(['wait','speaker'].includes(name)) put('elapsed','');
    space.update();
    chat.down();
  }
  function stop(reason='',abort=true) {
    if(!call) return;
    const turn=call.turn || call.trace;
    call=draft=null;
    phase='';
    sampleStop();
    if(turn) void api.voiceInput({action:'stop',turn}).catch(()=>{});
    if(abort) cancel();
    if(offline) chat.voice.sampleVoice(null);
    space.close();
    edit.value='';
    put('words','');
    put('cue','');
    preview();
    layout(false);
    if(!document.hidden && !$('walkthrough').hidden) (offline?$('talk-immerse'):open).focus({preventScroll:true});
    if(reason) chat.note(reason);
  }
  // Advancing the reply number also invalidates deferred "reopen" callbacks.
  // A paused turn never resumes until the user explicitly asks for a new one.
  function pause() {
    if(!call || !space.active || !['listen','wait','speaker','repeat','tail'].includes(phase)) return;
    const run=call, turn=run.turn;
    run.turn=0;
    run.reply++;
    sampleStop();
    cancel();
    if(turn) {
      void api.voiceInput({action:'stop',turn}).catch(()=>{});
      preview();
      put('cue','刚才没说完的部分不会发送。');
    }
    put('elapsed','');
    put('words','等你准备好，再继续。');
    state('paused','休息一下',run.example?'重新体验':'继续对话');
  }
  function interrupt() {
    // Stop a pending reply or playback immediately, then wait for output tail.
    if(!call || !['wait','speaker'].includes(phase)) return;
    const run=call;
    const reply=++run.reply;
    cancel();
    state('tail','正在切回麦克风');
    setTimeout(()=>{if(valid(run) && reply===run.reply) listen(run);},450);
  }
  async function listen(run) {
    if(!valid(run) || run.route!==provider()) {if(run===call) stop();return;}
    if(chat.voice.playing) chat.voice.stop();
    run.turn=++serial;
    run.finished=false;
    run.trace=0;
    run.accepted=false;
    preview();
    space.clear();
    draft=null;
    mic('adopt').checked=true;
    edit.value='';
    put('elapsed','');
    put('cue',run.example?'样例模式 · 全程不开麦':'采集仅限本次语音对话');
    put('words','准备好后再开始。');
    state('opening',run.example?'准备答辩样例':'正在准备麦克风');
    try {
      await api.voiceInput({action:'start',turn:run.turn,device:run.device,allowMic:!run.example,
        ...(!run.example && {endpoint:run.endpoint})});
    } catch(error) {
      if(valid(run)) stop(error.message || '语音输入暂不可用，请重新选择设备。');
    }
  }
  function start(example) {
    if(call || !example && (offline || mic('start').disabled || !mic('permit').checked)) return;
    const route=provider();
    const selected=mic('support').querySelector('input:checked')?.value;
    const run={example,route,endpoint:endpoint(),device:example?'example':device.value,review:mic('review').checked,
      preference:mic('support').hidden?'open':selected,
      share:!!route && sharing() && mic('share').checked,loop:!example && mic('loop').checked,reply:0};
    mic('permit').checked=false;
    chat.close();
    cancel();
    prepare();
    if(offline) chat.voice.sampleVoice(mic('play-reply').checked);
    call=run;
    layout(true);
    space.begin(run);
    void listen(run);
  }
  async function playback(current,replay=false) {
    if(!chat.voice.playing) return;
    state(replay?'repeat':'speaker','正在准备声音',call.loop && !replay?'打断并说话':'');
    put('words',offline?'本地样例引导，可随时暂停。':
      call.loop && !replay?'朗读结束后会自动开麦，也可以随时打断。':'麦克风已关。可随时结束语音。');
    let audible;
    while(current() && chat.voice.playing) {
      if(audible!==chat.voice.audible) {
        audible=chat.voice.audible;
        $('voice-space').dataset.speaking=String(audible);
        put('status',audible?(replay?'正在重听':'小观正在回应'):'正在准备声音');
      }
      await wait(90);
    }
    if(current()) $('voice-space').dataset.speaking='false';
  }
  function finishTurn(run) {
    if(!space.active) {stop('',false);return;}
    state('done',run.example?'样例体验结束':'我还在这里',run.example?'再试样例':'再说一句');
    put('words',chat.voice.explanation || (run.example?'这是一条独立样例，不会带入你的对话。':'想继续时，点「再说一句」。'));
  }
  async function repeat() {
    const run=call;
    if(!run || !space.active || !['paused','done'].includes(phase)) return;
    const reply=++run.reply;
    const current=()=>valid(run) && run.reply===reply;
    chat.voice.replay();
    await playback(current,true);
    if(current()) finishTurn(run);
  }
  async function deliver() {
    const run=call;
    if(!run || !draft || !valid(run) || !['review','processing'].includes(phase)) return;
    const text=edit.value.trim();
    if(!text) return;
    const changed=text!==draft.text;
    const ignored=!changed && !!draft.packet && !mic('adopt').checked;
    run.accepted=!ignored && !changed;
    if(changed || ignored) preview();
    const message={example:run.example,share:run.share && sharing(),seconds:draft.seconds,preference:run.preference,
      packet:changed || ignored?null:draft.packet,changed,ignored};
    draft=null;
    if(run.route!==provider()) {stop('连接已变更，这句没有发送。');return;}
    if(!run.example && /^(?:结束语音(?:对话)?|挂断|关闭麦克风|先不聊了|退出语音)[。！!]?$/u.test(text)) {
      stop('已结束语音对话。');return;
    }
    const reply=++run.reply;
    space.transcript(text);
    state('wait',run.route?'正在等'+run.route+'回复':'小观正在回应',run.loop?'打断并说话':'');
    put('words',run.example?'这是一条独立样例，不带入你的对话。':'麦克风已关，等小观回应。');
    if(changed || ignored) put('cue',changed?'已修改文字，不会附带原判断。':'已忽略本句 C2 线索。');
    else showCue(message.packet);
    const current=()=>valid(run) && run.reply===reply;
    try {
      const result=await send(text,message);
      if(!current()) return;
      if(!run.example) run.preference=preference();
      if(result===false) {stop('',false);return;}
      await playback(current);
      if(!current()) return;
      if(!run.loop) {finishTurn(run);return;}
      state('tail','即将继续听你说');
      await wait(500);
      if(current()) void listen(run);
    } catch {
      if(current()) stop('语音对话已停止，仍可继续输入文字。');
    }
  }
  function review() {
    if(!draft) return;
    next.disabled=!edit.value.trim();
    const changed=edit.value.trim()!==draft.text;
    mic('use').hidden=changed || !draft.packet;
    const accepted=!changed && mic('adopt').checked;
    call.accepted=accepted;
    mic('trace').hidden=!call.trace || !accepted;
    preview(accepted && draft.packet?{packet:draft.packet,example:call.example}:null);
    if(accepted) showCue(draft.packet);
    else put('cue',changed?'已修改文字，只发送修改后的内容。':'本句只采用文字，不附带 C2 线索。');
    space.update();
  }
  edit.oninput=mic('adopt').onchange=review;
  function received(event) {
    const run=call;
    if(!run || !valid(run) || event.turn!==run.turn || !['opening','prepare','listen','processing'].includes(phase)) return;
    if(event.type==='error') {stop(event.message || '这句未发送，请重试。');return;}
    if(event.type==='prepare') {
      state('prepare','正在准备本机 C2');
      put('words','首次加载约需 30 秒，此时还没有开麦。');
    } else if(event.type==='opening') {
      state('opening',run.example?'准备播放样例':'正在连接麦克风');
    } else if(event.type==='listening') {
      chat.voice.prepare();
      state('listen',offline?'正在回放答辩样例':run.example?'正在听答辩样例':'我在听',run.example?'':'说完了');
      put('words',offline?'合成发言 · 按声音进度回放实测结果':run.example?'以下是一段合成发言，正在实时识别…':endpointHints[run.endpoint]);
      put('cue','C2 · 等待声音与文字');
      if(run.example && !offline) {
        sample=new Audio('media/voice-example.wav');
        sample.volume=.6;
        void sample.play().catch(()=>{if(valid(run) && phase==='listen') put('words','预览声音未播放，本机识别仍在进行。');});
      }
    } else if(event.type==='meter' && phase==='listen') {
      if(!run.example && !run.finished) {
        const status=event.elapsed>=21?'接近 25 秒上限':event.waiting?'在等你继续':'我在听';
        if(mic('status').textContent!==status) put('status',status);
      }
      put('elapsed',Number(event.elapsed).toFixed(1)+' s');
      const bar=bars.shift();
      bar.dataset.height=String(Math.min(6,Math.max(0,Math.ceil(event.level*6))));
      mic('wave').append(bar);
      bars.push(bar);
    } else if(event.type==='preview' && phase==='listen') {
      const packet=voicePacket(event.packet);
      put('words',event.text.replace(/[。！？…]+$/u,'')+'…');
      showCue(packet,true);
      preview(packet?{packet,example:run.example,partial:true}:null);
    } else if(event.type==='processing') {
      sampleStop();
      state('processing','正在核对整句');
      put('cue',offline?'离线回放 · 整句实测结果':'麦克风已关 · 本机 C2 融合中');
    } else if(event.type==='final' && phase==='processing') {
      run.trace=event.trace?run.turn:0;
      run.turn=0;
      draft={text:event.text.trim(),packet:voicePacket(event.packet),seconds:event.seconds};
      preview(draft.packet?{packet:draft.packet,example:run.example}:null);
      edit.value=draft.text;
      if(!draft.text) {stop('这句没有听清，未发送。');return;}
      const short=!run.example && !run.finished && (event.short || (draft.text.match(/[\p{L}\p{N}]/gu) || []).length<=4);
      if(run.review || event.limit || short) {
        state('review',event.limit?'已到单句时限，请确认':short?'只听到一小段，请确认':'这句听对了吗？','确认发送');
        review();
        edit.focus();
      } else void deliver();
    }
  }
  api.onVoice(received);
  mic('start').onclick=()=>start(false);
  mic('example').onclick=()=>start(true);
  mic('retry').onclick=()=>{if(call && phase==='review') void listen(call);};
  mic('pause').onclick=pause;
  mic('repeat').onclick=repeat;
  mic('trace').onclick=async()=>{
    const run=call;
    if(!run?.trace || !run.accepted || !['review','done'].includes(phase)) return;
    try {await api.voiceInput({action:'inspect',turn:run.trace});}
    catch {if(valid(run)) put('cue','本句决策已清除，可重新说一句。');}
  };
  next.onclick=()=>{
    if(!call) return;
    if(phase==='listen') {
      next.disabled=true;
      const run=call;
      run.finished=true;
      void api.voiceInput({action:'finish',turn:run.turn}).catch(()=>{if(valid(run)) stop('已关闭麦克风，请重试。');});
    } else if(phase==='review') void deliver();
    else if(['done','paused'].includes(phase)) void listen(call);
    else interrupt();
  };
  mic('end').onclick=()=>stop('语音对话已结束。');
  document.addEventListener('visibilitychange',()=>{if(document.hidden) stop();});
  document.addEventListener('keydown',e=>{if(call && e.key==='Escape' && !api.inspecting?.()) {e.preventDefault();stop();}});
  // Manual playback, other chat actions and practice navigation end capture.
  $('walkthrough').addEventListener('click',e=>{
    if(call && !room.contains(e.target) && !$('voice-space').contains(e.target) && e.target.closest('button')) stop();
  },true);
  return {stop,caption:space.caption};
}
