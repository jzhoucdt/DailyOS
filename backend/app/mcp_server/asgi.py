"""ASGI adapter for mounting the authenticated MCP transport at ``/mcp``."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import async_sessionmaker
import jwt
from uuid import UUID
from fastapi.responses import JSONResponse
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from sqlalchemy import select

from app.db.models import User
from app.mcp_server import MCP_ORIGIN
from app.mcp_server.auth import AccountDisabledError, AuthenticationError, McpPrincipal, authenticate_token
from app.mcp_server.modules import current_modules, parse_modules
from app.mcp_server.server import create_mcp_server
from app.mcp_server.tools.daily import current_principal


class PatAuthMiddleware:
    def __init__(self, app, session_factory: async_sessionmaker, settings, server=None):
        self.app = app
        self.server = server
        self.session_factory = session_factory
        self.settings = settings

    def lifespan(self):
        """Return the singleton MCP session manager lifespan context manager."""
        if self.server is None:
            raise RuntimeError("PatAuthMiddleware was initialized without an MCP server")
        return self.server.session_manager.run()

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        authorizations = [
            value.decode("latin-1")
            for key, value in scope.get("headers", [])
            if key.lower() == b"authorization"
        ]
        authorization = authorizations[0] if len(authorizations) == 1 else None
        client = scope.get("client")
        client_ip = client[0] if client else None
        headers = {key.lower(): value for key, value in scope.get("headers", [])}
        try:
            scheme, _, credential = (authorization or "").partition(" ")
            if scheme.lower() == "bearer" and credential.startswith("dos_pat_"):
                async with self.session_factory() as session:
                    principal = await authenticate_token(session, authorization, client_ip)
            elif scheme.lower() == "bearer" and credential:
                host = headers.get(b"host", b"").decode("latin-1").strip()
                proto = headers.get(b"x-forwarded-proto", b"").decode("latin-1").split(",", 1)[0].strip()
                if not proto:
                    proto = "https"
                origin = f"{proto}://{host}" if host else MCP_ORIGIN
                claims = jwt.decode(
                    credential,
                    self.settings.jwt_secret.get_secret_value(),
                    algorithms=["HS256"],
                    audience=f"{origin}/mcp/",
                )
                if claims.get("typ") != "mcp_oauth" or claims.get("scopes") != ["read", "write"]:
                    raise AuthenticationError("Invalid OAuth access token")
                principal = McpPrincipal(
                    UUID(claims["sub"]), UUID(claims["jti"]), frozenset(claims["scopes"])
                )
                async with self.session_factory() as session:
                    is_active = await session.scalar(select(User.is_active).where(User.id == principal.user_id))
                if is_active is None:
                    raise AuthenticationError("Invalid OAuth access token")
                if not is_active:
                    raise AccountDisabledError("Account is disabled")
            else:
                raise AuthenticationError("Missing bearer token")
        except AccountDisabledError as error:
            await JSONResponse({"detail": str(error)}, status_code=403)(scope, receive, send)
            return
        except (AuthenticationError, jwt.PyJWTError, KeyError, ValueError, TypeError):
            host = headers.get(b"host", b"").decode("latin-1").strip()
            proto = headers.get(b"x-forwarded-proto", b"").decode("latin-1").split(",", 1)[0].strip()
            if not proto:
                proto = "https"
            origin = f"{proto}://{host}" if host else MCP_ORIGIN
            body = b'{"detail":"Invalid or missing MCP personal access token"}'
            await send({
                "type": "http.response.start",
                "status": 401,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode()),
                    (b"www-authenticate", f'Bearer resource_metadata="{origin}/.well-known/oauth-protected-resource"'.encode("latin-1")),
                ],
            })
            await send({"type": "http.response.body", "body": body})
            return

        if scope.get("method", "").upper() == "GET":
            # Stateless Streamable HTTP does not offer a standalone server-initiated SSE stream.
            # Per the MCP Streamable HTTP spec, return 405 so clients do not hold open zombie streams.
            body = b'{"detail":"Standalone SSE stream is not supported in stateless mode"}'
            await send({
                "type": "http.response.start",
                "status": 405,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode()),
                    (b"allow", b"POST"),
                ],
            })
            await send({"type": "http.response.body", "body": body})
            return

        token = current_principal.set(principal)
        modules_token = current_modules.set(parse_modules(scope.get("query_string", b"")))
        try:
            session_manager = self.server.session_manager if self.server is not None else None
            if session_manager is not None and session_manager._task_group is not None:
                # Production path: reuse the singleton FastMCP server and its
                # lifespan-managed StreamableHTTPSessionManager (zero per-request rebuild).
                await self.app(scope, receive, send)
            elif self.server is not None:
                # Fallback for ASGI test transports that do not run FastAPI lifespan:
                # reuse self.server._mcp_server without rebuilding tool schemas.
                fallback_manager = StreamableHTTPSessionManager(
                    app=self.server._mcp_server,
                    json_response=True,
                    stateless=True,
                    security_settings=self.server.settings.transport_security,
                )
                async with fallback_manager.run():
                    await fallback_manager.handle_request(scope, receive, send)
            else:
                await self.app(scope, receive, send)
        finally:
            current_modules.reset(modules_token)
            current_principal.reset(token)


def create_mcp_asgi_app(session_factory: async_sessionmaker, settings):
    """Create the MCP ASGI application to mount at ``/mcp`` in FastAPI."""
    server = create_mcp_server(session_factory, settings)
    return PatAuthMiddleware(server.streamable_http_app(), session_factory, settings, server=server)
