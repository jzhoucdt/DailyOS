"""Streamable HTTP client for the DailyOS MCP endpoint."""

from __future__ import annotations

import json
from collections.abc import Iterator
from itertools import count
from typing import Any, Self
from urllib.parse import urlsplit, urlunsplit

import httpx

from . import __version__

PROTOCOL_VERSION = "2025-03-26"
SESSION_HEADER = "Mcp-Session-Id"
PROTOCOL_HEADER = "MCP-Protocol-Version"


class DailyOSError(Exception):
    """Base exception for DailyOS failures."""


class DailyOSAuthError(DailyOSError):
    """The server refused the supplied credentials."""


class DailyOSConnectionError(DailyOSError):
    """The server could not be reached or returned an unusable response."""


class DailyOSToolError(DailyOSError):
    """An MCP tool call failed."""


def _endpoint(url: str) -> str:
    try:
        parts = urlsplit(url)
        valid = (
            parts.scheme in {"http", "https"}
            and parts.hostname
            and parts.username is None
            and parts.port != 0
            and not parts.fragment
        )
    except ValueError:
        valid = False
    if not valid:
        raise DailyOSConnectionError("Provide a valid HTTP or HTTPS DailyOS URL.")
    path = parts.path.rstrip("/")
    if not path.endswith("/mcp"):
        path += "/mcp"
    return urlunsplit(parts._replace(path=f"{path}/"))


def _read_events(response: httpx.Response) -> Iterator[Any]:
    response.encoding = "utf-8"
    data: list[str] = []
    for index, line in enumerate(response.iter_lines()):
        if index == 0:
            line = line.removeprefix("\ufeff")
        if not line:
            payload = "\n".join(data)
            data.clear()
            if payload.strip():
                yield json.loads(payload)
            continue
        field, _, value = line.partition(":")
        if field == "data":
            data.append(value.removeprefix(" "))
    payload = "\n".join(data)
    if payload.strip():
        yield json.loads(payload)


def _content_value(block: Any) -> Any:
    if isinstance(block, dict) and isinstance(block.get("text"), str):
        try:
            return json.loads(block["text"])
        except json.JSONDecodeError:
            return block["text"]
    return block


