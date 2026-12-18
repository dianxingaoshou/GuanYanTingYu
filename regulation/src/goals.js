const changeAnswers = {
  yes: '明显有改善', some: '有一点改善', no: '没有变化', worse: '比之前更不舒服或更困难', unsure: '还不确定'
};

export const GOALS = {
  start_task: {
    activity: 'task_split', label: '更容易开始一小步',
    now: '和开始前相比，现在更容易开始下一小步了吗？',
    later: '后来，你开始做那一小步了吗？',
    laterAnswers: {yes: '做完了', some: '开始了，还没做完', no: '还没开始', unsure: '不确定或已不适用'}
  },
  recover: {
    activity: 'break', label: '休息一下，恢复一点精力',
    now: '和休息前相比，现在觉得恢复了一点吗？',
    later: '回到日常活动后，和休息前相比，你觉得恢复了一点吗？'
  },
  reduce_sound: {
    activity: 'break', label: '减少声音带来的打扰',
    now: '调整声音后，和活动前相比，你觉得被打扰的程度变了吗？',
    later: '过了一段时间，和活动前相比，声音带来的打扰有减少吗？'
  },
  refocus: {
    activity: 'grounding', label: '把注意力放回眼前',
    now: '和引导前相比，现在更容易把注意力放回眼前了吗？',
    later: '后来继续做事时，更容易把注意力放回眼前了吗？'
  },
  clarify: {
    activity: 'organizer', label: '更清楚发生了什么、自己在意什么',
    now: '整理后，你更清楚自己在意的是什么了吗？',
    later: '后来再想到这件事时，你还能分清已确认的事实和自己的理解吗？'
  },
  organize_action: {
    activity: 'organizer', label: '找到一个愿意尝试的下一步',
    now: '整理后，你更清楚接下来愿意做什么了吗？',
    later: '后来，你开始做选定的小动作了吗？',
    laterAnswers: {yes:'做完了', some:'开始了，还没做完', no:'还没开始', unsure:'未选行动或不确定'}
  }
};

export function goalFor(activity, goalId) {
  return Object.hasOwn(GOALS, goalId) && GOALS[goalId].activity === activity ? GOALS[goalId] : null;
}

export function goalAnswers(goal, phase) {
  return phase === 'later' && goal.laterAnswers ? goal.laterAnswers : changeAnswers;
}

export function goalAnswer(record, phase, answer) {
  if (answer == null || answer === '') return null;
  const goal = goalFor(record.activity, record.context.goalId);
  if (!goal || !Object.hasOwn(goalAnswers(goal, phase), answer)) throw Error('目标复测选项无效');
  return answer;
}
