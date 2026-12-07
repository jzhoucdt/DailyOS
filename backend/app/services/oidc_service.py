from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import time
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote_plus, urlsplit

import httpx
import jwt

from app.core.config import Settings

OIDC_STATE_COOKIE = "dailyos_oidc_state"
OIDC_STATE_TTL = 10 * 60
_PROVIDER_CACHE_TTL = 5 * 60
_SIGNATURE_KEY_TYPES = {
    "RS256": "RSA",
    "RS384": "RSA",
    "RS512": "RSA",
    "PS256": "RSA",
    "PS384": "RSA",
    "PS512": "RSA",
    "ES256": "EC",
    "ES384": "EC",
    "ES512": "EC",
    "EdDSA": "OKP",
}

_discovery_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_jwks_cache: dict[str, tuple[float, dict[str, Any]]] = {}


class OIDCError(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class OIDCState:
    state: str
    nonce: str
    code_verifier: str
    invite_code: str | None
    redirect_uri: str


def normalize_issuer(issuer: str) -> str:
    return issuer.strip().rstrip("/")


def create_oidc_http_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=10.0)


def _provider_url(value: Any, *, issuer: bool = False) -> str:
    if not isinstance(value, str) or not value or value != value.strip():
        raise OIDCError("provider_error")
    try:
        parts = urlsplit(value)
        httpx.URL(value)
    except (ValueError, httpx.InvalidURL) as exc:
        raise OIDCError("provider_error") from exc
    loopback = parts.hostname in {"localhost", "127.0.0.1", "::1"}
    if (
        not parts.hostname
        or (parts.scheme != "https" and not (parts.scheme == "http" and loopback))
        or parts.username is not None
        or "#" in value
        or (issuer and "?" in value)
    ):
        raise OIDCError("provider_error")
    return value


async def _request_json(
    client: httpx.AsyncClient,
    method: str,
    url: str,
    **kwargs: Any,
) -> dict[str, Any]:
    try:
        response = await client.request(method, url, **kwargs)
        response.raise_for_status()
        data = response.json()
    except (httpx.HTTPError, ValueError, httpx.InvalidURL) as exc:
        raise OIDCError("provider_error") from exc
    if not isinstance(data, dict):
        raise OIDCError("provider_error")
    return data


async def _get_discovery(client: httpx.AsyncClient, settings: Settings) -> dict[str, Any]:
    issuer = _provider_url(normalize_issuer(settings.oidc_issuer_url), issuer=True)
    cached = _discovery_cache.get(issuer)
    if cached and cached[0] > time.monotonic():
        return cached[1]

    discovery = await _request_json(client, "GET", f"{issuer}/.well-known/openid-configuration")
    declared_issuer = _provider_url(discovery.get("issuer"), issuer=True)
    if normalize_issuer(declared_issuer) != issuer:
        raise OIDCError("provider_error")
    for endpoint in ("authorization_endpoint", "token_endpoint", "jwks_uri"):
        _provider_url(discovery.get(endpoint))
    _discovery_cache[issuer] = (time.monotonic() + _PROVIDER_CACHE_TTL, discovery)
    return discovery


def _state_key(settings: Settings) -> bytes:
    # Separate the state-cookie signature from signatures on application tokens.
    return hmac.digest(settings.jwt_secret.get_secret_value().encode(), b"dailyos:oidc-state", "sha256")


def _same_value(value: Any, expected: str) -> bool:
    return (
        isinstance(value, str)
        and value.isascii()
        and expected.isascii()
        and hmac.compare_digest(value, expected)
    )


async def begin_oidc_login(
    settings: Settings,
    redirect_uri: str,
    invite_code: str | None = None,
) -> tuple[str, str]:
    async with create_oidc_http_client() as client:
        discovery = await _get_discovery(client, settings)

    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(32)
    code_verifier = secrets.token_urlsafe(32)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(code_verifier.encode()).digest()).decode().rstrip("=")
    cookie = jwt.encode(
        {
            "iss": normalize_issuer(settings.oidc_issuer_url),
            "aud": settings.oidc_client_id,
            "exp": int(time.time()) + OIDC_STATE_TTL,
            "state": state,
            "nonce": nonce,
            "code_verifier": code_verifier,
            "invite_code": invite_code,
            "redirect_uri": redirect_uri,
        },
        _state_key(settings),
        algorithm="HS256",
    )
    authorization_url = httpx.URL(discovery["authorization_endpoint"]).copy_merge_params(
        {
            "response_type": "code",
            "client_id": settings.oidc_client_id,
            "redirect_uri": redirect_uri,
            "scope": " ".join(dict.fromkeys(("openid", *settings.oidc_scopes.split()))),
            "state": state,
            "nonce": nonce,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        },
    )
    return str(authorization_url), cookie


