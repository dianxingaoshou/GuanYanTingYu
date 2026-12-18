"""Verify the public release and portable restore entirely offline."""
import gzip
from hashlib import sha256
from io import BytesIO
import json

import pytest

from emotion_assistant.evaluation import load_benchmark
from scripts import check_release, prepare_c2
from scripts.desktop_light_mer_guarded_runtime import HEAD_SHA256, OMNI_RECEIPT_SHA256
from scripts.desktop_teacher_runtime import LOCAL_POLICIES


def test_all_public_branch_inputs_reproduce_full_research_tables():
    db = load_benchmark()["corpora"]
    assert check_release.audit_scores(db) == 30988


def test_replay_rejects_damage_and_forbidden_evidence(tmp_path):
    path = tmp_path/"tampered.gz"
    path.write_bytes(gzip.compress(b'["mosei",1,[]]\n'))
    with pytest.raises(ValueError, match="分支分数"):
        check_release.audit_scores({}, path)
    with gzip.open(check_release.SCORES) as stream:
        row = json.loads(stream.readline())
    values = row[2][0]
    check_release.classify_view("complete", values)
    with pytest.raises(ValueError):
        check_release.classify_view("no_audio", [*values[:3], 7, 7, *values[5:]])
    values[-1] = "invalid"
    with pytest.raises(ValueError, match="复算"):
        check_release.classify_view("complete", values)


def test_portable_heads_are_pinned_and_install_is_repeatable(tmp_path, monkeypatch):
    monkeypatch.setattr(prepare_c2, "urlopen", lambda *_a, **_kw: pytest.fail("unexpected network"))
    assert not prepare_c2.run(tmp_path)
    assert not list(tmp_path.iterdir())
    assert prepare_c2.run(tmp_path, bundled=True)
    expected = {
        "head.json": HEAD_SHA256, "verified-model.json": OMNI_RECEIPT_SHA256,
        "fusion-heads.json": LOCAL_POLICIES["missing-evidence/fusion-heads.json"],
    }
    assert {p.name: sha256(p.read_bytes()).hexdigest() for p in tmp_path.rglob("*.json")
            if p.name in expected} == expected
    manifest = tmp_path/prepare_c2.STAGE
    original = json.loads(manifest.read_bytes())
    assert "stage_path" not in original and "stage_mtime_ns" not in original
    original.update(stage_path="elsewhere", stage_mtime_ns=1)
    manifest.write_text(json.dumps(original))
    assert prepare_c2.run(tmp_path, bundled=True)
    manifest.write_bytes(b"private")
    assert not prepare_c2.run(tmp_path, bundled=True)
    assert manifest.read_bytes() == b"private"


def test_verified_copy_keeps_existing_files_and_cleans_incomplete_files(tmp_path):
    sample = b"verified model bytes"
    record = {"bytes": len(sample), "sha256": sha256(sample).hexdigest(), "path": "model.dat"}
    source, out = tmp_path / record["path"], tmp_path/"destination"
    for data in (sample[:-1], sample+b"X", b"X"*len(sample)):
        source.write_bytes(data)
        with pytest.raises(ValueError):
            prepare_c2.install(out, record, source=tmp_path)
        assert not out.exists() and not list(tmp_path.glob("*.part"))
    source.write_bytes(sample)
    prepare_c2.install(out, record, source=tmp_path)
    assert prepare_c2.matches(out, record)
    with pytest.raises(FileExistsError):
        prepare_c2.install(out, record, source=tmp_path)
    with pytest.raises(ValueError):
        prepare_c2.location(tmp_path, "../outside")


def test_network_is_opt_in_and_constrained_to_release_sources(tmp_path, monkeypatch):
    class Reply(BytesIO):
        def geturl(self):
            return "https://redirect.invalid/model"
    data = b"example"
    item = {"bytes": len(data), "sha256": sha256(data).hexdigest(), "path": "foo",
            "url": "https://huggingface.co/unused"}
    calls = []

    def fake(request, **kwargs):
        calls.append(request.full_url)
        return Reply(data)
    monkeypatch.setattr(prepare_c2, "urlopen", fake)
    dest = tmp_path/"model"
    with pytest.raises(ValueError):
        prepare_c2.install(dest, item)
    for url in ("https://evil.invalid/unused", "http://huggingface.co/unused",
                "https://huggingface.co/unused?hidden=1"):
        with pytest.raises(ValueError):
            prepare_c2.install(dest, dict(item, url=url), download=True)
    assert not calls
    prepare_c2.install(dest, item, download=True)
    assert calls == [item["url"]] and dest.read_bytes() == data
