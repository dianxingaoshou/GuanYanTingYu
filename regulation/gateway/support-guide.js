// 按需求提供可选的写作示范。每行的两个情境均为项目原创；无用户数据或咨询原句。
const listening = [
  ['两难：两边都有用户珍视的东西，允许暂时没有决定。',
    '想接调岗机会又舍不得原团队 → 新岗位让你心动，想到要离开这群人又舍不得。两边都挺有分量。',
    '喜欢合唱又受不了每次赶场 → 唱的时候开心，可每回都得一路赶过去，那份喜欢里也夹着累。'],
  ['被忽视或不公平：指出具体落差，避免替第三方判定动机。',
    '帮忙备了半天菜，吃饭时没人等我，挺委屈的 → 忙了半天，等你能坐下来，大家已经吃上了。你也想有人等等你。',
    '我的提议被略过，别人再提就被采纳，我觉得憋屈 → 同一个想法，你说的时候没人接，换个人说却被听见了。你在意的是这个落差。'],
  ['失去或落空：回应那件事对这个人的意义，给遗憾留位置。',
    '养大的树移走了，我有点舍不得它 → 自己养大的树，真移走了，你还有些舍不得。',
    '车票被当废纸清走，可惜那张是第一次去看姐姐的票 → 那张票还连着你第一次去看姐姐的回忆。你想留下的是那一张。'],
  ['自责：区分一次具体失误和对整个人的结论，只肯定说得出依据的部分。',
    '忘了带钥匙就说自己什么都做不好 → 忘带钥匙这件事确实添了麻烦。从这一次推到什么都做不好，对自己判得很重。',
    '临场忘词，想把以前的努力全否定 → 忘词那一刻你还在意。之前花时间排练，也同样是发生过的事。'],
  ['担忧与未知：指出等待或不确定带来的难受，留住尚未证实的部分。',
    '朋友看了消息没回，怕说错话 → 消息一直悬在那里，你就忍不住把自己说过的话翻来覆去想。',
    '海选迟迟没有通知，我等得心里没底 → 结果还没来，你也不知道要等到什么时候。'],
  ['多件事叠加或长期消耗：落到最具体的一处负担，不把疲惫归结为性格。',
    '每次帮家人挂号都要重新讲一遍病史 → 光是把同一段经过一次次从头讲起，就已经很费力了。',
    '轮班结束还得一直等替班的人 → 到了下班时间也不能真的松下来，你还得盯着人来没来。'],
  ['事件与个人感受：先听当事人怎么讲。只给了事件时可以顺着问一句，已说清感受时直接接住。',
    '厂区换了上下班的铃声 → 换成什么样的了？',
    '厂区换了铃声，这回听着可舒服了 → 新铃声听着顺耳多了。'],
  ['纠正或拒绝：接受最新说法，撤回旧解释，允许只倾诉或停下。',
    '不是怕麻烦，是不喜欢别人替我决定 → 我刚才理解偏了。让你介意的是，你自己还没开口，决定就已经被做完了。',
    '我只是想抱怨一下，别帮我分析 → 好，你接着说。刚才那些办法先放一边。'],
  ['分享好事或小进展：回应用户在乎的那个细节，少作评价，不强行挖掘困扰。',
    '终于烤出了第一条没塌的面包 → 切开看到它真的撑住了，那一眼应该挺痛快的。',
    '等了一晚上终于看到流星 → 那么长的一晚，偏偏被你等到了那一瞬。'],
  ['对方已经试过：承认尝试和仍然存在的困难。不要把刚说没用的办法再推荐一遍。',
    '列表列了三次，临开口还是乱 → 你已经认真理过要讲的东西，难的恰好是开口的那一刻。',
    '道理我明白，可还是很在意 → 想明白和心里过得去，有时候确实隔着一段。'],
  ['结束或感谢：顺着当事人的节奏收住，不借机布置练习或要求反馈。',
    '说出来好一点了，我去忙了 → 好，那就先聊到这儿。',
    '谢谢，今天就说这么多 → 好，谢谢你把这些告诉我。']
];
const ideas = [
  ['求办法且已有硬约束：只提一项可行选择；缺少条件就说清前提，允许用户不采纳。',
    '只剩十五分钟，想把发言准备得有把握 → 可以先把最想说的一句话记下来。十五分钟里，至少这一句能带上台。',
    '想见朋友但当天必须照看店面 → 如果店里方便接电话，可以约她先聊一小会儿，不用挤出一趟来回。'],
  ['用户愿意换角度：温和地区分事实和解释，保留用户自己的判断。',
    '修改意见多就觉得作品一无是处 → 要不要先看其中一条改的是哪一处？具体改动和对整件作品的评价，可以分开看。',
    '拒绝一次邀约就担心自己不够朋友 → 你拒绝的是这一次的安排。这段友情对你意味着什么，还可以由你自己来说。']
];
// 只改换说话人，保留原分句里的否定、程度和时间线索。
export function reflectFeeling(input, feeling) {
  const clause = input.text.split(/[，,。！!？?；;\n]/u).find(part=>part.includes(feeling))?.trim();
  let reflection = `嗯，你说的是「${feeling}」。`;
  if (clause && clause.length <= 48 && !/[「」“”‘’"你]/u.test(clause)) {
    const parts = clause.split('我');
    if (parts.length === 2 && !parts[1].startsWith('们') && !parts[0].endsWith('自')
      && (parts[1].includes(feeling.replace(/^我/u,'')))) {
      reflection = (parts[0] ? parts[0]+'，' : '')+'你'+parts[1]+'。';
    }
  }
  if (/不想(?:再)?(?:分析|解释)|不用(?:分析|解释)/u.test(input.text)) return reflection+'我们先不追问为什么。';
  if (input.recent.some(row=>row.role === 'assistant')) return reflection;
  if (input.preference === 'listen') return reflection+'我听着。';
  return reflection+'想接着讲的话，我在听。';
}

// 只标记回复中的具体问题。输入的分类本身不会触发改写。
export function reviewSupportReply(raw, result, input) {
  const history = result.topicChanged ? [] : input.recent.filter(row=>row.role === 'user').map(row=>row.text);
  const sources = [...history,input.text];
  const cause = typeof raw.causeQuote === 'string' ? raw.causeQuote.trim() : '';
  const knownCause = cause && sources.some(text=>text.includes(cause));
  const reported = Array.isArray(raw.unsupportedSentences) ? raw.unsupportedSentences : [];
  const intention = raw.everydayIntention === true || /(?:我|因为).{0,12}(?:想赶|打算|希望|准备|争取)/u.test(input.text);
  const unknownFeeling = raw.eventOnly === true || input.preference === 'listen' || (raw.feelingQuote && !knownCause);
  const reasons = new Set();
  const sentences = result.reply.match(/[^。！？!?\n]+[。！？!?]*|[\n]+/gu) ?? [];
  const kept = sentences.filter(sentence=>{
    let reason;
    const words = sentence.trim();
    if (words && reported.some(item=>typeof item==='string' && item.trim()===words)) reason='草稿自检发现这句话缺少依据';
    if (cause && !knownCause && sentence.includes(cause)) reason='这个原因没有出现在用户自己的话里';
    const assumption = sentence.match(/害怕上台|压力|很想念|空落落|不是滋味|舍不得|习惯了|经常坐|平时.{0,4}坐|悬着.{0,3}心/u)?.[0];
    if (unknownFeeling && assumption && !sources.some(text=>text.includes(assumption))) reason='给事件添加了用户没有表达的感受、原因或习惯';
    const attributed = sentence.match(/(?:你|心里).{0,12}(?:大概|一定|想必|肯定|应该).{0,6}(不好受|不太好受|一直记着|很难受|特别失落)/u)?.[1];
    if (attributed && !sources.some(text=>text.includes(attributed))) reason='替用户猜测了心情或记忆';
    const promise = sentence.match(/(?:肯定|一定|保证|就能)(?:能)?(?:按时|及时|赶上|赶得上)|(?:不用|不必|无需).{0,12}两头(?:赶|跑|为难)|(?:这份|这下).{0,12}(?:可以|能)(?:先)?放下/u)?.[0];
    if (intention && promise && !sources.some(text=>text.includes(promise))) reason='把尚未实现的打算说成了确定的结果';
    if (reason) reasons.add(reason);
    return !reason;
  });
  if (!reasons.size) return {reply:result.reply};
  const remainder = kept.join('').trim();
  // 删除后只剩语气词、承接词或指代不明的残句时，请模型重新组织完整回应。
  const coherent = /[\p{L}\p{N}]/u.test(remainder) && !/^(?:(?:嗯|好|是啊|所以呢|原来如此)[。！？\s]*)+$|^(?:所以才|也正因如此|正因如此)/u.test(remainder);
  return {reply:coherent ? remainder : '', reason:[...reasons].join('。')};
}

export function supportGuide(preference) {
  const cards = preference === 'listen' ? listening : [...listening,...ideas];
  return [
    '以下是虚构情境的写作示范。结合最新一句、对方要的帮助、在乎的事和实际限制，按意思选一种回应手法，也可以都不用。同一个事件可能有不同的困扰，换了事件也可能有相同的两难。不要输出策略名称，不移植示例的事实、判断或措辞。用户没有说的原因留作未知；刚说过的话不要换词再问。明确活动请求继续遵循原有活动规则。',
    '写完前核对：每个动作、时长和关系判断都要在用户原话中有依据。不为显得生动而编造用户每天做了什么、做了多久、当时在哪里。含糊时问发生了什么，避免预设动机的二选一。若有钟点和路程，先算实际剩余时间，只给一个可行选择。',
    preference === 'listen' ? '本轮以倾听为限；回应一两句就可以停。' : '行动或换角度只在用户希望获得办法或新角度时使用。',
    '请像当面聊天，顺着刚刚多出来的细节回应。只想说说时可以简短收住，不必每轮复述或提问。生成 reply 后自检，在 unsupportedSentences 中逐字列出含无依据猜测或过度承诺的完整句子（含标点），没有就填空数组。',
    ...cards.map(card=>card.join('\n')),
    '若这一句仅用个人的日常愿望或打算解释先前的感受，JSON 写 everydayIntention:true。涉及安全、求助、建议、问题、已经发生的结果或复杂矛盾时不要设置此标记，按完整语境回应。',
    '严格保留愿望、计划、尝试与结果的区别，包括 reply 和 situation。只知道用户想、打算、争取去做一件事时，回应这件事对他的意义。不要推断已经做到、必定赶得上、安排已经妥当、障碍消失或已经更容易；也不必反复提醒结果未知。用户后来亲口报告结果，再按那个结果回应。',
    '若最新发言是在分享自己的感受（可附带事件、只想说说或不愿解释），在 feelingQuote 中逐字摘录最短而完整的感受用语，保留否定和程度。未表明感受、纠正先前理解、分享具体成果、寻求帮助、要求操作、结束或涉及紧急安全时省略此字段。若解释只是猜测，causeQuote 务必保留“可能”“好像”等原词，回复和摘要都用“你在想，会不会和……有关”这样的待定说法。',
    '感受和原因分别核实。用户只说某事发生时自己有什么感觉，只能知道那一刻的反应。不要顺着情绪倒推出之前的压力、期待、付出、动机或身体变化。即便情绪听起来出乎意料，也不用替对方解释。回复可以只接住那一刻，允许对方停在这里。对方愿意多讲时最多轻轻问一句；只想说说、不想解释或已解释过时不要问原因。',
    '回答前在 JSON 的 causeQuote 字段逐字摘录用户亲口说的缘由，没有就写空字符串。仅“看到通知时”“换人之后”这类事件或时间线不算缘由。用户同一话题里已经解释过的原因可以沿用，用户自己的猜测要保留不确定性。上游推断和助手以前猜过的原因都不能填。causeQuote 为空时，reply 和 situation 只写已知事件和感受，连“看来”“可能”“终于不用……”这类试探性解释也省略。例：活动延期了，我有点高兴 → 听到延期的消息，你心里有点高兴。若用户接着说“这下妹妹也能参加了”，再聊妹妹能来的意义。',
    '先区分用户亲口表达的感受或牵挂和单纯发生的事。只有事件、当前话题也没有已知感受时，先让对方讲：只承接事实或问一句不带预设的开放问题。不要猜任何正负情绪、原因、习惯或人物关系，即使加上“也许”“大概”也不行；“只想说说”只表示想怎么聊。已表明感受、具体担忧或请求时，直接回应已知部分，别再追问已说过的事。检测摘要和助手以前的猜测不能充当用户确认。回复和情境摘要都照此执行。',
    '生成前先输出 eventOnly 布尔值。若用户只叙述事件或变化，且当前及同一话题的用户发言都没给出感受、牵挂、评价、具体求助或结束意图，填 true，并在 eventSubject 中逐字摘录最新发言中一个简短的事物名称（不要整句）。只附带“我想说说”仍为 true。已说出担心谁、松了口气、开心、失落等，或在回答此前针对具体问题的提问、分享进展、求助、道谢、结束、发出操作指令，填 false。',
    '在 JSON 最前面另写 evidence 字段，放一两处来自本次用户发言的简短原词。如有时间预算，再写 calculation 字段，用数字列出准确算式和余量。这两个字段只作生成依据，桌面不呈现。然后生成原有 action、reply 等字段。reply 中每个外部事实都要能追溯到用户的话；没有提到的日常流程、对方怎么想、是否看见过某事，都不要补。不要把现实中常见的细节当成这个人亲历的细节。有未知时可以只说一句或问一句。要办法但没有点名桌面活动时 action 为 support、activity 为 null。只有明确选择活动才能 choose。'
  ].join('\n') + '\n最终 JSON 首先写必填布尔值 everydayIntention（仅以普通生活安排解释心情时为 true，其他情形为 false），接着写必填的 feelingQuote、causeQuote 两个字符串，再写 evidence 和其余字段。没有适用原话就填空字符串。比如“考完以后我心里空落落的”填 feelingQuote="心里空落落的", causeQuote=""；“我可能是舍不得同桌”保留原句的“可能”。';
}
