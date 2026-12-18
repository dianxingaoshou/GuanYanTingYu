# 音频署名

五首完整器乐作品均出自 Kevin MacLeod（incompetech.com）。随包版本由作者提供的 MP3 转为 Ogg Vorbis。试听从第 12 秒开始播放 5 秒，正式播放从曲首开始。[CC BY 4.0 授权](https://creativecommons.org/licenses/by/4.0/)

| 作品 | 文件 | 来源 |
| --- | --- | --- |
| Meditation Impromptu 02 | meditation-impromptu-02.ogg | [作者曲目页](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100162) |
| Windswept | windswept.ogg | [作者曲目页](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100757) |
| Carefree | carefree.ogg | [作者曲目页](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400037) |
| Bossa Antigua | bossa-antigua.ogg | [作者曲目页](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1700069) |
| Dream Culture | dream-culture.ogg | [作者曲目页](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1300046) |

三段引导采用项目原创台词。制作时使用 Qwen3-TTS 1.7B CustomVoice 的 Serena 预设女声在本机整段合成，以语气指令控制邀请、提问和安抚收尾的表达。应用仅分发离线音频成品。[台词](../guidance.js) · [模型说明](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice) · [制作工具](https://github.com/CrispStrobe/CrispASR)

后续改词时，用同一个音色按整段重新制作。配音方向为「像一位熟悉的姐姐在身旁聊天。开头的邀请带一点笑意，提问时自然扬起语调，给对方留一点回应的时间，收尾放轻」。生成后对照屏幕文字检查，尤其留意语气词和身体动作。

对话开场、自评和复测常用提问沿用 Serena 音色与上述制作方式。文案见[对话模块](../dialogue.js)，音频文件名以 `dialogue-` 开头。

沉浸陪伴中的答辩发言 `voice-example.wav` 为合成样例。离线演示用三段本机 Serena 录音对应自然聊聊、先听我说和给点建议，文件名以 `sample-` 开头，台词见[对话模块](../dialogue.js)中的 `sampleLines`。离线模式回放预先计算的声音和文字结果，不开启麦克风。
