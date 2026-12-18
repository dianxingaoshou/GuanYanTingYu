import {ACTIVITIES, MEDIA} from './core.js';
import {acceptsSuggestion, DEMO_CONTEXT, dialogueLines, dialoguePreference, dialogueResult, localDialogue, musicAttribution, musicQuestion, playingMusicReply, topicChangeRequest} from './dialogue.js';

const {opening, helpful:helpPrompt} = dialogueLines;

export function mountDialogue({api, settings, state, voice, command}) {
  const $ = id => document.getElementById(id);
  const panel = $('dialogue');
  const transcript = $('dialogue-log');
  const input = $('dialogue-reply');
  let turns = [], situation = '', review = null;
  let preference = 'open', suggestedActivity = null, supporting = false;
  let revision = 0, waiting = false, awaitingModel = false;
  let spoken = '';
  let askedPlayback = null, pendingMusic = false;

  function log(role, text, sourceLabel) {
    const entry = document.createElement('li');
    entry.className = role;
    const speaker = document.createElement('strong');
    speaker.textContent = role === 'assistant' ? sourceLabel || '缓一步' : '你';
    const message = document.createElement('p');
    message.textContent = text;
    entry.append(speaker, message);
    transcript.append(entry);
    turns.push({role,text});
    if (turns.length > 6) turns.shift();
    if (transcript.children.length > 40) transcript.firstElementChild.remove();
    transcript.scrollTop = transcript.scrollHeight;
  }

  function silence() {
    api.cancelDialogueSpeech();
    voice.stop('');
  }

  async function read(text) {
    silence();
    if (!$('dialogue-read').checked || panel.hidden || $('home').hidden) return;
    spoken = text;
    await voice.speak(text, {mode:settings().voiceMode,rate:0.96});
  }

  function say(text, readText = text, sourceLabel) {
    log('assistant',text,sourceLabel);
    spoken = readText;
    void read(readText);
  }

  function open(demo) {
    if (demo && state().record) return;
    close();
    $('soulchat-option').hidden = api.embedded || !settings().cloud;
    $('soulchat').checked = false;
    panel.hidden = false;
    situation = demo ? DEMO_CONTEXT.situation : '';
    $('dialogue-demo-label').hidden = !demo;
    if (demo) {
      $('dialogue-demo-label').textContent = `模拟上游摘要 · ${DEMO_CONTEXT.emotion}。${DEMO_CONTEXT.situation}${DEMO_CONTEXT.need}。`;
    }
    if (state().record?.endedAt) startReview();
    else if (state().record?.status === 'running') say('你可以说说这一步怎么样，或者告诉我想怎么调整。');
    else say(demo ? dialogueLines.demo : opening);
    input.focus();
  }

  function close() {
    interrupt();
    panel.hidden = true;
    transcript.replaceChildren();
    turns = [];
    situation = '';
    preference = 'open';
    supporting = false;
    suggestedActivity = null;
    review = null;
    spoken = '';
    input.value = '';
    $('dialogue-status').textContent = '';
    $('dialogue-topic').hidden = true;
    $('dialogue-topic').textContent = '';
  }

  function interrupt() {
    revision++;
    askedPlayback = null;
    pendingMusic = false;
    waiting = false;
    awaitingModel = false;
    api.cancelDialogue();
    silence();
    $('dialogue-status').textContent = '';
  }

  function stepReply(record, prefix = '') {
    const step = record.plan.steps[record.index].text;
    say(prefix ? prefix + step : step, record.activity === 'grounding' ? step : prefix + step);
  }

  async function changeTopic(next) {
    pendingMusic = false;
    if (review) await finishReview();
    situation = next;
    turns = [];
    review = null;
    suggestedActivity = null;
    preference = 'open';
    supporting = false;
    $('dialogue-demo-label').hidden = true;
    $('dialogue-topic').textContent = next ? '当前话题 · ' + next : '刚才的话题已搁置。';
    $('dialogue-topic').hidden = false;
    if (state().record?.status === 'running' && state().record.activity === 'task_split') {
      const step = state().record.plan.steps[state().record.index];
      if (await command('pause')) $('dialogue-status').textContent = `已暂停「${step.title}」。想接着做时说「继续刚才的任务」。`;
    }
  }

  async function choose(result, token) {
    const {activity,mediaId} = result;
    const record = state().record;
    if (record?.status === 'running' && record.activity === 'break' && activity === 'break') {
      const tracks = MEDIA.filter(track=>track.file);
      const id = mediaId ?? tracks[(tracks.findIndex(track=>track.id===record.plan.mediaId)+1)%tracks.length].id;
      const played = await command('music', id);
      if (token === revision && played) {
        const track = MEDIA.find(item=>item.id===id);
        if (id === 'quiet') log('assistant','好，先安静歇一会儿。');
        else say('好，换成' + track.title.split(' · ')[0] + '。');
      }
      return;
    }
    if (record?.status === 'running' && record.activity === activity) {
      stepReply(record);
      return;
    }
    const confirmation = await command('launch',{
      activity,mediaId:mediaId ?? (activity === 'break' ? 'piano' : undefined),
      situation:result.taskGoal ? [situation,result.taskGoal].filter(Boolean).join('。') : situation || '想试试' + ACTIVITIES[activity].title,
      isCurrent:()=>token === revision && !panel.hidden
    });
    if (token !== revision) return;
    if (!confirmation) {say('这次还没开始。你可以继续回复，也可以在活动面板里操作。');return;}
    const running = state().record;
    if (activity === 'break') {
      const music = MEDIA.find(track=>track.id===running.plan.mediaId);
      if (!music.file) log('assistant','好，咱们先安静歇一会儿。');
      else say(confirmation.played === false ? '休息计时已开始，这首曲子没有播出来。你可以再选一首。'
        : '好，先听一会儿' + music.title.split(' · ')[0] + '。');
    } else stepReply(running);
  }

  function startReview(readAloud = true) {
    if (panel.hidden || review) return;
    review = {phase:'review_score'};
    const prompt = dialogueLines.review;
    if (readAloud) say(prompt);
    else log('assistant',prompt);
  }

  function finishReview() {
    return command(review.helpfulness ? 'review' : 'skip_review', review);
  }

  async function handle(result, text, token) {
    switch (result.action) {
      case 'ask_music':
        askedPlayback = state().musicPlayback;
        pendingMusic = true;
        say(musicQuestion);
        return;
      case 'keep_music':
        say('好，音乐先照旧。');
        return;
      case 'support':
        supporting = true;
        say(result.reply,result.reply,result.sourceLabel);
        return;
      case 'clarify':
        say(result.reply,result.reply,result.sourceLabel);
        return;
      case 'choose':
        if (review) {
          const saved = await finishReview();
          if (!saved || token !== revision) return;
          review = null;
        }
        supporting = false;
        await choose(result, token);
        return;
      case 'score':
        if (review) {
          review.post = result.value;
          review.phase = 'review_help';
          say(helpPrompt);
        }
        return;
      case 'answer':
        if (review.phase === 'review_help') {
          review.helpfulness = result.value;
          review.phase = 'review_goal';
          say(state().goalQuestion + ' 可以说「明显有改善」「有一点改善」「没有变化」，也可以说跳过。');
          return;
        }
        await command('review', {...review,goal:result.value});
        if (token === revision) {review = null;say('本次反馈已记录。');}
        return;
      case 'skip_review': {
        const hasAnswers = review.post != null && review.helpfulness;
        await finishReview();
        if (token === revision) {review = null;say(hasAnswers ? '已记录你刚才说的自评和帮助程度。' : '好，先到这里。');}
        return;
      }
      case 'stop':
        suggestedActivity = null;
        review = null;
        await command('stop');
        if (token === revision) log('assistant','已停止。需要时可以继续输入，或回到手动操作。');
        return;
      case 'resume':
        if (await command('resume',result.taskHint)) {
          if (token === revision) {
            const record = state().record;
            situation = record.context.situation;
            turns = [];
            preference = 'open';
            supporting = false;
            $('dialogue-topic').textContent = '当前话题 · ' + situation;
            $('dialogue-topic').hidden = false;
            stepReply(record,'接着刚才这一步。');
          }
        } else if (token === revision) say('没有找到你说的那项暂停任务。你可以说说想从哪里开始。');
        return;
      case 'pause':
        if (await command('pause') && token === revision) say('好，先停在这一步。想接着做时，告诉我继续刚才的任务。');
        return;
      case 'replay':
        if (state().record?.activity === 'grounding') stepReply(state().record);
        else if (spoken) void read(spoken);
        return;
      case 'next':
      case 'skip':
        if (!['task_split','grounding'].includes(state().record?.activity)) return;
        await command(result.action);
        if (token === revision && state().record?.status === 'running') stepReply(state().record);
        return;
      case 'adjust':
        if (await command('adjust',result.text ?? text) && token === revision) stepReply(state().record);
        return;
      case 'finish':
        await command('finish');
        return;
      case 'mute': {
        const stopped = await command('mute');
        if (token === revision) log('assistant', stopped ? '音乐已关闭，休息计时继续。' : '好，先不放音乐。');
        return;
      }
      case 'volume_down':
      case 'volume_up':
        await command(result.action);
        if (token === revision) log('assistant','音量已调整。');
        return;
    }
  }

  function currentPhase() {
    return review?.phase ?? (state().record?.status === 'running' ? 'running' : 'choose');
  }

  function fallback(phase) {
    return {
      choose:'你可以慢慢说。我先听听，是什么让你觉得为难？', running:'你可以接着说说刚才的感受。想调整当前活动时，直接告诉我就好。',
      review_score:'可以直接回一个零到十的分数，或说跳过。',
      review_help:helpPrompt, review_goal:state().goalQuestion || '也可以说跳过。'
    }[phase];
  }

  async function submit(event) {
    event.preventDefault();
    if (event.isComposing) return;
    const text = input.value.trim();
    if (!text) return;
    const {topic:topicChange, followUp} = topicChangeRequest(text, currentPhase(), state().record?.activity);
    const requestedPreference = dialoguePreference(topicChange ?? text);
    let result = localDialogue(text, currentPhase(), state().record?.activity) ?? followUp;
    const playback = state().musicPlayback;
    const answeringMusic = pendingMusic && playback != null && askedPlayback === playback && topicChange === null;
    const unrelatedMusic = playback != null && musicAttribution(text) === 'unrelated';
    const canAskMusic = playback != null && playback !== askedPlayback && (requestedPreference ?? preference) !== 'listen' && topicChange === null && !unrelatedMusic;
    let listenThisTurn = unrelatedMusic && (requestedPreference ?? preference) !== 'ideas';
    if (currentPhase() === 'running' && playback != null && topicChange === null) {
      const choice = playingMusicReply(text, answeringMusic ? 'pending' : canAskMusic ? 'available' : 'playing');
      if (choice && (!result || (answeringMusic && choice.action === 'keep_music' && result.action === 'stop'))) {
        if (choice.action === 'keep_listening') listenThisTurn = true;
        else result = choice;
      }
      if (answeringMusic && !result && requestedPreference !== 'ideas') listenThisTurn = true;
    }
    const interruptForMusic = awaitingModel && ((result?.action === 'choose' && result.activity === 'break') ||
      ['volume_down','volume_up','keep_music'].includes(result?.action));
    if (waiting && !interruptForMusic && topicChange === null && requestedPreference !== 'listen' && !['stop','mute'].includes(result?.action)) {
      $('dialogue-status').textContent = '正在处理上一句。可以回复「停一下」立即停止。';
      return;
    }
    const token = ++revision;
    if (waiting) api.cancelDialogue();
    awaitingModel = false;
    waiting = true;
    input.value = '';
    silence();
    try {
      if (topicChange !== null) {
        await changeTopic(topicChange);
        if (token !== revision) return;
        result = localDialogue(topicChange, currentPhase(), state().record?.activity);
      }
      if (requestedPreference) {
        preference = requestedPreference;
        suggestedActivity = null;
      }
      const phase = currentPhase();
      const record = state().record;
      const recordVersion = record?.version;
      const manualRevision = state().revision;
      const recent = turns.slice();
      log('user',text);
      if (topicChange !== null) turns = topicChange ? [{role:'user',text:topicChange}] : [];
      pendingMusic = false;
      const accepted = suggestedActivity && acceptsSuggestion(text,suggestedActivity.activity);
      if (accepted) result = suggestedActivity;
      suggestedActivity = null;
      if (result?.action === 'choose' && result.activity === 'task_split' && supporting && !accepted) {
        say('你最想先解决哪一件事？比如弄清卡在哪里，或者一起定一个你觉得合适的安排。');
        return;
      }
      if (result?.action === 'choose') preference = 'open';
      if (record?.activity === 'organizer' && phase === 'running' && result?.action !== 'stop') {
        say('整理工作台可以按照页面提示逐步填写。');
        return;
      }
      const speculative = /^(?:如果|假如|比如|例如|要是|他说|她说)|[“「『"]/u.test(text);
      const newText = topicChange ?? text;
      if (!result && newText && settings().cloud && ['choose','running'].includes(phase)) {
        awaitingModel = true;
        $('dialogue-status').textContent = '正在理解你的回复…';
        const request = {text:newText,phase,activity:record?.activity ?? null,situation,preference:listenThisTurn ? 'listen' : preference,canAskMusic,
          step:record?.plan.steps[record.index]?.text ?? '',recent};
        try {
          const trial = !api.embedded && $('soulchat').checked && phase === 'choose';
          if (trial) request.supportModel = 'soulchat';
          const response = await api.dialogue(request);
          result = dialogueResult(response, request);
          if (trial && ['support','clarify'].includes(result.action)) {
            result.sourceLabel = ({soulchat:'缓一步 · SoulChat 2.0',not_configured:'缓一步 · 原模型（未配置 SoulChat）',
              fallback:'缓一步 · 原模型（SoulChat 暂不可用或回复未通过检查）'})[response.replySource] || '缓一步 · 默认流程';
          }
          if ((speculative || topicChange !== null) && ['choose','adjust'].includes(result.action)) result = null;
        } catch {
          if (token === revision) $('dialogue-status').textContent = '云端对话暂不可用，你可以接着聊或使用手动操作。';
        }
        if (token !== revision || state().record !== record || record?.version !== recordVersion || state().revision !== manualRevision) return;
        if (result?.action === 'ask_music' && state().musicPlayback !== playback) return;
        awaitingModel = false;
        if (result?.topicChanged && topicChange === null) {
          await changeTopic(result.situation);
          if (token !== revision) return;
          if (requestedPreference) preference = requestedPreference;
          // 留在屏幕上的旧消息不再进入后续云端对话。
          turns.push({role:'user',text:result.situation});
        }
        if (result?.action === 'choose') {
          if (result.situation) situation = result.situation;
          suggestedActivity = result;
          const track = result.activity === 'break' && MEDIA.find(item=>item.id===(result.mediaId ?? 'piano'));
          const activityName = track ? track.title.split(' · ')[0] : ACTIVITIES[result.activity].title;
          say(`可以试试${activityName}。你想现在开始吗？`);
          return;
        }
      }
      if (topicChange === null && result?.situation) {
        situation = result.situation;
      } else if (!result && phase === 'choose' && !situation && topicChange === null) {
        situation = text.slice(0,400);
      }
      if (result) await handle(result,newText,token);
      else if (token === revision) {
        if (topicChange === '') say('好，刚才那件事先放一放。你现在想聊什么？');
        else if (topicChange !== null) say('好，我们就聊你刚才说的这件事。你可以慢慢说。');
        else if (preference === 'listen' || listenThisTurn || playback != null) say('好，你接着说就行。我在听。');
        else say(fallback(phase));
      }
    } catch {
      if (token === revision) $('dialogue-status').textContent = '这次操作未完成，请重试或使用手动操作。';
    } finally {
      if (token === revision) {
        waiting = false;
        awaitingModel = false;
        if ($('dialogue-status').textContent.startsWith('正在')) $('dialogue-status').textContent = '';
      }
    }
  }

  $('dialogue-open').onclick = ()=>open(false);
  $('dialogue-demo').onclick = ()=>open(true);
  $('dialogue-close').onclick = close;
  $('dialogue-form').addEventListener('submit',submit);
  $('volume').addEventListener('input',()=>{pendingMusic = false;});
  $('dialogue-read').onchange = ()=>{
    $('dialogue-replay').disabled = !$('dialogue-read').checked;
    if (!$('dialogue-read').checked) silence();
  };
  $('dialogue-replay').onclick = ()=>{if (spoken) void read(spoken);};
  return {interrupt, silence, startReview, resetReview:()=>{review=null;}};
}
