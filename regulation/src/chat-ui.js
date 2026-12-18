// Rendering and input only. All content from the user and gateway is plain text.
import {MEDIA} from './core.js';
import {mountReplyVoice} from './reply-voice.js';
import {FEELINGS, SCENARIOS, STYLES, METHODS, LENGTHS, BASE_PROFILE, feeling, readFeeling, resemblesKey} from './checkin.js';

const paths={
  expand:'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  collapse:'M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5',
  pause:'M8 5v14M16 5v14',
  replay:'M3 4v6h6M3 10a9 9 0 1 1 1 7',
  mic:'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v3M9 21h6',
  speak:'M3 9h4l5-4v14l-5-4H3ZM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14',
  mute:'M3 9h4l5-4v14l-5-4H3ZM16.5 9l6 6m0-6-6 6',
  stop:'M6 6h12v12H6Z',
  chevron:'M6 9l6 6 6-6',
  person:'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2',
  new:'M12 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-6M18 2l4 4-10 10-5 1 1-5Z',
  more:'M4 12h.01M12 12h.01M20 12h.01',
  mood:'M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0M8 14q4 5 8 0M9 9v1m6-1v1',
  send:'m3 3 18 9-18 9 3-9Zm3 9h14',
  edit:'m16 4 4 4m-1-6 3 3L8 19l-5 1 1-5ZM12 21h9',
  close:'m6 6 12 12M18 6 6 18', right:'m9 5 7 7-7 7',
  task_split:'M4 6h7M4 12h9M4 18h7m3-1 2 2 5-6M15 4h5v5m0-5-6 6',
  break:'M3 11v2m4-6v10m5-14v18m5-14v10m4-6v2',
  grounding:'M4 9V5h4m8 0h4v4m0 6v4h-4m-8 0H4v-4m11-3a3 3 0 1 1-6 0 3 3 0 1 1 6 0'
};
export function node(tag,value,cls='') {
  const el=document.createElement(tag);
  if (value!=null) el.textContent=value;
  if (cls) el.className=cls;
  return el;
}

export function symbol(name,holder=node('span')) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const path=document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',paths[name]);
  if(name==='more') path.setAttribute('stroke-width','3.5');
  svg.append(path);
  holder.dataset.symbol=name;
  holder.replaceChildren(svg);
  return holder;
}

const button=(label,action,cls='')=>{
  const el=node('button',label,cls);
  el.type='button';
  el.onclick=action;
  return el;
};
export function choices(container,values,select,value=null) {
  const buttons=values.map(([id,title,graphic])=>{
    const option=button(title,()=>{
      buttons.forEach(b=>b.setAttribute('aria-pressed',String(b===option)));
      select(id);
    });
    if(graphic) option.prepend(typeof graphic==='string'?node('span',graphic):graphic);
    option.value=String(id);
    option.setAttribute('aria-pressed',String(value===id));
    return option;
  });
  container.replaceChildren(...buttons);
}
const time=()=>new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});

