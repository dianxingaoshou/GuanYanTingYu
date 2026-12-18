"""Frozen decisions, presentation integrity and privacy at the studio boundary."""
from copy import deepcopy
import json
import math
from pathlib import Path
import shutil

import pytest

from emotion_assistant.c2 import LABELS, NAME, ROUTE, classify
from emotion_assistant.demo_catalog import SAMPLES, load_catalog, load_clip
from emotion_assistant.observation import c2_packet, direction, interval_packet
from emotion_assistant.paths import DATA
from emotion_assistant.studio_gateway import contains_observation
from emotion_assistant.studio_store import StudioStore, endpoint


def branch(p=(.8, .1, .1), seen=("audio", "visual", "text")):
    return {"status":"ok", "label":LABELS[p.index(max(p))], "scores":dict(zip(LABELS,p)),
            "used_modalities":list(seen)}


def test_router_and_minimal_summary():
    teacher = branch()
    teacher["per_modality_scores"] = {"audio":branch()["scores"],"visual":branch((.2,.2,.6))["scores"],
                                      "text":branch((.33,.32,.35))["scores"]}
    clip = classify("complete",branch(),branch(),teacher)
    assert clip["route"] == ROUTE and clip["fusion"]["profile"] == NAME
    assert clip["score_source"] == "T" and clip["label"] == "negative"
    clip.update(duration_s=4.25,transcript="private words",path="private path",user="private profile")
    packet = c2_packet(clip)
    assert packet == {"kind":"regulation-observation","schemaVersion":1,"source":"file",
        "start":0,"end":4.25,"audio":"negative","visual":"positive","combined":"negative","conflict":True,
        "recognition":{"model":"C2","modalities":["audio","visual","text"],"text":"uncertain"}}
    assert "private" not in json.dumps(packet)
    assert c2_packet(clip, source="session",start=8,end=10)["start"] == 8
    for change in ({"route":"light_mer_only"},{"status":"error"},{"fusion":{}},{"duration_s":0},
                   {"duration_s":math.nan},{"used_modalities":[]},{"label":None}):
        assert c2_packet({**clip,**change}) is None
    assert c2_packet(clip,start=12,end=10) is None


def test_withheld_channel_is_not_inferred_or_transferred():
    b = branch(seen=("audio","visual"))
    teacher = dict(b, per_modality_scores={"text":b["scores"]})
    clip = classify("no_text",b,b,teacher)
    assert clip["per_modality_scores"] == {}
    assert c2_packet(clip,end=5)["recognition"] == {"model":"C2","modalities":["audio","visual"],"text":"missing"}
    with pytest.raises(ValueError):
        classify("no_text",b,b,branch())
    with pytest.raises(ValueError):
        classify("complete",branch(),b,teacher)
    with pytest.raises(ValueError):
        classify("complete",branch(),branch(),{"status":"error"})
    with pytest.raises(ValueError):
        classify("complete",branch(),branch(),branch((math.inf,.2,.1)))
    missing = {"status":"insufficient_evidence"}
    abstain = classify("complete",branch(),branch(),missing)
    assert abstain["label"] is None and abstain["status"] == "insufficient_evidence"
    assert c2_packet(abstain,end=5) is None


def test_basic_observations_are_not_marked_c2():
    row = {"status":"joint","scores":branch()["scores"],"t_start":10,"t_end":11,"conflict":True}
    packet = interval_packet(row,source="demo")
    assert "recognition" not in packet and packet["combined"] == "uncertain"
    assert direction(None) == "missing"
    assert direction({"positive":math.nan}) == "uncertain"
    assert interval_packet(dict(row,valid=False),source="session") is None
    assert interval_packet(dict(row,decision="abstain"),source="session") is None


requires_samples = pytest.mark.skipif(not (DATA/"demo").is_dir(), reason="Example media not installed")


