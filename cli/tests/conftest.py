import pytest


@pytest.fixture(autouse=True)
def disable_automatic_update_requests(monkeypatch):
    monkeypatch.setenv("DAILYOS_NO_UPDATE_CHECK", "1")
