import json

import httpx
import pytest

from dailyos_cli import __version__, main as cli, update


LOGIN = ["login", "--url", "https://dailyos.example.com", "--token", "dos_pat_your_token_here",
         "--no-verify", "--json"]


@pytest.fixture
def github(monkeypatch, tmp_path):
    cache = tmp_path / "update_check.json"
    calls = []
    responses = []
    monkeypatch.delenv("DAILYOS_NO_UPDATE_CHECK")
    monkeypatch.setenv("DAILYOS_CONFIG", str(tmp_path / "config.json"))
    monkeypatch.setattr(update, "cache_path", lambda: cache)

    def get(url, *, headers, timeout):
        assert url == "https://api.github.com/repos/jzhoucdt/DailyOS/releases/latest"
        assert 2 <= timeout <= 3
        assert "Authorization" not in httpx.Headers(headers)
        calls.append(url)
        response = responses.pop(0)
        request = httpx.Request("GET", url)
        if isinstance(response, type) and issubclass(response, httpx.RequestError):
            raise response("Example GitHub request failure", request=request)
        status, payload = response
        return httpx.Response(status, json=payload, request=request)

    monkeypatch.setattr(update.httpx, "get", get)
    return cache, calls, responses


@pytest.mark.parametrize(("latest", "available"), [("0.1.8", False), ("0.1.9", False), ("0.1.10", True)])
def test_check_update_compares_release_versions(github, capsys, latest, available):
    _, calls, responses = github
    responses.append((200, {"tag_name": f"v{latest}"}))

    assert cli.main(["check-update", "--json"]) == 0

    output = capsys.readouterr()
    assert json.loads(output.out) == {
        "current_version": __version__, "latest_version": latest, "update_available": available,
    }
    assert output.err == ""
    assert len(calls) == 1


@pytest.mark.parametrize("error", [httpx.ConnectError, httpx.ReadTimeout])
def test_check_update_is_quiet_when_github_is_unavailable(github, capsys, error):
    _, calls, responses = github
    responses.extend([error, error])

    assert cli.main(["check-update"]) == 0
    assert capsys.readouterr() == ("", "")
    assert cli.main(["check-update", "--json"]) == 0
    output = capsys.readouterr()
    assert json.loads(output.out) == {
        "current_version": __version__, "latest_version": None, "update_available": None,
    }
    assert output.err == ""

    assert cli.main(LOGIN) == 0
    output = capsys.readouterr()
    assert json.loads(output.out)["verified"] is False
    assert output.err == ""
    assert len(calls) == 2


def test_automatic_check_uses_24_hour_cache(github, capsys):
    cache, calls, responses = github
    responses.extend([(200, {"tag_name": f"v{__version__}"}), (200, {"tag_name": "v0.1.10"})])

    assert cli.main(LOGIN) == 0
    assert capsys.readouterr().err == ""
    assert len(calls) == 1
    cached = json.loads(cache.read_text(encoding="utf-8"))

    for hours in (23, 24):
        expired = hours == 24
        earlier = {**cached, "checked_at": cached["checked_at"] - hours * 3600}
        cache.write_text(json.dumps(earlier), encoding="utf-8")

        assert cli.main(LOGIN) == 0
        output = capsys.readouterr()
        assert json.loads(output.out)["verified"] is False
        assert len(calls) == (2 if expired else 1)
        assert ("0.1.10" in output.err) if expired else not output.err


def test_explicit_check_refreshes_cached_result(github, capsys):
    _, calls, responses = github
    responses.extend([(200, {"tag_name": f"v{__version__}"}), (200, {"tag_name": "v0.1.10"})])

    assert cli.main(LOGIN) == 0
    assert capsys.readouterr().err == ""
    assert cli.main(["check-update", "--json"]) == 0
    output = capsys.readouterr()

    assert json.loads(output.out)["update_available"] is True
    assert output.err == ""
    assert len(calls) == 2


def test_no_update_check_disables_automatic_and_explicit_checks(github, monkeypatch, capsys):
    _, calls, _ = github
    monkeypatch.setenv("DAILYOS_NO_UPDATE_CHECK", "1")

    def unexpected_cache_access():
        pytest.fail("A disabled update check accessed the cache")

    monkeypatch.setattr(update, "cache_path", unexpected_cache_access)

    assert cli.main(LOGIN) == 0
    output = capsys.readouterr()
    assert json.loads(output.out)["verified"] is False
    assert output.err == ""
    assert cli.main(["check-update", "--json"]) == 0
    output = capsys.readouterr()
    assert json.loads(output.out) == {
        "current_version": __version__, "latest_version": None, "update_available": None,
    }
    assert output.err == ""
    assert calls == []


def test_automatic_update_hint_leaves_json_stdout_clean(github, capsys):
    _, _, responses = github
    responses.append((200, {"tag_name": "v0.1.10"}))

    assert cli.main(LOGIN) == 0
    output = capsys.readouterr()

    assert json.loads(output.out)["url"] == "https://dailyos.example.com"
    assert len(output.err.splitlines()) == 1
    assert "0.1.10" in output.err
    assert "https://github.com/jzhoucdt/DailyOS/releases/latest" in output.err