@requires_samples
def test_all_sealed_decisions_and_timeline():
    clips, failures = load_catalog()
    assert not failures and len(clips) == len(SAMPLES)
    observed = {clip.final["label"] for clip in clips}
    assert observed == set(LABELS)
    assert len(clips) == 6 and sum(len(c.steps) for c in clips)==34
    for clip in clips:
        assert clip.at(-1) is None and clip.at(0) is None
        for index, stamp in enumerate(clip.times):
            assert clip.at(stamp-1) is (None if not index else clip.steps[index-1])
            assert clip.at(stamp) is clip.steps[index]
        assert clip.at(clip.duration+100) is clip.final
        assert clip.packet["source"] == "demo" and clip.packet["combined"] == clip.final["label"]
        assert clip.packet["end"] == clip.duration/1000
        assert len(clip.comparisons)==4
    assert clips[0].final["label"] == "negative"
    assert clips[0].comparisons["no_text"]["label"] == "positive"
    assert clips[0].final["score_source"]=="HT"
    assert clips[3].final["fusion"]["rule"] == "keep_polarity"
    assert clips[5].final["fusion"]["rule"] == "accept_polarity"


@requires_samples
def test_modified_records_never_pass_as_archive(tmp_path):
    sample = SAMPLES[0]
    media = load_clip(*sample).path
    source = media.with_suffix(".json")
    dest = tmp_path/source.name
    target = tmp_path/media.name
    shutil.copyfile(media,target)
    original = json.loads(source.read_bytes())
    for path, key, value in (([], "media", "../"+media.name), ([], "reference", "swapped"),
                             (["sealed","complete"],"C2","positive"), (["steps",0],"at_ms",0),
                             (["steps",-1],"label","neutral"),(["steps",2,"scores"],"neutral",5),
                             (["steps", 0], "decision_inputs", {})):
        row = deepcopy(original)
        section = row
        for node in path:
            section = section[node]
        section[key] = value
        dest.write_text(json.dumps(row), encoding="utf8")
        with pytest.raises(ValueError):
            load_clip(*sample, tmp_path)
    shutil.copyfile(source,dest)
    target.write_bytes(b"bad")
    assert not load_catalog(tmp_path)[0]


def test_consent_is_not_retroactive_and_no_secret_is_persisted(tmp_path):
    store = StudioStore(tmp_path/"store.json")
    a = {"id":"earlier","status":"completed","context":{}, "plan":{"steps":[]}}
    b = {**a, "id":"recent","status":"running","previousId":"earlier"}
    store.save({"records":[a],"memories":[]})
    assert not store.path.exists()
    store.configure({"gateway":"http://localhost:8787","token":"ephemeral-credential","cloud":True,
                     "voiceMode":"system","persist":True})
    store.save({"records":[b,a],"memories":[]})
    raw = store.path.read_text(encoding="utf8")
    assert "earlier" not in raw and "ephemeral-credential" not in raw
    reloaded = StudioStore(store.path)
    assert reloaded.settings["cloud"] is False and not reloaded.token
    assert len(reloaded.records)==1 and reloaded.records[0]["status"]=="cancelled"
    reloaded.configure({"persist":False})
    assert not StudioStore(store.path).records


def test_damaged_local_state_backed_up(tmp_path):
    path = tmp_path/"studio.json"
    path.write_bytes(b"invalid")
    assert StudioStore(path).notice
    assert next(tmp_path.glob("studio.json.broken-*")).read_bytes() == b"invalid"


def test_gateway_never_receives_recognition_payload():
    assert endpoint("http://127.0.0.1:8787","plan") == "http://127.0.0.1:8787/plan"
    assert endpoint("https://example.org/v1/","speech") == "https://example.org/v1/speech"
    for url in ("http://remote.invalid","https://user@host","https://host?a=b","https://host/#hash"):
        with pytest.raises(ValueError):
            endpoint(url,"plan")
    assert contains_observation({"context":[{"transcript":"private"}]})
    assert contains_observation({"data":{"kind":"regulation-observation"}})
    assert not contains_observation({"context":{"situation":"voluntary input"}})
