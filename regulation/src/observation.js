const POLARITIES = ['negative','neutral','positive'];
const DIRECTIONS = [...POLARITIES,'uncertain','missing'];
const SOURCES = {session:'观察会话', file:'本地文件检测', demo:'模拟或演示数据'};
const LABELS = {negative:'偏负向',neutral:'偏中性',positive:'偏正向',uncertain:'线索不明确',missing:'此段未提供可用线索'};
const INTENSITY = {low:'低', moderate:'中', high:'高'};
export const MOODS = Object.freeze({
  negative:{emoji:'😔', label:'偏负向', self:'有点低落', activity:'break', hint:'想歇一会儿的话，可以听一段轻音乐，或选择安静休息。'},
  neutral:{emoji:'😐', label:'中性', self:'比较平静', activity:'grounding', hint:'可以试试简短引导，把注意力放回眼前。'},
  positive:{emoji:'🙂', label:'偏正向', self:'心情不错', activity:'task_split', hint:'如果想趁现在做点事，可以把任务拆成一小步。'},
  uncertain:{emoji:'🤔', label:'暂缓判断', activity:'unsure', hint:'先看看自己需要什么，再选择活动。'}
});
const MODALITIES = ['audio','visual','text'];
const CHANNEL_NAMES = {audio:'声音',visual:'画面',text:'文字'};
const isRange = ({t_start:start,t_end:end} = {}) => Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start;

// Use the same enabled channels for the card, its hint and the original evidence.
export function observationChannels(observation) {
  const enabled = observation.recognition?.modalities ?? ['audio','visual'];
  return MODALITIES.filter(key => enabled.includes(key)).map(key => ({
    title:CHANNEL_NAMES[key],
    direction:key==='text' ? observation.recognition.text : observation[key]
  }));
}

export function conflictText(observation, channels=observationChannels(observation)) {
  if (!observation.conflict) return '';
  const groups = new Map();
  for (const {title,direction} of channels) {
    // Missing and uncertain scores are not a vote for a direction.
    if (!POLARITIES.includes(direction)) continue;
    if (!groups.has(direction)) groups.set(direction,[]);
    groups.get(direction).push(title);
  }
  if (groups.size===3) return channels.map(c=>c.title).join('、')+'方向各异';
  if (groups.size===2) {
    const [first,second] = [...groups.values()].sort((a,b)=>b.length-a.length);
    const subject = first.length===1 ? first[0] : first.join('和')+'一致，';
    return subject+'与'+second[0]+'有分歧';
  }
  // Legacy fusion may flag a conflict without exporting both underlying scores.
  return observation.recognition ? '' : '观察线索有分歧';
}

function direction(scores) {
  const ranked = DIRECTIONS.slice(0,4).map(label => [label,scores?.[label]]);
  if (ranked.some(([,score])=>!Number.isFinite(score) || score<0 || score>1)) return 'uncertain';
  ranked.sort((a,b)=>b[1]-a[1]);
  return ranked[0][1]-ranked[1][1]<0.10 ? 'uncertain' : ranked[0][0];
}

function packet(source, start, end, audio, visual, combined = null, conflict = false) {
  return {kind:'regulation-observation', schemaVersion:1, source, start, end, audio, visual, combined, conflict};
}

