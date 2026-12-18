import {mountWalkthrough} from "studio/walkthrough.js";
import {MOODS} from "studio/observation.js";

const $ = id => document.getElementById(id);
const {items,sounds,labDoc,utterance} = JSON.parse($('payload').textContent);
$('payload').remove();
const video = $('video');
const canvas = $('wave');
const ctx = canvas.getContext('2d');
const frame = $('screen');
// This adapter has no device or network methods. The decoded audio is the
// only clock for the saved meter readings and the two C2 prefix results.
function sampleReplay() {
  let emit, active=null, pending=0, last=0;
  function stop() {
    cancelAnimationFrame(pending);
    if(active) {
      active.onended=active.onerror=null;
      active.pause();
      active=null;
    }
  }
  return {
    replayOnly:true,
    onVoice(listener){emit=listener;},
    inspecting:()=>$('research-dialog').open,
    async voiceInput({turn,action,device,allowMic}) {
      if(action==='stop') {if(turn===last) {stop();last=0;} return;}
      if(action==='inspect' && turn===last && !active) {
        openResearch('C2 决策过程 · 语音样例',utterance.decisionDoc);
        return;
      }
      if(action!=='start' || device!=='example' || allowMic!==false) throw new Error('只支持离线回放。');
      stop();
      last=turn;
      const audio=active=new Audio(sounds['voice-example.wav']);
      audio.volume=.65;
      let pos=0;
      function advance() {
        if(active!==audio) return;
        while(pos<utterance.events.length && utterance.events[pos][0]<=audio.currentTime) {
          const [elapsed,value,packet]=utterance.events[pos++];
          emit(typeof value==='number'?{type:'meter',level:value,elapsed,turn}:
            {type:'preview',text:value,packet,turn});
        }
        if(!audio.ended) pending=requestAnimationFrame(advance);
      }
      audio.onerror=()=>{
        if(active!==audio) return;
        stop();
        emit({type:'error',turn,message:'语音回放失败，请重新打开完整的演示文件。'});
      };
      audio.onended=()=>{
        if(active!==audio) return;
        stop();
        emit({type:'processing',turn});
        emit({type:'final',...utterance.final,turn,trace:true});
      };
      try {await audio.play();} catch {
        if(active!==audio) return;
        stop();
        throw new Error('浏览器未能播放这段音频，请允许声音后重试。');
      }
      if(active!==audio) return;
      emit({type:'listening',turn});
      advance();
    }
  };
}
const walk = mountWalkthrough(leave, name=>sounds[name],{replay:sampleReplay()});
const svgNS = 'http://www.w3.org/2000/svg';
let clip, pointing, current, finished, previousFrame, request, group = -1;
const word = (id,value) => {$(id).textContent=value;};
const tag = (name,text='',cls='') => {
  const el=document.createElement(name);
  el.textContent=text;
  if(cls) el.className=cls;
  return el;
};
const control = (value,callback) => {
  const item=tag('button',value);
  item.onclick=callback;
  return item;
};
function symbol(name) {
  const node=document.createElementNS(svgNS,'svg');
  const item=document.createElementNS(svgNS,'use');
  item.setAttribute('href','#i-'+name);
  node.setAttribute('aria-hidden','true');
  node.append(item);
  return node;
}
const rows = ['声音','画面','文字'].map((text,i)=>{
  const row=tag('div','','signal');
  const emoji=tag('span','','emoji'), tone=tag('span','','tone');
  const bar=tag('progress'),score=tag('output');
  bar.max=1;
  bar.value=0;
  bar.setAttribute('aria-label',text+'最高类别分数');
  row.append(symbol(['wave','camera','caption'][i]),tag('b',text),emoji,tone,bar,score);
  $('signals').append(row);
  return {row,emoji,tone,bar,score};
});
function drawWave(ms) {
  const {width,height}=canvas;
  const pos=ms/clip.duration;
  ctx.clearRect(0,0,width,height);
  ctx.lineCap='round';
  ctx.lineWidth=5;
  for(const [index,amp] of clip.wave.entries()) {
    const fraction=(index+.5)/clip.wave.length, x=fraction*width;
    const length=4+amp*.27;
    ctx.strokeStyle=pos>=fraction ? '#217764' : '#c0d7cb';
    ctx.beginPath();ctx.moveTo(x,36-length);ctx.lineTo(x,36+length);ctx.stroke();
  }
  ctx.fillStyle='#16463a';
  ctx.fillRect(pos*(width-4),2,4,height-14);
  for(const item of clip.steps) {
    ctx.fillStyle=ms>=item.ms?'#16463a':'#b1cfc0';
    ctx.beginPath();ctx.arc(item.ms*(width-10)/clip.duration+5,height-6,5,0,Math.PI*2);ctx.fill();
  }
}
const percent = value=>(value*100).toFixed(1)+'%';
const seconds = ms=>parseFloat((ms/1000).toFixed(3))+'';
function paint(ms) {
  if(!clip) return;
  ms=finished ? clip.duration : Math.min(clip.duration-1, Math.max(0,ms));
  if(!pointing) $('position').value=ms;
  word('time',(ms/1000).toFixed(1)+' / '+(clip.duration/1000).toFixed(1)+' s');
  drawWave(ms);
  const index=clip.steps.findLastIndex(item=>item.ms<=ms);
  if (index===current) return;
  current=index;
  const step=clip.steps[current];
  const final=current===clip.steps.length-1;
  for(const [i,marker] of Array.from($('stamps').children).entries()) marker.setAttribute('aria-pressed',String(i===current));
  for(const [i,{row,emoji,tone,bar,score}] of rows.entries()) {
    const [key,value]=step?.channels[i] ?? ['missing',null];
    const cue=MOODS[key];
    row.dataset.tone=key;
    emoji.textContent=cue?.emoji??'';
    tone.textContent=cue?.label??(step?'暂无证据':'等待中');
    bar.value=value??0;
    score.textContent=value==null?'—':percent(value);
  }
  word('phase',!step ? (video.paused?'等待播放':'等待首段') : final ? '整段实测' : '分段复算  '+(current+1)+' / '+clip.steps.length);
  word('words-title',!step ? '语音转写' : final ? '实测参考文本' : '本机转写   ·   前 '+seconds(step.ms)+' 秒');
  word('words',step?.text || (step?'暂未识别出文字':'点击画面或按空格播放，文字将随进度更新。'));
  const mood=MOODS[step?.label];
  $('face').replaceChildren(mood?.emoji ?? symbol('wave'));
  word('fusion-head',!step ? 'C2  ·  融合结果' : final ? 'C2  ·  整段融合结果' : 'C2  ·  截至 '+seconds(step.ms)+' 秒');
  word('support',step ? (step.branch==='HT'?'H、T 均值 ':'教师分数 ')+percent(step.value) : '');
  word('outcome',mood?.label??'等待第一段');
  word('explanation',!step ? '播放至 '+seconds(clip.steps[0].ms)+' 秒显示首次判断' : !final ?
    '片段累计判断，结论以整段为准' : step.teacher!==step.label ?
      '教师初判'+MOODS[step.teacher].label+'，C2 复核后转为'+mood.label : clip.comparison[0][5]);
  $('continue').replaceChildren(symbol(final?'leaf':'arrow'),final?'  一键调节与复测':'  查看整段结果');
}
function updateButton() {
  const playing=!video.paused && !finished;
  if(current===-1) word('phase',playing?'等待首段':'等待播放');
  $('play').replaceChildren(symbol(playing?'pause':finished?'replay':'play'));
  $('play').setAttribute('aria-label',playing?'暂停':finished?'重播':'播放');
  frame.classList.toggle('playing',playing);
  frame.classList.toggle('complete',finished);
}
function tick() {
  if(!pointing && !finished) paint(Math.round(video.currentTime*1000));
  if (!video.paused && !video.ended) request=requestAnimationFrame(tick);
}
function seek(ms) {
  video.pause();
  finished=ms>=clip.duration;
  video.currentTime=finished ? Math.min(clip.duration/1000,video.duration||Infinity)-.08 : Math.max(ms,0)/1000;
  paint(ms);
  updateButton();
}
async function toggle() {
  if(!video.paused) { video.pause(); return; }
  if(finished || video.ended) seek(0);
  try {await video.play();}
  catch (error) {if(error.name!=='AbortError') word('words','浏览器无法播放此片，请用新版 Edge 或 Chrome 打开。');}
}
video.onplay=()=>{
  cancelAnimationFrame(request);
  tick();
  updateButton();
  if (window.matchMedia('(max-width:900px)').matches && frame.getBoundingClientRect().top>60) {
    document.querySelector('#player .columns').scrollIntoView({block:'start'});
  }
};
video.onpause=()=>{cancelAnimationFrame(request);updateButton();};
video.onended=()=>{if(!video.ended)return;finished=true;paint(clip.duration);updateButton();};
video.onerror=()=>word('words','此浏览器未能解码原片，可直接查看整段结果。');
$('position').oninput=()=>{pointing=true;seek(Number($('position').value));};
$('position').onchange=()=>{pointing=false;seek(Number($('position').value));};
$('speed').onchange=()=>{video.playbackRate=Number($('speed').value);};
$('volume').onclick=()=>{
  video.muted=!video.muted;
  $('volume').replaceChildren(symbol(video.muted?'mute':'volume'));
  $('volume').setAttribute('aria-label',video.muted?'恢复声音':'静音');
};
frame.onclick=$('play').onclick=toggle;
function openClip(index) {
  video.pause();
  finished=pointing=false;
  current=null;
  clip=items[index];
  const page=Math.floor(index/3);
  if (group!==page) {
    group=page;
    $('clips').replaceChildren(...items.slice(3*group,3*group+3).map((item,n)=>{
      const idx=n+3*group;
      const thumb=tag('video');
      thumb.muted=true;thumb.preload='auto';thumb.playsInline=true;thumb.src=item.media;
      thumb.onloadedmetadata=()=>{thumb.currentTime=.08;};
      const copy=tag('span',item.title);
      const meta=tag('small',(item.duration/1000).toFixed(1)+' 秒');
      meta.prepend(tag('span','样例 0'+(idx+1)+'   ·   ','sample-index'));
      copy.append(meta);
      const button=control('',()=>openClip(idx));
      button.append(thumb,copy);
      return button;
    }));
  }
  for(const [n,b] of Array.from($('clips').children).entries()) b.setAttribute('aria-pressed',String(n===index%3));
  $('stamps').replaceChildren(...clip.steps.map(s=>control(s.ms===clip.duration?'整段':seconds(s.ms)+'s',()=>seek(s.ms))));
  $('position').max=clip.duration;
  video.src=clip.media;
  video.defaultPlaybackRate=Number($('speed').value);
  video.playbackRate=video.defaultPlaybackRate;
  word('source',clip.corpus+'    ·    '+clip.id+'    |    分段为本机预先推理，整段为 C2 封存实测');
  updateButton();
  paint(0);
}
$('group').onclick=()=>openClip(group===0 ? 3 : 0);
function leave() {
  walk.close();
  $('home-link').hidden=true;
  $('player').hidden=false;
  word('page-title','演示中心');
  word('subtitle','回放 C2 实测音视频，查看声音、画面、文字与融合结果。');
  window.scrollTo(0,0);
}
$('home-link').onclick=leave;
$('continue').onclick=()=>{
  if(!finished) return seek(clip.duration);
  video.pause();
  $('player').hidden=true;
  $('home-link').hidden=false;
  word('page-title','调节与复测');
  word('subtitle','核对感受，点「沉浸陪伴」回放语音样例，或选择练习并复测。');
  walk.open(clip.packet);
};
$('open-compare').onclick=()=>{
  video.pause();
  word('compare-heading',clip.title+'   /   C2 实测对照');
  word('hash','原片 SHA-256   '+clip.hash);
  $('views').replaceChildren(...clip.comparison.map(line=>{
    const row=tag('tr');
    line.forEach((s,i)=>{
      const m=MOODS[s];
      row.append(tag('td',m ? (i===4?m.emoji+'  ':'')+m.label : s));
    });
    return row;
  }));
  $('comparison').showModal();
};
$('close-compare').onclick=()=>$('comparison').close();
const research=$('research-dialog'), paper=$('research-page');
function openResearch(title,source,selected=-1) {
  video.pause();
  word('close-research',$('player').hidden?'返回陪伴':'返回演示');
  paper.title=$('research-heading').textContent=title;
  paper.onload=()=>{
    const doc=paper.contentDocument;
    if (!doc || !research.open) return;
    if (selected>=0) doc.querySelector(`[data-index="${selected}"]`)?.click();
    doc.addEventListener('keydown',e=>{if (e.key==='Escape') research.close()});
  };
  paper.srcdoc=source;
  research.showModal();
}
$('open-lab').onclick=()=>openResearch('算法实验与评估中心',labDoc);
$('open-decision').onclick=()=>openResearch('C2 决策过程 · '+clip.title,clip.decisionDoc,current);
$('close-research').onclick=()=>research.close();
research.onclose=()=>{paper.onload=null;paper.removeAttribute('srcdoc')};
$('full').hidden=!document.fullscreenEnabled;
$('full').onclick=async()=>{
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
};
document.onfullscreenchange=()=>{$('full').querySelector('span').textContent=document.fullscreenElement?'退出全屏':'全屏演示';};
document.addEventListener('visibilitychange',()=>{if(document.hidden){video.pause();walk.suspend();}});
document.addEventListener('keydown',e=>{
  if ($('player').hidden || $('comparison').open || research.open || e.target.matches('input,select') || e.ctrlKey || e.altKey || e.metaKey) return;
  if(e.code==='Space' && !e.repeat) {
    if (e.target.matches('button:focus-visible') && ![frame,$('play')].includes(e.target)) return;
    e.preventDefault();void toggle();
  }
  if (e.key==='ArrowRight'||e.key==='ArrowLeft') {
    e.preventDefault();
    const stamps=[0,...clip.steps.map(step=>step.ms)];
    const t=finished ? clip.duration : Math.round(video.currentTime*1000);
    seek(e.key==='ArrowRight' ? stamps.find(v=>v>t)??clip.duration : stamps.findLast(v=>v<t)??0);
  }
});
openClip(0);
$('boot').hidden=true;
$('player').hidden=false;
