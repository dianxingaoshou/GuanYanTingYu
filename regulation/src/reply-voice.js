// Spoken replies share the original player's Chinese voices and cancellation,
// with separate lifetimes for a chat turn, exercise soundtrack and preview.
import {AudioPlayer, chineseVoices} from './audio.js';

export function speechText(text) {
  return String(text)
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]*\)/gu,'$1')
    .replace(/https?:\/\/[^\s，。！？]+/gu,'链接')
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]/gu,'')
    .replace(/[*#_~\x60]+/gu,'')
    .replace(/\s+([，。！？、])/gu,'$1').trim();
}

// Split long local replies at natural stops. Keep numbers, phrases inside
// quotes and short replies intact. Do not change the underlying chat text.
export function speechParts(text) {
  if(text.length<=32) return [text];
  const stops=/[。！？!?；\n]+[”’」』）]*/gu;
  const parts=[];
  let start=0;
  for(const match of text.matchAll(stops)) {
    const end=match.index+match[0].length;
    if(end-start>=9 && text.length-end>=7) {
      parts.push(text.slice(start,end));
      start=end;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

// A shared TTS service may only receive a reply from that same authorized
// gateway at delivery. Replays, private profile text and samples stay local.
export function voiceMode({settings={},demo=false,voiceName='',sharedReply=false}) {
  if (voiceName==='serena') return 'serena';
  if (demo || voiceName) return 'system';
  if (settings.voiceMode==='local') return 'local';
  if (sharedReply && settings.cloud && settings.voiceMode==='gateway') return 'gateway';
  return 'system';
}

export function voiceCommand(text) {
  const phrase=text.trim().replace(/[。！!]+$/u,'');
  if (/^(?:关闭自动朗读|只看文字|关闭朗读|不要朗读|不要读出来)$/u.test(phrase)) return 'off';
  if (/^(?:开启自动朗读|打开自动朗读|开启朗读|打开朗读|自动朗读)$/u.test(phrase)) return 'on';
  if (/^(?:停止朗读|停止播报|先别读了|停下朗读)$/u.test(phrase)) return 'stop';
  if (/^(?:再说一遍|重听上一句|读一下上一句|再读一遍|重听回复)$/u.test(phrase)) return 'replay';
  return null;
}

export function mountReplyVoice({$,node,symbol,panel,close,api,mediaUrl,settings,demo,practice,quiet,warm=false}) {
  const auto=$('talk-auto'), selector=$('reply-speaker'), preview=$('reply-preview');
  const status=$('reply-test-status'), volume=$('reply-volume'), rate=$('reply-rate');
  const defaults={enabled:!!api,volume:65,rate:0.98,name:warm && !['local','gateway'].includes(settings?.()?.voiceMode)?'serena':''};
  let prefs={...defaults}, active=null, last=null, timer=null,quietProfile=false;
  let replayVoice=null;
  const enabled=()=>replayVoice ?? (prefs.enabled && !quietProfile);
  let lastClip=null, playId=0;
  function warmClip(text) {
    if(!lastClip || lastClip.text!==active.text) lastClip={text:active.text,parts:new Map()};
    const cache=lastClip.parts;
    if(!cache.has(text)) {
      const pending=api.warmSpeech({text});
      cache.set(text,pending);
      // A stopped prefetch may never have a consumer. Keep completed audio
      // for a replay but allow a failed part to be retried.
      pending.catch(()=>{if(cache.get(text)===pending) cache.delete(text);});
    }
    return cache.get(text);
  }
  const player=new AudioPlayer(message=>{
    if(!active || !message) return;
    if(active.preview) status.textContent=message;
    else if(message.includes('暂不可用')) active.info.textContent='已切换到本机语音';
  }, (body,mode)=>mode==='serena'?warmClip(body.text):api.dialogueSpeech(body),
    playing=>practice().duck(playing),mediaUrl);

  function showMode() {
    auto.setAttribute('aria-pressed',String(enabled()));
    auto.title=enabled()?'自动朗读已开启，点击关闭':'点击自动朗读小观的新回复';
    symbol(enabled()?'speak':'mute',auto.firstElementChild);
    $('talk-auto-label').textContent=enabled()?'自动朗读':'仅文字';
  }
  function setEnabled(value) {
    if(replayVoice!==null) replayVoice=value;
    else {quietProfile=false;prefs.enabled=value;}
    if(!value) stop();
    showMode();
  }
  auto.onclick=()=>setEnabled(!enabled());

  function mark(item,playing) {
    const b=item.button;
    const label=playing?(item.preview?'停止试听':'停止'):(item.preview?'试听一句':item.heard?'重听':'朗读');
    b.dataset.playing=String(playing);
    b.setAttribute('aria-label',item.preview?label:playing?'停止朗读':label+'这条回复');
    b.title=b.getAttribute('aria-label');
    symbol(playing?'stop':'speak',b.firstElementChild);
    b.lastElementChild.textContent=label;
  }
  function finish(item,error='') {
    if(active!==item) return;
    active=null;
    clearTimeout(timer);
    if(!error) item.heard=true;
    mark(item,false);
    item.info.textContent=error || (item.preview?'试听结束。':'');
  }
  function stop() {
    const item=active;
    if(!item) return;
    playId++;
    active=null;
    clearTimeout(timer);
    // Invalidate the audio generation before an aborted request can fall back.
    player.stop('');
    if(item.dynamic) {
      if(item.prefetching) lastClip=null;
      api?.cancelDialogueSpeech();
    }
    mark(item,false);
    item.info.textContent='';
  }
  function draft() {
    return {enabled:$('reply-enabled').checked,volume:Number(volume.value),rate:Number(rate.value),name:selector.value};
  }
  async function play(item,automatic=false) {
    stop();
    if(!item || document.hidden || $('walkthrough').hidden || (!item.preview && $('talk-dialog').open)) return;
    if(!practice().prepareReply(automatic)) return;
    const values=item.preview?draft():prefs;
    const mode=voiceMode({settings:settings?.(),demo:demo(),voiceName:values.name,sharedReply:automatic && item.shared});
    item.dynamic=mode!=='system';
    const id=++playId;
    const parts=mode==='serena'?speechParts(item.text):[item.text];
    active=item;
    item.audible=false;
    item.prefetching=false;
    mark(item,true);
    item.info.textContent=mode==='system'?'':mode==='serena'?'正在准备温柔音色…':'正在合成…';
    player.setVolume(values.volume/100);
    const current=()=>active===item && id===playId;
    async function speak(index) {
      if(!current()) return;
      const more=index+1<parts.length;
      try {
        const result=await player.speak(parts[index],{mode,rate:values.rate,voiceName:values.name,
          started:()=>{if(current()) item.audible=true;},
          finished:error=>{
            if(!current()) return;
            item.audible=false;
            clearTimeout(timer);
            if(error || !more) {finish(item,error);return;}
            // Keep active true between phrases so the microphone cannot
            // reopen in the middle of an answer.
            timer=setTimeout(()=>void speak(index+1),140);
          }});
        if(!current() || !result) return;
        if(!item.preview && mode!=='system' && result!=='system') item.info.textContent=result==='serena'?'Serena · 正在朗读':'';
        if(result==='serena' && more) {
          item.prefetching=true;
          const clear=()=>{if(current()) item.prefetching=false;};
          warmClip(parts[index+1]).then(clear,clear);
        }
        timer=setTimeout(()=>{
          if(!current()) return;
          stop();
          item.info.textContent='朗读已超时，可重听或切换音色。';
        },Math.max(30000,parts[index].length*1000+10000));
      } catch {
        if(!current()) return;
        stop();
        item.info.textContent='未能开始朗读，可在朗读设置中试听其他声音。';
      }
    }
    await speak(0);
  }
  function attach(meta,text,{read=true,shared=false}={}) {
    const clean=speechText(text);
    if(!clean) return;
    const b=node('button',null,'talk-read');
    b.type='button';
    b.append(node('span'),node('span'));
    const info=node('span',null,'talk-speech-note');
    meta.append(b,info);
    const item={button:b,info,text:clean,shared};
    last=item;
    mark(item,false);
    b.onclick=()=>active===item?stop():void play(item);
    if(read && enabled()) void play(item,true);
  }
  function speakerList(name) {
    const voices=chineseVoices();
    const local=demo() || !api;
    const mode=local?'system':settings?.()?.voiceMode;
    const title=mode==='local'?'跟随设置 · 本机 Serena':mode==='gateway' && settings()?.cloud?
      '跟随设置 · 共享网关音色':'本机中文 · 自动选择';
    const label=v=>({Huihui:'慧慧',Yaoyao:'瑶瑶',Kangkang:'康康'}[v.name.match(/Huihui|Yaoyao|Kangkang/u)?.[0]] || v.name);
    selector.replaceChildren(...(warm?[new Option('Serena · 温柔陪伴（本机）','serena')]:[]),
      new Option(title,''),...voices.map(v=>new Option(label(v)+' · '+v.lang,v.name)));
    selector.value=(warm && name==='serena') || voices.some(v=>v.name===name)?name:'';
    describe();
  }
  function describe() {
    const mode=voiceMode({settings:settings?.(),demo:demo(),voiceName:selector.value,sharedReply:true});
    $('reply-provider').textContent=mode==='serena'?'温柔、舒缓的普通话。语音在本机生成，首次朗读稍慢。':
      mode==='local'?'需要已启动的本机 Serena。连接失败时使用系统中文。':
      mode==='gateway'?'仅共享网关的新回复使用该网关音色。试听、重听和本地引导使用本机声音。':
      '动态回复在本机合成，固定提示使用内置配音。';
  }
  function level() { $('reply-level').textContent=volume.value+'%'; }
  function openSettings() {
    panel('talk-voice-panel','朗读设置');
    status.textContent='';
    $('reply-enabled').checked=enabled();
    rate.value=String(prefs.rate);
    volume.value=String(prefs.volume);
    level();
    speakerList(prefs.name);
  }
  $('talk-voice-settings').onclick=openSettings;
  globalThis.speechSynthesis?.addEventListener?.('voiceschanged',()=>{
    if($('talk-dialog').open && !$('talk-voice-panel').hidden) speakerList(selector.value||prefs.name);
  });
  selector.onchange=()=>{stop();describe();};
  rate.onchange=stop;
  volume.oninput=()=>{level();if(active?.preview) stop();};
  preview.onclick=()=>{
    if(active?.preview) return stop();
    void play({button:preview,info:status,preview:true,text:'你好，我是小观。慢慢来，我在听。'});
  };
  $('reply-apply').onclick=()=>{
    const updated=draft();
    if(updated.enabled!==enabled()) setEnabled(updated.enabled);
    prefs={...updated,enabled:prefs.enabled};
    showMode();
    close();
  };
  function command(text) {
    const action=voiceCommand(text);
    if(!action) return '';
    if(action==='replay') {
      if(last) void play(last);
      return last?'正在重听上一条回复。':'还没有可朗读的回复。';
    }
    if(action==='stop') {stop();return '已停止本次朗读。';}
    setEnabled(action==='on');
    return enabled()?'已开启自动朗读。':'已关闭自动朗读，仍可单独重听。';
  }
  return {stop,attach,command,showMode,openSettings,setEnabled,
    sampleVoice(value){replayVoice=value;showMode();},
    get prefersQuiet(){return quietProfile;},
    replay(){if(last && !active) void play(last);},
    get audible(){return !!active?.audible;},
    get explanation(){return last?.info.textContent || '';},
    prepare(){if(enabled() && prefs.name==='serena') void api.prepareVoice().catch(()=>{});},
    get playing(){return !!active;}, get enabled(){return enabled();},
    clear(){stop();last=lastClip=null;},
    closeSettings(){if(active?.preview) stop();},
    syncQuiet(){quietProfile=quiet();if(quietProfile) stop();showMode();}};
}
