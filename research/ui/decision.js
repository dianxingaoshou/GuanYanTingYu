/* Each change of time or mask chooses a verified record, never interpolated evidence. */
(() => {
  'use strict';
  const data=JSON.parse(document.getElementById('records').textContent);
  const app=document.getElementById('app');
  const points=data.timepoints, masks=data.masks;
  const state={index:data.index,mask:0,step:2,auto:false};
  const tones={negative:'偏负向',neutral:'中性',positive:'偏正向',uncertain:'暂缓判断',missing:'未记录'};
  const faces={negative:'😔',neutral:'😐',positive:'🙂',uncertain:'🤔'};
  const channelNames={audio:'声音',visual:'画面',text:'文字'};
  const label=k=>tones[k] || '无结果';
  const badge=k=>`<b class="tone ${k||''}">${label(k)}</b>`;
  const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const pct=x=>x==null?'—':(x*100).toFixed(1)+'%';
  const sign=x=>x===0?'0':(x>0?'+':'−')+(Math.abs(x)<.001?Math.abs(x).toExponential(2):Math.abs(x).toFixed(4));
  const names={L:'Light-MER',H:'冻结分类头',HT:'H 与 T 均值',T:'原教师'};
  const get=()=>state.mask?masks[state.mask-1]:points[state.index];
  const controls=(key,label,list)=>`<div class="segment" role="group" aria-label="${label}">${
    list.map((t,i)=>`<button data-${key}="${i}" aria-pressed="${i===state[key]}">${esc(t)}</button>`).join('')}</div>`;
  function nav(row) {
    let out='';
    if (points.length>1) out+=controls('index','观察时间',points.map(r=>r.title));
    if (masks.length) out+=controls('mask','整段输入对照',['完整输入',...masks.map(r=>r.title)]);
    return `<div class="choose">${out}</div>
      <div class="origin"><span>${esc(row.caption)} · ${esc(row.title)}${state.mask?'（整段）':''}</span>
      <span>${row.verified?'已复算分支与复核规则':'历史记录 · 仅显示已保存的结论'}</span></div>`;
  }
  function evidence(row){
    const cues=Object.entries(channelNames).map(([k,title])=>{
      const p=row.probes[k],used=row.used.includes(k);
      return `<div><span>${title}</span>${p?badge(p.label):`<b>${used?'已参与':'未参与'}</b>`}
        ${p?`<span class="number">${pct(p.score)}</span>`:''}</div>`;
    }).join('');
    return `<div class="cues">${cues}</div>`;
  }
  function checks(row){
    return row.gates.map(g=>{
      const caption={neutral:'中性复核',no_audio:'缺音频保护',polarity:'负转正复核'}[g.key];
      let text;
      if(g.key==='neutral')text=`效用 ${sign(g.utility)}，教师判对估计 ${pct(g.teacher)}，保护界限 ${pct(g.limit)}。效用为正或估计未超过界限即可继续。`;
      if(g.key==='no_audio')text=`T 与 L 均值的领先幅度 ${sign(g.lt)}，T 与 H 均值的领先幅度 ${sign(g.ht)}。两端都要严格大于 0。`;
      if(g.key==='polarity')text=`准确率预期增量 ${sign(g.accuracy)}，Macro-F1 边际增量 ${sign(g.macro)}。训练参考下两项都大于 0 才能改判。`;
      return `<div class="gate"><span class="tag ${g.passed?'':'hold'}">${caption} · ${g.passed?'通过':'保留初判'}</span><p>${text}</p></div>`;
    }).join('');
  }
  function steps(row){
    const t=row.branches.T.label, cand=row.candidate, decision=row.label;
    const same=cand===t, held=row.gates.some(g=>!g.passed);
    const channels=Object.keys(row.probes);
    const views=channels.map(k=>row.probes[k].label).filter(k=>faces[k]&&k!=='uncertain');
    const conflict=new Set(views).size>1;
    const first=conflict?'不同通道的方向有分歧。':channels.length?'单通道结果帮助解释输入。':'此条件只存有模型分支结果。';
    const action=row.source==='HT'?'采用 H 与 T 的均值':'保留原教师分数';
    const stages=[
      {name:'教师初判',tone:t,title:`教师 T 的起点是${label(t)}`,
       text:`${first} 教师使用可用输入联合判断。单独保留一路得到的标签仅用于观察，C2 不按三路多数投票。`},
      {name:'共识候选',tone:cand,value:row.consensus?'':'未形成',title:row.consensus?'L、H 和 HT 的首选类别相同':'没有形成新的共识候选',
       text:row.consensus?`三者一致指向${label(cand)}。${same?'与教师初判相同，无需改判。':'这个方向进入下一步复核。'}`:
          `L、H 和 HT 需要同时支持同一方向才可提出改判。本次沿用教师 T 的${label(t)}。`},
      {name:'规则复核',value:held?'保留初判':same?'无需改判':row.gates.length?'复核通过':'共识通过',
       title:row.reason,text:same?(row.consensus?'候选与教师一致，流程止于共识判断，没有触发额外保护规则。':
         '没有形成可改判的共识候选，直接保留教师初判，无需执行额外保护规则。'):
         row.gates.length?held?'复核未放行这次改判，流程到此结束。':'本次触发的保护规则均已通过。':
         `L、H 与 HT 都支持${label(cand)}。C2 采用这一候选，本次没有触发额外保护规则。`,more:checks(row)},
      {name:'融合结果',tone:decision,title:`${action} · ${pct(row.score)}`,
       text:`${decision===t?'最终保留教师初判。':'最终采用共识候选。'}这里的百分数是支持所选类别的分支分数，不能当作 C2 的准确率或个人困扰程度。调节时以使用者的感受为准。`}
    ];
    if(!row.verified){
      stages[1]={name:'共识候选',value:'未留存',title:'缺少原始分支分数',text:'只显示已归档的标签，不反推分数和中间决策。'};
      stages[2]={name:'规则复核',value:'归档规则',title:row.reason,text:'本次未重放复核过程。'};
    }
    if(!decision){
      stages[0].title='教师证据不足';
      for(let i=1;i<=3;i++)stages[i]={name:stages[i].name,value:i===3?'暂缓判断':'未执行',title:'暂缓判断',text:'教师没有给出有效类别，当前证据不足。'};
    }
    return stages;
  }
  function rowChart(r) {
    const order=['T','L','H','HT'];
    return `<section class="card chart">
      <div class="cardhead"><h2>各分支的判断</h2><small>深色数字为该分支首选</small></div>
      <div class="scores"><div class="scoreRow legendRow"><span>模型分支</span><span>负向</span><span>中性</span><span>正向</span></div>
      ${order.map(id=>{
        const branch=r.branches[id];
        const selected=id===r.source;
        return `<div class="scoreRow ${selected?'adopted':''}">
          <div class="branchName"><b>${id}</b><span>${names[id]}</span></div>${
          ['negative','neutral','positive'].map((tone,i)=>{
            const hot=tone===branch?.label;
            const value=branch?.scores?.[i];
            return `<div class="bar ${hot?'hot':''}"><span class="number">${value!=null?pct(value):hot?'首选':'—'}</span>
              <div><i style="width:${value==null?'0':pct(value)}"></i></div></div>`;
          }).join('')}</div>`;
      }).join('')}</div>
      <div class="footnote">HT 逐类平均分类头和教师分数。${r.source?'浅绿底标出最终分数来源。':'当前无有效输出。'}</div>
      </section>`;
  }
  let timer=null;
  function draw(){
    const r=get(), list=steps(r), item=list[state.step];
    const t=r.branches.T.label;
    const main=r.label==null?'证据不足':t===r.label?'保留教师的初判':`教师初判${label(t)}，C2 复核后改判`;
    app.innerHTML=nav(r)+`<section class="conclusion">
      <div class="resultHead"><span class="face" aria-hidden="true">${faces[r.label]||'🤔'}</span>
      <div><small>${main}</small><h1>${label(r.label)}<span>${r.source?r.source+' 支持分数 '+pct(r.score):''}</span></h1></div></div>
      ${evidence(r)}
      </section>
      <div class="flowtitle"><h2>沿着判断走一遍</h2>
        <button id="animate" type="button" aria-pressed="${state.auto}">${state.auto?'暂停演示':'逐步演示'}</button></div>
      <div class="path" aria-label="决策步骤">
      ${list.map((entry,i)=>`<button data-step="${i}" aria-pressed="${state.step===i}">
        <em>0${i+1}</em><div><small>${entry.name}</small><b>${entry.value||label(entry.tone)}</b></div></button>`).join('')}</div>
      <div class="decisionGrid">${rowChart(r)}
        <section class="card detail" aria-live="polite"><div class="cardhead"><span class="tag">0${state.step+1} · ${item.name}</span>
        <div class="arrows"><button aria-label="上一步" id="prev" ${state.step?'':'disabled'}>←</button>
          <button aria-label="下一步" id="next" ${state.step===3?'disabled':''}>→</button></div></div>
        <h2>${esc(item.title)}</h2><p>${esc(item.text)}</p>${item.more||''}</section>
      </div><p class="footnote">${masks.length?'切换缺失输入时查看整段结果。选择时间点可回到分段观察。':''} 分支分数仅描述模型判断，不代表个人感受的强度。</p>`;
  }
  function stop(){ clearInterval(timer);timer=null;state.auto=false; }
  app.addEventListener('click',e=>{
    const el=e.target.closest('button');
    if(!el)return;
    const was=state.auto;
    stop();
    const key=['index','mask','step'].find(k=>k in el.dataset);
    if(key) {
      state[key]=Number(el.dataset[key]);
      if(key==='index')state.mask=0;
      if(key==='mask')state.index=points.length-1;
    } else if(el.id==='prev'||el.id==='next')state.step=Math.max(0,Math.min(3,state.step+(el.id==='next'?1:-1)));
    else if(el.id==='animate'&&!was){
      state.step=0;state.auto=true;
      timer=setInterval(()=>{
        if(++state.step===3)stop();
        draw();
      },3400);
    }
    draw();
    (key?app.querySelector(`[data-${key}="${state[key]}"]`):document.getElementById(el.id))?.focus({preventScroll:true});
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&state.auto){stop();draw()}});
  window.routeView={state,get};
  draw();
})();
