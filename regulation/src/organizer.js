export const ORGANIZER_STEPS = [
  {title:'确认发生了什么', text:'写下你能确认的事件，再单独记下当时的想法。'},
  {title:'看看其他理解', text:'可以改写、保留原想法，或跳过这一步。'},
  {title:'决定下一小步', text:'写下一个自己愿意尝试的小动作，也可以直接复测。'}
];

export function organizerPlan() {
  return {activity:'organizer', mediaId:'quiet', reason:'按你的节奏整理一次具体经历。', steps:ORGANIZER_STEPS};
}

export function organizerRequest(stage, fields) {
  if (!['summary','perspective','action'].includes(stage)) throw Error('整理阶段无效');
  const clean = (key, max, required = false) => {
    const value = fields?.[key];
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw Error('请填写当前阶段需要的内容');
    return value.trim();
  };
  if (stage === 'summary') return {stage, situation:clean('situation', 2000, true)};
  const result = {stage, facts:clean('facts', 1200, true), thought:clean('thought', 600)};
  if (stage === 'action') result.perspective = clean('perspective', 500);
  return result;
}

export function organizerSuggestions(raw, stage) {
  const expected = stage === 'perspective' ? 2 : 1;
  const max = stage === 'summary' ? 1200 : stage === 'action' ? 240 : 500;
  if (!Array.isArray(raw?.suggestions) || raw.suggestions.length !== expected || raw.suggestions.some(
    text => typeof text !== 'string' || !text.trim() || text.length > max
  )) throw Error('没有收到可用建议，可以继续手动填写');
  const suggestions = raw.suggestions.map(text => text.trim());
  if (new Set(suggestions).size !== expected) throw Error('建议内容重复，可以继续手动填写');
  return {suggestions};
}
