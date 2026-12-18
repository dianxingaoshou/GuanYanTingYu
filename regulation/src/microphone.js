// Half duplex. All provisional results stay in this renderer. Only the final,
// explicitly started utterance can become a turn in the chat.
import {MOODS,normalizeObservation} from './observation.js';

const $=id=>document.getElementById(id);
const mic=id=>$('mic-'+id);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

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

export function voiceSummary(packet) {
  if(!packet) return '暂无可靠情绪线索';
  const mood=key=>MOODS[key]?.label || '不足';
  return 'C2 '+MOODS[packet.combined].emoji+' '+mood(packet.combined)+
    '  ·  声音'+mood(packet.audio)+'  ·  文字'+mood(packet.recognition.text)+(packet.conflict?'  ·  有分歧':'');
}

export function mountMicrophone({api,chat,send,cancel,provider,sharing,prepare,preview,preference}) {
  if(!api?.onVoice || !api.voiceInput) return {stop(){}};
  const open=$('talk-mic'), room=mic('room'), edit=mic('edit'), next=mic('next'), device=mic('device');
  let serial=0, scan=0, call=null, phase='', sample=null, draft=null;
  const bars=Array.from({length:24},()=>document.createElement('i'));
  mic('wave').replaceChildren(...bars);
  const put=(id,text)=>{mic(id).textContent=text;};
  const valid=run=>run===call && !$('walkthrough').hidden && !document.hidden;
  function ready() {
    mic('start').disabled=!device.value || !mic('permit').checked || device.disabled;
  }
  async function refresh() {
    const id=++scan, previous=device.value;
    device.disabled=mic('refresh').disabled=true;
    mic('permit').checked=false;
    ready();
    put('device-note','正在查找输入设备…');
    try {
      const data=await api.microphones();
      if(scan!==id) return;
      device.replaceChildren(...data.devices.map(d=>new Option((d.default?'默认 · ':'')+d.name+' · '+d.host,d.id)));
      if(!device.length) device.add(new Option('未发现可用输入设备',''));
      if(previous && data.devices.some(d=>d.id===previous)) device.value=previous;
      device.disabled=!device.value;
      mic('example').disabled=!data.example;
      put('device-note',device.value?'停顿约 0.8 秒自动收句，每句最长 25 秒。建议佩戴耳机。':
        '可以先用样例体验。连接麦克风后，点“刷新设备”。');
    } catch {
      if(scan!==id) return;
      device.replaceChildren(new Option('暂时无法读取设备',''));
      put('device-note','请检查麦克风权限，稍后再刷新。');
    } finally {
      if(scan===id) {mic('refresh').disabled=false;ready();}
    }
  }
  open.hidden=false;
  open.onclick=()=>{
    chat.panel('mic-panel','和小观语音对话');
    const route=provider(), mayShare=!!route && sharing();
    put('route',route?'转写文字将作为消息发送给 '+route+'。':'当前使用本地引导，可在头像旁连接 DeepSeek。');
    mic('sharing').hidden=!mayShare;
    mic('share').checked=mayShare;
    mic('support').hidden=!!route && !mayShare;
    mic(preference()).checked=true;
    put('info','本机分析声音和文字，原音不上传。'+
      (mayShare?'自报感受优先。':route?'当前不附带情绪线索。':'')+
      (chat.voice.enabled?'朗读时自动关麦。':'当前仅文字回复，可在顶部开启朗读。'));
    void refresh();
  };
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
    next.hidden=!action;
    next.disabled=false;
    next.textContent=action;
    if(name!=='listen') bars.forEach(bar=>bar.removeAttribute('data-height'));
    if(['wait','speaker'].includes(name)) put('elapsed','');
    chat.down();
  }
  function stop(reason='',abort=true) {
    if(!call) return;
    const {turn}=call;
    call=draft=null;
    phase='';
    sampleStop();
    if(turn) void api.voiceInput({action:'stop',turn}).catch(()=>{});
    if(abort) cancel();
    edit.value='';
    put('words','');
    put('cue','');
    preview();
    layout(false);
    if(reason) chat.note(reason);
  }
  function interrupt() {
    // Stop a pending reply or playback immediately, then wait for output tail.
    if(!call || !['wait','speaker'].includes(phase)) return;
    const run=call;
    run.reply++;
    cancel();
    state('tail','正在切回麦克风');
    setTimeout(()=>{if(valid(run)) listen(run);},450);
  }
  async function listen(run) {
    if(!valid(run) || run.route!==provider()) {if(run===call) stop();return;}
    if(chat.voice.playing) chat.voice.stop();
    run.turn=++serial;
    preview();
    draft=null;
    edit.value='';
    put('elapsed','');
    put('cue',run.example?'样例模式 · 全程不开麦':'采集仅限本次语音对话');
    put('words','准备好后再开始。');
    state('opening',run.example?'准备答辩样例':'正在准备麦克风');
    try {
      await api.voiceInput({action:'start',turn:run.turn,device:run.device,allowMic:!run.example});
    } catch(error) {
      if(valid(run)) stop(error.message || '语音输入暂不可用，请重新选择设备。');
    }
  }
  function start(example) {
    if(call || !example && (mic('start').disabled || !mic('permit').checked)) return;
    const route=provider();
    const selected=mic('support').querySelector('input:checked')?.value;
    const run={example,route,device:example?'example':device.value,review:mic('review').checked,
      preference:mic('support').hidden?'open':selected,
      share:!!route && sharing() && mic('share').checked,loop:!example && mic('loop').checked,reply:0};
    mic('permit').checked=false;
    chat.close();
    cancel();
    prepare();
    call=run;
    layout(true);
    void listen(run);
  }
  async function deliver() {
    const run=call;
    if(!run || !draft || !valid(run) || !['review','processing'].includes(phase)) return;
    const text=edit.value.trim();
    if(!text) return;
    const changed=text!==draft.text;
    if(changed) preview();
    const message={example:run.example,share:run.share && sharing(),seconds:draft.seconds,preference:run.preference,
      packet:changed?null:draft.packet,changed};
    draft=null;
    if(run.route!==provider()) {stop('连接已变更，这句没有发送。');return;}
    if(!run.example && /^(?:结束语音(?:对话)?|挂断|关闭麦克风|先不聊了|退出语音)[。！!]?$/u.test(text)) {
      stop('已结束语音对话。');return;
    }
    const reply=++run.reply;
    state('wait',run.route?'正在等'+run.route+'回复':'小观正在回应',run.loop?'打断并说话':'');
    put('words',run.example?'这是一条独立样例，不带入你的对话。':'麦克风已关，等小观回应。');
    put('cue',changed?'已修改文字，不会附带原判断。':voiceSummary(message.packet));
    const current=()=>valid(run) && run.reply===reply;
    try {
      const result=await send(text,message);
      if(!current()) return;
      if(!run.example) run.preference=preference();
      if(result===false) {stop('',false);return;}
      if(chat.voice.playing) {
        state('speaker','小观正在回应',run.loop?'打断并说话':'');
        put('words',run.loop?'朗读结束后会自动开麦，也可以随时打断。':'麦克风已关。可随时结束语音。');
        while(current() && chat.voice.playing) await wait(90);
      }
      if(!current()) return;
      if(!run.loop) {stop('',false);return;}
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
    put('cue',edit.value.trim()===draft.text?voiceSummary(draft.packet):'已修改文字，只发送修改后的内容。');
  }
  edit.oninput=review;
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
      state('listen',run.example?'正在听答辩样例':'我在听',run.example?'':'说完了');
      put('words',run.example?'以下是一段合成发言，正在实时识别…':'可以开始说话了，停顿一下就会自动收句。');
      put('cue','C2 · 等待声音与文字');
      if(run.example) {
        sample=new Audio('media/voice-example.wav');
        sample.volume=.6;
        void sample.play().catch(()=>{if(valid(run) && phase==='listen') put('words','预览声音未播放，本机识别仍在进行。');});
      }
    } else if(event.type==='meter' && phase==='listen') {
      put('elapsed',Number(event.elapsed).toFixed(1)+' s');
      const bar=bars.shift();
      bar.dataset.height=String(Math.min(6,Math.max(0,Math.ceil(event.level*6))));
      mic('wave').append(bar);
      bars.push(bar);
    } else if(event.type==='preview' && phase==='listen') {
      const packet=voicePacket(event.packet);
      put('words',event.text.replace(/[。！？…]+$/u,'')+'…');
      put('cue','暂判 · '+voiceSummary(packet));
      preview(packet?{packet,example:run.example,partial:true}:null);
    } else if(event.type==='processing') {
      sampleStop();
      state('processing','正在核对整句');
      put('cue','麦克风已关 · 本机 C2 融合中');
    } else if(event.type==='final' && phase==='processing') {
      run.turn=0;
      draft={text:event.text.trim(),packet:voicePacket(event.packet),seconds:event.seconds};
      preview(draft.packet?{packet:draft.packet,example:run.example}:null);
      edit.value=draft.text;
      if(!draft.text) {stop('这句没有听清，未发送。');return;}
      if(run.review || event.limit) {
        state('review',event.limit?'已到单句时限，请确认':'这句听对了吗？','确认发送');
        review();
        edit.focus();
      } else void deliver();
    }
  }
  api.onVoice(received);
  mic('start').onclick=()=>start(false);
  mic('example').onclick=()=>start(true);
  mic('retry').onclick=()=>{if(call && phase==='review') void listen(call);};
  next.onclick=()=>{
    if(!call) return;
    if(phase==='listen') {
      next.disabled=true;
      const run=call;
      void api.voiceInput({action:'finish',turn:run.turn}).catch(()=>{if(valid(run)) stop('已关闭麦克风，请重试。');});
    } else if(phase==='review') void deliver();
    else interrupt();
  };
  mic('end').onclick=()=>stop('语音对话已结束。');
  document.addEventListener('visibilitychange',()=>{if(document.hidden) stop();});
  document.addEventListener('keydown',e=>{if(call && e.key==='Escape') {e.preventDefault();stop();}});
  // Manual playback, other chat actions and practice navigation end capture.
  $('walkthrough').addEventListener('click',e=>{
    if(call && !room.contains(e.target) && e.target.closest('button')) stop();
  },true);
  return {stop};
}
