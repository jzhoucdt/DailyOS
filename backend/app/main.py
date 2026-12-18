from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.ext.asyncio import async_sessionmaker

from app import APP_VERSION
from app.api.caldav import router as caldav_router
from app.api.v1.admin import router as admin_router
from app.api.v1.announcements import router as announcements_router
from app.api.v1.auth import router as auth_router
from app.api.v1.calendar_sync import install_feed_access_log_filter
from app.api.v1.calendar_sync import router as calendar_sync_router
from app.api.v1.files import avatar_router, router as files_router
from app.api.v1.focus import router as focus_router
from app.api.v1.habits import router as habits_router
from app.api.v1.import_ticktick import router as import_ticktick_router
from app.api.v1.mcp_oauth import router as mcp_oauth_router
from app.api.v1.oidc import router as oidc_router
from app.api.v1.preferences import router as preferences_router
from app.api.v1.projects import router as projects_router
from app.api.v1.releases import router as releases_router
from app.api.v1.sync import router as sync_router
from app.api.v1.tags import router as tags_router
from app.api.v1.tasks import router as tasks_router
from app.api.v1.ws import router as ws_router
from app.core.config import CorsSettings, Settings
from app.db.session import create_db_engine
from app.mcp_server.asgi import create_mcp_asgi_app
from app.services.password_login import PasswordLoginLimiter
from app.ws.hub import hub

api_v1_router = APIRouter(prefix="/api/v1")
health_router = APIRouter()


class McpRootPathMiddleware:
    """Route the MCP root without a trailing slash to the same ASGI mount."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope.get("path") == "/mcp":
            scope = {**scope, "path": "/mcp/"}
        await self.app(scope, receive, send)

for router in (
    auth_router,
    oidc_router,
    calendar_sync_router,
    admin_router,
    announcements_router,
    projects_router,
    tags_router,
    tasks_router,
    focus_router,
    habits_router,
    import_ticktick_router,
    preferences_router,
    releases_router,
    sync_router,
    files_router,
    avatar_router,
):
    api_v1_router.include_router(router)


@api_v1_router.get("/healthz", tags=["health"])
async def healthz() -> dict[str, str]:
    return {"status": "ok", "version": APP_VERSION}


@health_router.get("/healthz", include_in_schema=False)
async def legacy_healthz() -> dict[str, str]:
    return {"status": "ok"}


def create_app(settings: Settings | None = None) -> FastAPI:
    install_feed_access_log_filter()

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        application.state.settings = settings if settings is not None else Settings()
        application.state.password_login_limiter = PasswordLoginLimiter()
        engine = create_db_engine(application.state.settings.database_url)
        try:
            application.state.session_factory = async_sessionmaker(
                engine, expire_on_commit=False
            )
            application.state.ws_hub = hub
            mcp_asgi_app = create_mcp_asgi_app(
                application.state.session_factory,
                application.state.settings,
            )
            application.state.mcp_asgi_app = mcp_asgi_app
            async with mcp_asgi_app.lifespan():
                yield
        finally:
            await engine.dispose()

    application = FastAPI(title="DailyOS API", version=APP_VERSION, lifespan=lifespan)
    cors_origins = (
        settings.cors_origins if settings is not None else CorsSettings().cors_origins
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    application.include_router(health_router)
    application.include_router(caldav_router)
    application.include_router(api_v1_router)
    application.include_router(files_router, include_in_schema=False)
    application.include_router(mcp_oauth_router)

    async def _mcp_asgi_dispatcher(scope, receive, send):
        if scope.get("path") == "":
            scope = {**scope, "path": "/"}
        mcp_app = getattr(application.state, "mcp_asgi_app", None)
        if mcp_app is None:
            mcp_app = create_mcp_asgi_app(
                application.state.session_factory,
                application.state.settings,
            )
            application.state.mcp_asgi_app = mcp_app
        await mcp_app(scope, receive, send)

    application.mount("/mcp", _mcp_asgi_dispatcher)
    application.add_middleware(McpRootPathMiddleware)
    application.include_router(ws_router)
    return application


app = create_app()
