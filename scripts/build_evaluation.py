"""Produce a single-file, offline report from checked, non-identifying results."""
from emotion_assistant.evaluation import load_benchmark
from emotion_assistant.paths import ROOT
from emotion_assistant.research_view import document


def build():
    target = ROOT / "答辩材料" / "观颜听语-算法评估.html"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(document("lab", load_benchmark(), desktop=False), encoding="utf-8", newline="\n")
    print(target.name, target.stat().st_size)


if __name__ == "__main__":
    build()
