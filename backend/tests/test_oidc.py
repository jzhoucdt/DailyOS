from base64 import urlsafe_b64encode
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from jwt.algorithms import RSAAlgorithm
from sqlalchemy import select

from app.core.config import Settings
from app.db.models import Base, DeviceSession, InviteCode, User, UserIdentity
from app.main import create_app
from app.services import oidc_service
from app.services.oidc_service import OIDC_STATE_COOKIE

AUTH = "/api/v1/auth"
OIDC = f"{AUTH}/oidc"
ORIGIN = "https://dailyos.example.test"
ISSUER = "https://identity.example.test/tenant"
CLIENT_ID = "dailyos-test-client"
CLIENT_SECRET = "oidc-test-client-secret"
MEMBER_EMAIL = "member@example.test"


@pytest.fixture(scope="module")
def signing_keys():
    return (
        rsa.generate_private_key(public_exponent=65537, key_size=2048),
        rsa.generate_private_key(public_exponent=65537, key_size=2048),
    )


class IdentityProvider:
    def __init__(self, signing_keys):
        self.key, self.other_key = signing_keys
        self.signing_key = self.key
        self.kid = "key-1"
        self.claim_overrides = {}
        self.nonce = None
        self.token_requests = []
        self.discovery_requests = 0
        self.jwks_requests = 0

    def respond(self, request):
        url = str(request.url)
        if request.method == "GET" and url == f"{ISSUER}/.well-known/openid-configuration":
            self.discovery_requests += 1
            return httpx.Response(200, json={
                "issuer": ISSUER,
                "authorization_endpoint": f"{ISSUER}/authorize",
                "token_endpoint": f"{ISSUER}/token",
                "jwks_uri": f"{ISSUER}/jwks",
                "id_token_signing_alg_values_supported": ["RS256"],
                "code_challenge_methods_supported": ["S256"],
                "token_endpoint_auth_methods_supported": ["client_secret_post", "none"],
            })
        if request.method == "GET" and url == f"{ISSUER}/jwks":
            self.jwks_requests += 1
            jwk = RSAAlgorithm.to_jwk(self.key.public_key(), as_dict=True)
            return httpx.Response(200, json={
                "keys": [{**jwk, "kid": self.kid, "use": "sig", "alg": "RS256"}],
            })
        if request.method == "POST" and url == f"{ISSUER}/token":
            self.token_requests.append(parse_qs(request.content.decode("ascii")))
            now = datetime.now(UTC)
            claims = {
                "iss": ISSUER,
                "aud": CLIENT_ID,
                "sub": "provider-user",
                "exp": now + timedelta(minutes=5),
                "iat": now,
                "nonce": self.nonce,
                "email": "new-user@example.test",
                "email_verified": True,
                "name": "New Member",
                **self.claim_overrides,
            }
            token = jwt.encode(claims, self.signing_key, "RS256", headers={"kid": self.kid})
            return httpx.Response(200, json={"id_token": token, "token_type": "Bearer"})
        raise AssertionError(f"Unexpected provider request {request.method} {url}")

    def rotate_key(self):
        self.key = self.signing_key = self.other_key
        self.kid = "key-2"


def _settings(tmp_path, **overrides):
    return Settings(
        _env_file=None,
        database_url="sqlite+aiosqlite:///:memory:",
        jwt_secret="test-only-oidc-signing-secret-with-sufficient-length",
        files_root=tmp_path / "files",
        **overrides,
    )


@pytest.fixture
def client_factory(tmp_path, signing_keys, monkeypatch):
    @contextmanager
    def create(*, signup_mode="open", **overrides):
        settings = _settings(tmp_path, **{
            "oidc_issuer_url": f"{ISSUER}/",
            "oidc_client_id": CLIENT_ID,
            "oidc_client_secret": CLIENT_SECRET,
            "oidc_display_name": "Example SSO",
            "signup_mode": signup_mode,
            **overrides,
        })
        app = create_app(settings)
        provider = IdentityProvider(signing_keys)
        monkeypatch.setattr(oidc_service, "_discovery_cache", {})
        monkeypatch.setattr(oidc_service, "_jwks_cache", {})
        monkeypatch.setattr(
            oidc_service,
            "create_oidc_http_client",
            lambda: httpx.AsyncClient(transport=httpx.MockTransport(provider.respond)),
        )
        with TestClient(app, base_url=ORIGIN) as client:
            async def prepare():
                factory = app.state.session_factory
                async with factory.kw["bind"].begin() as connection:
                    await connection.run_sync(Base.metadata.create_all)
                async with factory.begin() as session:
                    user = User(phone_e164="+15550000001", email=MEMBER_EMAIL)
                    session.add(user)
                    await session.flush()
                    return str(user.id)

            yield client, provider, client.portal.call(prepare)

    return create


