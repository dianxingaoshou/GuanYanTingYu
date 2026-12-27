"""Check or restore the desktop C2 model files. No downloads without --download."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import gzip
from hashlib import file_digest, sha256
from http.client import HTTPException
from io import BytesIO
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from time import sleep
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from emotion_assistant.paths import ROOT, STATE_ROOT

BUNDLE = ROOT / "research" / "runtime"
INDEX_SHA = "33bc56c3c82fc64417f242ecb8dfd11931557957aea5798295bcb61e48dcc92a"
STAGE = ".runtime/light-mer-stage2/assets/manifest.json"
HOSTS = {"huggingface.co", "raw.githubusercontent.com", "media.githubusercontent.com"}
# The same pinned Light-MER file, by its Git object ID. Both transports must
# produce the SHA-256 and byte count in the original release manifest.
LIGHT_SCRIPT = ".runtime/light-mer-stage2/assets/upstream/inference_stage2_mgrpo.py"
LIGHT_BLOB = ("https://api.github.com/repos/GAIR-Lab/Light-MER/git/blobs/"
              "e9fda3715a6b71f8195a03207a2a574927a29d50")


def index():
    raw = (BUNDLE / "index.json").read_bytes()
    if sha256(raw).hexdigest() != INDEX_SHA:
        raise ValueError("模型清单与发布版本不一致")
    return json.loads(raw)


def location(root: Path, relative: str):
    root = root.resolve()
    path = root / relative
    if not path.resolve().is_relative_to(root):
        raise ValueError("模型目录指向指定根目录之外")
    return path


def packaged(item):
    with gzip.open(location(BUNDLE, item["file"]), "rb") as stream:
        raw = stream.read(item["bytes"] + 1)
    if len(raw) != item["bytes"] or sha256(raw).hexdigest() != item["sha256"]:
        raise ValueError(f"随附参数损坏 {item['file']}")
    return raw


def matches(path, item):
    if not path.is_file():
        return False
    if item["path"] == STAGE:
        # Old receipts also record the local absolute path and file mtime.
        # Compare every portable field, and hash the separate .pth every time.
        try:
            old = json.loads(path.read_bytes())
            if not isinstance(old, dict):
                return False
            for key in ("stage_path", "stage_mtime_ns"):
                old.pop(key, None)
            return old == json.loads(packaged(item))
        except (ValueError, UnicodeError):
            return False
    if path.stat().st_size != item["bytes"]:
        return False
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest() == item["sha256"]


@contextmanager
def contents(item, source):
    if "file" in item:
        with BytesIO(packaged(item)) as stream:
            yield stream
    elif source:
        with location(source, item["path"]).open("rb") as stream:
            yield stream
    else:
        raise ValueError("未指定还原来源")


def download_verified(path, item):
    """Resume only our manifest-specific partial. Never publish unverified data."""
    url = urlsplit(item["url"])
    if url.scheme != "https" or url.netloc not in HOSTS or url.query or url.fragment:
        raise ValueError("来源不在发布清单允许的范围内")
    urls = [item["url"]]
    if item["path"] == LIGHT_SCRIPT:
        urls.append(LIGHT_BLOB)
    partial = path.with_name(f".{path.name}.{item['sha256'][:12]}.part")
    size = item["bytes"]
    for attempt in range(4):
        if partial.is_symlink() or (partial.exists() and
                                    (not partial.is_file() or partial.stat().st_nlink != 1)):
            raise ValueError("临时文件路径无效")
        offset = partial.stat().st_size if partial.exists() else 0
        if offset >= size:
            if matches(partial, item):
                return partial
            partial.unlink()
            offset = 0
        headers = {"User-Agent": "GuanYanTingYu/1.2.0", "Accept-Encoding": "identity"}
        if offset:
            headers["Range"] = f"bytes={offset}-"
        address = urls[attempt % len(urls)]
        if address == LIGHT_BLOB:
            headers["Accept"] = "application/vnd.github.raw+json"
        try:
            with urlopen(Request(address, headers=headers), timeout=90) as stream:
                if urlsplit(stream.geturl()).scheme != "https":
                    raise ValueError("下载重定向需要 HTTPS")
                if getattr(stream, "status", 200) == 206:
                    span = stream.headers.get("Content-Range", "")
                    if not span.startswith(f"bytes {offset}-") or not span.endswith(f"/{size}"):
                        raise ValueError("下载分段与清单不一致")
                else:
                    # A server may ignore Range and return the whole file.
                    offset = 0
                with partial.open("ab" if offset else "wb") as out:
                    written = offset
                    if offset:
                        print(f"继续下载 {item['path']}，已完成 {offset/size:.1%}", flush=True)
                    for block in iter(lambda: stream.read(1024**2), b""):
                        written += len(block)
                        if written > size:
                            raise ValueError("超过清单记录的文件大小")
                        out.write(block)
            if written < size:
                raise EOFError("下载提前结束")
            if matches(partial, item):
                return partial
            partial.unlink()
            raise ValueError("下载内容未通过 SHA-256 校验")
        except (OSError, EOFError, HTTPException) as exc:
            if isinstance(exc, HTTPError):
                exc.close()
                if exc.code == 416:
                    partial.unlink(missing_ok=True)
                elif exc.code in (400, 401, 403, 404) and len(urls) == 1:
                    raise
            if attempt == 3:
                raise
            print(f"下载中断，重试 {attempt + 1}/3：{item['path']}", flush=True)
            sleep(2**attempt)


def install(path, item, source=None, download=False):
    """Write to a sibling temp file, verify bytes and digest, never replace a user file."""
    if path.exists():
        raise FileExistsError(path.name)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = None
    try:
        total, digest = 0, sha256()
        if download and source is None and "file" not in item:
            tmp = download_verified(path, item)
        else:
            with contents(item, source) as stream, NamedTemporaryFile(
                dir=path.parent, suffix=".part", delete=False
            ) as output:
                tmp = Path(output.name)
                for chunk in iter(lambda: stream.read(1024**2), b""):
                    total += len(chunk)
                    if total > item["bytes"]:
                        raise ValueError("超过清单记录的文件大小")
                    output.write(chunk)
                    digest.update(chunk)
            if total != item["bytes"] or digest.hexdigest() != item["sha256"]:
                raise ValueError("文件大小或 SHA-256 不一致")
        if os.name == "nt":
            tmp.rename(path)  # Windows raises if a file appeared while writing.
        else:
            os.link(tmp, path)
    finally:
        if tmp:
            tmp.unlink(missing_ok=True)


def run(root, *, source=None, download=False, bundled=False):
    items = [item for item in index() if not bundled or "file" in item]
    can_install = bundled or source is not None or download
    valid = 0
    for item in items:
        name = item["path"]
        try:
            path = location(root, name)
            if path.exists():
                if not matches(path, item):
                    print("已保留不匹配的原文件", name)
                    continue
            elif not can_install:
                print("缺少", name)
                continue
            else:
                print("还原", name, f"({item['bytes'] / 1e6:.2f} MB)", flush=True)
                install(path, item, source=source, download=download)
            valid += 1
        except (OSError, ValueError, HTTPException, EOFError) as exc:
            # Avoid echoing query strings from redirects and signed file URLs.
            reason = (f"HTTP {exc.code}" if isinstance(exc, HTTPError)
                      else str(exc) if isinstance(exc, ValueError) else type(exc).__name__)
            print("未还原", name, reason)
    print(f"文件校验通过 {valid}/{len(items)}。不包含 Python 依赖、显卡和推理检查。")
    if download and valid != len(items):
        print("网络恢复后可重跑同一命令，已通过校验的文件会跳过。原有冲突文件请先自行备份再移开。")
    return valid == len(items)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=STATE_ROOT, help="目标模型环境根目录")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--bundled", action="store_true", help="仅安装随项目提供的分类头与清单")
    mode.add_argument("--source", type=Path, help="从已有模型环境根目录复制所需文件")
    mode.add_argument("--download", action="store_true", help="从原始来源下载缺少的权重，约 14.4 GB")
    if not run(**vars(parser.parse_args())):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
