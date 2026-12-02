"""Check GitHub Releases for newer stable CLI versions."""

import json
import os
import re
import time
from pathlib import Path

import httpx

from . import __version__
from .config import write_private_json


RELEASE_API_URL = "https://api.github.com/repos/jzhoucdt/DailyOS/releases/latest"
RELEASE_PAGE_URL = "https://github.com/jzhoucdt/DailyOS/releases/latest"
CACHE_TTL_SECONDS = 24 * 60 * 60
RELEASE_VERSION = re.compile(r"v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")


def version_parts(tag: object) -> tuple[int, ...] | None:
    match = RELEASE_VERSION.fullmatch(tag) if isinstance(tag, str) else None
    if match is None:
        return None
    try:
        return tuple(map(int, match.groups()))
    except ValueError:
        return None


def cache_path() -> Path:
    return Path.home() / ".config" / "dailyos" / "update_check.json"


def read_cache(path: Path, now: float) -> dict | None:
    try:
        cached = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(cached, dict) or "latest_version" not in cached:
        return None
    checked_at = cached.get("checked_at")
    if type(checked_at) not in (int, float) or not now - CACHE_TTL_SECONDS < checked_at <= now:
        return None
    latest = cached["latest_version"]
    return cached if latest is None or version_parts(latest) is not None else None


def fetch_latest_version() -> str | None:
    try:
        response = httpx.get(
            RELEASE_API_URL,
            headers={"Accept": "application/vnd.github+json", "User-Agent": f"dailyos-cli/{__version__}"},
            timeout=2.5,
        )
        response.raise_for_status()
        release = response.json()
    except (httpx.HTTPError, OSError, ValueError):
        return None
    tag = release.get("tag_name") if isinstance(release, dict) else None
    return tag.removeprefix("v") if version_parts(tag) is not None else None


def check_update(*, force: bool = False) -> dict:
    result = {"current_version": __version__, "latest_version": None, "update_available": None}
    if os.environ.get("DAILYOS_NO_UPDATE_CHECK") == "1":
        return result

    try:
        path = cache_path()
    except (OSError, RuntimeError):
        if not force:
            return result
        path = None

    now = time.time()
    cached = read_cache(path, now) if path is not None and not force else None
    if cached is None:
        latest = fetch_latest_version()
        if path is not None:
            try:
                # Cache failed attempts too so offline commands only retry once a day.
                write_private_json(path, {"checked_at": now, "latest_version": latest})
            except OSError:
                pass
    else:
        latest = cached["latest_version"]

    if latest is not None:
        result.update(latest_version=latest.removeprefix("v"),
                      update_available=version_parts(latest) > version_parts(__version__))
    return result


def update_hint(latest: str) -> str:
    return f"DailyOS CLI {latest} is available (installed: {__version__}): {RELEASE_PAGE_URL}"