def _query(response):
    return {key: values[0] for key, values in parse_qs(urlsplit(response.headers["location"]).query).items()}


def _start(client, provider, *, invite=None):
    params = {"invite": invite} if invite is not None else None
    response = client.get(f"{OIDC}/login", params=params, follow_redirects=False)
    assert response.status_code == 302, response.text
    assert response.headers["location"].split("?", 1)[0] == f"{ISSUER}/authorize"
    authorization = _query(response)
    provider.nonce = authorization["nonce"]
    return response, authorization


def _callback(client, state):
    response = client.get(
        f"{OIDC}/callback", params={"state": state, "code": "provider-code"}, follow_redirects=False,
    )
    assert response.is_redirect, response.text
    assert urlsplit(response.headers["location"]).path == "/"
    assert OIDC_STATE_COOKIE not in client.cookies
    return _query(response)


def _finish(client, provider, *, invite=None):
    _, authorization = _start(client, provider, invite=invite)
    return _callback(client, authorization["state"])


def _exchange(client, code):
    return client.post(f"{OIDC}/exchange", json={
        "code": code, "device_name": "OIDC browser", "platform": "web", "client_id": "oidc-browser",
    })


def _rows(client, model):
    async def read():
        async with client.app.state.session_factory() as session:
            return list(await session.scalars(select(model)))

    return client.portal.call(read)


@pytest.mark.parametrize("partial_settings", [{}, {"oidc_issuer_url": ISSUER}, {"oidc_client_id": CLIENT_ID}])
def test_providers_when_disabled(tmp_path, partial_settings):
    settings = _settings(tmp_path, **{"oidc_issuer_url": "", "oidc_client_id": "", **partial_settings})
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        assert client.get(f"{AUTH}/providers").json() == {"oidc": {"enabled": False, "display_name": "SSO"}}
        assert client.get(f"{OIDC}/login", follow_redirects=False).status_code in {400, 404}


def test_oidc_flow_with_pkce_and_single_use_exchange(client_factory):
    with client_factory() as (client, provider, _):
        assert client.get(f"{AUTH}/providers").json() == {
            "oidc": {"enabled": True, "display_name": "Example SSO"},
        }
        response, authorization = _start(client, provider)
        cookie = response.headers["set-cookie"].lower()
        assert all(value in cookie for value in ("httponly", "secure", "samesite=lax", "max-age=600"))
        assert authorization["response_type"] == "code"
        assert authorization["client_id"] == CLIENT_ID
        assert authorization["scope"].split() == ["openid", "email", "profile"]
        assert authorization["redirect_uri"] == f"{ORIGIN}{OIDC}/callback"
        assert authorization["code_challenge_method"] == "S256"
        assert authorization["state"] != authorization["nonce"]
        assert "code_verifier" not in authorization

        outcome = _callback(client, authorization["state"])
        assert outcome.keys() == {"oidc_code"}
        assert provider.discovery_requests == provider.jwks_requests == 1
        form, = provider.token_requests
        verifier, = form["code_verifier"]
        assert 43 <= len(verifier) <= 128
        assert authorization["code_challenge"] == urlsafe_b64encode(
            sha256(verifier.encode("ascii")).digest(),
        ).decode("ascii").rstrip("=")
        assert form == {
            "grant_type": ["authorization_code"],
            "code": ["provider-code"],
            "code_verifier": [verifier],
            "client_id": [CLIENT_ID],
            "client_secret": [CLIENT_SECRET],
            "redirect_uri": [authorization["redirect_uri"]],
        }

        code = outcome["oidc_code"]
        separate_browser = TestClient(client.app, base_url=ORIGIN)
        try:
            # Keep the app lifespan and its database owned by the original client.
            assert _exchange(separate_browser, code).status_code in {400, 401}
        finally:
            separate_browser.close()
        response = _exchange(client, code)
        assert response.status_code == 200, response.text
        tokens = response.json()
        assert tokens["access_token"]
        assert tokens["refresh_token"]
        assert tokens["token_type"] == "bearer"
        assert tokens["expires_in"] == 900
        identity, = _rows(client, UserIdentity)
        assert (identity.provider, identity.subject, identity.email) == (
            ISSUER, "provider-user", "new-user@example.test",
        )
        user = next(user for user in _rows(client, User) if user.id == identity.user_id)
        assert user.email == "new-user@example.test"
        assert user.password_hash
        assert str(user.id) == tokens["user"]["id"]
        device, = _rows(client, DeviceSession)
        assert str(device.id) == tokens["session_id"]
        assert device.user_id == user.id
        assert (device.device_name, device.platform, device.client_id) == ("OIDC browser", "web", "oidc-browser")
        assert _exchange(client, code).status_code in {400, 401}


