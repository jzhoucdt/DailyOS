"""Connection settings and private local storage."""

import hashlib
import json
import os
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID


class ConfigError(ValueError):
    """A local setting is missing, invalid, or inaccessible."""


@dataclass(frozen=True)
class Config:
    url: str
    token: str = field(repr=False)

    def __post_init__(self) -> None:
        try:
            parts = urlsplit(self.url)
            port = parts.port
        except ValueError:
            raise ConfigError("Invalid DailyOS URL.") from None
        if (
            parts.scheme not in {"http", "https"} or not parts.hostname or port == 0
            or parts.username is not None or parts.password is not None
            or "?" in self.url or "#" in self.url
            or any(char.isspace() or ord(char) < 32 for char in self.url)
        ):
            raise ConfigError("Supply a valid HTTP or HTTPS DailyOS URL without credentials, a query, or a fragment.")
        if not self.token or not self.token.isascii() or not self.token.isprintable() or " " in self.token:
            raise ConfigError("Supply a valid DailyOS personal access token.")


def config_path() -> Path:
    override = os.environ.get("DAILYOS_CONFIG")
    return Path(override).expanduser() if override else Path.home() / ".config" / "dailyos" / "config.json"


def resolve_settings(url: str | None, token: str | None, path: Path) -> tuple[str | None, str | None]:
    url = url if url is not None else os.environ.get("DAILYOS_URL") or None
    token = token if token is not None else os.environ.get("DAILYOS_TOKEN") or None
    if url is not None and token is not None:
        return url, token
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return url, token
    except (OSError, ValueError):
        raise ConfigError(f"Cannot read a valid DailyOS configuration from {path}.") from None
    if not isinstance(saved, dict):
        raise ConfigError(f"DailyOS configuration in {path} must be a JSON object.")
    url = url if url is not None else saved.get("url")
    token = token if token is not None else saved.get("token")
    if any(value is not None and not isinstance(value, str) for value in (url, token)):
        raise ConfigError(f"DailyOS URL and token in {path} must be strings.")
    return url, token


def write_private_json(path: Path, value: object) -> None:
    """Atomically replace a file using a private temporary file beside it."""
    temp_path = None
    try:
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, delete=False
        ) as handle:
            temp_path = Path(handle.name)
            json.dump(value, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        if os.name != "nt":
            temp_path.chmod(0o600)
        os.replace(temp_path, path)
    finally:
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)


def save_config(config: Config, path: Path) -> None:
    try:
        write_private_json(path, {"url": config.url, "token": config.token})
    except OSError:
        raise ConfigError(f"Cannot save DailyOS configuration to {path}.") from None


def mask_token(token: str) -> str:
    if token.startswith("dos_pat_") and len(token) >= 16:
        return f"dos_pat_****{token[-4:]}"
    return "****"


def focus_path(config: Config, path: Path) -> Path:
    endpoint = config.url.rstrip("/").removesuffix("/mcp")
    profile = hashlib.sha256(f"{path.name}\0{endpoint}\0{config.token}".encode("utf-8")).hexdigest()[:24]
    return path.with_name(f".focus-{profile}.json")


def save_focus(config: Config, path: Path, focus_id: str) -> None:
    write_private_json(focus_path(config, path), str(UUID(focus_id)))


def load_focus(config: Config, path: Path) -> str | None:
    try:
        return str(UUID(json.loads(focus_path(config, path).read_text(encoding="utf-8"))))
    except FileNotFoundError:
        return None
    except (OSError, ValueError, AttributeError, TypeError):
        raise ConfigError("Cannot read the saved focus session. Run `dailyos focus stop <id>`.") from None
