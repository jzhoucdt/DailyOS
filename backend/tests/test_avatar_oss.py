import base64
import hmac
from functools import partial
from io import BytesIO
from unittest.mock import ANY, AsyncMock
from uuid import UUID, uuid4

import httpx
import pytest
from PIL import Image
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.services.avatar_oss import avatar_object_key, delete_avatar_object
from app.services.avatar_image import AVATAR_MAX_BYTES, sanitize_avatar
from app.ws.hub import hub
from test_sync_and_auth import _client, _login


OSS_SETTINGS = {
    "avatar_oss_bucket": "test-bucket",
    "avatar_oss_endpoint": "oss.test",
    "avatar_cdn_base_url": "https://cdn.test/media/",
    "avatar_oss_access_key_id": "test-id",
    "avatar_oss_access_key_secret": "test-only",
}
_image = BytesIO()
Image.new("RGB", (2, 2), "navy").save(_image, "PNG")
AVATAR_BYTES = _image.getvalue()
AVATAR = {"file": ("portrait.png", AVATAR_BYTES, "image/png")}


@pytest.fixture
def oss_requests(monkeypatch, request):
    requests = []

    def handle(outbound):
        requests.append(outbound)
        status = getattr(request, "param", 200)
        if status == "delete_error":
            if outbound.method == "DELETE":
                raise httpx.ConnectError("delete failed", request=outbound)
            status = 200
        return httpx.Response(status)

    transport = httpx.MockTransport(handle)
    monkeypatch.setattr(httpx, "AsyncClient", partial(httpx.AsyncClient, transport=transport))
    return requests


@pytest.fixture
def client(tmp_path, oss_requests):
    with _client(tmp_path, **OSS_SETTINGS) as client:
        _, headers = _login(client)
        client.headers.update(headers)
        yield client


def _upload(client):
    response = client.post("/api/v1/me/avatar", files=AVATAR)
    assert response.status_code == 200
    return response.json()


def _assert_profile_synced(client, profile, broadcast):
    change = client.get("/api/v1/sync/pull").json()["changes"][-1]
    assert change["entity_type"] == "user_profile"
    assert change["entity_id"] == profile["id"]
    assert change["payload"] == profile
    snapshot = client.get("/api/v1/sync/snapshot").json()
    assert snapshot["entities"]["user_profile"] == [profile]
    user_id = UUID(profile["id"])
    broadcast.assert_any_await(user_id, "sync_available", ANY)
    broadcast.assert_any_await(user_id, "preferences_updated", {"profile": profile})
    broadcast.reset_mock()


def _assert_signed(request):
    canonical = "\n".join([
        request.method, "", request.headers.get("Content-Type", ""), request.headers["Date"],
        f"/test-bucket{request.url.path}",
    ])
    digest = hmac.digest(OSS_SETTINGS["avatar_oss_access_key_secret"].encode(), canonical.encode(), "sha1")
    expected = f"OSS {OSS_SETTINGS['avatar_oss_access_key_id']}:{base64.b64encode(digest).decode()}"
    assert hmac.compare_digest(request.headers["Authorization"], expected)


def test_avatar_upload_and_cdn_redirect(client, oss_requests):
    uploaded = _upload(client)
    profile = client.get("/api/v1/me").json()
    file_id = uploaded["avatar_file_id"]
    assert UUID(file_id).version == 4
    key = f"avatars/{profile['id']}/{file_id}.png"
    url = f"https://cdn.test/media/{key}"
    assert uploaded["avatar_url"] == url
    assert profile["avatar_file_id"] == file_id
    assert profile["avatar_url"] == url

    download = client.get(f"/api/v1/files/{file_id}", follow_redirects=False)
    assert download.status_code == 302
    assert download.headers["Cache-Control"] == "private, no-cache"
    assert download.headers["Location"] == url
    (put,) = oss_requests
    assert put.method == "PUT"
    _assert_signed(put)
    assert str(put.url) == f"https://test-bucket.oss.test/{key}"
    assert put.content == AVATAR_BYTES
    assert put.headers["Content-Type"] == "image/png"
    assert put.headers["Content-Length"] == str(len(put.content))
    assert put.headers["Cache-Control"] == "public, max-age=31536000, immutable"
    assert put.headers["Authorization"].startswith("OSS test-id:")
    assert not client.app.state.settings.files_root.exists()


