"""Build the local A4 speaker card with ReportLab and Microsoft YaHei."""
from pathlib import Path
import os

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

from emotion_assistant.demo_catalog import load_catalog
from emotion_assistant.observation import TONE
from emotion_assistant.paths import ROOT

INK, GREEN, TEXT, MUTED, LINE = "#153B34", "#1B705D", "#1F3833", "#4B675F", "#DAE6E0"
COLORS = {"negative":"#A04E2C", "neutral":"#3F6283", "positive":"#16705A"}
# Observed separately on the original desktop with automatic transcription.
# These are documentation only. Never feed them to the recognition engine.
CHECKS = {
    "video_0053_0049": ("negative", "文本改变整段结论"),
    "video_0001_0009": ("neutral", "3.75 秒时转为中性"),
    "aqgy5_0017_00035": ("positive", "展示任务拆解陪练"),
    "sample_00001916": ("positive", "比较两种文字输入"),
    "test2_00018": ("negative", "声音线索暂缓判断"),
    "test1_00003": ("negative", "复核改变教师初判"),
}
CUES = [
    ("00", "播放「入伏之前」", "这段视频来自我的 C2 实测。波形取自原声，右边的表情和分数随播放进度更新。"),
    ("10", "等到「整段实测」", "只听声音和只看画面时都偏正向，只看文字时偏负向。C2 最终判断为偏负向。"),
    ("20", "打开「实测对照」", "请看第一行与最后一行。同一条视频去掉文字后，判断转为偏正向。"),
    ("30", "点「一键调节与复测」，输入「我其实很紧张」", "偏负向原本推荐声音休息。告诉小观我很紧张后，推荐改为感官引导，原识别结果仍保留。"),
    ("40", "改选「声音休息」，填自评，开始练习", "也能在档案中选偏好的回应方式和音乐。播放时可以说“换一首”，或点「结束并复测」。"),
    ("50", "选分数和反馈表情，查看前后对比", "前后变化来自现场填写的两次自评。跳过其中一次就不计算差值，演示不写个人档案。"),
]