def read_oidc_state(settings: Settings, cookie: str | None, state: str | None) -> OIDCState:
    if not cookie or not state:
        raise OIDCError("invalid_state")
    try:
        claims = jwt.decode(
            cookie,
            _state_key(settings),
            algorithms=["HS256"],
            audience=settings.oidc_client_id,
            issuer=normalize_issuer(settings.oidc_issuer_url),
            options={"require": ["exp", "state", "nonce", "code_verifier", "redirect_uri"]},
        )
    except jwt.PyJWTError as exc:
        raise OIDCError("invalid_state") from exc
    if not _same_value(claims["state"], state):
        raise OIDCError("invalid_state")
    return OIDCState(state, claims["nonce"], claims["code_verifier"], claims.get("invite_code"), claims["redirect_uri"])


def _matching_jwk(jwks: dict[str, Any], kid: str | None, algorithm: str) -> dict[str, Any] | None:
    keys = jwks.get("keys")
    if not isinstance(keys, list):
        raise OIDCError("provider_error")
    candidates = [
        key for key in keys
        if isinstance(key, dict)
        and (kid is None or key.get("kid") == kid)
        and key.get("kty") == _SIGNATURE_KEY_TYPES[algorithm]
        and key.get("use") in (None, "sig")
        and key.get("alg", algorithm) == algorithm
        and ("key_ops" not in key or (isinstance(key["key_ops"], list) and "verify" in key["key_ops"]))
    ]
    return candidates[0] if len(candidates) == 1 else None


async def _get_signing_key(
    client: httpx.AsyncClient,
    jwks_uri: str,
    kid: str | None,
    algorithm: str,
) -> dict[str, Any]:
    cached = _jwks_cache.get(jwks_uri)
    if cached and cached[0] > time.monotonic():
        key = _matching_jwk(cached[1], kid, algorithm)
        if key is not None:
            return key

    # A provider can start using a new key while its previous JWKS is still cached.
    jwks = await _request_json(client, "GET", jwks_uri)
    key = _matching_jwk(jwks, kid, algorithm)
    _jwks_cache[jwks_uri] = (time.monotonic() + _PROVIDER_CACHE_TTL, jwks)
    if key is None:
        raise OIDCError("invalid_token")
    return key


async def _verify_id_token(
    client: httpx.AsyncClient,
    discovery: dict[str, Any],
    client_id: str,
    nonce: str,
    id_token: Any,
) -> dict[str, Any]:
    if not isinstance(id_token, str) or not id_token:
        raise OIDCError("invalid_token")
    try:
        header = jwt.get_unverified_header(id_token)
        algorithm = header.get("alg")
        kid = header.get("kid")
        supported = discovery.get("id_token_signing_alg_values_supported")
        if (
            not isinstance(algorithm, str)
            or algorithm not in _SIGNATURE_KEY_TYPES
            or (supported is not None and (not isinstance(supported, list) or algorithm not in supported))
            or (kid is not None and not isinstance(kid, str))
        ):
            raise OIDCError("invalid_token")
        key = await _get_signing_key(client, discovery["jwks_uri"], kid, algorithm)
        public_key = jwt.PyJWK.from_dict(key, algorithm=algorithm).key
        claims = jwt.decode(
            id_token,
            public_key,
            algorithms=[algorithm],
            audience=client_id,
            issuer=discovery["issuer"],
            options={"require": ["iss", "aud", "exp", "nonce", "sub"]},
        )
    except (jwt.PyJWTError, ValueError, TypeError, OverflowError) as exc:
        raise OIDCError("invalid_token") from exc

    audience = claims["aud"]
    if (
        claims["iss"] != discovery["issuer"]
        or type(claims["exp"]) not in (int, float)
        or (isinstance(audience, list) and len(audience) > 1 and claims.get("azp") != client_id)
        or ("azp" in claims and claims["azp"] != client_id)
        or not _same_value(claims["nonce"], nonce)
        or not isinstance(claims["sub"], str)
        or not 0 < len(claims["sub"]) <= 255
    ):
        raise OIDCError("invalid_token")
    return claims


async def exchange_oidc_token(settings: Settings, code: str, state: OIDCState) -> dict[str, Any]:
    async with create_oidc_http_client() as client:
        discovery = await _get_discovery(client, settings)
        data = {
            "grant_type": "authorization_code",
            "code": code,
            "code_verifier": state.code_verifier,
            "redirect_uri": state.redirect_uri,
            "client_id": settings.oidc_client_id,
        }
        auth = None
        if settings.oidc_client_secret:
            methods = discovery.get("token_endpoint_auth_methods_supported", ["client_secret_basic"])
            if not isinstance(methods, list):
                raise OIDCError("provider_error")
            if "client_secret_post" in methods:
                data["client_secret"] = settings.oidc_client_secret
            elif "client_secret_basic" in methods:
                auth = (quote_plus(settings.oidc_client_id), quote_plus(settings.oidc_client_secret))
            else:
                raise OIDCError("provider_error")
        tokens = await _request_json(client, "POST", discovery["token_endpoint"], data=data, auth=auth)
        return await _verify_id_token(client, discovery, settings.oidc_client_id, state.nonce, tokens.get("id_token"))