def test_profile_patch_sync_and_broadcast(client, monkeypatch):
    broadcast = AsyncMock()
    monkeypatch.setattr(hub, "broadcast", broadcast)
    uploaded = _upload(client)
    _assert_profile_synced(client, client.get("/api/v1/me").json(), broadcast)

    patched = client.patch("/api/v1/me", json={"nickname": "New name"})
    assert patched.status_code == 200
    assert patched.json()["nickname"] == "New name"
    assert patched.json()["avatar_file_id"] == uploaded["avatar_file_id"]
    assert patched.json()["avatar_url"] == uploaded["avatar_url"]
    _assert_profile_synced(client, patched.json(), broadcast)

    cleared = client.patch("/api/v1/me", json={"avatar_file_id": None})
    assert cleared.status_code == 200
    assert cleared.json()["avatar_file_id"] is None
    assert "avatar_url" not in cleared.json()
    _assert_profile_synced(client, cleared.json(), broadcast)


@pytest.mark.parametrize("oss_requests", [200, "delete_error"], indirect=True)
def test_replacement_deletes_only_previous_object(client, oss_requests):
    first = _upload(client)
    second = _upload(client)
    assert first["avatar_file_id"] != second["avatar_file_id"]
    assert [request.method for request in oss_requests] == ["PUT", "PUT", "DELETE"]
    old, new, deleted = oss_requests
    assert old.url != new.url
    assert deleted.url == old.url
    _assert_signed(deleted)
    assert first["avatar_url"] != second["avatar_url"]
    assert client.get("/api/v1/me").json()["avatar_url"] == second["avatar_url"]


def test_failed_commit_removes_new_object_and_preserves_profile(client, oss_requests, monkeypatch):
    _upload(client)
    before = client.get("/api/v1/me").json()
    cursor = client.get("/api/v1/sync/pull").json()["latest_seq"]
    broadcast = AsyncMock()
    monkeypatch.setattr(hub, "broadcast", broadcast)
    with monkeypatch.context() as patch:
        patch.setattr(AsyncSession, "commit", AsyncMock(side_effect=SQLAlchemyError("commit failed")))
        with pytest.raises(SQLAlchemyError, match="commit failed"):
            _upload(client)

    assert [request.method for request in oss_requests] == ["PUT", "PUT", "DELETE"]
    old, new, deleted = oss_requests
    assert old.url != new.url
    assert deleted.url == new.url
    assert client.get("/api/v1/me").json() == before
    assert client.get("/api/v1/sync/pull", params={"since_seq": cursor}).json()["changes"] == []
    broadcast.assert_not_awaited()


@pytest.mark.parametrize("oss_requests", [503], indirect=True)
def test_oss_failure_does_not_publish_avatar(client, oss_requests):
    before = client.get("/api/v1/me").json()
    response = client.post("/api/v1/me/avatar", files=AVATAR)
    assert response.status_code == 502
    assert [request.method for request in oss_requests] == ["PUT"]
    assert client.get("/api/v1/me").json() == before


def test_disabled_oss_uses_local_storage(tmp_path, oss_requests, monkeypatch):
    for name in OSS_SETTINGS:
        monkeypatch.delenv(name.upper(), raising=False)
    with _client(tmp_path) as client:
        _, headers = _login(client)
        client.headers.update(headers)
        assert not client.app.state.settings.avatar_oss_enabled
        uploaded = _upload(client)
        file_id = uploaded["avatar_file_id"]
        assert "avatar_url" not in uploaded
        profile = client.get("/api/v1/me").json()
        assert profile["avatar_file_id"] == file_id
        assert "avatar_url" not in profile
        download = client.get(f"/api/v1/files/{file_id}", follow_redirects=False)
        assert download.status_code == 200
        assert download.content == AVATAR_BYTES
        assert download.headers["Content-Type"] == "image/png"
        assert download.headers["Content-Disposition"] == 'inline; filename="avatar.png"'
        assert download.headers["X-Content-Type-Options"] == "nosniff"
        assert not oss_requests