def build():
    clips, errors = load_catalog()
    if errors or len(clips) != 6:
        raise ValueError("请先核验六条实测样例")
    for name, file in (("Body", "msyh.ttc"), ("Bold", "msyhbd.ttc")):
        font = Path(os.environ["WINDIR"]) / "Fonts" / file
        pdfmetrics.registerFont(TTFont(name, str(font), subfontIndex=0))
    directory = ROOT / "答辩材料"
    directory.mkdir(exist_ok=True)
    tmp = directory / "答辩速查.pdf.tmp"
    pdf = Canvas(str(tmp), pagesize=A4, pageCompression=1)
    pdf.setTitle("观颜听语 | 一分钟答辩速查")
    pdf.setAuthor("观颜听语")
    width, height = A4
    left, right = 34, width-34

    def text(x, top, value, size=10, color=TEXT, bold=False, align="left", limit=None):
        name = "Bold" if bold else "Body"
        w = pdfmetrics.stringWidth(value, name, size)
        if limit and w > limit:
            raise ValueError(f"{w:.1f} > {limit} for {value}")
        x -= w * {"left":0, "center":.5, "right":1}[align]
        assert 0 < x < x+w < width and 0 < top < height
        pdf.setFont(name,size)
        pdf.setFillColor(HexColor(color))
        pdf.drawString(x,height-top,value)

    def line(x1,y1,x2,y2,color=LINE,thick=.65):
        pdf.setStrokeColor(HexColor(color))
        pdf.setLineWidth(thick)
        pdf.line(x1,height-y1,x2,height-y2)

    def rect(x,y,w,h,color,radius=0):
        pdf.setFillColor(HexColor(color))
        pdf.roundRect(x,height-y-h,w,h,radius,stroke=0,fill=1)

    rect(left,31,36,36,INK,10)
    pdf.setLineCap(1)
    for i,length in enumerate([5,13,21,11,6]):
        line(42+i*5,49-length/2,42+i*5,49+length/2,"#F5C677" if i==2 else "#EFFBF4",1.9)
    text(82,49,"观颜听语",20,INK,True)
    text(82,66,"基于音视频多模态的情绪量化与自适应调节系统",10,MUTED)
    text(right,47,"答辩速查",14,GREEN,True,"right")
    text(right,65,"首页  /  演示中心",9,MUTED,False,"right")
    line(left,82,right,82,INK,1.1)

    text(left,107,"一分钟怎么讲",15,INK,True)
    text(right,107,"双击「答辩演示.cmd」直达，先试音再全屏",9.5,MUTED,False,"right")
    line(51,132,51,338,"#B3CDC1",1.15)
    for i,(stamp,action,script) in enumerate(CUES):
        top=133+41*i
        rect(left,top-11,35,16,"#E7F3ED",4)
        text(51.5,top+0.4,stamp+" 秒",8.6,GREEN,True,"center")
        text(82,top,action,10.8,INK,True)
        text(82,top+16,script,9.85,TEXT,limit=right-82)

    line(left,372,right,372)
    text(left,397,"六条样例怎么选",15,INK,True)
    text(right,397,"前三条分别展示负向、中性和正向，点「换一组」看其余三条",9,MUTED,False,"right")
    rect(left,410,right-left,23,"#E5F1EB",4)
    cols=[44,147,215,301,389,451]
    for i,label in enumerate(["实测样例","时长","整段 C2","去掉文字","本机重算","适合讲解"]):
        text(cols[i],425,label,9.1,INK,True,"left" if i in (0,5) else "center")
    for i,clip in enumerate(clips):
        y=449+23*i
        label=clip.final["label"]
        without=clip.comparisons["no_text"]["label"]
        rerun, key=CHECKS[clip.path.stem]
        if i%2:
            rect(left,y-16,right-left,23,"#F6F9F7")
        text(cols[0],y,clip.title,9.8,INK,True)
        text(cols[1],y,f"{clip.duration/1000:.1f} 秒",9.3,MUTED,align="center")
        for col, value in enumerate((label, without, rerun),2):
            text(cols[col],y,TONE[value],9.6,COLORS[value],col==2,"center")
        text(cols[5],y,key,9.4,TEXT,limit=right-cols[5])
    line(left,572,right,572)
    text(left,589,"原实验使用参考文字。本机重算使用自动转写，「一次选择」和「微笑的眼睛」两条的结论有差异。",9,MUTED,limit=right-left)

    text(left,619,"被问到时怎么答",15,INK,True)
    questions=[
        ("现在是现场推理吗？","分段用截至该点的音视频预先推理，整段取自原实验。点「本机重算」现场跑模型。"),
        ("为什么不按多数投票？","三路条形图用于解释。C2 综合 Light-MER、冻结分类头和教师模型，按规则复核。"),
        ("62.6% 代表什么？","是首条样例中分类头和教师模型对负向类别的平均分，不能当作自评或准确率。"),
        ("小观怎样听和说？","本机 C2 分析声音和文字。联网时按授权附带本句线索，DeepSeek 回答，Serena 朗读。"),
        ("复测能说明什么？","比较活动前后的困扰自评。录屏里的 6 分和 4 分由演示者点选，不能推断疗效。"),
    ]
    for i,(question,answer) in enumerate(questions):
        y=641+20*i
        text(left,y,question,9.7,GREEN,True,limit=111)
        text(151,y,answer,9.55,TEXT,limit=right-151)
    rect(left,740,right-left,46,"#EDF5F0",8)
    text(46,758,"空格   播放或暂停       左右键   切换时间点       0.5×   慢放讲解       Esc   退出全屏",9.7,INK,True)
    text(46,776,"「演示中心 → 语音实测」播放离线短片。「直接聊聊 → 语音对话 → 用样例试一句」现场体验。",9.05,MUTED,limit=right-58)
    text(left,808,"CH-SIMS v2  /  MER 2023     ·     本地实测样例，仅用于课堂演示",8.7,MUTED)
    text(right,808,"01   /   01",8.7,MUTED,True,"right")
    pdf.showPage()
    pdf.save()
    tmp.replace(directory / "答辩速查.pdf")


if __name__ == "__main__":
    build()
