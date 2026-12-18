(() => {
  "use strict";
  const record=JSON.parse(document.querySelector('#records').textContent);
  const db=record.corpora, {arms,inputs,labels,sum,aggregate}=GuanMetrics;
  const $=id=>document.getElementById(id);
  const metricNames={accuracy:'准确率',macro_f1:'Macro-F1',weighted_f1:'加权 F1',negative_recall:'负向召回',
    neutral_recall:'中性召回',positive_recall:'正向召回',balanced_accuracy:'平衡准确率',coverage:'有效输出率'};
  const labelNames=['负向','中性','正向','弃判'];
  const names={L:'Light-MER',T:'原教师',HT:'H 与 T 均值',C:'原融合',C2:'极性复核'};
  const conditions={mean:'四项等权',complete:'完整输入',no_text:'缺文本',no_visual:'缺画面',no_audio:'缺音频'};
  const sets={history:'历史五套 · 等权',...Object.fromEntries(Object.keys(db).map(k=>[k,db[k].name]))};
  const state={scope:'history',input:'mean',baseline:'T',metric:'accuracy',model:'C2',units:'count',
    tab:'overview',focus:[0,0],guards:3};
  const tabs={overview:'模型对比',matrix:'分类与误判',inputs:'输入消融',rules:'规则实验',methods:'实验说明'};
  const variants=['原 C','仅缺音频保护','仅负转正复核','完整 C2'];
  const experiment=(input=state.input,scope=state.scope)=>GuanMetrics.experiment(db,scope,input);
  const num=v=>v.toLocaleString('en-US');
  const pct=v=>(v*100).toFixed(2)+'%';
  const signed=v=>(v>0?'+':v<0?'−':'')+num(Math.abs(v));
  const diff=v=>Math.abs(v)<1e-8?'0.00':(v<0?'−':'+')+(Math.abs(v)<.00005?'＜0.01':(Math.abs(v)*100).toFixed(2));
  const trend=v=>v>0?'up':v<0?'down':'';
  const stat=(input=state.input,scope=state.scope)=>aggregate(db,scope,input,state.baseline);
  const select=(id,name,mapping)=>`<select id="${id}" aria-label="${name}">${Object.entries(mapping).map(
    ([k,v])=>`<option value="${k}" ${state[id]===k?'selected':''}>${v}</option>`).join('')}</select>`;
  const segment=(id,name,mapping)=>`<div class="segment" role="group" aria-label="${name}">${
    Object.entries(mapping).map(([k,v])=>`<button type="button" data-key="${id}" data-value="${k}" aria-pressed="${state[id]===k}">${v}</button>`).join('')}</div>`;
  const table=(headers,rows)=>`<div class="scroll"><table><thead><tr>${headers.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row=>`<tr>${row.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  function controls(){
    return `<section class="filters" aria-label="实验条件">
      <label class="control"><span>样本</span>${select('scope','数据集',sets)}</label>
      ${segment('input','输入条件',conditions)}
      ${state.tab==='rules'?'<span class="fixedBase">固定对照　<b>C · 原融合</b></span>':
        `<label class="control"><span>对照</span>${select('baseline','对照方案',Object.fromEntries(arms.slice(0,-1).map(k=>[k,k+' · '+names[k]])))}</label>`}
    </section>`;
  }
  const protocol=()=>state.scope==='emotiontalk'?'原片探索性复测':'封存分数回放';
  function summary(s,trial=false){
    const group=sets[state.scope].replace(' · 等权','');
    return `<section class="summary ${trial?'trialSummary':''}" aria-live="polite" aria-label="评估结果">
      <div class="study"><div class="eyebrow">${trial?variants[s.id]:'C2'} <i></i> ${trial?'规则复算':protocol()}</div>
      <strong>${group} <span>${num(s.n)} 条</span></strong>
      <small>${conditions[s.input]} · 对照 ${s.baseline}</small></div>
      ${['accuracy','macro_f1','weighted_f1','negative_recall'].map(key=>{
        const d=s.delta(key);
        const metric=trial?s.model:s.models.C2;
        return `<div class="summaryStat"><b>${metricNames[key]}</b><strong class="number" ${trial?'data-trial':'data-kpi'}="${key}">${pct(metric[key])}</strong>
          <small class="${trend(d)}">${diff(d)} <span>百分点</span></small></div>`;
      }).join('')}</section>`;
  }
  function bars(s){
    const key=state.metric;
    const rows=arms.map(arm=>{
      const value=s.models[arm][key];
      return `<div class="barrow ${arm==='C2'?'current':arm===s.baseline?'reference':''}">
        <span><b>${arm}</b> ${names[arm]}</span><div class="track"><i style="width:${pct(value)}"></i></div>
        <b class="number" data-score="${arm}">${pct(value)}</b></div>`;
    }).join('');
    return `<section class="card performance">
      <div class="cardhead"><h2>五种方案 <small>· ${metricNames[key]}</small></h2>${select('metric','对比指标',metricNames)}</div>
      <div class="barlist">${rows}
        <div class="axis"><span>0</span><span>25</span><span>50</span><span>75</span><span>100%</span></div></div>
      <div class="legend"><span>C2 复核方案</span><span>所选对照 ${s.baseline}</span><span>其他方案</span></div>
    </section>`;
  }
  function paired(s){
    const ci=s.ranges?.[state.metric];
    const border=ci?`<div class="ci"><span>配对 95% 区间</span><b>${diff(ci[0])} 至 ${diff(ci[1])}</b>
    <small>${ci[0]<=0 && ci[1]>=0?'区间含零，差异方向尚不明确。':'探索性区间，单位为百分点。'}</small></div>`:'';
    const info=s.model?'只切换这两项规则，保留原 C 的中性复核。':
      s.matrixCount>1?'按条件计次，同一片段可重复出现。':'每个片段在当前条件下只计一次。';
    return `<section class="card paired">
      <div class="cardhead"><h2>同片改判</h2><span class="tag">${s.model?variants[s.id]:'C2'} 相对 ${s.baseline}</span></div>
      <p class="sub">${num(s.positions)} 次判断中，${num(s.changed)} 次结论不同。</p>
      <div class="outcomes">${[['纠正',s.fixed,'up'],['改错',s.lost,'down'],['仍判错',s.both,'']].map(([label,val,cls])=>
        `<div><strong class="number ${cls}">${num(val)}</strong><small>${label}</small></div>`).join('')}</div>
      <div class="changeplot" aria-hidden="true">${[s.fixed,s.lost,s.both].map(x=>`<i style="flex:${x}"></i>`).join('')}</div>
      <p class="net">命中净变化 <b class="${trend(s.net)}">${signed(s.net)} 次</b></p>
      <div class="pairedInfo">${ci?border:`<p class="note">${info}${s.matrixCount>1?'净次数按原始条数相加，分数按条件等权。':''}</p>`}</div>
    </section>`;
  }
  function overview(s) {
    const split=state.scope==='history';
    const list=split?Object.keys(db).filter(k=>k!=='emotiontalk'):inputs;
    const from=list.map(k=>[split?sets[k]:conditions[k],split?stat(state.input,k):stat(k)]);
    return `<div class="grid">${bars(s)}${paired(s)}</div>
      <section class="card detail">
      <div class="cardhead"><h2>${split?'按数据集查看':'按输入条件查看'}</h2><small>差值为 C2 减 ${s.baseline}，单位为百分点</small></div>
      ${table([split?'数据集':'输入条件','片段','准确率','准确率差','Macro-F1','F1 差','加权 F1'],from.map(([label,item],i)=>
        [`<button class="textlink" data-key="${split?'scope':'input'}" data-value="${list[i]}">${label}</button><span class="printed">${label}</span>`,
         num(item.n),pct(item.models.C2.accuracy),deltaTag(item,'accuracy'),pct(item.models.C2.macro_f1),deltaTag(item,'macro_f1'),pct(item.models.C2.weighted_f1)]))}
      <p class="note foot">${split?'历史数据参与过方法开发。各套等权，重叠片段未去重，仅用于回归检查。':
        state.scope==='emotiontalk'?'这 500 段从已评估的母集中抽取，仅用于探索性复测。':'封存输出复算，指标按所选输入条件统计。'}</p>
      </section>`;
  }
  function deltaTag(s,key){return `<b class="${trend(s.delta(key))}">${diff(s.delta(key))}</b>`}
  function matrix(s){
    const m=s.models[state.model], cm=m.cm, [r,c]=state.focus;
    const cells=cm.map((row,i)=>`<b>${labelNames[i]}</b>${row.map((n,j)=>{
      const rate=n/Math.max(sum(row),1);
      const tone=j===i?'green':'orange', active=i===r&&j===c;
      const style=rate===0?'empty':rate>=.6?'bold':rate>=.25?'middle':'faint';
      const tip=`真实${labelNames[i]}，${j===3?'弃判':'预测'+labelNames[j]}，${num(n)} 次，占${pct(rate)}`;
      return `<button class="cell ${tone} ${style} number" aria-label="${tip}" title="${tip}" aria-pressed="${active}" data-cell="${i}-${j}">${
        state.units==='count'?num(n):(rate*100).toFixed(1)+'%'}</button>`;
    }).join('')}`).join('');
    const desc=`真实为${labelNames[r]}的 ${num(sum(cm[r]))} 次中，${num(cm[r][c])} 次${c===3?'弃判':'判为'+labelNames[c]}（${pct(cm[r][c]/Math.max(sum(cm[r]),1))}）。`;
    return `<div class="grid matrix-layout">
      <section class="card"><div class="cardhead"><h2>混淆矩阵 · ${state.model}</h2>${segment('units','矩阵单位',{count:'次数',rate:'行占比'})}</div>
      <p class="note">行是真实类别，列是模型预测。点格子查看分母。</p>
      <div class="heatmap"><span></span>${labelNames.map(v=>`<b>${v}</b>`).join('')}${cells}</div>
      <div class="readout">${desc}</div></section>
      <section class="card"><div class="cardhead"><h2>各类表现</h2>
      ${select('model','查看模型',Object.fromEntries(arms.map(a=>[a,a+' · '+names[a]])))}</div>
      ${table(['真值','精确率','召回率','F1'],labels.map((key,i)=>[labelNames[i],...['precision','recall','f1'].map(met=>pct(m[key+'_'+met]))]))}
      <div class="hits"><span>命中 ${num(m.hits)} / ${num(s.positions)}</span><span>弃判 ${num(sum(cm.map(a=>a[3])))}</span></div>
      <p class="note">矩阵合计原始次数。${s.matrixCount>1?'右侧指标按数据集和条件等权，和直接合并次数计算的比例可能不同。':'弃判仍计入真实类别分母。'}</p>
      </section></div>
      <section class="card"><div class="cardhead"><h2>容易混淆的方向</h2><small>${state.model} · 按误判次数排序</small></div>
      <div class="mistakes">${cm.flatMap((row,i)=>row.slice(0,3).map((n,j)=>({n,i,j}))).filter(({i,j,n})=>i!==j&&n>0)
        .sort((a,b)=>b.n-a.n).slice(0,3).map(({n,i,j})=>`<div><small>真实${labelNames[i]} → 判为${labelNames[j]}</small><strong>${num(n)} 次</strong></div>`).join('')||'没有跨类别误判。'}</div>
      </section>`;
  }
  function ablation(s){
    const full=stat('complete');
    const comparisons=inputs.map(k=>stat(k));
    const gap=(item,metric)=>item.models.C2[metric]-full.models.C2[metric];
    const timing=db.emotiontalk.timing;
    return `<section class="card">
      <div class="cardhead"><h2>移除一路输入后，C2 有什么变化？</h2><small>相对完整输入 · 差值为百分点</small></div>
      ${table(['输入条件','准确率','变化','Macro-F1','变化','负向召回','正向召回'],comparisons.map((x,i)=>{
        const m=x.models.C2;
        const delta=key=>i?`<b class="${trend(gap(x,key))}">${diff(gap(x,key))}</b>`:'—';
        return [conditions[x.input],pct(m.accuracy),delta('accuracy'),pct(m.macro_f1),delta('macro_f1'),pct(m.negative_recall),pct(m.positive_recall)];
      }))}
      <p class="note foot">四行使用同一批片段。每行只改变输入条件，不能把各行差值直接解释为三路的独立权重。</p>
    </section>
    <section class="card"><div class="cardhead"><h2>五方案交叉对照</h2><small>每格为准确率 / Macro-F1（%）</small></div>
      ${table(['输入条件',...arms],comparisons.map(x=>[conditions[x.input],...arms.map(a=>{
        const m=x.models[a], text=`${(100*m.accuracy).toFixed(2)} / ${(100*m.macro_f1).toFixed(2)}`;
        return a==='C2'?`<b class="up">${text}</b>`:text;
      })]))}
    </section>
    ${state.scope==='emotiontalk'?`<section class="card timing">
      <div class="cardhead"><h2>联合推理耗时</h2><span class="tag">RTX PRO 6000 · 500 段</span></div>
      ${table(['输入','平均秒数','中位数 / 秒','P95 / 秒','峰值显存 / GiB'],[...inputs,'joint'].map(k=>{
        const row=timing[k];
        return [conditions[k]||'每片四项合计',row.mean_seconds.toFixed(2),row.p50_seconds.toFixed(2),row.p95_seconds.toFixed(2),(row.peak_mib/1024).toFixed(2)];
      }))}
      <p class="note foot">同片按顺序共享预处理，联合计算 L、H、T 及五方案决策。该时间不可当作桌面端 C2 的独立推理延迟。</p></section>`:
      '<div class="readout">历史回放只复用了封存输出，没有端到端耗时。<button class="textlink" data-key="scope" data-value="emotiontalk">查看 EmotionTalk 联合计时 →</button></div>'}`;
  }
  function rules(trials){
    const chosen=trials[state.guards], [,sound,cross,both]=trials;
    const toggle=(id,name,n,description)=>`<button class="guard" data-guard="${id}" aria-pressed="${!!(state.guards&id)}">
      <span><b>${name}</b><small>${description}</small></span><span class="guardState">${state.guards&id?'已开':'已关'}<i></i></span>
      <small>单独启用时改变 ${num(n)} 次判断</small></button>`;
    return `<div class="grid rulegrid"><section class="card">
      <div class="cardhead"><h2>切换保护规则</h2><span class="tag">当前 · ${variants[state.guards]}</span></div>
      <div class="switches">
      ${toggle(1,'缺音频保护',sound.changed,'缺声音时，候选必须在两种混合分数下都严格领先。')}
      ${toggle(2,'负转正复核',cross.changed,'从负向改为正向，要求预估准确率和 Macro-F1 同时改善。')}
      </div>
      <p class="note foot">使用同片分支分数，按四种组合复算。切换后只改变实验结果，日常识别继续使用完整 C2。</p></section>
      ${paired(chosen)}</div>
      <section class="card rulesDetail">
        <div class="cardhead"><h2>四种组合的结果</h2><small>下表以原 C 为起点，点击方案切换</small></div>
        ${table(['保护规则','准确率','Macro-F1','负向召回','改判','纠正','改错','净命中'],trials.map(t=>{
          const title=variants[t.id];
          return [`<button class="textlink" data-trial-id="${t.id}" aria-pressed="${state.guards===t.id}">${title}</button><span class="printed">${title}</span>`,
            pct(t.model.accuracy),pct(t.model.macro_f1),pct(t.model.negative_recall),num(t.changed),num(t.fixed),num(t.lost),
            `<b class="${trend(t.net)}">${signed(t.net)}</b>`];
        }))}
        <div class="readout">两项保护在 ${num(both.overlap)} 次判断中重叠。合并后共有 ${num(sound.changed)} ＋ ${num(cross.changed)} − ${num(both.overlap)} ＝ <b>${num(both.changed)}</b> 次改判。</div>
        <p class="note foot">${state.scope==='emotiontalk'?'EmotionTalk 500 条为探索性复测。':'历史实验用于回归检查。'}分数按数据集与条件等权，次数直接求和。同一片段在四项输入下会被观察四次。</p>
      </section>`;
  }
  function methods(s) {
    const et=state.scope==='emotiontalk';
    const rows=[['L','单独的 Light-MER。'],['T','原教师系统的判断，作为初始类别。'],
      ['HT','使用 Light-MER 表征的分类头 H 与教师 T 按类别等权平均。'],
      ['C','依据 L、H、HT 的共识选择候选，再检查极性转中性。'],
      ['C2','在原 C 基础上增加缺音频保护与负转正复核，保留不满足条件的教师初判。']];
    return `<div class="grid methodgrid"><section class="card"><h2>实验怎么做</h2>
      <p>${et?'从已评估的 1,929 条 EmotionTalk 中抽取 500 段，G03 有 206 段，G15 有 294 段。先封存五组预测再配对标签。该母集曾启发 C2，结果仅作探索性复测。':
        '历史五套共 7,247 条。基线采用原归档，C2 用封存分支分数和实际可用模态复算。历史样本参与过开发，两个 CH-SIMS 版本有重叠，仅作回归检查。'}</p>
      <p>${et?'真实负向 416 条、中性 59 条、正向 25 条。负向占比较大，建议同时看 Macro-F1 和分类召回。':
        '各数据集和各输入条件先独立计算，再等权平均。MOSEI 超长 3 条，四项共 12 次弃判。L 和 HT 各另有 8 次弃判。所有弃判均留在分母中。'}</p>
      <h3>复核依据</h3><p class="note">${et?'26 · EmotionTalk 原片五组同测':'24 · 历史五套封存分数复算'}<br>汇总表 SHA-256</p>
      <code>${record.sources[et?'emotiontalk':'history']}</code></section>
      <section class="card"><h2>五种方案</h2><dl>${rows.map(([a,text])=>`<dt>${a}</dt><dd>${text}</dd>`).join('')}</dl></section></div>
      <section class="card methodtext"><h2>指标怎样读</h2>
      <p>准确率衡量判对的比例。Macro-F1 为三类 F1 的算术平均，加权 F1 按每类真实条数加权，零分母按 0 计。平衡准确率为三类召回率均值。弃判计入总数。所有差值基于未四舍五入的值。</p>
      <p>改判次数包含纠正、改错以及两种方案都错但给出不同标签的情况。四种输入属于对同一片段的重复测量。片段分数不用于表示个人困扰程度。</p>
      <p>${et?'按 G03、G15 内的对话块做分层配对重采样。':'历史五套只对单个数据集按来源做配对重采样。'}每项重复 10,000 次，取 2.5% 与 97.5% 分位数。区间为探索性结果，未做多重比较校正。</p></section>`;
  }
  function render(){
    const s=stat(),trials=experiment(),testing=state.tab==='rules';
    const printTitle=`<div class="printed printline">${sets[s.scope]}　/　${conditions[s.input]}　/　C2 对照 ${s.baseline}　/　${num(s.positions)} 次判断</div>`;
    const reportTitle=printTitle.replace('C2 对照 '+s.baseline,'规则实验 · 对照 C');
    const head=testing?summary(trials[state.guards],true)+`<div class="printOnly">${summary(s)}</div>`:summary(s);
    $('app').innerHTML=controls()+head+`<div class="tabline">${segment('tab','评估视图',tabs)}<span class="small">${num(s.positions)} 次判断 · ${s.matrixCount} 组</span></div>`+
      Object.entries({overview,matrix,inputs:ablation,rules,methods}).map(([id,fn])=>
        `<div class="page" id="panel-${id}" ${id===state.tab?'':'hidden'}>${id==='rules'?reportTitle+rules(trials):printTitle+fn(s)}</div>`).join('');
  }
  function update(key,value) {
    if(key==='scope' && value!==state.scope && !state.manual) state.baseline=value==='emotiontalk'?'C':'T';
    if(key==='baseline')state.manual=true;
    state[key]=value;
    render();
  }
  $('app').addEventListener('change',e=>{
    if(e.target.tagName!=='SELECT')return;
    const key=e.target.id;
    update(key,e.target.value);
    $(key)?.focus({preventScroll:true});
  });
  $('app').addEventListener('click',e=>{
    const target=e.target.closest('button');
    if(!target)return;
    const {key,value,cell,guard,trialId}=target.dataset;
    if(guard || trialId!==undefined){
      state.guards=guard?state.guards^Number(guard):Number(trialId);
      render();
      document.querySelector(guard?`[data-guard="${guard}"]`:`[data-trial-id="${trialId}"]`)?.focus({preventScroll:true});
    } else if(cell) {
      state.focus=cell.split('-').map(Number);render();
      document.querySelector(`[data-cell="${cell}"]`)?.focus({preventScroll:true});
    } else if(key) {
      const link=target.classList.contains('textlink');
      update(key,value);
      if(link) window.scrollTo(0,0);
      else document.querySelector(`[data-key="${key}"][data-value="${value}"]`)?.focus({preventScroll:true});
    }
  });
  function csv() {
    const columns=['实验','数据集','条件','片段数','判断次数','算法',...Object.values(metricNames).map(n=>n+' (%)'),
      '对照','改判','纠正','改错','改判后仍错','净命中','真实负→负','负→中','负→正','负→弃判','真实中→负','中→中','中→正','中→弃判','真实正→负','正→中','正→正','正→弃判'];
    const result=[columns];
    const datasets=state.scope==='history'?['history',...Object.keys(db).filter(k=>k!=='emotiontalk')]:[state.scope];
    for(const d of datasets)for(const input of new Set([state.input,'mean',...inputs])){
      const s=stat(input,d);
      for(const arm of arms){
        const m=s.models[arm];
        result.push([protocol(),sets[d],conditions[input],s.n,s.positions,arm,...Object.keys(metricNames).map(k=>(100*m[k]).toFixed(6)),
          ...(arm==='C2'?[s.baseline,s.changed,s.fixed,s.lost,s.both,s.net]:['','','','','','']),...m.cm.flat()]);
      }
      for(const t of experiment(input,d)){
        result.push(['规则实验',sets[d],conditions[input],s.n,s.positions,variants[t.id],
          ...Object.keys(metricNames).map(k=>(100*t.model[k]).toFixed(6)),
          'C',t.changed,t.fixed,t.lost,t.both,t.net,...t.model.cm.flat()]);
      }
    }
    return result.map(row=>row.join(',')).join('\r\n')+'\r\n';
  }
  $('csv').onclick=()=>{
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob(['\ufeff'+csv()],{type:'text/csv;charset=utf-8'}));
    link.download='观颜听语-实验指标.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
  };
  $('print').onclick=()=>window.print();
  window.lab={csv,state,stat,experiment};
  render();
})();
