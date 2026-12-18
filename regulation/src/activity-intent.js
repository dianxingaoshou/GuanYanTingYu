const quotedText = /“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"]*"|'[^']*'/gu;

function directClauses(text = '') {
  // 保留占位符，避免删掉引语后把引语说明拼成用户自己的指令。
  return text.normalize('NFKC').replace(quotedText, '�')
    .split(/[。！？!?；;\n]/u)
    .flatMap(sentence => {
      const value = sentence.trim();
      // 保留一个条件或引用句的完整语义，避免把后半句当成独立指令。
      if (/^(?:(?:我|你|他|她)(?:刚才)?说[,:，：]|(?:如果|假如|要是|万一|比如|例如|假设|像是|遇到))/u.test(value)) return [];
      return value.split(/[,，]/u).map(clause => clause.trim());
    });
}

const stopCommand = /^(?:那就|现在|请|麻烦你|帮我|我想|我要|先|马上|立即|可以|能不能|能|就)*(?:停(?:止|下|一下)(?:来)?|结束)(?:一下)?(?:(?:当前|这个|这次|本次|这项)(?:活动|练习|引导|休息)|(?:活动|练习|引导))?(?:了|吧|好吗|吗)?$/u;
const stopParticipation = /^(?:我)?(?:现在)?(?:不想(?:再|继续)?做了|不想继续(?:了|做了)?|不做了|不要(?:再)?继续(?:了)?|别(?:再)?继续(?:了)?|到此为止)$/u;
const directDiscomfort = /^(?:(?:我)?(?:现在)?(?:有点|有些|有一点|很|太)?(?:不舒服|难受)|(?:这(?:个|段|种|项|次)?|刚才的|目前的|现在的)?(?:声音|音乐|背景声|语音|活动|练习|引导|步骤)(?:听着|做着|让我|使我)(?:有点|有些|很|太)?(?:不舒服|难受))(?:了|啊|呀)?$/u;

export function stopFeedbackReason(text) {
  const clauses = directClauses(text);
  if (clauses.some(clause => directDiscomfort.test(clause))) return 'uncomfortable';
  return clauses.some(clause => stopCommand.test(clause) || stopParticipation.test(clause)) ? 'feedback_stop' : null;
}

const quietRest = /^(?:我)?(?:现在)?(?:只(?:是)?(?:想(?:要)?|要)|想(?:要)?|就想|就要|就|请让我|让我|请|还是想|换成|改成)?(?:先)?(?:安静(?:地)?(?:休息|坐|待|呆)?|静静(?:地)?(?:休息|坐|待|呆)?|静坐|什么都不做|什么都不用做)(?:一下|一会儿?|一阵|[零一二两三四五六七八九十\d]+\s*(?:分钟|秒))?(?:吧|就好|就行|即可)?$/u;
const noSound = /^(?:我)?(?:现在)?(?:请|麻烦|帮我)?(?:(?:请)?(?:把)?(?:背景声|背景音乐|声音|音乐|音频)(?:先)?(?:关掉|关了|关闭|停掉)|(?:关掉|关闭|停掉)(?:背景声|背景音乐|声音|音乐|音频)|(?:不要|不想听|不想要|不需要|别播|别放|不用播|不用放)(?:任何|再放|播放|放)?(?:背景声|背景音乐|声音|音乐|音频|人声以外的声音)|(?:不想听|不要听)(?:任何)?东西)(?:吧|了|就好)?$/u;
export function requestsMusicOff(clause) {
  return noSound.test(clause) || /^(?:先)?(?:别|不要|不用)(?:再)?(?:放|播)(?:了|音乐)?(?:吧)?$/u.test(clause);
}
const requestSound = /^(?:我)?(?:现在)?(?:但(?:是)?)?(?:请|想|要|可以|先)*(?:改播|换成|改成|换个|播放|打开|开点|来点|听听|听点|听一下|听|试试|试一下)[^、，,。]{0,10}(?:钢琴|吉他|弦乐|尤克里里|巴萨诺瓦|爵士|欢快|舒缓|慢拍|音乐|声音|音频)/u;
const rejectQuiet = /^(?:我)?(?:现在)?(?:不是|不想|不需要|不要)(?:只想|只要|只是|只|再)?(?:继续)?(?:安静休息|安静坐|纯休息)/u;

function quietChoice(text) {
  for (const clause of directClauses(text).reverse()) {
    if (requestSound.test(clause) || rejectQuiet.test(clause)) return false;
    if (quietRest.test(clause) || noSound.test(clause)) return true;
  }
  return undefined;
}

export function quietRestPlan(context, feedback = '') {
  if (context.activity !== 'break') return null;
  const quiet = quietChoice(feedback) ?? quietChoice(context.preference) ?? quietChoice(context.situation);
  if (!quiet) return null;

  return {
    activity: 'break',
    mediaId: 'quiet',
    reason: '按你的要求，留一段安静的休息时间。',
    steps: [{
      title: '安静休息',
      text: '这段时间可以什么都不做。桌面倒计时会显示剩余时间，你可以随时结束。'
    }]
  };
}
