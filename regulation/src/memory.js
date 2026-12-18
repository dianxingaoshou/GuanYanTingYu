export const SCENES = {
  report: {label: '写作与报告', words: /报告|写作|论文|结果分析|小作文/u},
  experiment: {label: '实验与编程', words: /实验|报错|调试|代码|编程/u},
  presentation: {label: '汇报与表达', words: /汇报|答辩|演讲|面试|发言/u},
  collaboration: {label: '合作与沟通', words: /争执|组员|分工|开会|同事|沟通/u},
  study: {label: '学习与复习', words: /复习|备考|刷题|背单词|上课/u},
  daily: {label: '日常休息', words: /午休|下班后|睡前|日常休息/u}
};

export function sceneLabel(id) {
  return typeof id === 'string' && Object.hasOwn(SCENES, id) ? SCENES[id].label : null;
}

export function resolveScene(selection, situation) {
  if (selection !== 'auto') return sceneLabel(selection) ? selection : null;
  const matches = Object.keys(SCENES).filter(id => SCENES[id].words.test(situation));
  return matches.length === 1 ? matches[0] : null;
}

export function relevantMemories(memories, {activity, sceneId}) {
  if (!sceneLabel(sceneId)) return [];
  return memories.filter(memory => memory.confirmed && memory.activity === activity && memory.sceneId === sceneId)
    .sort((a, b) => (b.confirmedAt || b.date).localeCompare(a.confirmedAt || a.date)).slice(0, 3)
    .map(({text, date}) => ({text, date}));
}
