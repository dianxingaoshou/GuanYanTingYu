"""Assemble only classroom handouts. Never glob private project files."""
from hashlib import file_digest
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZipFile, ZIP_DEFLATED

from emotion_assistant.paths import ROOT


FILES = (
    "答辩速查.pdf", "答辩速查.md",
    "观颜听语-离线互动演示.html", "观颜听语-算法评估.html",
    "观颜听语-研究与陪伴.mp4", "观颜听语-小观讲解版.mp4", "观颜听语-答辩演示.mp4",
    "观颜听语-DeepSeek语音实测.mp4", "观颜听语-DeepSeek语音实测.wav",
    "观颜听语-五套历史评估.pdf", "观颜听语-EmotionTalk评估.pdf",
    "观颜听语-五套历史评估.csv", "观颜听语-EmotionTalk评估.csv",
)


def package():
    directory = ROOT / "答辩材料"
    target = ROOT.parent / "观颜听语-答辩包.zip"
    for name in FILES:
        path = directory / name
        if path.resolve().parent != directory.resolve() or not path.is_file() or not path.stat().st_size:
            raise ValueError(f"缺少已完成的答辩材料 {name}")
    with NamedTemporaryFile(delete=False,dir=target.parent,suffix=".part") as output:
        temp = Path(output.name)
    try:
        with ZipFile(temp, "w", compression=ZIP_DEFLATED, compresslevel=7) as archive:
            for name in FILES:
                archive.write(directory / name, name)
        with ZipFile(temp) as archive:
            if tuple(archive.namelist()) != FILES or archive.testzip() is not None:
                raise ValueError("答辩包目录或校验未通过")
            for name in FILES:
                with archive.open(name) as packaged, (directory/name).open("rb") as original:
                    if file_digest(packaged,"sha256").digest() != file_digest(original,"sha256").digest():
                        raise ValueError(f"内容校验未通过 {name}")
        temp.replace(target)
        print(f"{target.name}   {target.stat().st_size/1e6:.2f} MB   {len(FILES)} verified files")
    finally:
        temp.unlink(missing_ok=True)


if __name__ == "__main__":
    package()
