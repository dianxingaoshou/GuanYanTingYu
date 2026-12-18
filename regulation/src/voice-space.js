// Only a second view of the current turn. No device, speech API, timer or
// conversation history belongs to this layer.
const $=key=>document.getElementById(key);
const space=key=>$('space-'+key);
const mic=key=>$('mic-'+key);

export function deviceLabel(phase, example) {
  if(example) return '样例体验 · 全程不开麦';
  if(phase==='listen') return '麦克风开启 · 正在收音';
  if(phase==='opening') return '正在连接麦克风';
  if(phase==='prepare') return '本机准备中 · 尚未开麦';
  if(phase==='paused') return '麦克风已关 · 已暂停';
  return '麦克风已关';
}

export function mountSpace({api,voice,stop}) {
  const panel=$('voice-space'), room=mic('room'), parent=room.parentNode, anchor=room.nextSibling;
  const subtitles=room.querySelector('.space-caption');
  let selected=false, run=null, canRepeat=false, origin='';
  function select(value) {
    selected=value;
    mic('compact').setAttribute('aria-pressed',String(!value));
    mic('immerse').setAttribute('aria-pressed',String(value));
  }
  function sound() {
    space('audio-label').textContent=voice.enabled?'自动朗读':'仅文字';
    space('audio').setAttribute('aria-pressed',String(voice.enabled));
    space('audio').title=voice.enabled?'关闭自动朗读':'开启自动朗读';
  }
  function update() {
    const phase=room.dataset.phase;
    panel.dataset.phase=phase;
    if(!['speaker','repeat'].includes(phase)) panel.dataset.speaking='false';
    if(!run) return;
    sound();
    space('device').textContent=api.replayOnly?'离线实测回放 · 全程不开麦':deviceLabel(phase,run.example);
    const usingCue=run.share && mic('adopt').checked && !(phase==='review' && mic('use').hidden);
    const mode=run.route?(usingCue?'本句可参考 C2':'不附本句 C2'):'原音与转写留在本机';
    space('route').textContent=origin || (run.route||'本地引导')+' · '+mode;
    mic('pause').hidden=!panel.open || !['listen','wait','speaker','repeat','tail'].includes(phase);
    mic('repeat').hidden=!panel.open || !canRepeat || !['done','paused'].includes(phase);
    subtitles.hidden=!panel.open || !space('user').textContent;
    mic('words').classList.toggle('quiet-detail',!subtitles.hidden);
    space('shrink').title=['done','paused','repeat'].includes(phase)?'结束本轮并返回聊天':'回到聊天小窗，保持本轮对话';
  }
  function clear() {
    origin='';
    canRepeat=false;
    space('user').textContent=space('reply').textContent='';
    update();
  }
  function expand() {
    if(!run || panel.open) return;
    space('dock').append(room);
    panel.showModal();
    update();
    room.dataset.phase==='review'?mic('edit').focus():space('shrink').focus({preventScroll:true});
    api.voiceSpace?.(true).catch(()=>{}); // An embedded host may have no native window.
  }
  function collapse() {
    if(!panel.open) return;
    panel.close();
    parent.insertBefore(room,anchor);
    update();
    api.voiceSpace?.(false).catch(()=>{});
  }
  panel.oncancel=e=>{e.preventDefault();stop('已结束沉浸陪伴。');};
  mic('compact').onclick=()=>select(false);
  mic('immerse').onclick=()=>select(true);
  mic('expand').onclick=expand;
  space('audio').onclick=()=>{voice.setEnabled(!voice.enabled);sound();};
  space('shrink').onclick=()=>{
    if(['done','paused','repeat'].includes(room.dataset.phase)) stop('',true);
    else {collapse();mic('expand').focus();}
  };
  return {select,update,clear,
    get active(){return panel.open;},
    begin(value) {
      run=value;
      clear();
      if(selected) expand();
    },
    close() {
      collapse();
      run=null;
      clear();
      space('device').textContent=space('route').textContent='';
    },
    transcript(text) {
      space('user').textContent=(run.example?'语音样例':'你')+'　'+text;
      update();
    },
    caption(text,source,readable) {
      if(!run || room.dataset.phase!=='wait') return;
      canRepeat=readable;
      origin=source || '本机提示';
      space('reply').textContent=text;
      space('reply').scrollTop=0;
      update();
    }
  };
}
