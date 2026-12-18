"""Construction of the DailyOS MCP server."""

from base64 import b64encode

from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import Icon
from sqlalchemy.ext.asyncio import async_sessionmaker

from app import APP_VERSION
from app.mcp_server import BRAND_ASSETS, SERVER_NAME
from app.mcp_server.modules import module_enabled
from app.mcp_server.tools.daily import register_daily_tools

ICON_DATA = b64encode((BRAND_ASSETS / "dailyos-logo.svg").read_bytes()).decode("ascii")


class _DailyFastMCP(FastMCP):
    async def list_tools(self):
        return [tool for tool in await super().list_tools() if module_enabled(tool.name)]

    async def call_tool(self, name, arguments):
        if not module_enabled(name):
            raise ToolError(f"Forbidden: {name} is outside the enabled MCP modules")
        return await super().call_tool(name, arguments)


def create_mcp_server(session_factory: async_sessionmaker, settings) -> FastMCP:
    server = _DailyFastMCP(
        SERVER_NAME,
        instructions="DailyOS task, project, habit, and focus tools.",
        icons=[
            Icon(src=f"data:image/svg+xml;base64,{ICON_DATA}", mimeType="image/svg+xml", sizes=["any"]),
        ],
        streamable_http_path="/",
        stateless_http=True,
        json_response=True,
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )
    # FastMCP in mcp 1.30.0 has no version parameter: serverInfo.version otherwise
    # falls back to the installed SDK package version, so inject the app version explicitly.
    server._mcp_server.version = APP_VERSION
    register_daily_tools(server, session_factory)
    return server
