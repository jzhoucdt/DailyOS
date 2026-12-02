import json
import os
import stat

import pytest

from dailyos_cli.config import Config, ConfigError, config_path, mask_token, resolve_settings, save_config

URL = "https://dailyos.example.com"
TOKEN = "dos_pat_your_token_here"


@pytest.fixture(autouse=True)
def clear_connection_environment(monkeypatch):
    for key in ("DAILYOS_URL", "DAILYOS_TOKEN", "DAILYOS_CONFIG"):
        monkeypatch.delenv(key, raising=False)


def test_config_path_default_and_override(monkeypatch, tmp_path):
    monkeypatch.setattr("dailyos_cli.config.Path.home", lambda: tmp_path)
    assert config_path() == tmp_path / ".config" / "dailyos" / "config.json"
    monkeypatch.setenv("DAILYOS_CONFIG", str(tmp_path / "alternate.json"))
    assert config_path() == tmp_path / "alternate.json"


def test_setting_precedence_is_per_field(monkeypatch, tmp_path):
    path = tmp_path / "config.json"
    save_config(Config(URL, TOKEN), path)
    assert resolve_settings(None, None, path) == (URL, TOKEN)

    env_url = "https://env.example.com"
    flag_url = "https://flag.example.com"
    env_token = "dos_pat_your_env_token_here"
    flag_token = "dos_pat_your_flag_token_here"
    monkeypatch.setenv("DAILYOS_URL", env_url)
    assert resolve_settings(None, None, path) == (env_url, TOKEN)
    monkeypatch.setenv("DAILYOS_TOKEN", env_token)
    assert resolve_settings(None, None, path) == (env_url, env_token)
    assert resolve_settings(flag_url, None, path) == (flag_url, env_token)
    assert resolve_settings(None, flag_token, path) == (env_url, flag_token)
    assert resolve_settings(flag_url, flag_token, path) == (flag_url, flag_token)


def test_missing_and_corrupt_config(tmp_path):
    path = tmp_path / "config.json"
    assert resolve_settings(None, None, path) == (None, None)
    path.write_text("{", encoding="utf-8")
    with pytest.raises(ConfigError, match="Cannot read"):
        resolve_settings(None, None, path)
    assert resolve_settings(URL, TOKEN, path) == (URL, TOKEN)
    path.write_text('[]', encoding="utf-8")
    with pytest.raises(ConfigError, match="JSON object"):
        resolve_settings(None, None, path)
    path.write_text('{"url": 42}', encoding="utf-8")
    with pytest.raises(ConfigError, match="must be strings"):
        resolve_settings(None, None, path)


def test_secure_file_replacement(tmp_path):
    path = tmp_path / "new-directory" / "config.json"
    save_config(Config(URL, TOKEN), path)
    if os.name == "posix":
        assert stat.S_IMODE(path.parent.stat().st_mode) == 0o700
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
        path.chmod(0o644)
    updated_url = "https://new.example.com"
    save_config(Config(updated_url, TOKEN), path)
    assert json.loads(path.read_text(encoding="utf-8")) == {"url": updated_url, "token": TOKEN}
    assert list(path.parent.iterdir()) == [path]
    if os.name == "posix":
        assert stat.S_IMODE(path.stat().st_mode) == 0o600


def test_failed_replacement_preserves_config(monkeypatch, tmp_path):
    path = tmp_path / "config.json"
    save_config(Config(URL, TOKEN), path)

    def reject_replace(*args):
        raise PermissionError

    monkeypatch.setattr("dailyos_cli.config.os.replace", reject_replace)
    with pytest.raises(ConfigError, match="Cannot save"):
        save_config(Config("https://new.example.com", TOKEN), path)
    assert resolve_settings(None, None, path) == (URL, TOKEN)
    assert list(tmp_path.iterdir()) == [path]


@pytest.mark.parametrize("url", [
    "dailyos.example.com", "ftp://dailyos.example.com", "https://example.com:0",
    "https://example.com:wrong", "https://user@example.com", "https://example.com?",
    "https://example.com/#", "https://example.com/\n", "https:///mcp/",
])
def test_invalid_urls(url):
    with pytest.raises(ConfigError, match="URL"):
        Config(url, TOKEN)


@pytest.mark.parametrize("token", ["", "invalid token", "invalid\r\n", "无效"])
def test_invalid_tokens(token):
    with pytest.raises(ConfigError, match="personal access token"):
        Config(URL, token)


def test_masking_and_config_repr():
    assert mask_token(TOKEN) == "dos_pat_****here"
    assert mask_token("short") == "****"
    assert mask_token("dos_pat_x") == "****"
    assert TOKEN not in repr(Config(URL, TOKEN))
