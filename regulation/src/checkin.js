// Personal descriptions take priority. C2 is a reference until confirmed.
import {MOODS} from './observation.js';
import {MEDIA} from './core.js';
import {dialoguePreference} from './dialogue.js';

export const FEELINGS = {
  negative: {emoji:'😔',label:'低落',activity:'break',hint:'想安静一会儿，还是想说说发生了什么？'},
  anxious: {emoji:'😟',label:'紧张',activity:'grounding',hint:'脑子里最放不下的，是还没开始的事，还是可能发生的结果？'},
  angry: {emoji:'😠',label:'生气',activity:'grounding',hint:'最让你生气的是哪一句话，或者哪件事？'},
  tired: {emoji:'😮‍💨',label:'疲惫',activity:'break',hint:'今天最耗力的是哪一段？说一点就好。'},
  hurt: {emoji:'🥺',label:'委屈',activity:'break',hint:'你原本希望对方能明白什么？'},
  lonely: {emoji:'😢',label:'孤单',activity:'break',hint:'你希望这会儿身边有个人怎么陪你？'},
  lost: {emoji:'😕',label:'迷茫',activity:'task_split',hint:'最难决定的是哪一件事？可以先把它写在这里。'},
  neutral: {emoji:'😐',label:'平静',activity:'grounding',hint:'你想留住这份平静，还是聊聊接下来的安排？'},
  positive: {emoji:'🙂',label:'开心',activity:'task_split',hint:'今天有什么瞬间让你想多说两句？'},
  unsure: {emoji:'🤔',label:'说不清',activity:'grounding',hint:'说不清也没关系，可以从刚刚发生的一件小事讲起。'}
};
export const SCENARIOS = {none:'暂不设置',study:'学习与备考',presentation:'答辩与表达',work:'工作与任务',relationship:'人际沟通',rest:'日常休息'};
export const STYLES = {warm:'温和陪伴',listen:'先听我说',practical:'给具体建议'};
export const METHODS = {auto:'按当下感受推荐',break:'声音休息',grounding:'感官引导',task_split:'任务拆解'};
export const LENGTHS = {30:'30 秒',60:'1 分钟',120:'2 分钟',180:'3 分钟',300:'5 分钟'};
export const BASE_PROFILE = Object.freeze({name:'',scene:'none',style:'warm',activity:'auto',music:'piano',duration:60,interests:''});

export function feeling(key, description='') {
  const words=String(description).trim().slice(0,80);
  if (Object.hasOwn(FEELINGS,key)) return {key, ...FEELINGS[key], words};
  if (!words) return null;
  return {key:'custom',emoji:'💬',label:words,words,activity:'grounding',hint:'你愿意从什么时候开始有这种感觉说起吗？'};
}

