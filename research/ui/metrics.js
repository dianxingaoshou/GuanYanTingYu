/* Figures are means of corpus × input cells. Counts always sum raw positions. */
globalThis.GuanMetrics = (() => {
  const arms = ['L','T','HT','C','C2'];
  const inputs = ['complete','no_text','no_visual','no_audio'];
  const labels = ['negative','neutral','positive'];
  const sum = xs => xs.reduce((a,b) => a+b,0);
  const avg = xs => sum(xs) / xs.length;
  const diag = matrix => sum(matrix.map((row,i)=>row[i]));
  function score(cm) {
    const n = sum(cm.map(sum)), result = { accuracy:diag(cm)/n,
      coverage:1-sum(cm.map(row=>row[3]))/n,macro_f1:0,weighted_f1:0,balanced_accuracy:0 };
    for (const [i,key] of labels.entries()) {
      const actual=sum(cm[i]), predicted=sum(cm.map(row=>row[i])), tp=cm[i][i];
      const f=2*tp/Math.max(actual+predicted,1);
      result[key+'_f1']=f;
      result[key+'_precision']=tp/Math.max(1,predicted);
      result[key+'_recall']=tp/Math.max(1,actual);
      result.macro_f1+=f/3;
      result.weighted_f1+=f*actual/n;
      result.balanced_accuracy+=result[key+'_recall']/3;
    }
    return result;
  }
  function selection(db,scope,input) {
    const set = scope === 'history' ? Object.keys(db).filter(key=>key!=='emotiontalk') : [scope];
    const conditions=input==='mean' ? inputs : [input];
    const cells=set.flatMap(key=>conditions.map(c=>db[key].views[c]));
    const n=sum(set.map(k=>db[k].n));
    return {cells,n,positions:n*conditions.length};
  }
  function combine(entries) {
    const values=entries.map(score);
    const measures=Object.fromEntries(Object.keys(values[0]).map(k=>[k,avg(values.map(row=>row[k]))]));
    const cm=entries[0].map((row,i)=>row.map((_,j)=>sum(entries.map(x=>x[i][j]))));
    return {...measures,cm,hits:diag(cm)};
  }
  function aggregate(db, scope, input, baseline) {
    const {cells,n,positions}=selection(db,scope,input);
    const models={};
    for(const arm of arms) {
      models[arm]=combine(cells.map(c=>c.cm[arm]));
    }
    const [changed,fixed,lost]=[0,1,2].map(i=>sum(cells.map(c=>c.pair[baseline][i])));
    return {scope,input,baseline,models,n,positions,
      changed,fixed,lost,both:changed-fixed-lost,net:fixed-lost,
      matrixCount:cells.length, delta:key=>models.C2[key]-models[baseline][key],
      ranges:db[scope]?.intervals?.[input]?.[baseline] || {}};
  }
  // Each bin contains the truth and all four paired decisions: C, sound
  // guard only, polarity guard only, both. Preserve cell denominators.
  function experiment(db,scope,input) {
    const {cells,n,positions}=selection(db,scope,input);
    const trials=[];
    for(let id=0;id<=3;id++) {
      let changed=0,fixed=0,lost=0,overlap=0;
      const matrices=cells.map(({routes})=>{
        const cm=labels.map(()=>[0,0,0,0]);
        for(const bin of routes) {
          const [truth,base,sound,polarity,,count]=bin;
          const prediction=bin[1+id];
          cm[truth][prediction]+=count;
          if(sound!==base && polarity!==base)overlap+=count;
          if(prediction===base)continue;
          changed+=count;
          if(prediction===truth)fixed+=count;
          if(base===truth)lost+=count;
        }
        return cm;
      });
      const model=combine(matrices);
      trials.push({id,scope,input,n,positions,baseline:'C',model,changed,fixed,lost,overlap,
        both:changed-fixed-lost,net:fixed-lost,delta:key=>model[key]-trials[0].model[key]});
    }
    return trials;
  }
  return {arms,inputs,labels,sum,score,aggregate,experiment};
})();
