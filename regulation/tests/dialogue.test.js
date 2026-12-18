import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptsSuggestion, dialoguePreference, dialogueRequest, dialogueResult, explicitTopicChange, localDialogue, playingMusicReply, topicChangeRequest} from '../src/dialogue.js';

test('播放中的澄清区分音量、关声、维持原样和继续倾诉',()=>{
  for (const text of ['这首挺好，可我现在看公式，脑子更乱了。','这段旋律让我分心']) {
    assert.equal(playingMusicReply(text,'available')?.action,'ask_music',text);
    assert.equal(playingMusicReply(text,'playing'),null);
  }
  for (const text of ['这个公式我看了三遍还是没懂，真烦','隔壁的音乐太吵','不是音乐让我分心','这首并没有让我走神','老师说「这首让我走神」']) {
    assert.equal(playingMusicReply(text,'available'),null,text);
  }
  for (const [text, action] of [
    ['小点声吧','volume_down'],['音乐小点，别关','volume_down'],['别关，小声点就好','volume_down'],
    ['先关了，我想安静看会儿','mute'],['就这么放着吧，我只是看不懂这道题，有点烦','keep_listening'],
    ['嗯','keep_music'],['不用了','keep_music'],['小点声，算了',undefined],['如果先关了呢',undefined],
    ['音乐关了吗？',undefined],['先关了，等下，先别动',undefined]
  ]) assert.equal(playingMusicReply(text,'pending')?.action,action,text);
});

test('序号只解释当前音乐问题，后说的明确选择优先',()=>{
  for (const [text, expected] of [['第一个','volume_down'],['那就第二个吧','mute'],['第3项','keep_music'],
    ['第二个……算了，别关，小声点就好','volume_down'],['能把声音调小一点吗？','volume_down']]) {
    assert.equal(playingMusicReply(text,'pending')?.action,expected,text);
  }
  for (const text of ['嗯，是第二个吗？','不是第二个','他说「第二个」','第二个还是第一个','第四个']) {
    assert.equal(playingMusicReply(text,'pending'),null,text);
  }
  assert.equal(playingMusicReply('那就第二个吧','playing'),null);
});

test('音乐归因随分句更新，并保留明确的关声要求',()=>{
  for (const text of ['音乐没问题，是公式让我分心','歌没影响我，是公式太绕','这首挺好，是题目让我走神']) {
    assert.equal(playingMusicReply(text,'available'),null,text);
  }
  for (const text of ['公式本来就难，这首歌又让我更难集中','公式本来就绕，这段伴奏又让我跟丢了','之前音乐没问题，现在这首太吵']) {
    assert.equal(playingMusicReply(text,'available')?.action,'ask_music',text);
  }
  assert.equal(playingMusicReply('音乐没问题，不过现在还是帮我关了吧','available')?.action,'mute');
});

test('云端仅在桌面允许且音乐播放时可请求澄清，不能选定操作',()=>{
  const request={phase:'running',activity:'break',canAskMusic:true,text:'耳边这段一直打断我的思路',recent:[]};
  const raw={action:'ask_music',reply:'我替你关了。'};
  assert.match(dialogueResult(raw,dialogueRequest(request)).reply,/调轻/);
  for (const changes of [{preference:'listen'},{activity:'task_split'},{phase:'choose'},{canAskMusic:false}]) {
    assert.throws(()=>dialogueResult(raw,dialogueRequest({...request,...changes})));
  }
});

test('口语播控接受末句请求与礼貌问句，复测中可重新点播',()=>{
  for (const text of ['作业写得有点烦，给我放点音乐吧','能给我放点音乐吗？','帮我放首轻音乐吧','我不想打分，来点音乐听听']) {
    for (const phase of ['choose','running','review_score','review_help','review_goal']) {
      assert.equal(localDialogue(text,phase,'break')?.activity,'break',text);
    }
  }
  for (const text of ['先别放了','把音乐关了吧','请帮我把音乐关掉','能把音乐关了吗？']) {
    assert.equal(localDialogue(text,'running','break')?.action,'mute',text);
  }
  for (const text of ['如果烦了，给我放点音乐','我在想要是困了，放点音乐','室友说，放点音乐','来点音乐，算了','音乐关了吗？','不要把音乐关掉']) {
    assert.equal(localDialogue(text,'running','break'),null,text);
  }
});

test('提议的口语同意明确指向当前活动，拒绝与条件都不触发',()=>{
  assert.equal(acceptsSuggestion('可以啊，就听这个吧','break'),true);
  for (const text of ['可以啊，但现在别播','如果我说可以呢','我不是说可以','听这个吗？']) {
    assert.equal(acceptsSuggestion(text,'break'),false);
  }
  assert.equal(acceptsSuggestion('就听这个吧','task_split'),false);
});

test('模型的聊天文字不能代替播放器的操作回执',()=>{
  for (const reply of ['好，已经关掉了。','好，音乐关掉，安静一会儿。','音乐已经关闭。']) {
    const result=dialogueResult({action:'support',reply},{phase:'running',activity:'break'});
    assert.match(result.reply,/你可以告诉我/);
  }
});

test('明确点播在本机执行，讨论或拒绝音乐时不触发播放',()=>{
  for (const [text,mediaId] of [['来点音乐听一听',undefined],['给我放点音乐吧',undefined],
    ['来电音乐听听',undefined],['放首欢快的','carefree'],['换成舒缓的钢琴曲','piano'],['安静休息','quiet']]) {
    assert.deepEqual(localDialogue(text,'choose'),{action:'choose',activity:'break',mediaId});
  }
  for (const text of ['先别放音乐','如果放首欢快的会怎么样','他说「来点音乐听一听」','听钢琴和写作业哪个更好','放音乐还是做注意力练习','听我说']) {
    assert.equal(localDialogue(text,'choose'),null);
  }
});