const MOOD_WORDS = [
  ['negative',/不(?:太|怎么|是很)?开心|不高兴|心情(?:很|有点|非常)?(?:差|糟|不好)|难过|低落|沮丧|难受|伤心|失落|悲伤|想哭|郁闷|失望|不愉快|不快乐|情绪很差|心里堵/u],
  ['anxious',/紧张|焦虑|心慌|担忧|担心|害怕|不安|有(?:点|些|很大)?压力|压力(?:好|太|真|很|有点|特别|比较|非常)?大|忐忑|很慌|慌张|焦急/u],
  ['angry',/生气|愤怒|烦躁|很烦|好烦|心烦|有点烦|有些烦|恼火|火大|气愤|暴躁|气死/u],
  ['tired',/疲惫|疲劳|心累|好累|很累|有点累|太累|累了|有点困|特别累|筋疲力尽|累死|累坏|累$/u],
  ['hurt',/委屈|被误解|憋屈/u],
  ['lonely',/孤独|孤单|寂寞/u],
  ['lost',/迷茫|纠结|困惑|无助|茫然/u],
  ['neutral',/平静|放松|平和|没什么感觉|还好|一般般|安稳|淡定|挺好$/u],
  ['positive',/开心|高兴|快乐|喜悦|心情(?:很好|不错|好)|愉快|兴奋|幸福|惊喜|雀跃/u],
  ['unsure',/说不清|不知道是什么感觉|不知道自己怎么了/u]
];
const denials=/(?:识别|判断|检测)(?:得)?(?:不对|有误|错|不(?:太)?准|失误|有偏差)|(?:判断|猜|认|说)错了|(?:模型|结果|判断)(?:不太|并不|不)(?:对|准|符合)|(?:不是|不太是)这种感觉|^(?:不对|不准确|不太准|不符合|不准|并不是)[，,。！! ]?$/u;
export function readFeeling(text, current=null) {
  const emoji=Object.entries(FEELINGS).find(([,item])=>item.emoji===text.trim());
  if(emoji) return {rejected:false,value:feeling(emoji[0])};
  let rejected=denials.test(text);
  // Questions, quotes, hypothetical cases and third-person statements are
  // never used as self-reports. A user can always select a mood explicitly.
  if (/^(?:如果|假如|要是|比如|为什么|怎么|你觉得|你认为)|[“”「」"？?]|(?:吗|么|是不是|会不会)[。！!]*$/u.test(text.trim())) return {rejected:false, value:null};
  const clauses=text.normalize('NFKC').split(/[,。;!\n]|(?:而是|其实|但是|不过|只是|反而|现在却|但我)/u);
  let value=null;
  for (const part of clauses) {
    const phrase=part.trim();
    if (!phrase || /(?:他|她|朋友|同学|老师|室友|爸|妈|同事|别人|你)(?:最近|现在|今天|刚才|感到|觉得|很|好|更|有点|特别|说|是|也|在)/u.test(phrase)
        || /(?:让|希望|怕|担心|不想)(?:自己|他|她|大家|别人|朋友|你)(?:会|变得|那么|再)?/u.test(phrase)
        || /^(?:识别|模型|屏幕|系统|结果|样例|视频|例子|假设|如果|以前|原本|本来|之前|过去|你|他|她|朋友|同学|妈妈|爸爸|老师|我(?:的)?(?:朋友|同桌|同学|妈妈|爸爸|家人|同事|室友|老师|弟弟|妹妹|哥哥|姐姐))/u.test(phrase)) continue;
    if (!/我|此刻|现在|感觉|心情|今天|好像|有点|其实|挺|真的|非常|特别|很|目前|最近|有些|刚刚|好|太/u.test(phrase) && phrase.length>8) continue;
    const denied=/不再|并不|并非|不是|没有|没那么|不怎么|不太|一点也不|谈不上|没觉得|不能说|不想|不觉得/u;
    for (const [key,re] of MOOD_WORDS) {
      const found=re.exec(phrase);
      if (!found) continue;
      const before=phrase.slice(0,found.index);
      if (/(?:希望|想让|想要|想变|我想|想更|可以|怎么才能|如何|想要变得|害怕自己会|担心自己会|如果|一旦|每当|别人觉得我|想听|想看)/u.test(before)) break;
      if (denied.test(before) || /(?:不|没|别|无须|不会|哪有|不要)(?:会|再|很|觉得|感到|这么|那么)?$/u.test(before)) {
        if (current===key) rejected=true;
        break;
      }
      if (/(?:听|播放|换|放)(?:首|一首|点|一段)?.*(?:歌|曲|音乐)/u.test(phrase) && key==='positive') break;
      value=feeling(key);
      break;
    }
  }
  return {value,rejected};
}

export function contextFor(packet=null, personal=null, demo=false) {
  return {packet, personal, demo, accepted:!!demo && !!packet, ignored:false};
}
export function activeMood(basis) {
  if (basis.personal) return basis.personal;
  if (basis.ignored || !basis.packet) return null;
  const key=basis.packet.combined ?? 'uncertain';
  return {key,...(MOODS[key] ?? MOODS.uncertain)};
}
export function evidenceText(packet) {
  const text=packet?.recognition?.text;
  const list=[['声音',packet?.audio],['画面',packet?.visual],['文字',text]];
  return list.filter(([,key])=>MOODS[key]).map(([name,key])=>name+MOODS[key].label).join('，');
}
export function suggested(basis, profile=null) {
  const mood=activeMood(basis);
  const defaults=mood?.activity && mood.activity!=='unsure' ? mood.activity : 'grounding';
  const preferred=profile && Object.hasOwn(METHODS,profile.activity) && profile.activity!=='auto' ? profile.activity : null;
  const activity=preferred ?? defaults;
  const media=profile?.music ?? 'piano';
  const length=profile?.duration ?? (basis.demo ? 30 : 60);
  const cue = basis.personal ? '你填写的感受' : mood ? (basis.demo?'样例的融合结果':basis.accepted?'已确认的感受':'识别线索') : '';
  const explanation = preferred && preferred!==defaults ? '优先采用档案偏好，可随时改选。' :
    activity==='break' ? (media==='quiet'?'按你的偏好，留一段安静的时间。':'听一段'+MEDIA.find(item=>item.id===media).title.split(' · ')[0]+'，给自己片刻休息。') :
    activity==='grounding' ? (media==='quiet'?'跟着文字看看周围，把注意力带回当下。':'跟随简短的语音提示，把注意力放回眼前。') :
    '挑出一件事，找到现在就能开始的第一步。';
  return {activity,media,length,cue,explanation};
}

export function initialMessages(basis,profile) {
  const greeting = profile?.name ? profile.name+'，' : '';
  const mood=activeMood(basis);
  const pos=basis.packet;
  if (basis.personal) return [greeting+'你说现在的感觉是「'+mood.label+'」'+mood.emoji+'。'+mood.hint];
  if (pos && mood) {
    const channels = pos.conflict ? evidenceText(pos)+'。' : '';
    const model=pos.recognition?.model==='C2'?'C2':'综合观察';
    return [(basis.demo?'这段样例里，':greeting+'刚才的片段里，')+channels+model+' 的判断是'+mood.label+' '+mood.emoji+'。',
      basis.demo?'想先聊聊，还是试试「'+METHODS[suggested(basis,profile).activity]+'」？如果感觉不一样，直接告诉我就好。'
      :'这和你此刻的感受接近吗？如果有偏差，直接告诉我就好。'];
  }
  const fromScene={presentation:'想聊聊接下来的汇报，还是别的事情？',study:'今天学习得怎么样？也可以聊点别的。',relationship:'今天有什么想说给我听的吗？',work:'今天忙完了，还是有件事放不下？',rest:'今天有什么让你放不下的事吗？'};
  return [greeting+'你好，我是小观。'+(fromScene[profile?.scene] || '此刻，你最想说的一件事是什么？'),
    profile?.style==='listen'?'我会先听你说，等你想听建议了再一起想办法。':
    profile?.style==='practical'?'先告诉我最想改变的一件小事，我们一起找个具体的做法。':'不用先做识别。说一句现在的感受，或者选个表情，都可以开始。'];
}

export function supportPreference(text,previous) {
  if (/^(?:只听我说|先听我说|听我说说|先听我讲|我只想说说|不想听建议|我只想倾诉)[。！!]?$/u.test(text)) return 'listen';
  if (/^(?:想听建议|帮我想办法|给点建议|我想听建议|给个建议|想个办法)[。！!]?$/u.test(text)) return 'ideas';
  return dialoguePreference(text) || previous;
}

export const resemblesKey=text=>/\bsk-[a-z0-9_-]{12,}|(?:MODEL_API_KEY|DEEPSEEK_API_KEY)\s*=/iu.test(text);

// Use the same rule for outgoing requests and the on-screen receipt.
// A sample can only share a controlled, hypothetical label.
export function attachedFeeling({basis,share=true}) {
  if(!share || basis.ignored) return '';
  if(basis.demo) {
    const entry=basis.personal?FEELINGS[basis.personal.key]:MOODS[basis.packet?.combined];
    return entry?.label || '';
  }
  if(!basis.personal && !basis.accepted) return '';
  const label=activeMood(basis)?.label || '';
  return resemblesKey(label)?'':label;
}

// Only the confirmed label and response style can accompany a personal turn.
// No source packets, channel scores, sample transcripts or identifying profile fields.
export function chatPayload({basis,selected,stage,preference,recent,text,step='',context='',share=true}) {
  if (basis.demo || basis.packet?.source==='demo') throw Error('样例对话仅在本机进行。');
  const label=attachedFeeling({basis,share});
  const situation=[label ? '本人确认的当前感受为“'+label+'”。' : '', context.slice(-400)].filter(Boolean).join(' ');
  return {text,phase:stage==='active'?'running':'choose',activity:stage==='active'?selected:null,
    situation,step:step.slice(0,500),recent:recent.slice(-6).map(({role,text})=>({role,text:text.slice(0,1000)})),
    preference:share?preference:'open',canAskMusic:false};
}

// A separately authorized desktop sample shares a hypothetical, controlled label.
// Do not repurpose its packet, initial chat, personal profile or free-form notes.
export function demoPayload(args,consented=false) {
  const {basis}=args;
  if(!consented || !basis.demo || basis.packet?.source!=='demo') throw Error('本条演示尚未授权。');
  const payload=chatPayload({...args,basis:contextFor()});
  const label=attachedFeeling(args);
  payload.situation='本轮为虚构练习。'+(label?'设想此刻的感受为「'+label+'」。':'')+payload.situation;
  return payload;
}

export const stylePreference=profile=>({listen:'listen',practical:'ideas'}[profile?.style] || 'open');
export function activityCommand(text,stage,paused=false) {
  const phrase=text.normalize('NFKC').trim().replace(/[。!]+$/u,'');
  if(stage==='ready' && /^(?:好[, ]?)?(?:开始|开始调节|开始练习|现在开始)(?:吧)?$/u.test(phrase)) return {action:'start'};
  if(stage!=='active') return null;
  if(/^(?:请|帮我)?(?:换一?首(?:歌|音乐|曲子)?|下一首)(?:吧)?$/u.test(phrase)) return {action:'choose',activity:'break'};
  if(/^(?:请|先)?(?:停止|停止活动|停下|结束练习|停一下)(?:吧)?$/u.test(phrase)) return {action:'stop'};
  if(/^(?:复测|结束|结束调节|去复测)$/u.test(phrase)) return {action:'finish'};
  if(/^(?:再放一次|重新播放|恢复声音|打开声音)$/u.test(phrase)) return {action:'replay'};
  if(paused && /^(?:恢复|继续|继续任务|继续计时)$/u.test(phrase)) return {action:'resume'};
  if(phrase==='下一步') return {action:'next'};
  return null;
}

// These are explicitly labelled, deterministic prompts for use without the model.
export function guidedResponse({text,basis,profile,preference,turn,reported,selected,stage}) {
  const current=activeMood(basis);
  const subject=profile?.interests?.split(/[、,，。\n]/u).find(s=>s.trim())?.trim().slice(0,20);
  const scene=/答辩|上台|演讲|演示|汇报/u.test(text)?'presentation':
    /考试|复习|作业|上课|学习/u.test(text)?'study':
    /吵架|误会|朋友|父母|室友/u.test(text)?'relationship':
    /工作|上班|项目|加班/u.test(text)?'work':profile?.scene;
  const reflect={presentation:'想到上台这件事，最牵挂的是开场，还是之后的提问？',
    study:'最近的学习里，哪一小段最让你费心？',relationship:'那一刻，你最希望对方听懂什么？',
    work:'你更想说说任务本身，还是和人配合时的感受？',rest:'这会儿，你最希望给自己留点时间做什么？'};
  const smallStep={presentation:'试着只练第一句开场白。用一句话说出“我想解决什么问题”，说完就可以停。',
    study:'先选一道题，只看题目，把已知的条件圈出来就好。',
    relationship:'可以试着写一句“刚刚发生了什么，我当时有什么感受”。先留给自己看就好。',
    work:'从眼前的任务里挑一件，写下一个五分钟内能做的动作。',rest:'如果方便，可以把手边的东西放下，给自己留半分钟。'};
  const own=reported?(basis.packet?'谢谢你告诉我。我们按你说的「'+current.label+'」来 '+current.emoji+'。':
    '听起来，你感到'+current.label+' '+current.emoji+'。'):'';
  if(/^(?:嗨|你好|在吗|哈喽|hello|hi)[！!。？?]*$/iu.test(text)) return '我在。你想先说说现在的心情，还是一起试个小练习？';
  if(/^(?:多谢|谢谢|谢谢你|感谢)[！!。]*$/u.test(text)) return '不客气。愿意的话，可以留一句话给现在的自己。';
  if(/为什么.*(?:推荐|判断|认为|觉得)|(?:识别|判断).*(?:依据|结果)/u.test(text)) {
    const prefix=basis.packet&&!basis.ignored?'原片段里，'+(evidenceText(basis.packet)||'单通道线索不足')+'，融合结果是'+(MOODS[basis.packet.combined]?.label||'暂缓判断')+'。':'';
    const suggestion=suggested(basis,profile);
    return prefix+(basis.personal?'本次以你说的「'+current.label+'」为准。':'')+'建议「'+METHODS[suggestion.activity]+'」。'+suggestion.explanation;
  }
  if(preference==='listen') {
    if(supportPreference(text,'open')==='listen') return own+'好，我听着。按你自己的顺序慢慢说就好。';
    return own+([current?.hint || reflect[scene] || '你愿意从刚才的哪一刻开始说？',
      '我在听。那一刻你心里还闪过什么念头？','可以慢慢说，暂时不用想怎么解决。'][turn%3]);
  }
  if(stage==='active') return own+'这一步可以按你的节奏来。需要的话可以说“停止活动”，也可以先聊一聊。';
  if(preference==='ideas' || /办法|建议|怎么办|怎么做|怎么调整/u.test(text)) {
    if(smallStep[scene]) return own+smallStep[scene];
    return own+(subject?'你提过喜欢「'+subject+'」。要不要给它留一小段时间？':'可以先试试「'+METHODS[selected]+'」。')+
      (selected==='task_split'?'只写下你最想开始的一件事。':selected==='break'?'把手头的事放一下，留一点安静的时间。':'从看一眼身旁物品的颜色开始。');
  }
  if(reported) return own+(reflect[scene] || current.hint);
  if(reflect[scene] && turn%2===0) return reflect[scene];
  if(subject && turn%3===2) return '你提过喜欢「'+subject+'」。现在更想给它留点时间，还是想继续说说刚才的事？';
  return ['这件事里，你最想被理解的是哪一点？','如果只说一个瞬间，你会先想到什么？',
    '你想再聊一会儿，还是一起找件现在能做的小事？'][turn%3];
}
