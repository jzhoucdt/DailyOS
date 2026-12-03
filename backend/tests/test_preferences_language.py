import pytest

from test_sync_and_auth import _client, _login


def test_language_preferences_round_trip(tmp_path):
    endpoint = "/api/v1/preferences"
    updated_at = "2026-12-03T10:00:00.000Z"
    with _client(tmp_path) as client:
        _, headers = _login(client)
        initial = client.get(endpoint, headers=headers)
        assert initial.status_code == 200
        assert initial.json() == {"prefs_json": {}, "version": 0}

        initial_patch = client.patch(endpoint, headers=headers, json={"theme": "dark"})
        assert initial_patch.status_code == 200
        for version, (language, timestamp) in enumerate(
            [("system", None), ("zh-CN", updated_at), ("en-US", updated_at)], start=2
        ):
            prefs = {"language": language, "language_updated_at": timestamp}
            response = client.patch(endpoint, headers=headers, json={"prefs_json": prefs})
            assert response.status_code == 200
            assert response.json() == {"prefs_json": {"theme": "dark", **prefs}, "version": version}
            assert client.get(endpoint, headers=headers).json() == response.json()

        stale = client.patch(endpoint, headers=headers, json={"prefs_json": {
            "language": "zh-CN", "language_updated_at": "2026-12-03T09:00:00Z", "theme": "light",
        }})
        assert stale.status_code == 200
        assert stale.json() == {"prefs_json": {"language": "en-US", "language_updated_at": updated_at, "theme": "light"}, "version": 5}


@pytest.mark.parametrize("patch", [
    {"language": "fr-FR"},
    {"language": None},
    {"language": []},
    {"language_updated_at": "not-a-date"},
    {"language_updated_at": 123},
])
def test_invalid_language_preferences_do_not_modify_preferences(tmp_path, patch):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        endpoint = "/api/v1/preferences"
        assert client.patch(endpoint, headers=headers, json=patch).status_code == 422
        assert client.get(endpoint, headers=headers).json() == {"prefs_json": {}, "version": 0}
