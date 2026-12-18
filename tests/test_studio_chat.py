"""Privacy and preference checks for the integrated chat surface."""
import json

import pytest

from emotion_assistant.studio_profile import OPTIONS, StudioProfile, normalize_card
from emotion_assistant.studio_gateway import contains_observation
from emotion_assistant.studio_store import StudioStore


CARD = dict(name="  小蓝  ", interests="木吉他", scene="presentation", style="listen",
            activity="grounding", music="quiet", duration=120)


def test_card_only_saves_with_its_own_consent(tmp_path):
    path = tmp_path / "studio-profile.json"
    card = StudioProfile(path)
    current = card.update(dict(card=CARD, saved=False))
    assert current["card"]["style"] == "listen" and not current["saved"]
    assert not path.exists() and StudioProfile(path).current()["card"] is None
    assert card.update(dict(card=CARD, saved=True))["saved"]
    assert json.loads(path.read_text(encoding="utf8"))["card"]["name"] == "小蓝"
    copy = StudioProfile(path)
    assert copy.current()["card"]["duration"] == 120
    copy.current()["card"]["music"] = "piano"
    assert copy.card["music"] == "quiet"
    copy.update(dict(card={**CARD, "music": "guitar"}, saved=False))
    assert not path.exists() and copy.card["music"] == "guitar"
    copy.update(dict(card=CARD, saved=True))
    copy.update(dict(card=None, saved=False))
    assert not path.exists() and copy.current()["card"] is None


def test_profile_separate_from_activity_exports(tmp_path):
    store = StudioStore(tmp_path / "studio.json")
    state = StudioProfile(tmp_path / "studio-profile.json")
    state.update({"card": CARD, "saved": True})
    assert not any(key in json.dumps(store.export(), ensure_ascii=False)
                   for key in ("小蓝", "木吉他", "interests", "card", "profile"))
    assert not store.path.exists()
    state.update({"card": None, "saved": False})
    assert store.export() == {"records": [], "memories": []}


@pytest.mark.parametrize("field,value", [
    ("name", "字"*17), ("name", "a\nb"), ("interests", "字"*81), ("name", ["不是文字"]),
    ("scene", "other"), ("activity", "invalid"), ("music", "path"), ("duration", "30"),
    ("duration", 30.0), ("duration", True), ("style", "other"), ("transcript", "x"),
    ("MODEL_API_KEY", "test"), ("messages", []),
])
def test_unknown_or_bad_card_fields_do_not_modify_preference_file(tmp_path, field, value):
    path = tmp_path / "profile.json"
    state = StudioProfile(path)
    state.update({"card": CARD, "saved": True})
    original = path.read_bytes()
    with pytest.raises(ValueError):
        state.update({"card": {**CARD, field: value}, "saved": True})
    assert path.read_bytes() == original and state.card["music"] == "quiet"


def test_corrupt_profile_is_isolated(tmp_path):
    path = tmp_path / "studio-profile.json"
    path.write_text("not JSON", encoding="utf8")
    state = StudioProfile(path)
    assert state.card is None and state.notice
    assert not path.exists()
    assert next(tmp_path.glob("studio-profile.json.broken-*")).read_text() == "not JSON"
    assert normalize_card({}) == {**{k: v[0] for k, v in OPTIONS.items()}, "name": "", "interests": ""}


def test_raw_material_and_profile_cannot_be_nested_in_gateway_requests():
    for key in ("profile", "nickname", "interests", "transcript", "recognition",
                "observation", "foundation_clip", "fusion_intervals", "localProfile"):
        assert contains_observation({"recent": [{"role": "user", key: "secret"}]})
    assert not contains_observation({"text": "我有点紧张", "situation": "本人确认的当前感受为紧张。"})