export function mountChat(actions) {
  const $=key=>document.getElementById(key);
  const input=$('talk-input'), log=$('talk-log'),scroll=$('talk-scroll'),dlg=$('talk-dialog');
  document.querySelectorAll('#walkthrough [data-symbol]').forEach(el=>symbol(el.dataset.symbol,el));
  const voice=mountReplyVoice({$,panel,close,node,symbol,...actions.voice});
  const down=()=>{scroll.scrollTop=scroll.scrollHeight;};
  let sending=false, moodKey=null, style='warm', editingSaved=false, temporary=false, revision=0;
  function busy(value) {
    sending=value;
    $('talk-typing').hidden=$('talk-cancel').hidden=!value;
    $('talk-send').hidden=value;
    $('talk-send').disabled=!input.value.trim();
    if(value) down();
  }
  function message(text,who='assistant',source='',options={}) {
    const mine=who==='user';
    const row=node('li',null,mine?'mine':'');
    const avatar=mine ? node('div','我','talk-avatar talk-user') : $('talk-avatar').cloneNode(true);
    avatar.removeAttribute('id');
    avatar.setAttribute('aria-hidden','true');
    const entry=node('div',null,'talk-entry');
    entry.append(node('p',text));
    const meta=node('div',null,'talk-meta');
    if(source) meta.append(node('small',source+'  ·  '+time()));
    if(!mine) voice.attach(meta,text,options);
    if(meta.childElementCount) entry.append(meta);
    row.append(avatar,entry);
    log.append(row);
    if(!mine) actions.caption?.(text,source,!!meta.querySelector('.talk-read'));
    down();
    return entry;
  }
  function note(text) {
    const row=node('li');
    row.dataset.kind='note';
    row.append(node('small',text));
    log.append(row);
    actions.caption?.(text,'',false);
    down();
  }
  function chips(items) {
    $('talk-chips').replaceChildren(...items.map(([text,action])=>button(text,action)));
    $('talk-chips').scrollLeft=0;
  }
  function reset(demo) {
    voice.clear();
    close();
    log.replaceChildren();
    input.value='';
    $('talk-time').textContent=(demo?'样例演示':'今天')+'  ·  '+time();
    busy(false);
  }
  function status({demo,online,direct,model,profile,share,canConnect=true,failed=false}) {
    const connected=online;
    const label=direct?'DeepSeek':'共享网关';
    $('talk-profile-title').textContent=demo?'体验档案':'我的档案';
    $('talk-profile').title=profile?'修改陪伴偏好':'告诉我你的称呼和偏好';
    $('talk-connect').dataset.active=String(connected && !failed);
    $('talk-connect').disabled=!canConnect;
    $('talk-connect').title=!canConnect?'离线演示':connected?(model || '共享网关')+' · 管理本次连接':'连接 DeepSeek';
    $('talk-status').textContent=connected?(demo?'演示 · ':'')+label+(failed?' · 请求失败':' · 已启用'):
      demo?'演示 · 本地引导':'本地引导 · 连接 DeepSeek';
    const tip=$('talk-privacy');
    tip.textContent=demo?(connected?'本条演示已授权 DeepSeek，退出即断开。':'演示使用本地引导，不保存对话和复测。'):
      connected?'新消息将交给'+label+'，'+(share?'附带已确认的感受和回应偏好。':'不另附感受和偏好。'):
        '仅本机引导，对话不写入档案。';
    if(canConnect) tip.append(button(connected?'管理连接':demo?'用 DeepSeek 演示':'使用 DeepSeek',actions.connect));
    input.placeholder=connected?'给小观发消息…':'说说感受，或试试“我想听点音乐”…';
  }
  $('talk-form').onsubmit=e=>{
    e.preventDefault();
    const text=input.value.trim();
    if(!text || sending) return;
    input.value='';
    busy(false);
    input.focus({preventScroll:true});
    void actions.send(text);
  };
  input.oninput=()=>{$('talk-send').disabled=!input.value.trim();};
  input.onkeydown=e=>{
    if(e.key==='Enter' && !e.shiftKey && !e.isComposing && e.keyCode!==229) {
      e.preventDefault();
      if(!sending) $('talk-form').requestSubmit();
    }
  };
  $('talk-cancel').onclick=actions.cancel;
  $('talk-mood').onclick=actions.mood;
  $('talk-profile').onclick=actions.profile;
  $('talk-connect').onclick=actions.connect;
  $('talk-reset').onclick=actions.reset;
  $('talk-more').onclick=actions.more;

  function close() {
    voice.closeSettings();
    revision++;
    if(dlg.open) dlg.close();
    $('mood-custom').value='';
    $('profile-name').value=$('profile-interests').value='';
    $('talk-extra').replaceChildren();
  }
  $('talk-dlg-close').onclick=close;
  dlg.oncancel=e=>{e.preventDefault();close();};
  const error=text=>{
    $('talk-error').textContent=text;
    $('talk-error').hidden=!text;
  };
  function blockKey(field) {
    const input=$(field);
    if(!resemblesKey(input.value)) return false;
    input.value='';
    input.focus();
    error('可能粘贴了密钥，已清空这个输入框。请在“连接 DeepSeek”中输入密钥。');
    return true;
  }
  function panel(id,title) {
    actions.leaveVoice?.();
    voice.stop();
    revision++;
    for(const name of ['mood-form','profile-form','talk-voice-panel','mic-panel','talk-connect-panel','talk-extra']) $(name).hidden=id!==name;
    $('talk-dlg-title').textContent=title;
    error('');
    if(!dlg.open) dlg.showModal();
    dlg.querySelector('.talk-dlg-body').scrollTop=0;
  }
  function extra(title,paragraphs,items,menu=false) {
    const contents=paragraphs.filter(Boolean).map(p=>node('p',p));
    const bar=node('div',null,menu?'':'dlg-actions');
    for(const [label,action,cls] of items) {
      const b=button(label,()=>{close();action?.();},menu?'menu-link':cls);
      if(menu) b.append(symbol('right'));
      bar.append(b);
    }
    $('talk-extra').replaceChildren(...contents,bar);
    panel('talk-extra',title);
  }

  function mood(basis) {
    moodKey=basis.personal?.key ?? null;
    let explicitSelection=false;
    $('mood-custom').oninput=()=>{
      if(!explicitSelection) {
        moodKey=null;
        $('mood-grid').querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
      }
    };
    $('mood-subtitle').textContent=basis.packet ?
      '以你现在说的为准。改动只用于本次调节，原识别结果会保留。':'选个表情，或用自己的话描述此刻的感受。';
    $('mood-custom').value=basis.personal?.words || '';
    $('mood-clear').hidden=!basis.personal && (!basis.packet || basis.ignored);
    choices($('mood-grid'),Object.entries(FEELINGS).map(([k,item])=>[k,item.label,item.emoji]),key=>{
      explicitSelection=true;
      if(key===moodKey) {
        moodKey=null;
        $('mood-grid').querySelector('[aria-pressed=true]').setAttribute('aria-pressed','false');
      } else moodKey=key;
    },moodKey);
    panel('mood-form','我现在的心情');
  }
  $('mood-clear').onclick=()=>{close();actions.correct(null);};
  $('mood-form').onsubmit=e=>{
    e.preventDefault();
    if(blockKey('mood-custom')) return;
    const words=$('mood-custom').value.trim();
    const explicit=feeling(moodKey);
    const value=feeling(explicit?.key ?? readFeeling(words).value?.key,words);
    if(!value) return error('选一个表情，或写下一句感受。');
    close();
    actions.correct(value);
  };

  const fields=['name','scene','interests','activity','duration','music'];
  for(const [field,values] of Object.entries({scene:SCENARIOS,activity:METHODS,duration:LENGTHS})) {
    $('profile-'+field).replaceChildren(...Object.entries(values).map(([v,title])=>new Option(title,v)));
  }
  $('profile-music').replaceChildren(...MEDIA.map(item=>new Option(item.id==='quiet'?'保持安静 · 只看文字':item.title,item.id)));
  function retention() {
    const saved=$('profile-save').checked;
    $('profile-retention').textContent=temporary?'演示结束就清空，不会读取或修改你的个人档案。':
      saved?'档案以明文保存在本机，可随时删除。聊天内容不写入档案。':
      editingSaved?'应用后将删除此前保存在本机的档案，仅本次使用。':'仅本次运行使用，关闭应用后清空。';
    $('profile-apply').textContent=temporary?'试用偏好':saved?'保存并应用':'本次应用';
  }
  function profile(state,demo) {
    temporary=demo;
    editingSaved=!!state?.saved && !demo;
    const values=state?.card || BASE_PROFILE;
    $('profile-intro').textContent=demo?'试着设定一位演示用户，看看陪伴方式和推荐练习怎样变化。':
      '都可以选填。称呼和兴趣用在本机引导里，你随时都能修改。';
    for(const field of fields) $('profile-'+field).value=values[field];
    style=values.style;
    choices($('profile-style'),Object.entries(STYLES),key=>{style=key;},style);
    $('profile-remember').hidden=demo;
    $('profile-save').checked=editingSaved;
    $('profile-remove').hidden=!state?.card;
    retention();
    panel('profile-form',demo?'体验一份档案':'我的档案');
    if(state?.notice) error(state.notice);
  }
  $('profile-save').onchange=retention;
  async function applyProfile(card,saved) {
    const issued=revision;
    $('profile-apply').disabled=true;
    $('profile-remove').disabled=true;
    try {
      await actions.saveProfile({card,saved});
      if(issued===revision) close();
    } catch(err) {
      if(issued===revision) error(err.message);
    } finally {
      $('profile-apply').disabled=false;
      $('profile-remove').disabled=false;
    }
  }
  $('profile-form').onsubmit=e=>{
    e.preventDefault();
    if(blockKey('profile-name') || blockKey('profile-interests')) return;
    const values=Object.fromEntries(fields.map(k=>[k,$('profile-'+k).value.trim()]));
    values.duration=Number(values.duration);
    values.style=style;
    const save=!temporary && $('profile-save').checked;
    if(editingSaved && !save) return extra('只在本次使用？',['此前保存在这台电脑上的档案将被删除。更改后的偏好会保留到退出应用。'],
      [['取消',actions.profile],['删除旧档案并应用',()=>applyProfile(values,false),'confirm']]);
    void applyProfile(values,save);
  };
  $('profile-remove').onclick=()=>extra('删除这份档案？',
    [temporary?'本次演示将恢复默认偏好。':'删除后恢复默认偏好。已完成的活动记录会保留。'],
    [['取消',actions.profile],['确认删除',()=>applyProfile(null,false),'confirm']]);

  const methods=['env','key','file'];
  let service={};
  function updateConsent() {
    for(const id of methods) {
      const usable=id==='env'?(service.active || service.shared || service.reuse || (service.node && service.configured)):service.node;
      $('chat-'+id).disabled=!$('chat-consent').checked || !usable;
    }
  }
  function connect(state,share,online,demo=false) {
    service={...state,shared:online && !state?.active && !demo};
    $('chat-connection-state').textContent=service.active?'本机网关已就绪 · '+service.model+'。发送后才会请求模型。':
      service.reuse?'有已启用的本机 DeepSeek 网关。勾选后可以复用连接。':
      online?'正在使用自行配置的共享网关。请确认该网关已配置 DeepSeek。':
      !service.node?'此电脑未检测到 Node.js，可以连接已有共享网关。':
      service.configured?'检测到本机网关配置。勾选授权后，可直接使用。':'尚未连接。选择原项目的 .env，或输入本次使用的密钥。';
    $('chat-env').textContent=online?'应用偏好':service.reuse?'复用网关':'已有配置';
    $('chat-about').textContent=demo?'本次授权仅对这条样例有效。返回演示中心后自动断开，演示使用独立上下文。':
      '对话通过原调节项目的网关访问 DeepSeek，密钥仅在本次运行中使用。';
    $('chat-share-caption').textContent=demo?'附带当前情绪标签作为假设情境，以及本次选择的回应方式。':
      '附带我已确认的感受和回应偏好，让对话更贴合我。';
    $('chat-gateway').hidden=demo;
    $('chat-gateway').textContent=service.shared?'管理共享网关':'已有共享网关';
    $('chat-consent').checked=!!online;
    $('chat-use-feeling').checked=share;
    $('chat-off').textContent=online?'断开并只用本地引导':'只用本地引导';
    updateConsent();
    panel('talk-connect-panel','连接 DeepSeek');
  }
  $('chat-consent').onchange=updateConsent;
  $('chat-gateway').onclick=()=>{close();actions.advanced('settings');};
  for(const [id,mode] of Object.entries({env:'environment',key:'key',file:'file',off:'offline'})) {
    $('chat-'+id).onclick=async()=>{
      const rev=revision;
      error('');
      try {
        const selected=service.active || service.shared?'status':service.reuse?'reuse':'environment';
        const request={mode:mode==='environment'?selected:mode,consent:$('chat-consent').checked};
        const ok=await actions.setConnection(request,$('chat-use-feeling').checked);
        if(ok && rev===revision) close();
      } catch(err) { if(rev===revision) error(err.message); }
    };
  }
  return {message,note,chips,busy,reset,status,extra,mood,profile,connect,close,down,voice,panel,
          get hasDraft(){return !!input.value.trim();}};
}
