"""All mutable files stay inside this project; never alter the user's HOME."""
from pathlib import Path
import os
import sys

ROOT = Path(__file__).resolve().parents[1]
_existing = ROOT.parent / "人工智能"
_default = ROOT if (ROOT / ".venv").is_dir() or not (_existing / ".venv").is_dir() else _existing
STATE_ROOT = Path(os.environ.get("EMOTION_ASSISTANT_STATE_ROOT", _default)).resolve()
RUNTIME = STATE_ROOT / ".runtime"
DATA = ROOT / "data"
MODELS = STATE_ROOT / "models"
REPORTS = ROOT / "reports"


def configure_environment():
    os.environ["EMOTION_ASSISTANT_STATE_ROOT"] = str(STATE_ROOT)
    for path in (RUNTIME / "cache", RUNTIME / "tmp", DATA, MODELS, REPORTS):
        path.mkdir(parents=True, exist_ok=True)
    directories = {
        "HF_HOME": RUNTIME / "cache" / "huggingface",
        "HF_HUB_CACHE": RUNTIME / "cache" / "huggingface" / "hub",
        "TORCH_HOME": RUNTIME / "cache" / "torch",
        "MODELSCOPE_CACHE": RUNTIME / "cache" / "modelscope",
        "XDG_CACHE_HOME": RUNTIME / "cache",
        "MPLCONFIGDIR": RUNTIME / "cache" / "matplotlib",
        "NUMBA_CACHE_DIR": RUNTIME / "cache" / "numba",
        "TEMP": RUNTIME / "tmp",
        "TMP": RUNTIME / "tmp",
    }
    for key, value in directories.items():
        value.mkdir(parents=True, exist_ok=True)
        os.environ[key] = str(value)
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["DO_NOT_TRACK"] = "1"
    os.environ.setdefault("OMP_NUM_THREADS", "2")
    os.environ.setdefault("MKL_NUM_THREADS", "2")
    sys.pycache_prefix = str(RUNTIME / "cache" / "pycache")
