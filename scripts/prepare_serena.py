"""Fetch the upstream Windows Serena kit into the app's private runtime.

Models and CPU build match emotion-regulation-studio/voice-kit/build.ps1.
Optional GPU binaries are pinned to the same upstream release.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest
from pathlib import Path
from shutil import copyfile, copyfileobj
import time
from zipfile import ZipFile

import requests

ROOT = Path(__file__).resolve().parents[1] / ".runtime" / "serena"
FILES = (
    ("runtime.zip", "https://github.com/CrispStrobe/CrispASR/releases/download/v0.8.55/crispasr-windows-x86_64-cpu.zip",
     9702256, "f3b9643b7874e66cd366cda81d37d101677f18ab6e3a3255ff65dae19a439740"),
    ("models/qwen3-tts-tokenizer.gguf", "https://huggingface.co/cstr/qwen3-tts-tokenizer-12hz-GGUF/resolve/main/qwen3-tts-tokenizer-12hz-q8_0.gguf",
     290623616, "f6d22c592c456092682796435a34e26af4a0932e162402d0a17780137358d55b"),
    ("models/qwen3-tts-customvoice.gguf", "https://huggingface.co/cstr/qwen3-tts-1.7b-customvoice-GGUF/resolve/main/qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf",
     2042225952, "3985813e21a3f27407110ba3afcd8f12ebc19734a5160ec31992637cd62aa67e"),
)

ACCELERATORS = {
    "vulkan": ("vulkan.zip", "https://github.com/CrispStrobe/CrispASR/releases/download/v0.8.55/crispasr-windows-x86_64-vulkan.zip",
               37841105, "17c49ce37de0eedb8aa5077564fd29ec5f789c440057c3126cbe09bf7dd88c33"),
    "cuda13": ("cuda13.zip", "https://github.com/CrispStrobe/CrispASR/releases/download/v0.8.55/crispasr-windows-x86_64-cuda13.zip",
               570614503, "55110590ae8d32a973ad04b7096884f3eb958e73aa6171ad14481c31c3549c92"),
}


def valid(path, size, expected):
    if not path.is_file() or path.stat().st_size != size:
        return False
    with path.open("rb") as handle:
        return file_digest(handle, "sha256").hexdigest() == expected


def install(item):
    name, url, size, digest = item
    target = ROOT / name
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_suffix(".part")
    if not valid(target, size, digest):
        report = 0
        for attempt in range(6):
            offset = partial.stat().st_size if partial.is_file() else 0
            if offset >= size:
                break
            headers = {"Range":f"bytes={offset}-"} if offset else {}
            try:
                with requests.get(url, stream=True, headers=headers, timeout=(20,55)) as response:
                    response.raise_for_status()
                    if response.status_code == 206:
                        if not response.headers.get("Content-Range","").startswith(f"bytes {offset}-"):
                            raise RuntimeError("Unexpected response range")
                    else:
                        offset = 0
                    with partial.open("ab" if offset else "wb") as f:
                        for chunk in response.iter_content(1024*512):
                            f.write(chunk)
                            if f.tell() // 100_000_000 > report:
                                report = f.tell() // 100_000_000
                                print(name, f"{f.tell()/size:.1%}",flush=True)
                if partial.stat().st_size == size:
                    break
            except requests.RequestException as exc:
                print(name,type(exc).__name__,getattr(exc.response,'status_code',None),flush=True)
                time.sleep(1+attempt*2)
        if not valid(partial, size, digest):
            if partial.exists() and partial.stat().st_size >= size:
                partial.unlink()
            raise ValueError(f"{name} 未下载完整或未通过 SHA-256 校验。")
        partial.replace(target)
    print("Verified",name,flush=True)
    if target.suffix==".zip":
        engine=target.stem
        dest = ROOT / engine
        dest.mkdir(parents=True,exist_ok=True)
        prefix="crispasr-windows-x86_64-"+("cpu" if engine=="runtime" else engine)+"/"
        with ZipFile(target) as archive:
            libraries=[Path(p).name for p in archive.namelist() if p.startswith(prefix) and p.endswith(".dll")]
            for basename in (*libraries,"LICENSE","THIRD_PARTY_NOTICES.txt","crispasr.exe"):
                with archive.open(prefix+basename) as src, (dest/(basename+".tmp")).open("wb") as out:
                    copyfileobj(src,out)
                (dest/(basename+".tmp")).replace(dest/basename)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gpu", action="append", choices=tuple(ACCELERATORS), default=[])
    args = parser.parse_args()
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(install,FILES))
    license_name = "LICENSE-APACHE-2.0.txt"
    copyfile(ROOT.parents[1]/"regulation"/"voice-kit"/license_name,ROOT/"models"/license_name)
    for gpu in dict.fromkeys(args.gpu):
        install(ACCELERATORS[gpu])
    print("Serena ready")
