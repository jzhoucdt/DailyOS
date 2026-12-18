from __future__ import annotations

import base64
import hashlib
import html
import hmac
import json
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlencode, urlsplit, urlunsplit
from uuid import UUID, uuid4

import jwt
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from sqlalchemy import select, update

from app.api.request_body import read_body_limited
from app.core.security import verify_pat
from app.db.models import McpOAuthAuthorizationCode, McpOAuthGrant, User
from app.mcp_server import BRAND_ASSETS, MCP_ORIGIN, SERVER_NAME
from app.services.accounts import authenticate_password
from app.services.password_login import verify_login_password

router = APIRouter(tags=["mcp-oauth"])
ALGORITHM = "HS256"
SCOPES = ["read", "write"]
MAX_OAUTH_BODY_BYTES = 64 * 1024
CLIENT_AUTH_METHODS = {"none", "client_secret_post", "client_secret_basic"}
LOGO_PATH = "/mcp/icons/dailyos-192.png"
ICON_MEDIA_TYPES = {
    "dailyos-192.png": "image/png",
    "dailyos-512.png": "image/png",
    "dailyos-logo.svg": "image/svg+xml",
}
BRAND_ASSET_HEADERS = {
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "public, max-age=3600",
}


def _secret(request: Request) -> str:
    return request.app.state.settings.jwt_secret.get_secret_value()


def _origin(request: Request) -> str:
    host = request.headers.get("host", "").strip()
    return f"{request.url.scheme}://{host}" if host else MCP_ORIGIN


def _valid_redirect_uri(uri: str) -> bool:
    if "#" in uri or any(ord(character) <= 32 or ord(character) == 127 for character in uri):
        return False
    try:
        parsed = urlsplit(uri)
        if parsed.port == 0 or parsed.username is not None or parsed.password is not None:
            return False
        if parsed.scheme == "https":
            return bool(parsed.hostname)
        return parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    except ValueError:
        return False


def _decode_client_id(request: Request, client_id: str) -> dict | None:
    if not client_id.startswith("dos_cid_"):
        return None
    try:
        claims = jwt.decode(client_id[len("dos_cid_"):], _secret(request), algorithms=[ALGORITHM])
        if (
            claims.get("typ") != "mcp_oauth_client"
            or not isinstance(claims.get("redirect_uris"), list)
            or claims.get("token_endpoint_auth_method") not in CLIENT_AUTH_METHODS
        ):
            return None
        return claims
    except jwt.PyJWTError:
        return None


