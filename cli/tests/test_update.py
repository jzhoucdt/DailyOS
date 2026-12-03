import json
import ssl

import httpx
import pytest

from dailyos_cli import __version__, main as cli, update


LOGIN = ["login", "--url", "https://dailyos.example.com", "--token", "dos_pat_your_token_here",
         "--no-verify", "--json"]
GITHUB_API = "https://api.github.com/repos/jzhoucdt/DailyOS/releases/latest"
GITEE_API = "https://gitee.com/api/v5/repos/jzhoucdt/DailyOS/releases/latest"
major, minor, patch = map(int, __version__.split("."))
NEWER_VERSION = f"{major}.{minor}.{patch + 1}"


@pytest.fixture
def releases(monkeypatch, tmp_path):
    cache = tmp_path / "update_check.json"
    calls = []
    responses = []
    monkeypatch.delenv("DAILYOS_NO_UPDATE_CHECK")
    monkeypatch.setenv("DAILYOS_CONFIG", str(tmp_path / "config.json"))
    monkeypatch.setattr(update, "cache_path", lambda: cache)

    def get(url, *, headers, timeout):
        assert url in (GITHUB_API, GITEE_API)
        assert timeout in (2.5, 5.0)
        assert "Authorization" not in httpx.Headers(headers)
        calls.append(url)
        response = responses.pop(0)
        request = httpx.Request("GET", url)
        if isinstance(response, type) and issubclass(response, httpx.RequestError):
            raise response("Example release request failure", request=request)
        if isinstance(response, OSError):
            raise response
        status, payload = response
        return httpx.Response(status, json=payload, request=request)

    monkeypatch.setattr(update.httpx, "get", get)
    return cache, calls, responses


@pytest.mark.parametrize(("latest", "available"), [("0.1.10", False), (__version__, False), (NEWER_VERSION, True)])
def test_github_success_compares_release_versions(releases, capsys, latest, available):
    _, calls, responses = releases
    responses.append((200, {"tag_name": f"v{latest}"}))

    assert cli.main(["check-update", "--json"]) == 0

    output = capsys.readouterr()
    assert json.loads(output.out) == {
        "current_version": __version__, "latest_version": latest, "update_available": available,
        "source": "github",
    }
    assert output.err == ""
    assert calls == [GITHUB_API]


def test_github_success_reports_source_when_up_to_date(releases, capsys):
    _, calls, responses = releases
    responses.append((200, {"tag_name": f"v{__version__}"}))

    assert cli.main(["check-update"]) == 0
    assert capsys.readouterr() == (f"DailyOS CLI {__version__} is up to date (source: github).\n", "")
    assert calls == [GITHUB_API]


@pytest.mark.parametrize("failure", [
    httpx.ConnectError,
    httpx.ReadTimeout,
    ssl.SSLError("Certificate verification failed"),
    (201, {"tag_name": f"v{NEWER_VERSION}"}),
    (429, {"message": "Rate limited"}),
    (503, {"message": "Service unavailable"}),
])
def test_check_update_falls_back_to_gitee(releases, capsys, failure):
    _, calls, responses = releases
    responses.extend([failure, (200, {"tag_name": f"v{NEWER_VERSION}"})])

    assert cli.main(["check-update", "--json"]) == 0
    output = capsys.readouterr()
    assert json.loads(output.out) == {
        "current_version": __version__, "latest_version": NEWER_VERSION, "update_available": True,
        "source": "gitee",
    }
    assert output.err == ""
    assert calls == [GITHUB_API, GITEE_API]


def test_gitee_update_hint_uses_mirror_link_and_caches_source(releases, capsys):
    _, calls, responses = releases
    responses.extend([httpx.ConnectTimeout, (200, {"tag_name": f"v{NEWER_VERSION}"})])

    assert cli.main(["check-update"]) == 0
    output = capsys.readouterr()
    assert "source: gitee" in output.out
    assert "https://gitee.com/jzhoucdt/DailyOS/releases" in output.out
    assert output.err == ""

    assert cli.main(LOGIN) == 0
    output = capsys.readouterr()
    assert json.loads(output.out)["verified"] is False
    assert "source: gitee" in output.err
    assert "https://gitee.com/jzhoucdt/DailyOS/releases" in output.err
    assert calls == [GITHUB_API, GITEE_API]


def test_check_update_handles_both_sources_unreachable(releases, capsys):
    _, calls, responses = releases
    responses.extend([httpx.ConnectError, httpx.ReadTimeout] * 2)

    assert cli.main(["check-update"]) == 0
    assert capsys.readouterr() == ("Could not check for DailyOS CLI updates.\n", "")
    assert cli.main(["check-update", "--json"]) == 0
    output = capsys.readouterr()
    assert json.loads(output.out) == {
        "current_version": __version__, "latest_version": None, "update_available": None,
        "source": None,
    }
    assert output.err == ""

    assert cli.main(LOGIN) == 0
    output = capsys.readouterr()
    assert json.loads(output.out)["verified"] is False
    assert output.err == ""
    assert calls == [GITHUB_API, GITEE_API] * 2


def test_automatic_check_uses_24_hour_cache(releases, capsys):
    cache, calls, responses = releases
    responses.extend([(200, {"tag_name": f"v{__version__}"}), (200, {"tag_name": f"v{NEWER_VERSION}"})])

    assert cli.main(LOGIN) == 0
    assert capsys.readouterr().err == ""
    assert len(calls) == 1
    cached = json.loads(cache.read_text(encoding="utf-8"))
    del cached["source"]  # The previous CLI wrote cached versions without a source.

    for hours in (23, 24):
        expired = hours == 24
        earlier = {**cached, "checked_at": cached["checked_at"] - hours * 3600}
        cache.write_text(json.dumps(earlier), encoding="utf-8")

        assert cli.main(LOGIN) == 0
        output = capsys.readouterr()
        assert json.loads(output.out)["verified"] is False
        assert len(calls) == (2 if expired else 1)
        assert (NEWER_VERSION in output.err) if expired else not output.err


def test_explicit_check_refreshes_cached_result(releases, capsys):
    _, calls, responses = releases
    responses.extend([(200, {"tag_name": f"v{__version__}"}), (200, {"tag_name": f"v{NEWER_VERSION}"})])

    assert cli.main(LOGIN) == 0
    assert capsys.readouterr().err == ""
    assert cli.main(["check-update", "--json"]) == 0
    output = capsys.readouterr()

    assert json.loads(output.out)["update_available"] is True
    assert output.err == ""
    assert len(calls) == 2


def test_no_update_check_disables_automatic_and_explicit_checks(releases, monkeypatch, capsys):
    _, calls, _ = releases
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
        "source": None,
    }
    assert output.err == ""
    assert calls == []


def test_automatic_update_hint_leaves_json_stdout_clean(releases, capsys):
    _, _, responses = releases
    responses.append((200, {"tag_name": f"v{NEWER_VERSION}"}))

    assert cli.main(LOGIN) == 0
    output = capsys.readouterr()

    assert json.loads(output.out)["url"] == "https://dailyos.example.com"
    assert len(output.err.splitlines()) == 1
    assert NEWER_VERSION in output.err
    assert "source: github" in output.err
    assert "https://github.com/jzhoucdt/DailyOS/releases/latest" in output.err