test('本地对话区分选曲、停止、完成和不确定的表达',()=>{
  assert.deepEqual(localDialogue('我想先听点欢快的','running','task_split'),
    {action:'choose',activity:'break',mediaId:'carefree'});
  assert.equal(localDialogue('关音乐','running','break').action,'mute');
  assert.equal(localDialogue('停一下','running','break').action,'stop');
  assert.equal(localDialogue('我完成了这一步','running','task_split').action,'next');
  assert.equal(localDialogue('我想先暂停','running','task_split').action,'pause');
  assert.equal(localDialogue('如果我说「停一下」，会怎么样？','running','break'),null);
  assert.equal(localDialogue('我不想听欢快的音乐','choose'),null);
  assert.equal(localDialogue('我可能还没做完','running','task_split'),null);
});

test('显式搁置旧话题保留新话题和其中的否定，倾听偏好可以再改口',()=>{
  assert.equal(explicitTopicChange('实验报告先不管了，我感觉健身好累，但是健身又很好，我该怎么办'),
    '我感觉健身好累，但是健身又很好，我该怎么办');
  assert.equal(explicitTopicChange('我不想健身，实验报告的问题先放到一边'),'我不想健身');
  assert.equal(explicitTopicChange('报告先不聊了'),'');
  assert.equal(explicitTopicChange('如果报告先放一边，会怎样？'),null);
  assert.equal(explicitTopicChange('我不是因为报告没写完，是刚才开会的事'),'刚才开会的事');
  assert.equal(dialoguePreference('我就想吐槽一下，先别给建议'),'listen');
  assert.equal(dialoguePreference('我主要是练完太累了，帮我想个办法'),'ideas');
  assert.equal(dialoguePreference('我该怎么办'),'ideas');
  assert.equal(localDialogue('回到刚才的实验报告','choose').taskHint,'报告');
});

test('搁置旧话题时带着当前活动指令，按指令执行而不是换话题并暂停任务',()=>{
  // 换话题会暂停正在进行的任务，所以「先不管了 + 针对这一步的指令」必须优先当指令。
  for (const text of ['这一步先不管了，帮我缩小一点','这一步先不管了，再小一点','这个先不管了，步骤还是太大了']) {
    const request = topicChangeRequest(text,'running','task_split');
    assert.equal(request.topic,null,text);
    assert.equal(request.followUp?.action,'adjust',text);
    if (request.followUp.text) assert.match(request.followUp.text,/小一点|太大/,text);
  }
  assert.equal(topicChangeRequest('这一步先不管了，跳过这一步','running','task_split').followUp?.action,'skip');
  assert.equal(topicChangeRequest('先把报告放一边，暂停一下','running','task_split').followUp?.action,'pause');
  // 纯换话题仍然生效；音乐点播与换话题一起说时保持原样（换话题 + 播放音乐）。
  assert.equal(topicChangeRequest('实验报告先不管了，我感觉健身好累','running','task_split').topic,'我感觉健身好累');
  const music = topicChangeRequest('实验报告先不管了，放首欢快的','running','task_split');
  assert.equal(music.topic,'放首欢快的');
  assert.equal(music.followUp,null);
  // 没有正在进行的活动时不把普通话语当成指令。
  assert.equal(topicChangeRequest('报告先不管了，帮我缩小一点','choose',null).topic,'帮我缩小一点');
  assert.equal(topicChangeRequest('报告先不管了，帮我缩小一点','choose',null).followUp,null);
});

test('支持性回复独立于活动，换话题或只想聊时过滤模型提出的操作',()=>{
  const input = {phase:'choose',preference:'open'};
  const support = {action:'support',reply:'累和想坚持两边都拉着你。',situation:'觉得健身累',topicChanged:true};
  assert.equal(dialogueResult(support,input).action,'support');
  assert.throws(()=>dialogueResult({...support,situation:''},input));
  const offer = {...support,action:'choose',activity:'task_split'};
  assert.equal(dialogueResult(offer,input).action,'clarify');
  assert.equal(dialogueResult({...offer,topicChanged:false},input).action,'clarify');
  assert.equal(dialogueResult({...offer,topicChanged:false,taskGoal:'选两项方便坚持的运动'},input).action,'choose');
  assert.equal(dialogueResult({...offer,topicChanged:false,taskGoal:'选两项运动'},{...input,preference:'listen'}).action,'clarify');
  assert.equal(dialogueResult({...offer,topicChanged:false,taskGoal:'比较合适的运动方式'},{...input,text:'帮我想个办法',preference:'ideas'}).action,'support');
});

test('对话只接受短期上下文和当前阶段允许的模型动作',()=>{
  const request = {phase:'choose',text:'想听一首',recent:[]};
  const safe = dialogueRequest({...request,rawTranscript:'不应转发的字段'});
  assert.equal(safe.rawTranscript,undefined);
  assert.throws(()=>dialogueRequest({...request,recent:Array(7).fill({role:'user',text:'测试'})}));
  assert.throws(()=>dialogueRequest({...request,recent:[{role:'system',text:'任意指令'}]}));
  assert.throws(()=>dialogueResult({action:'choose',activity:'break',mediaId:'../unknown',reply:'选择了'},safe));
  assert.throws(()=>dialogueResult({action:'next',reply:'自行确认完成'},safe));
  assert.throws(()=>dialogueResult({action:'adjust',reply:'改步骤'},safe));
  assert.equal(dialogueResult({action:'choose',activity:'break',mediaId:'carefree',reply:'想听明快的音乐'},safe).mediaId,'carefree');
});