def test_existing_avatar_only_needs_cdn_for_reads(client, oss_requests):
    uploaded = _upload(client)
    client.app.state.settings.avatar_oss_bucket = " "
    assert not client.app.state.settings.avatar_oss_enabled
    file_id = uploaded["avatar_file_id"]
    assert client.get("/api/v1/me").json()["avatar_url"] == uploaded["avatar_url"]
    download = client.get(f"/files/{file_id}", follow_redirects=False)
    assert download.status_code == 302
    assert download.headers["Location"] == uploaded["avatar_url"]
    assert len(oss_requests) == 1


def test_missing_cdn_for_existing_oss_avatar(client, oss_requests):
    file_id = _upload(client)["avatar_file_id"]
    client.app.state.settings.avatar_cdn_base_url = ""
    profile = client.get("/api/v1/me").json()
    assert profile["avatar_file_id"] == file_id
    assert "avatar_url" not in profile
    download = client.get(f"/files/{file_id}", follow_redirects=False)
    assert download.status_code == 502
    assert download.json()["detail"] == "Avatar CDN unavailable"
    assert [request.method for request in oss_requests] == ["PUT"]


def test_regular_file_upload_bypasses_avatar_oss(client, oss_requests):
    response = client.post("/api/v1/files/upload", files=AVATAR)
    assert response.status_code == 200
    download = client.get(f"/files/{response.json()['id']}", follow_redirects=False)
    assert download.status_code == 200
    assert download.content == AVATAR_BYTES
    assert not oss_requests


@pytest.mark.parametrize("mime, extension", [
    ("image/png", "png"),
    ("image/jpeg", "jpg"),
    ("image/webp", "webp"),
])
def test_avatar_key(mime, extension):
    settings = Settings.model_construct(avatar_oss_prefix="/profiles/avatars/")
    user_id, file_id = uuid4(), uuid4()
    key = avatar_object_key(settings, user_id, file_id, mime)
    assert key == f"profiles/avatars/{user_id}/{file_id}.{extension}"


@pytest.mark.parametrize("image_format", ["PNG", "JPEG", "WEBP"])
def test_avatar_is_reencoded_to_canonical_raster(image_format):
    source = BytesIO()
    exif = Image.Exif()
    exif[270] = "private metadata"
    Image.new("RGB", (8, 6), "purple").save(source, image_format, exif=exif)
    clean, content_type = sanitize_avatar(source.getvalue())

    result = Image.open(BytesIO(clean))
    assert result.format == image_format
    assert result.size == (8, 6)
    assert content_type == {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}[image_format]
    assert not result.info.get("exif")


@pytest.mark.parametrize("suffix", [b"<script>alert(1)</script>", b" ", b"\x00"])
def test_avatar_rejects_polyglot_trailing_content(suffix):
    with pytest.raises(Exception):
        sanitize_avatar(AVATAR_BYTES + suffix)


@pytest.mark.parametrize("body, expected", [
    pytest.param(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>", 400, id="svg"),
    pytest.param(b"<html>avatar</html>", 400, id="html"),
    pytest.param(b"GIF89a" + b"0" * 32, 400, id="gif"),
    pytest.param(b"x" * (AVATAR_MAX_BYTES + 1), 413, id="too-large"),
])
def test_avatar_rejects_unsafe_or_oversized_payload(client, oss_requests, body, expected):
    response = client.post(
        "/api/v1/me/avatar",
        files={"file": ("avatar.svg", body, "image/svg+xml")},
    )
    assert response.status_code == expected
    assert not oss_requests


def test_avatar_ignores_client_filename_and_content_type(client, oss_requests):
    response = client.post(
        "/api/v1/me/avatar",
        files={"file": ("avatar.svg", AVATAR_BYTES, "image/svg+xml")},
    )
    assert response.status_code == 200, response.text
    uploaded = response.json()
    assert uploaded["avatar_url"].endswith(".png")
    (put,) = oss_requests
    assert put.headers["Content-Type"] == "image/png"
    assert put.headers["Content-Disposition"] == 'inline; filename="avatar.png"'
    assert put.headers["X-Content-Type-Options"] == "nosniff"


@pytest.mark.asyncio
@pytest.mark.parametrize("oss_requests", [200, 204, 404], indirect=True)
async def test_idempotent_delete(oss_requests, client):
    await delete_avatar_object(client.app.state.settings, "avatars/old.png")
    (deleted,) = oss_requests
    assert deleted.method == "DELETE"
    _assert_signed(deleted)
