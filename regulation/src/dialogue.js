import {MEDIA} from './core.js';
import {requestsMusicOff, stopFeedbackReason} from './activity-intent.js';

export const DEMO_CONTEXT = Object.freeze({
  emotion: '可能有些沮丧',
  situation: '实验报告还没写完，结果分析还没开始。',
  need: '可能需要缩小任务'
});
export const DIALOGUE_ACTIVITIES = ['break', 'task_split', 'grounding'];
export const sampleLines = Object.freeze({
  listen:'你已经准备了很久，还是担心开口的那一刻。嗯，我在听，慢慢说。',
  ideas:'要不我们只练开头这一句？先说说，你最想让老师记住什么。',
  open:'准备了这么久，开口那一下还是会担心。要不要跟我试一遍开场白？'
});
export const dialogueLines = {
  opening: '你可以先说说发生了什么。想聊聊，或者需要我帮忙，都可以。',
  demo: '刚才的模拟摘要提到，实验报告还没写完。你现在想聊些什么？',
  review: '这轮到这里。现在的困扰程度是零到十分中的几分？也可以说跳过。',
  helpful: '这次有帮助、没什么变化，还是更不舒服？还不确定也可以。'
};
const phases = ['choose', 'score', 'running', 'review_score', 'review_help', 'review_goal'];
const normalize = text => text.normalize('NFKC').trim().replace(/[。！!？?]+$/u, '');
const trackMatchers = {
  guitar: /windswept|弦乐|吉他/i,
  piano: /meditation impromptu|钢琴|舒缓/i,
  carefree: /carefree|欢快|尤克里里|明快/i,
  bossa: /bossa|巴萨诺瓦|爵士|轻摇/i,
  dream: /dream culture|梦幻|慢拍/i
};
const act = (action, fields = {}) => ({action, ...fields});
const exampleOrQuote = /^(?:如果|假如|比如|例如|要是|假设|万一|他说|她说)|[“「『"'‘]/u;
const preferences = ['open','listen','ideas'];
const musicOptions = [
  {label:'把音乐调轻一点', action:'volume_down'},
  {label:'先关掉', action:'mute'},
  {label:'照现在这样放着', action:'keep_music'}
];
export const musicQuestion = '你想' + new Intl.ListFormat('zh-CN',{type:'disjunction'}).format(musicOptions.map(option=>option.label)) + '？';

const trackMention = /这首|这段(?:歌|音乐|旋律)|音乐|曲子|背景声|伴奏|旋律|节奏|歌声|这歌|歌(?:挺好|没影响)/u;
const distraction = /分心|走神|太响|有点响|有点吵|太吵|听不清|(?:更|有点|有些)乱|静不下来|集中不了|没法集中|难以?集中|读不进|看不进|跟丢|有点打扰|打断.{0,5}思路|影响.{0,4}(?:思路|注意力)/u;

export function musicAttribution(text) {
  // 后补充的明确原因可修正前半句。只有音乐与困扰有联系时才主动询问。
  const parts = normalize(text).split(/[,。;；！!]|(?=但是|可是|不过)/u).filter(Boolean);
  if (!trackMention.test(text)) return null;
  let assessment = null;
  let justMentionedTrack = false, contrastAfterTrack = false;
  for (const part of parts) {
    const track = trackMention.test(part);
    const contrast = justMentionedTrack && /^(?:可|但|听着|一放)/u.test(part);
    if (track && /没(?:有)?问题|没(?:有)?影响|没关系|无关|不影响|不打扰|(?:不是|不怪)|(?:不会|没有|并不|没)(?:让我)?(?:分心|走神|更乱|影响)/u.test(part)) assessment = 'unrelated';
    else if (track && distraction.test(part)) assessment = 'related';
    else if (!track && /(?:是|因为).{1,20}(?:让我|使我|害我|太难|太绕)|.{1,20}(?:才让我|让我分心|让我走神)/u.test(part)) assessment = 'unrelated';
    else if ((contrast || contrastAfterTrack) && distraction.test(part) && assessment !== 'unrelated') assessment = 'related';
    contrastAfterTrack = contrast;
    justMentionedTrack = track;
  }
  return assessment;
}

export function explicitTopicChange(text) {
  const phrase = normalize(text);
  if (exampleOrQuote.test(phrase)) return null;
  const correction = phrase.match(/^(?:我?不是因为[^,。]+,\s*是|(?:不对|不是)[,]\s*|我的情况是)(.+)$/u);
  if (correction) return correction[1].trim().slice(0,400);
  const parts = phrase.split(/[,。；;\n]/u).map(part=>part.trim()).filter(Boolean);
  const parksTopic = part => /^(?:(?:那就|我们|咱们)?先(?:把.{1,45}放(?:到)?一边|不(?:聊|谈|讨论).{1,45})|.{1,45}先(?:不管(?:了)?|不(?:聊|谈|说)(?:了)?|放(?:到)?一边(?:吧|了)?|搁(?:一下|一搁|着))|(?:我们|咱们)?换(?:个|一个)?话题)$/u.test(part);
  if (!parts.some(parksTopic)) return null;
  return parts.filter(part=>!parksTopic(part)).join('，').slice(0,400);
}

// 搁置旧话题的句子后面若还带着针对当前活动的指令（「这一步先不管了，帮我缩小一点」），
// 应当执行指令而不是换话题：换话题会暂停正在进行的任务并丢掉这句指令。
const TASK_ACTIONS = ['adjust','pause','resume','next','skip','finish','stop','volume_down','volume_up','replay'];
const adjustHint = /缩小|改小|再小一点|小一点|简化|少说|太大|太难|太复杂|拆小|换个说法/u;
export function taskInstruction(text, phase, activity) {
  if (!text || phase !== 'running') return null;
  const direct = localDialogue(text, phase, activity);
  if (direct && TASK_ACTIONS.includes(direct.action)) return direct;
  if (activity === 'task_split' && !/声音|音量|音乐/u.test(text) && adjustHint.test(text)) return act('adjust', {text});
  return null;
}
export function topicChangeRequest(text, phase, activity) {
  const parked = explicitTopicChange(text);
  if (parked === null) return {topic:null, followUp:null};
  const followUp = taskInstruction(parked, phase, activity);
  return followUp ? {topic:null, followUp} : {topic:parked, followUp:null};
}

export function dialoguePreference(text) {  const phrase = normalize(text);
  if (exampleOrQuote.test(phrase)) return null;
  const parts = phrase.split(/[,。；;]/u).map(part=>part.trim()).reverse();
  for (const part of parts) {
    if (/(?:只想|就想|只是想)(?:跟你|和你)?(?:聊聊|说说|吐槽(?:一下)?|倾诉(?:一下)?)|(?:先别|不用|不要|不想要)(?:急着|再|给我|给)?(?:建议|办法|安排|分析)/u.test(part)) return 'listen';
    if (/^(?:那[么就]?)?(?:现在)?(?:可以|请|能不能|能否|麻烦)?(?:帮我|一起)?(?:想个办法|想想办法|想想怎么|想办法|给(?:我)?(?:点|一点|些|一些)?建议|换个思路|给个思路)|(?:我该怎么办|你觉得怎么办)$/u.test(part)) return 'ideas';
  }
  return null;
}

const requestPrefix = /^(?:那|好[,]?)?(?:我)?(?:现在)?(?:想要?|要|可以|能不能|能否|能|请|麻烦你?|咱们|我们)?(?:给我|帮我)?(?:先|一起|就)*\s*/u;
const politeQuestion = /^(?:能不能|能否|能|可不可以|可以)/u;

// 只在桌面确认音乐正在播放时使用。识别回答时保留否定与条件，
// “嗯”不能替用户从多个选项中选一个。
export function playingMusicReply(text, context) {
  let phrase = normalize(text);
  if (exampleOrQuote.test(phrase) || /如果|假如|要不要|要是|假设|(?:他说|她说|室友说)|或者/u.test(phrase)) return null;
  if (context === 'pending' && /算了[,。\s]/u.test(phrase)) phrase = phrase.split(/算了[,。\s]+/u).at(-1);
  if (context === 'pending' && !/[?？]/u.test(text)) {
    const ordinal = phrase.match(/^(?:那就|就|我选|选)?第([一二三123])(?:个|项|种)(?:吧|好了|就好)?$/u);
    if (ordinal) {
      const index = '一二三'.indexOf(ordinal[1]);
      return act(musicOptions[index >= 0 ? index : Number(ordinal[1])-1].action);
    }
  }
  if (/^(?:能不能|能|可以)(?:帮我)?(?:把)?(?:声音|音乐|音量)调(?:小|低|轻)(?:一?点)?(?:吗)?$/u.test(phrase)) return act('volume_down');
  if (/还是.{0,5}(?:关|调低)/u.test(phrase) && !/[,。]\s*(?:不过|但)?(?:现在)?还是(?:帮我|先)*(?:关了|关掉)(?:吧)?$/u.test(phrase)) return null;
  const clauses = phrase.split(/[,。；;！!]/u).map(part=>part.trim()).filter(Boolean);
  const lower = /^(?:请|麻烦|帮我|把|先|再|那就|就)*(?:音乐|音量|声音)?(?:再)?(?:(?:调小|调低|调轻|小声|轻声|轻|小)(?:一?点(?:儿)?声?|些)|(?:调低|降低)音量)(?:吧|好[了啦]|就好|就行)?$/u;
  const off = /^(?:不过|但|现在|还是|那就|请|先|帮我|把)*(?:音乐|这首歌|声音)?(?:关掉|关了|关一下|停掉|暂停音乐)(?:吧|就好|好了)?$/u;
  const keep = /^(?:音乐|声音)?(?:先|就|还|继续)*(?:照旧|保持原样|照常放|这么放着|这样放着|继续放|放着|不用调|不用改|不用关|别关)(?:了|吧|就好|好了|就行)?$/u;
  // “别关，小声点”和“小声点，别关”都要求降低音量。较晚的明确选择可改口。
  const choices = clauses.map(part=>lower.test(part) ? 'volume_down' : off.test(part) ? 'mute' : keep.test(part) ? 'keep' : null);
  if (choices.some(Boolean) && !/算了|没决定|还没想好|不确定|不是说|要不要|吗/u.test(phrase) && !/[?？]/u.test(text)) {
    const last = choices.findLastIndex(Boolean);
    if (choices[last] === 'keep' && choices[last-1] === 'volume_down' && /^(?:音乐)?(?:不用关|别关)/u.test(clauses[last])) return act('volume_down');
    if (choices[last] !== 'keep') {
      if (context !== 'pending' && choices[last] === 'mute' && !trackMention.test(clauses[last]) && !/声音/u.test(clauses[last]) && !trackMention.test(clauses[last-1] ?? '')) return null;
      if (clauses.slice(last+1).some(part=>!/^(?:我想|我先|我在|我好|我只是|让我|想安静)/u.test(part))) return null;
      return act(choices[last]);
    }
    return act(choices.includes(null) ? 'keep_listening' : 'keep_music');
  }
  if (context === 'pending' && /^(?:嗯+|好[吧的啊呀]?|可以|行[吧啊]?|算了|不用了|都行|随便|不确定|还没想好)$/u.test(phrase)) return act('keep_music');
  if (context !== 'available' || /只是想说|只想吐槽|隔壁|楼上|楼下|外面|昨天听/u.test(phrase)) return null;
  return musicAttribution(phrase) === 'related' ? act('ask_music') : null;
}

function musicCommand(phrase, playingActivity) {
  if (exampleOrQuote.test(phrase) || /如果|假如|(?<!主)要是|假设|万一|(?:说|问|写着|提到)\s*[:,]/u.test(phrase)) return null;
  // 只执行最后一个分句中的明确操作。问选择、转述、提条件或随后改口时保留整句语义。
  if (/还是|或者|要不然|不确定|还没决定/u.test(phrase)) return null;
  const clause = phrase.split(/[,。;；\n]/u).at(-1).trim();
  const imperative = politeQuestion.test(clause) ? clause.replace(/吗$/u,'') : clause;
  const request = imperative.replace(requestPrefix, '');
  const mute = /^(?:关(?:掉|闭)?|停(?:掉|止)?|不要再?放)(?:一下)?(?:音乐|声音|背景音乐)(?:吧)?$/u.test(request);
  if (mute || (playingActivity && requestsMusicOff(request))) return act('mute');
  const trackId = Object.keys(trackMatchers).find(id=>trackMatchers[id].test(request));
  const musicRequest = trackId ? request.replace(new RegExp(trackMatchers[trackId].source, 'gi'), '♪') : request;
  const asksForMusic = /^(?:来|听听?|放|播放|播|换成?|改成|改播|打开)(?:一?点(?:儿)?|一?首|一?段|一?些|一?曲|一?会儿?|一下|个)?(?:♪的?)*(?:轻音乐|纯音乐|背景音乐|音乐|钢琴曲|乐曲|曲子|歌|曲)?(?:听一听|听听|听一下)?(?:吧|呀|好吗)?$/u.test(musicRequest)
    && (Boolean(trackId) || /音乐|曲子|乐曲|一首|换首/u.test(request));
  if (asksForMusic || /^来电音乐(?:听听|听一听)(?:吧)?$/u.test(request) || /^(?:声音休息|音乐休息|安静休息|安静坐一会儿)$/u.test(request)) {
    return act('choose', {activity:'break', mediaId:/^安静/u.test(request) ? 'quiet' : trackId});
  }
  return null;
}

export function acceptsSuggestion(text, activity) {
  const phrase = normalize(text);
  const yes = /^(?:好(?:的|呀|啊)?|行|可以(?:啊|呀)?|愿意|试试|开始)(?:吧)?$/u;
  if (yes.test(phrase)) return true;
  const parts = phrase.split(/,\s*/u);
  if (parts.length > 2 || (parts.length === 2 && !yes.test(parts[0]))) return false;
  const last = parts.at(-1);
  return /^(?:那就|就)?(?:试试这个|开始吧)$/u.test(last) ||
    (activity === 'break' && /^(?:那就|就)?(?:听|播|放)(?:这个|这首)(?:吧|好了)?$/u.test(last));
}

export function localDialogue(text, phase, activity) {
  const phrase = normalize(text);
  if (stopFeedbackReason(phrase) || /^(?:不想聊了|先不做了|先别开始|暂时不用|不用了)$/u.test(phrase)) return act('stop');
  const media = musicCommand(phrase, phase === 'running' && activity === 'break');
  if (media) return media;
  if (phase === 'review_score') {
    const match = phrase.match(/^(?:现在|我选|大概|差不多)?\s*(10|[0-9]|[零〇一二两三四五六七八九十])\s*(?:分(?:左右)?|左右|吧)?$/u);
    if (match) {
      const number = match[1].replace('〇','零').replace('两','二');
      return act('score', {value:/^\d/u.test(number) ? Number(number) : '零一二三四五六七八九十'.indexOf(number)});
    }
  }
  if (phase.startsWith('review_')) {
    if (/^(?:我)?(?:先)?(?:跳过|不填|不想填|暂不填写|不用记录|不想打分|不打分)(?:吧|了)?$/u.test(phrase)) return act('skip_review');
    const answers = phase === 'review_help'
      ? {helpful:/^(?:有帮助|有(?:一?点|一些)帮助|挺有帮助|有用)/, same:/^(?:没变化|没有变化|差不多|没什么变化)/, worse:/^(?:更难受|更不舒服|更困难)/, unsure:/^(?:不确定|还不确定)/}
      : {yes:/^(?:容易多了|好多了|有明显改善|明显有改善|更容易了|恢复了)/, some:/^(?:有一点改善|好一点|容易一点|有点改善)/, no:/^(?:没变化|没有变化|差不多)/, worse:/^(?:更难受|更不舒服|更困难)/, unsure:/^(?:不确定|还不确定)/};
    const value = Object.keys(answers).find(key=>answers[key].test(phrase));
    if (value && phase !== 'review_score') return act('answer', {value});
    return null;
  }

  if (exampleOrQuote.test(phrase)) return null;
  if (/^(?:我)?(?:想|要)?(?:接着|继续|回去|回到)(?:做|写)?(?:刚才|之前|原来)(?:的)?(?:任务|(?:实验)?报告|那一步)(?:吧|了)?$/u.test(phrase)) return act('resume',{taskHint:phrase.includes('报告')?'报告':''});
  if (phase === 'running') {
    if (activity === 'task_split' && /^(?:我想|请|先)*暂停(?:一下|任务|这一步)?(?:吧)?$/u.test(phrase)) return act('pause');
    if (/^(?:请|我想)?(?:先)?(?:小声|轻一点|调低(?:音量)?|低一点|声音小一点|音量小一点)(?:一点|吧)?$/u.test(phrase)) return act('volume_down');
    if (/^(?:请|我想)?(?:先)?(?:大声|响一点|调高(?:音量)?|声音大一点|音量大一点)(?:一点|吧)?$/u.test(phrase)) return act('volume_up');
    if (/^(?:请|我想)?(?:再说一遍|重听(?:这一段)?|再读一遍)(?:吧)?$/u.test(phrase)) return act('replay');
    if (/^(?:请|我想)?(?:先)?(?:跳过(?:这一步)?|略过)(?:吧)?$/u.test(phrase)) return act('skip');
    if (/^(?:请|我想)?(?:先)?(?:结束并复测|开始复测|做个复测|结束休息|休息够了|今天就到这里)(?:吧)?$/u.test(phrase)) return act('finish');
    if (activity === 'task_split' && /^(?:这一步|我)?(?:已经|刚刚|刚才)?(?:完成|做完|找到)(?:了)?(?:这一步|这张图)?(?:了|吧)?(?:\s*,?\s*(?:继续|下一步))?$/u.test(phrase)) return act('next');
    if (activity === 'grounding' && /^(?:我)?(?:准备好了|好了|继续|下一步)(?:\s*,?\s*(?:继续|下一步))?$/u.test(phrase)) return act('next');
    if (activity === 'task_split' && /^(?:这一步|这步|步骤)?(?:还是)?(?:太大了?|太难了?|太复杂了?|再小一点|拆小一点|再具体一点|少说一点)$/u.test(phrase)) return act('adjust');
  }
  const request = phrase.replace(requestPrefix, '');
  if (/(?:不想|不要|不需要|先别|别再|没有|不确定)|(?:还是|或者|也许|吗)$/u.test(request)) return null;
  if (/^(?:任务拆解(?:陪练)?|拆(?:解|一下)?(?:这个|那件|一下|这项)?任务|做一小步|找个(?:能开始的)?小步骤|开始写(?:报告)?|继续写(?:报告)?|继续做任务)$/u.test(request)) return act('choose',{activity:'task_split'});
  if (/^(?:(?:简短)?(?:语音|注意力|感官)引导|(?:做(?:个|一下)?)?(?:注意力|感官)练习|(?:把)?注意力(?:拉|带|收)回(?:来|眼前|此刻))$/u.test(request)) return act('choose',{activity:'grounding'});
  return null;
}

function textField(value, max) {
  if (typeof value !== 'string' || value.length > max) throw Error('对话文本格式无效');
  return value.trim();
}

export function dialogueRequest(raw) {
  if (!phases.includes(raw?.phase)) throw Error('对话阶段无效');
  if (raw.activity != null && !DIALOGUE_ACTIVITIES.includes(raw.activity)) throw Error('对话活动无效');
  if (!Array.isArray(raw.recent) || raw.recent.length > 6) throw Error('对话轮次过多');
  const preference = raw.preference ?? 'open';
  if (!preferences.includes(preference)) throw Error('对话偏好无效');
  const text = textField(raw.text, 1000);
  if (!text) throw Error('请回复一句话');
  let spoken;
  if(raw.spoken!=null) {
    const {source,tone,conflict}=raw.spoken;
    if(!['microphone','example'].includes(source)) throw Error('语音对话来源无效');
    spoken={source};
    if(tone!=null) {
      if(!['偏正向','中性','偏负向'].includes(tone) || typeof conflict!=='boolean') throw Error('本句情绪线索无效');
      spoken={source,tone,conflict};
    }
  }
  const recent = raw.recent.map(row=>{
      if (!['assistant','user'].includes(row?.role)) throw Error('对话角色无效');
      return {role:row.role,text:textField(row.text,1000)};
  });
  return {phase:raw.phase, activity:raw.activity ?? null, text, preference,...(spoken?{spoken}:{}),
    canAskMusic:raw.canAskMusic === true && raw.phase === 'running' && raw.activity === 'break' && preference !== 'listen',
    situation:textField(raw.situation ?? '', 1000), step:textField(raw.step ?? '', 500),
    recent:preference === 'ideas' ? recent.filter(row=>
      row.role === 'user' ? dialoguePreference(row.text) !== 'listen' : !/(?:我|咱们)(?:先)?不给建议|只听你说/u.test(row.text)) : recent,
    music:MEDIA.filter(item=>item.file).map(({id,title})=>({id,title}))};
}

export function dialogueResult(raw, input) {
  let reply = textField(raw?.reply, 240);
  const situation = textField(raw.situation ?? '', 400);
  const topicChanged = raw.topicChanged ?? false;
  if (typeof topicChanged !== 'boolean' || (topicChanged && !situation)) throw Error('新话题信息无效');
  if (raw.action === 'ask_music') {
    if (input.canAskMusic === true && input.phase === 'running' && input.activity === 'break' && input.preference !== 'listen' && !topicChanged)
      return act('ask_music',{reply:musicQuestion});
    throw Error('当前无需询问音乐');
  }
  if (!['support','clarify','choose','adjust'].includes(raw.action)) throw Error('对话动作无效');
  if (!reply) throw Error('回复为空');
  // 云端看不到播放器。操作回执由桌面产生，拦下云端误写的回执。
  if (/(?:已经|我已|帮你|给你|为你|好[,，]\s*)(?:把)?(?:这首歌|音乐|声音)?(?:关(?:掉|闭|了)|停(?:掉|播|了)|播放|放起)|(?:音乐|声音)(?:已经?|刚刚)?(?:关(?:了|掉|闭)|停(?:了|掉)|开始播放|正在播放)/u.test(reply)) {
    reply = '你可以告诉我「关音乐」或想听的曲子。';
  }
  if (['choose','adjust'].includes(raw.action) && (topicChanged || input.preference === 'listen')) {
    return act('clarify',{reply:topicChanged ? '好，我们换到刚才说的这件事。你想从哪儿聊起？' : '好，你可以慢慢说。我在听。',situation,topicChanged});
  }
  if (['choose','adjust'].includes(raw.action) && input.text && dialoguePreference(input.text) === 'ideas') {
    return act('support',{reply,situation,topicChanged});
  }
  if (raw.action === 'choose') {
    if (input.phase.startsWith('review_') || !DIALOGUE_ACTIVITIES.includes(raw.activity)) throw Error('当前无法切换活动');
    if (raw.mediaId != null && (raw.activity !== 'break' || !MEDIA.some(media=>media.id === raw.mediaId))) throw Error('曲目无效');
    const taskGoal = textField(raw.taskGoal ?? '', 120);
    if (raw.activity === 'task_split' && !taskGoal) {
      return act('clarify',{reply:'你最想先弄清什么，或者解决哪一件具体的事？',situation,topicChanged});
    }
    return act('choose',{activity:raw.activity,mediaId:raw.mediaId ?? undefined,situation,reply,topicChanged,taskGoal});
  }
  if (raw.action === 'adjust' && (input.phase !== 'running' || input.activity !== 'task_split')) throw Error('当前无法调整步骤');
  return act(raw.action,{reply,situation,topicChanged});
}