class MCPClient:
    """A synchronous MCP client for one CLI operation."""

    def __init__(
        self,
        url: str,
        token: str,
        timeout: float = 30.0,
        *,
        transport: httpx.BaseTransport | None = None,
        notify_initialized: bool = True,
    ) -> None:
        self.endpoint = _endpoint(url)
        if not token or not token.isascii() or not token.isprintable():
            raise DailyOSAuthError("Provide a valid personal access token.")
        self._token = token
        self._notify_initialized = notify_initialized
        self._request_ids = count(1)
        self._initialized: dict[str, Any] | None = None
        self._http = httpx.Client(
            timeout=timeout,
            transport=transport,
            headers={
                "Authorization": f"Bearer {token}",
                "Accept": "application/json, text/event-stream",
            },
        )

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def close(self) -> None:
        try:
            if SESSION_HEADER in self._http.headers and not self._http.is_closed:
                with self._http.stream("DELETE", self.endpoint, timeout=2.0):
                    pass
        except httpx.HTTPError:
            pass
        finally:
            self._http.close()

    def initialize(self) -> dict[str, Any]:
        if self._initialized is None:
            result = self._request("initialize", {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": "dailyos-cli", "version": __version__},
            })
            version = result.get("protocolVersion")
            if not isinstance(version, str) or not version:
                raise DailyOSConnectionError("The MCP server did not negotiate a protocol version.")
            self._http.headers[PROTOCOL_HEADER] = version
            if self._notify_initialized:
                self._request("notifications/initialized", notification=True)
            self._initialized = result
        return self._initialized

    def list_tools(self) -> list[dict[str, Any]]:
        self.initialize()
        tools: list[dict[str, Any]] = []
        cursor: str | None = None
        seen_cursors: set[str] = set()
        while True:
            params = {} if cursor is None else {"cursor": cursor}
            result = self._request("tools/list", params)
            page = result.get("tools")
            if not isinstance(page, list) or any(
                not isinstance(tool, dict) or not isinstance(tool.get("name"), str)
                for tool in page
            ):
                raise DailyOSConnectionError("The MCP server returned an invalid tools list.")
            tools.extend(page)
            cursor = result.get("nextCursor")
            if cursor is None:
                return tools
            if not isinstance(cursor, str) or cursor in seen_cursors:
                raise DailyOSConnectionError("The MCP server returned an invalid pagination cursor.")
            seen_cursors.add(cursor)

    def call_tool(self, name: str, arguments: dict[str, Any] | None = None) -> Any:
        self.initialize()
        result = self._request("tools/call", {"name": name, "arguments": arguments or {}})
        content = result.get("content", [])
        if not isinstance(content, list):
            raise DailyOSConnectionError("The MCP server returned invalid tool content.")
        if result.get("isError") is True:
            message = "\n".join(
                block["text"] for block in content
                if isinstance(block, dict) and isinstance(block.get("text"), str)
            )
            raise DailyOSToolError(self._redact(message) if message else f"MCP tool {name} failed.")
        structured = result.get("structuredContent")
        if structured is not None:
            # FastMCP wraps return values with a non-object schema this way.
            if isinstance(structured, dict) and set(structured) == {"result"}:
                return structured["result"]
            return structured
        if len(content) == 1:
            return _content_value(content[0])
        return [_content_value(block) for block in content]

    def _redact(self, message: str) -> str:
        return message.replace(self._token, "[redacted]") if self._token else message

    def _request(
        self,
        method: str,
        params: dict[str, Any] | None = None,
        *,
        notification: bool = False,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            payload["params"] = params
        request_id = None if notification else next(self._request_ids)
        if request_id is not None:
            payload["id"] = request_id
        try:
            with self._http.stream("POST", self.endpoint, json=payload) as response:
                self._check_status(response.status_code)
                if request_id is None:
                    return {}
                reply = self._read_reply(response, request_id)
                result = self._result(reply, method)
                if method == "initialize" and SESSION_HEADER in response.headers:
                    self._http.headers[SESSION_HEADER] = response.headers[SESSION_HEADER]
                return result
        except httpx.TimeoutException as exc:
            raise DailyOSConnectionError("The DailyOS request timed out.") from exc
        except (httpx.HTTPError, httpx.InvalidURL, UnicodeError) as exc:
            raise DailyOSConnectionError("Could not exchange an HTTP request with DailyOS.") from exc
        except json.JSONDecodeError as exc:
            raise DailyOSConnectionError("The DailyOS server returned invalid JSON.") from exc

    def _check_status(self, status_code: int) -> None:
        if 200 <= status_code < 300:
            return
        if status_code == 401:
            raise DailyOSAuthError("DailyOS rejected the personal access token (HTTP 401).")
        if status_code == 403:
            raise DailyOSAuthError("DailyOS denied access to the MCP endpoint (HTTP 403).")
        if status_code == 404 and SESSION_HEADER in self._http.headers:
            self._initialized = None
            del self._http.headers[SESSION_HEADER]
            self._http.headers.pop(PROTOCOL_HEADER, None)
            raise DailyOSConnectionError("The DailyOS MCP session expired (HTTP 404).")
        raise DailyOSConnectionError(f"The DailyOS MCP endpoint returned HTTP {status_code}.")

    @staticmethod
    def _read_reply(response: httpx.Response, request_id: int) -> dict[str, Any]:
        content_type = response.headers.get("Content-Type", "").partition(";")[0].strip().lower()
        if content_type == "application/json":
            response.read()
            reply = response.json()
            if isinstance(reply, dict) and reply.get("id") == request_id:
                return reply
        elif content_type == "text/event-stream":
            for event in _read_events(response):
                if isinstance(event, dict) and event.get("id") == request_id:
                    return event
        else:
            raise DailyOSConnectionError("The DailyOS MCP endpoint returned an unexpected response type.")
        raise DailyOSConnectionError("The DailyOS MCP response did not match the request ID.")

    def _result(self, reply: dict[str, Any], method: str) -> dict[str, Any]:
        if reply.get("jsonrpc") != "2.0":
            raise DailyOSConnectionError("The DailyOS server did not return a JSON-RPC 2.0 response.")
        error = reply.get("error")
        if isinstance(error, dict):
            code = error.get("code", "unknown")
            message = error.get("message", "Unspecified error")
            error_type = DailyOSToolError if method == "tools/call" else DailyOSError
            raise error_type(self._redact(f"MCP {method} failed ({code}). {message}"))
        result = reply.get("result")
        if not isinstance(result, dict):
            raise DailyOSConnectionError(f"The DailyOS server omitted a valid result for {method}.")
        return result