@pytest.mark.parametrize("tamper", ["state", "cookie"])
def test_rejects_tampered_state_before_contacting_provider(client_factory, tamper):
    with client_factory() as (client, provider, _):
        _, authorization = _start(client, provider)
        state = authorization["state"]
        if tamper == "state":
            state += "-invalid"
        else:
            cookie, = (cookie for cookie in client.cookies.jar if cookie.name == OIDC_STATE_COOKIE)
            cookie.value = ("A" if cookie.value[0] != "A" else "B") + cookie.value[1:]
        assert _callback(client, state) == {"oidc_error": "invalid_state"}
        assert provider.token_requests == []
        assert _rows(client, UserIdentity) == []


@pytest.mark.parametrize("invalid", ["nonce", "signature", "aud", "exp", "iss"])
def test_rejects_invalid_id_token(client_factory, invalid):
    with client_factory() as (client, provider, _):
        if invalid == "signature":
            provider.signing_key = provider.other_key
        else:
            provider.claim_overrides[invalid] = {
                "nonce": "wrong-nonce",
                "aud": "wrong-audience",
                "exp": datetime.now(UTC) - timedelta(minutes=10),
                "iss": f"{ISSUER}/different",
            }[invalid]
        assert _finish(client, provider) == {"oidc_error": "invalid_token"}
        assert _rows(client, UserIdentity) == []
        assert _rows(client, DeviceSession) == []


def test_existing_identity_survives_email_change_and_jwks_rotation(client_factory):
    with client_factory(signup_mode="closed") as (client, provider, member_id):
        provider.claim_overrides["email"] = MEMBER_EMAIL
        first = _exchange(client, _finish(client, provider)["oidc_code"])
        assert first.json()["user"]["id"] == member_id

        provider.rotate_key()
        provider.claim_overrides.update(email="changed@example.test", email_verified=False)
        second = _exchange(client, _finish(client, provider)["oidc_code"])
        assert second.json()["user"]["id"] == member_id
        assert provider.discovery_requests == 1
        assert provider.jwks_requests == 2
        assert len(_rows(client, UserIdentity)) == 1


@pytest.mark.parametrize("verified", [True, False, "true", 1])
def test_email_auto_link_requires_boolean_true(client_factory, verified):
    with client_factory() as (client, provider, member_id):
        provider.claim_overrides.update(email=MEMBER_EMAIL, email_verified=verified)
        response = _exchange(client, _finish(client, provider)["oidc_code"])
        assert response.status_code == 200, response.text
        identity, = _rows(client, UserIdentity)
        users = _rows(client, User)
        assert (str(identity.user_id) == member_id) is (verified is True)
        assert len(users) == (1 if verified is True else 2)
        assert sum(user.email == MEMBER_EMAIL for user in users) == 1


def test_closed_signup_rejects_new_oidc_user(client_factory):
    with client_factory(signup_mode="closed") as (client, provider, _):
        assert _finish(client, provider) == {"oidc_error": "signup_closed"}
        assert len(_rows(client, User)) == 1
        assert _rows(client, UserIdentity) == []


def test_configured_redirect_and_public_client(client_factory):
    redirect_uri = f"{ORIGIN}/configured-callback"
    with client_factory(oidc_redirect_uri=redirect_uri, oidc_client_secret="") as (client, provider, _):
        _, authorization = _start(client, provider)
        assert authorization["redirect_uri"] == redirect_uri
        assert _callback(client, authorization["state"]).keys() == {"oidc_code"}
        form, = provider.token_requests
        assert form["redirect_uri"] == [redirect_uri]
        assert "client_secret" not in form


def test_invite_mode_consumes_valid_invite_once_for_new_users(client_factory):
    with client_factory(signup_mode="invite") as (client, provider, _):
        async def issue_invite():
            async with client.app.state.session_factory.begin() as session:
                session.add(InviteCode(code="TEST-INVITE", max_uses=1))

        client.portal.call(issue_invite)
        assert _finish(client, provider) == {"oidc_error": "invite_required"}
        assert _finish(client, provider, invite="wrong") == {"oidc_error": "invite_invalid"}
        assert _rows(client, InviteCode)[0].used_count == 0
        result = _finish(client, provider, invite="test-invite")
        response = _exchange(client, result["oidc_code"])
        assert response.status_code == 200, response.text

        users = _rows(client, User)
        user = next(user for user in users if str(user.id) == response.json()["user"]["id"])
        invite, = _rows(client, InviteCode)
        assert user.invited_by_code_id == invite.id
        assert invite.used_count == 1

        provider.claim_overrides.update(sub="second-user", email="second@example.test")
        assert _finish(client, provider, invite=invite.code) == {"oidc_error": "invite_invalid"}
        assert _rows(client, InviteCode)[0].used_count == 1
        assert len(_rows(client, User)) == 2