export function normalizeObservation(input) {
  if (!input || typeof input !== 'object') throw Error('请选择有效的检测结果 JSON');
  if (input.kind === 'regulation-observation') {
    if (input.schemaVersion !== 1 || !Object.hasOwn(SOURCES,input.source) ||
      !isRange({t_start:input.start,t_end:input.end}) || !DIRECTIONS.includes(input.audio) || !DIRECTIONS.includes(input.visual) ||
      (input.combined != null && !DIRECTIONS.slice(0,4).includes(input.combined))) throw Error('检测摘要版本或字段无效');
    const observation = packet(input.source,input.start,input.end,input.audio,input.visual,input.combined ?? null,input.conflict===true);
    if (input.recognition != null) {
      const {model,modalities,text} = input.recognition;
      if (model !== 'C2' || !POLARITIES.includes(input.combined) ||
        !Array.isArray(modalities) || !modalities.length || new Set(modalities).size !== modalities.length ||
        !modalities.every(name => MODALITIES.includes(name)) || !DIRECTIONS.includes(text) ||
        MODALITIES.some(name => !modalities.includes(name) && (name==='text'?text:input[name])!=='missing')) {
        throw Error('C2 检测摘要缺少有效的结果或通道。');
      }
      observation.recognition = {model,modalities:MODALITIES.filter(name=>modalities.includes(name)),text};
      // The three C2 scores are polarity evidence. Never import a distress estimate from them.
      return observation;
    }
    if (input.distressEstimate != null) {
      const {level,confidence} = input.distressEstimate;
      if (!Object.hasOwn(INTENSITY,level) || (confidence != null &&
        (!Number.isFinite(confidence) || confidence < 0 || confidence > 1))) throw Error('上游困扰估计字段无效');
      observation.distressEstimate = {level,...(confidence == null ? {} : {confidence})};
    }
    return observation;
  }
  if (['audio','video'].includes(input.kind) && input.regulation_observation != null) {
    const summary = input.regulation_observation;
    if (summary.kind !== 'regulation-observation' || summary.source !== 'file') throw Error('文件摘要来源无效');
    const result = normalizeObservation(summary);
    if (input.foundation_clip?.route === 'light_mer_c2' &&
        (input.foundation_clip.status !== 'ok' || input.foundation_clip.label !== result.combined ||
         result.recognition?.model !== 'C2')) throw Error('C2 识别结果与摘要不一致');
    return result;
  }
  if (input.schema_version === 1 && input.session && Array.isArray(input.observations)) {
    const rows = input.observations.filter(row => row && isRange(row));
    const end = rows.reduce((last,row)=>Math.max(last,row.t_end),0);
    if (!end) throw Error('这个会话没有可导入的观察时间段');
    const start = Math.max(0,end-30);
    const recent = rows.filter(row => row.t_end>start).sort((a,b)=>b.t_end-a.t_end);
    const channel = name => {
      const valid = recent.find(row=>row.modality===name && row.valid===true && Number.isFinite(row.quality) && row.quality>=0.2);
      return valid ? direction(valid.scores) : 'missing';
    };
    const fused = recent.find(row=>row.modality==='joint' || row.modality==='fusion');
    const simulation = ['simulation','demo','replay'].includes(input.session.mode) || recent.some(row=>row.simulation===true);
    const explicitUncertainty = fused?.decision==='abstain' || fused?.conflict===true;
    return packet(simulation?'demo':'session',start,end,channel('audio'),channel('visual'),explicitUncertainty?'uncertain':null,fused?.conflict===true);
  }
  if (['audio','image','video','text'].includes(input.kind) && Array.isArray(input.fusion_intervals)) {
    const row = input.fusion_intervals.filter(row=>row && isRange(row)).sort((a,b)=>b.t_end-a.t_end)[0];
    if (!row) throw Error('这份检测结果没有声画观察时间段');
    const available = Array.isArray(row.available_modalities) ? row.available_modalities
      : row.status==='joint' ? ['audio','visual'] : row.status==='audio_only' ? ['audio'] : row.status==='visual_only' ? ['visual'] : [];
    const channel = name => available.includes(name)
      ? direction(row.per_modality_output_scores?.[name] ?? row.per_modality_scores?.[name]) : 'missing';
    const combined = row.decision==='abstain' || row.conflict===true || !available.length ? 'uncertain' : direction(row.scores);
    return packet('file',row.t_start,row.t_end,channel('audio'),channel('visual'),combined,row.conflict===true);
  }
  throw Error('无法识别此格式。请选择原系统的会话记录、带声画区间的检测结果，或 v1 检测摘要。');
}

export function observationText(observation) {
  const {source,start,end,audio,visual,combined,conflict} = observation;
  const time = value => value.toLocaleString('zh-CN',{maximumFractionDigits:1,useGrouping:false});
  const prefix = `${SOURCES[source]} · ${time(start)}–${time(end)} 秒`;
  const mood = MOODS[combined];
  if (observation.recognition?.model === 'C2' && mood) {
    const entries = observationChannels(observation);
    const channels = entries.map(({title,direction}) =>
      title+(direction==='missing'?'未单独评分':LABELS[direction])).join('，');
    const difference = conflictText(observation,entries);
    return `${mood.emoji} C2 · ${mood.label}　${prefix}。单通道参考：${channels}。${difference?difference+'，请以自己的感受为准。':''}`;
  }
  const cues = `声音${LABELS[audio]}，画面${LABELS[visual]}。`;
  const note = conflict ? conflictText(observation)+'。' : combined ? `综合观察：${LABELS[combined]}。` : '';
  const estimate = observation.distressEstimate;
  const intensity = estimate ? `上游估计困扰程度为${INTENSITY[estimate.level]}${estimate.confidence == null ? '' : `（模型置信度 ${Math.round(estimate.confidence * 100)}%）`}。` : '';
  return `${mood?mood.emoji+' ':''}${prefix}。${cues}${note}${intensity}`;
}
