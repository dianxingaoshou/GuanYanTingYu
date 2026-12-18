import assert from 'node:assert/strict';
import test from 'node:test';
import {AudioPlayer,bundledSpeech,chineseVoices} from '../src/audio.js';
import {dialogueLines,sampleLines} from '../src/dialogue.js';
import {readFileSync} from 'node:fs';
import {speechText,voiceCommand,voiceMode} from '../src/reply-voice.js';

test('the three spoken example replies use bundled recordings only for exact matches',()=>{
  assert.deepEqual(Object.keys(sampleLines).sort(),['ideas','listen','open']);
  for(const [key,line] of Object.entries(sampleLines)) {
    const name=bundledSpeech(speechText(line));
    assert.equal(name,'sample-'+key);
    const file=readFileSync(new URL('../src/media/'+name+'.ogg',import.meta.url));
    assert.equal(file.toString('ascii',0,4),'OggS');
    assert.equal(bundledSpeech('修改'+line),null);
  }
});

test('read only reply text, retaining Chinese sentence boundaries and meaningful numbers',()=>{
  assert.equal(speechText('  **紧张** 😟。先想好第 1 个问题。  '),'紧张。先想好第 1 个问题。');
  assert.equal(speechText('😮‍💨 先歇一会儿。'),'先歇一会儿。');
  assert.equal(speechText('😔'),'');
  assert.equal(speechText('[练习](https://example.com/help)和建议。'),'练习和建议。');
  assert.equal(bundledSpeech(speechText(dialogueLines.review)),'dialogue-review');
  assert.equal(bundledSpeech(speechText(dialogueLines.helpful)),'dialogue-helpful');
});

test('demo, local profile, historic replays and direct DeepSeek replies never use shared TTS',()=>{
  const shared={cloud:true,voiceMode:'gateway'};
  assert.equal(voiceMode({settings:shared}),'system');
  assert.equal(voiceMode({settings:shared,sharedReply:true}),'gateway');
  assert.equal(voiceMode({settings:shared,sharedReply:true,demo:true}),'system');
  assert.equal(voiceMode({settings:shared,sharedReply:true,voiceName:'my local voice'}),'system');
  assert.equal(voiceMode({settings:{...shared,cloud:false},sharedReply:true}),'system');
  assert.equal(voiceMode({settings:{voiceMode:'local'}}),'local');
  assert.equal(voiceMode({settings:{voiceMode:'local'},demo:true}),'system');
  assert.equal(voiceMode({}),'system');
});

test('voice commands are local and do not replace exercise or conversational intent',()=>{
  assert.equal(voiceCommand('再说一遍。'),'replay');
  assert.equal(voiceCommand('只看文字'),'off');
  assert.equal(voiceCommand('打开朗读！'),'on');
  assert.equal(voiceCommand('停止朗读'),'stop');
  for(const text of ['他叫我再说一遍','为什么要关闭自动朗读？','暂停音乐','换一首','关闭声音','开始']) {
    assert.equal(voiceCommand(text),null);
  }
});

function fakeVoices(t) {
  const saved={speechSynthesis:globalThis.speechSynthesis,SpeechSynthesisUtterance:globalThis.SpeechSynthesisUtterance};
  const played=[];
  globalThis.speechSynthesis={
    getVoices:()=>[
      {lang:'zh-CN',name:'cloud',localService:false},
      {lang:'en',name:'local EN',localService:true},
      {lang:'zh-HK',name:'local HK',localService:true},
      {lang:'zh-CN',name:'local CN',localService:true},
      {lang:'zh-CN',name:'second CN',localService:true}],
    cancel(){},speak:u=>{played.push(u);u.onstart();}
  };
  globalThis.SpeechSynthesisUtterance=class {constructor(text){this.text=text;}};
  t.after(()=>Object.assign(globalThis,saved));
  return played;
}

test('voice selection and volume apply to local Mandarin only, end callback runs once',async t=>{
  const played=fakeVoices(t),results=[];
  assert.deepEqual(chineseVoices().map(v=>v.name),['local CN','second CN','local HK']);
  const player=new AudioPlayer(()=>{});
  player.setVolume(.65);
  assert.equal(await player.speak('先休息一下。',{voiceName:'second CN',finished:e=>results.push(e)}),'system');
  assert.equal(played[0].voice.name,'second CN');
  assert.equal(played[0].volume,.65);
  played[0].onend();
  assert.deepEqual(results,['']);
});

test('cancelling during a pause or after a late gateway response keeps the next utterance intact',async t=>{
  const played=fakeVoices(t),done=[];
  let resume;
  const player=new AudioPlayer(()=>{},()=>new Promise(r=>{resume=r;}));
  const remote=player.speak('第一条。',{mode:'gateway',finished:()=>done.push('late')});
  player.stop();
  resume({mime:'audio/wav',audio:'dummy'});
  assert.equal(await remote,false);
  await player.speak('第二条。还有一句。',{finished:()=>done.push('old')});
  played[0].onend();
  player.stop();
  await player.speak('只听这一句。',{finished:()=>done.push('new')});
  played[0].onend();
  played[1].onend();
  await new Promise(r=>setTimeout(r,460));
  assert.deepEqual(played.map(u=>u.text),['第二条。','只听这一句。']);
  assert.deepEqual(done,['new']);
});

test('unavailable local speech server falls back to installed local voice only',async t=>{
  const played=fakeVoices(t),status=[];
  const player=new AudioPlayer(line=>status.push(line),async()=>{throw Error('offline');});
  assert.equal(await player.speak('今天先休息一下。',{mode:'local'}),'system');
  assert.equal(played[0].voice.name,'local CN');
  assert.ok(status.some(s=>s.includes('本机 Serena')&&s.includes('暂不可用')));
  player.stop();
});