def _client_secret(request: Request, client_id: str) -> str:
    value = hmac.new(_secret(request).encode(), f"client:{client_id}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


def _consent_page(params: dict[str, str], error: str = "") -> HTMLResponse:
    hidden = "\n".join(
        f'<input type="hidden" name="{html.escape(key, quote=True)}" value="{html.escape(value, quote=True)}">'
        for key, value in params.items()
    )
    client_name = html.escape(params.get("client_name", "MCP 客户端"))
    error_html = f'<p class="error">{html.escape(error)}</p>' if error else ""
    page = f'''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{SERVER_NAME}</title><link rel="icon" href="/mcp/favicon.ico"><style>
*{{box-sizing:border-box}}body{{margin:0;background:#f4f6f8;color:#18212b;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;min-height:100vh;display:grid;place-items:center;padding:24px}}
main{{width:min(100%,420px);background:white;border:1px solid #e3e8ed;border-radius:18px;padding:30px;box-shadow:0 12px 38px #18324a12}}h1{{font-size:23px;margin:0 0 8px}}.sub{{color:#667482;margin:0 0 24px}}label{{font-weight:600;display:block;margin:16px 0 7px}}input[type=text],input[type=password]{{width:100%;padding:12px;border:1px solid #ccd5dd;border-radius:9px;font:inherit}}button{{width:100%;margin-top:20px;border:0;border-radius:9px;padding:13px;background:#176b55;color:white;font:600 16px inherit;cursor:pointer}}.error{{color:#b42318;background:#fff1f0;padding:10px;border-radius:8px}}.hint{{font-size:13px;color:#667482;margin-top:7px}}
</style><main>
<img src="{LOGO_PATH}" alt="{SERVER_NAME}" width="48" height="48" style="border-radius:12px;" />
<h1>{SERVER_NAME}</h1><p class="sub">允许 <strong>{client_name}</strong> 访问你的 DailyOS 任务与数据。</p>{error_html}<form method="post" action="/oauth/authorize">{hidden}
<label for="identifier">用户名或邮箱 / Username or email</label><input id="identifier" name="identifier" type="text" autocomplete="username">
<label for="credential">账号密码或个人访问令牌</label><input id="credential" name="credential" type="password" autocomplete="current-password" required placeholder="密码或 dos_pat_..."><div class="hint">也可以直接粘贴个人访问令牌（dos_pat_...）。</div>
<button type="submit">授权连接</button></form></main></html>'''
    return HTMLResponse(page)


async def _read_payload(request: Request) -> dict[str, str]:
    content_type = request.headers.get("content-type", "").split(";", 1)[0].lower()
    raw = await read_body_limited(request, MAX_OAUTH_BODY_BYTES)
    if content_type == "application/json":
        value = json.loads(raw or b"{}")
        if not isinstance(value, dict):
            raise HTTPException(400, "Invalid OAuth request")
        return {str(k): str(v) for k, v in value.items() if v is not None}
    parsed = parse_qs(raw.decode("utf-8"), keep_blank_values=True)
    return {key: values[-1] for key, values in parsed.items()}


@router.get("/.well-known/oauth-protected-resource")
@router.get("/.well-known/oauth-protected-resource/mcp")
@router.get("/.well-known/oauth-protected-resource/mcp/")
async def protected_resource_metadata(request: Request) -> dict:
    origin = _origin(request)
    return {
        "resource": f"{origin}/mcp/",
        "resource_name": SERVER_NAME,
        "logo_uri": f"{origin}{LOGO_PATH}",
        "authorization_servers": [origin],
        "bearer_methods_supported": ["header"],
        "scopes_supported": SCOPES,
    }


@router.get("/.well-known/oauth-authorization-server")
@router.get("/.well-known/openid-configuration")
async def authorization_server_metadata(request: Request) -> dict:
    origin = _origin(request)
    return {
        "issuer": origin,
        "logo_uri": f"{origin}{LOGO_PATH}",
        "authorization_endpoint": f"{origin}/oauth/authorize",
        "token_endpoint": f"{origin}/oauth/token",
        "registration_endpoint": f"{origin}/oauth/register",
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none", "client_secret_post", "client_secret_basic"],
        "scopes_supported": SCOPES,
    }


@router.api_route("/icons/{filename}", methods=["GET", "HEAD"], include_in_schema=False)
@router.api_route("/mcp/icons/{filename}", methods=["GET", "HEAD"], include_in_schema=False)
async def mcp_icon(filename: str) -> FileResponse:
    media_type = ICON_MEDIA_TYPES.get(filename)
    if media_type is None:
        raise HTTPException(status_code=404)
    return FileResponse(BRAND_ASSETS / filename, media_type=media_type, headers=BRAND_ASSET_HEADERS)


@router.api_route("/favicon.ico", methods=["GET", "HEAD"], include_in_schema=False)
@router.api_route("/mcp/favicon.ico", methods=["GET", "HEAD"], include_in_schema=False)
async def favicon() -> FileResponse:
    return FileResponse(
        BRAND_ASSETS / "favicon.ico",
        media_type="image/vnd.microsoft.icon",
        headers=BRAND_ASSET_HEADERS,
    )


@router.post("/oauth/register", status_code=201)
async def register_client(request: Request):
    try:
        payload = json.loads(await read_body_limited(request, MAX_OAUTH_BODY_BYTES))
    except (json.JSONDecodeError, UnicodeDecodeError):
        return JSONResponse({"error": "invalid_client_metadata"}, status_code=400)
    if not isinstance(payload, dict):
        return JSONResponse({"error": "invalid_client_metadata"}, status_code=400)
    redirect_uris = payload.get("redirect_uris")
    if not isinstance(redirect_uris, list) or not redirect_uris or not all(
        isinstance(uri, str) and _valid_redirect_uri(uri) for uri in redirect_uris
    ):
        return JSONResponse({"error": "invalid_redirect_uri"}, status_code=400)
    auth_method = payload.get("token_endpoint_auth_method", "none")
    if not isinstance(auth_method, str) or auth_method not in CLIENT_AUTH_METHODS:
        return JSONResponse({"error": "invalid_client_metadata"}, status_code=400)
    now = datetime.now(UTC)
    claims = {
        "typ": "mcp_oauth_client",
        "redirect_uris": redirect_uris,
        "client_name": payload.get("client_name", "MCP 客户端"),
        "token_endpoint_auth_method": auth_method,
        "jti": str(uuid4()),
        "iat": now,
    }
    client_id = "dos_cid_" + jwt.encode(claims, _secret(request), algorithm=ALGORITHM)
    result = {
        "client_id": client_id,
        "client_name": claims["client_name"],
        "redirect_uris": redirect_uris,
        "grant_types": payload.get("grant_types", ["authorization_code", "refresh_token"]),
        "response_types": payload.get("response_types", ["code"]),
        "token_endpoint_auth_method": auth_method,
    }
    if auth_method != "none":
        result["client_secret"] = _client_secret(request, client_id)
    return JSONResponse(result, status_code=201)


@router.get("/oauth/authorize", response_class=HTMLResponse)
async def authorize_get(request: Request):
    params = dict(request.query_params)
    redirect_uri = params.get("redirect_uri", "")
    code_challenge = (params.get("code_challenge") or "").strip()
    if (
        params.get("response_type") != "code"
        or not params.get("client_id")
        or not _valid_redirect_uri(redirect_uri)
        or not code_challenge
        or params.get("code_challenge_method") != "S256"
    ):
        return HTMLResponse("无效的 OAuth 授权请求：PKCE (code_challenge / S256) 为必填", status_code=400)
    client_claims = _decode_client_id(request, params["client_id"])
    if client_claims is None:
        return HTMLResponse("无效的 OAuth 客户端", status_code=400)
    if redirect_uri not in client_claims["redirect_uris"]:
        return HTMLResponse("redirect_uri 未注册", status_code=400)
    if params.get("code_challenge_method") not in (None, "S256"):
        return HTMLResponse("仅支持 S256 PKCE", status_code=400)
    if params.get("scope", "read write").split() and not set(params.get("scope", "read write").split()) <= set(SCOPES):
        return HTMLResponse("请求的权限范围无效", status_code=400)
    if client_claims:
        params["client_name"] = str(client_claims.get("client_name", "MCP 客户端"))
    return _consent_page(params)


@router.post("/oauth/authorize")
async def authorize_post(request: Request):
    params = await _read_payload(request)
    credential = params.pop("credential", "")
    identifier = params.pop("identifier", "").strip()
    client_id = params.get("client_id", "")
    redirect_uri = params.get("redirect_uri", "")
    client_claims = _decode_client_id(request, client_id)
    requested_scopes = params.get("scope", "read write").split()
    code_challenge = (params.get("code_challenge") or "").strip()
    if (
        params.get("response_type") != "code"
        or not client_id
        or not code_challenge
        or params.get("code_challenge_method") != "S256"
        or not requested_scopes
        or not set(requested_scopes) <= set(SCOPES)
        or not _valid_redirect_uri(redirect_uri)
        or client_claims is None
        or redirect_uri not in client_claims["redirect_uris"]
    ):
        return HTMLResponse("无效的 OAuth 授权请求：PKCE (code_challenge / S256) 为必填", status_code=400)
    factory = request.app.state.session_factory
    user_id = None
    scopes = SCOPES
    async with factory() as session:
        if credential.startswith("dos_pat_"):
            pat = await verify_pat(credential, session)
            if pat is not None:
                if not await session.scalar(select(User.is_active).where(User.id == pat.user_id)):
                    raise HTTPException(403, "Account is disabled")
                user_id = pat.user_id
                scopes = list(pat.scopes_json or [])
                await session.commit()
        if user_id is None and identifier:
            user = await verify_login_password(
                request, identifier, lambda: authenticate_password(session, identifier, credential)
            )
            if user is not None:
                if not user.is_active:
                    raise HTTPException(403, "Account is disabled")
                user_id = user.id
    if user_id is None:
        display = client_claims.get("client_name", "MCP 客户端") if client_claims else "MCP 客户端"
        return _consent_page({**params, "client_name": str(display)}, "密码或令牌无效，请重试")
    scopes = [scope for scope in requested_scopes if scope in scopes]
    if not scopes:
        return _consent_page(params, "密码或令牌无效，请重试")
    now = datetime.now(UTC)
    code = jwt.encode({
        "typ": "mcp_oauth_code", "sub": str(user_id), "client_id": client_id, "jti": str(uuid4()),
        "redirect_uri": redirect_uri, "code_challenge": params.get("code_challenge"),
        "code_challenge_method": params.get("code_challenge_method"), "scopes": scopes,
        "iat": now, "exp": now + timedelta(minutes=5),
    }, _secret(request), algorithm=ALGORITHM)
    async with factory() as session:
        session.add(McpOAuthAuthorizationCode(
            code_hash=hashlib.sha256(code.encode()).hexdigest(),
            expires_at=now + timedelta(minutes=5),
        ))
        await session.commit()
    parsed = urlsplit(redirect_uri)
    query = parse_qs(parsed.query, keep_blank_values=True)
    query["code"] = [code]
    if params.get("state") is not None:
        query["state"] = [params["state"]]
    location = urlunsplit((parsed.scheme, parsed.netloc, parsed.path, urlencode(query, doseq=True), parsed.fragment))
    return RedirectResponse(location, status_code=302)


ACCESS_TTL = timedelta(days=30)
REFRESH_TTL = timedelta(days=90)


def _resource_audience(request: Request) -> str:
    return f"{_origin(request)}/mcp/"


def _issue_tokens(
    request: Request, user_id: str, client_id: str, scopes: list[str]
) -> tuple[dict, str, datetime]:
    now = datetime.now(UTC)
    aud = _resource_audience(request)
    access_jti = str(uuid4())
    refresh_jti = str(uuid4())
    access = jwt.encode({
        "typ": "mcp_oauth", "sub": user_id, "jti": access_jti, "aud": aud,
        "client_id": client_id, "scopes": scopes, "iat": now, "exp": now + ACCESS_TTL,
    }, _secret(request), algorithm=ALGORITHM)
    refresh = jwt.encode({
        "typ": "mcp_oauth_refresh", "sub": user_id, "jti": refresh_jti, "aud": aud,
        "client_id": client_id, "scopes": scopes, "iat": now, "exp": now + REFRESH_TTL,
    }, _secret(request), algorithm=ALGORITHM)
    payload = {
        "access_token": access, "token_type": "Bearer", "expires_in": 2592000,
        "refresh_token": refresh, "scope": " ".join(scopes),
    }
    return payload, refresh_jti, now + REFRESH_TTL


async def _persist_grant(
    session_factory, *, user_id: str, client_id: str, scopes: list[str],
    refresh_jti: str, expires_at: datetime,
) -> None:
    async with session_factory() as session:
        owner_id = UUID(user_id)
        is_active = await session.scalar(select(User.is_active).where(User.id == owner_id))
        if is_active is None:
            raise ValueError("Invalid authorization code subject")
        if not is_active:
            raise HTTPException(403, "Account is disabled")
        session.add(McpOAuthGrant(
            user_id=owner_id, refresh_jti=refresh_jti, client_id=client_id,
            scopes_json=scopes, expires_at=expires_at,
        ))
        await session.commit()


@router.post("/oauth/token")
async def token(request: Request):
    try:
        params = await _read_payload(request)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return JSONResponse({"error": "invalid_request"}, status_code=400)
    basic_id = basic_secret = None
    authorization = request.headers.get("authorization", "")
    if authorization.lower().startswith("basic "):
        try:
            basic_id, basic_secret = base64.b64decode(authorization.split(None, 1)[1]).decode().split(":", 1)
        except (ValueError, UnicodeDecodeError):
            return JSONResponse({"error": "invalid_client"}, status_code=401)
    client_id = basic_id or params.get("client_id", "")
    client_claims = _decode_client_id(request, client_id) if client_id else None
    if not client_id or client_claims is None:
        return JSONResponse({"error": "invalid_client"}, status_code=401)
    if client_claims.get("token_endpoint_auth_method") != "none":
        supplied = basic_secret or params.get("client_secret", "")
        if not hmac.compare_digest(supplied, _client_secret(request, client_id)):
            return JSONResponse({"error": "invalid_client"}, status_code=401)
    elif basic_secret is not None or params.get("client_secret"):
        return JSONResponse({"error": "invalid_client"}, status_code=401)
    grant_type = params.get("grant_type")
    session_factory = request.app.state.session_factory
    if grant_type == "authorization_code":
        try:
            claims = jwt.decode(params.get("code", ""), _secret(request), algorithms=[ALGORITHM])
            if claims.get("typ") != "mcp_oauth_code" or claims.get("redirect_uri") != params.get("redirect_uri"):
                raise ValueError("Invalid authorization code")
            if params.get("redirect_uri") not in client_claims["redirect_uris"]:
                raise ValueError("Unregistered redirect URI")
            if client_id and claims.get("client_id") != client_id:
                raise ValueError("Client mismatch")
            challenge = claims.get("code_challenge")
            if not challenge:
                raise ValueError("Missing PKCE challenge on authorization code")
            verifier = params.get("code_verifier", "")
            digest = hashlib.sha256(verifier.encode()).digest()
            actual = base64.urlsafe_b64encode(digest).decode().rstrip("=")
            if claims.get("code_challenge_method") != "S256" or not hmac.compare_digest(actual, challenge):
                raise ValueError("Invalid PKCE verifier")
            code_digest = hashlib.sha256(params.get("code", "").encode()).hexdigest()
            async with session_factory() as session:
                consumed = await session.execute(
                    update(McpOAuthAuthorizationCode)
                    .where(
                        McpOAuthAuthorizationCode.code_hash == code_digest,
                        McpOAuthAuthorizationCode.consumed_at.is_(None),
                        McpOAuthAuthorizationCode.expires_at > datetime.now(UTC),
                    )
                    .values(consumed_at=datetime.now(UTC))
                )
                if consumed.rowcount != 1:
                    raise ValueError("Authorization code was already used")
                await session.commit()
            tokens, refresh_jti, expires_at = _issue_tokens(
                request, claims["sub"], claims.get("client_id", ""), claims["scopes"]
            )
            await _persist_grant(
                session_factory, user_id=claims["sub"], client_id=claims.get("client_id", ""),
                scopes=claims["scopes"], refresh_jti=refresh_jti, expires_at=expires_at,
            )
            return JSONResponse(tokens)
        except (jwt.PyJWTError, KeyError, TypeError, ValueError):
            return JSONResponse({"error": "invalid_grant"}, status_code=400)
    if grant_type == "refresh_token":
        audience = _resource_audience(request)
        try:
            claims = jwt.decode(
                params.get("refresh_token", ""), _secret(request),
                algorithms=[ALGORITHM], audience=audience,
            )
            if claims.get("typ") != "mcp_oauth_refresh" or (client_id and claims.get("client_id") != client_id):
                raise ValueError("Invalid refresh token")
            refresh_jti = claims.get("jti")
            if not refresh_jti:
                raise ValueError("Refresh token missing jti")
            async with session_factory() as session:
                grant = await session.scalar(
                    select(McpOAuthGrant).where(McpOAuthGrant.refresh_jti == refresh_jti)
                )
                if grant is None or grant.revoked_at is not None:
                    raise ValueError("Unknown or replayed refresh token")
                if str(grant.user_id) != claims["sub"]:
                    raise ValueError("Refresh token subject mismatch")
                if not await session.scalar(select(User.is_active).where(User.id == grant.user_id)):
                    raise HTTPException(403, "Account is disabled")
            tokens, new_refresh_jti, expires_at = _issue_tokens(
                request, claims["sub"], claims.get("client_id", ""), claims["scopes"]
            )
            async with session_factory() as session:
                grant = await session.scalar(
                    select(McpOAuthGrant).where(McpOAuthGrant.refresh_jti == refresh_jti)
                )
                grant.revoked_at = datetime.now(UTC)
                grant.rotated_to_jti = new_refresh_jti
                session.add(McpOAuthGrant(
                    user_id=UUID(claims["sub"]), refresh_jti=new_refresh_jti,
                    client_id=claims.get("client_id", ""), scopes_json=claims["scopes"],
                    expires_at=expires_at,
                ))
                await session.commit()
            return JSONResponse(tokens)
        except (jwt.PyJWTError, KeyError, TypeError, ValueError):
            return JSONResponse({"error": "invalid_grant"}, status_code=400)
    return JSONResponse({"error": "unsupported_grant_type"}, status_code=400)
