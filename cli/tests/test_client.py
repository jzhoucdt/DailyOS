import json

import httpx
import pytest

from dailyos_cli import __version__
from dailyos_cli.client import (
    DailyOSAuthError,
    DailyOSConnectionError,
    DailyOSError,
    DailyOSToolError,
    MCPClient,
)

URL = "https://dailyos.example.com"
TOKEN = "dos_pat_your_token_here"
INITIALIZED = {
    "protocolVersion": "2025-06-18",
    "capabilities": {"tools": {}},
    "serverInfo": {"name": "DailyOS", "version": "0.1.9"},
}


def _client(handler, **kwargs):
    return MCPClient(URL, TOKEN, transport=httpx.MockTransport(handler), **kwargs)


def _reply(payload, result, **kwargs):
    return httpx.Response(200, json={"jsonrpc": "2.0", "id": payload["id"], "result": result}, **kwargs)


def _after_initialize(handler):
    def respond(request):
        payload = json.loads(request.content)
        if payload["method"] == "initialize":
            return _reply(payload, INITIALIZED)
        if payload["method"] == "notifications/initialized":
            return httpx.Response(202)
        return handler(request, payload)

    return respond


def test_stateful_handshake_tool_requests_and_session_cleanup():
    requests = []

    def respond(request):
        assert request.url == f"{URL}/mcp/"
        assert request.headers["Authorization"] == f"Bearer {TOKEN}"
        assert request.headers["Accept"] == "application/json, text/event-stream"
        if request.method == "DELETE":
            assert request.headers["Mcp-Session-Id"] == "session-example"
            assert request.headers["MCP-Protocol-Version"] == "2025-06-18"
            requests.append("DELETE")
            return httpx.Response(204)

        assert request.method == "POST"
        assert request.headers["Content-Type"] == "application/json"
        payload = json.loads(request.content)
        assert payload["jsonrpc"] == "2.0"
        method = payload["method"]
        requests.append(method)
        if method == "initialize":
            assert "Mcp-Session-Id" not in request.headers
            assert "MCP-Protocol-Version" not in request.headers
            assert payload == {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "capabilities": {},
                    "clientInfo": {"name": "dailyos-cli", "version": __version__},
                },
            }
            return _reply(payload, INITIALIZED, headers={"Mcp-Session-Id": "session-example"})

        assert request.headers["Mcp-Session-Id"] == "session-example"
        assert request.headers["MCP-Protocol-Version"] == "2025-06-18"
        if method == "notifications/initialized":
            assert payload == {"jsonrpc": "2.0", "method": "notifications/initialized"}
            return httpx.Response(202)
        if method == "tools/list":
            assert payload["id"] == 2
            assert payload["params"] == {}
            return _reply(payload, {"tools": [{"name": "daily_list_tasks"}]})

        assert method == "tools/call"
        assert payload["id"] == 3
        assert payload["params"] == {"name": "daily_list_tasks", "arguments": {"limit": 1}}
        return _reply(payload, {
            "structuredContent": {"result": [{"title": "Réviser"}]},
            "content": [{"type": "text", "text": "A different representation"}],
        })

    with _client(respond) as client:
        assert client.initialize() == INITIALIZED
        assert client.initialize() == INITIALIZED
        assert client.list_tools() == [{"name": "daily_list_tasks"}]
        assert client.call_tool("daily_list_tasks", {"limit": 1}) == [{"title": "Réviser"}]
    assert requests == ["initialize", "notifications/initialized", "tools/list", "tools/call", "DELETE"]


@pytest.mark.parametrize("url", [URL, f"{URL}/", f"{URL}/mcp", f"{URL}/mcp/"])
def test_stateless_endpoint_and_optional_initialized_notification(url):
    def respond(request):
        assert request.url == f"{URL}/mcp/"
        assert "Mcp-Session-Id" not in request.headers
        payload = json.loads(request.content)
        assert payload["method"] == "initialize"
        return _reply(payload, INITIALIZED)

    with MCPClient(url, TOKEN, transport=httpx.MockTransport(respond), notify_initialized=False) as client:
        assert client.initialize() == INITIALIZED


def test_tools_list_follows_cursor():
    def respond(request, payload):
        assert "Mcp-Session-Id" not in request.headers
        assert payload["method"] == "tools/list"
        if not payload["params"]:
            return _reply(payload, {"tools": [{"name": "daily_list_tasks"}], "nextCursor": "page-2"})
        assert payload["params"] == {"cursor": "page-2"}
        return _reply(payload, {"tools": [{"name": "daily_list_tags"}]})

    with _client(_after_initialize(respond)) as client:
        assert client.list_tools() == [{"name": "daily_list_tasks"}, {"name": "daily_list_tags"}]


def test_tools_list_rejects_a_repeated_cursor():
    def respond(request, payload):
        return _reply(payload, {"tools": [], "nextCursor": "same-page"})

    with _client(_after_initialize(respond)) as client, pytest.raises(DailyOSConnectionError, match="cursor"):
        client.list_tools()


@pytest.mark.parametrize(("result", "expected"), [
    ({"structuredContent": {"total_seconds": 120}}, {"total_seconds": 120}),
    ({"structuredContent": {"result": []}}, []),
    ({"content": [{"type": "text", "text": '{"name": "Étude"}'}]}, {"name": "Étude"}),
    ({"content": [{"type": "text", "text": "plain text"}]}, "plain text"),
    ({"content": [
        {"type": "text", "text": '{"name": "One"}'},
        {"type": "text", "text": '{"name": "Two"}'},
    ]}, [{"name": "One"}, {"name": "Two"}]),
    ({"content": [{"type": "image", "data": "YQ==", "mimeType": "image/png"}]},
     {"type": "image", "data": "YQ==", "mimeType": "image/png"}),
    ({"content": []}, []),
])
def test_tool_return_values(result, expected):
    def respond(request, payload):
        assert payload["method"] == "tools/call"
        assert payload["params"]["arguments"] == {}
        return _reply(payload, result)

    with _client(_after_initialize(respond)) as client:
        assert client.call_tool("daily_list_tags") == expected


def test_sse_reads_matching_reply_without_waiting_for_stream_close():
    class EventStream(httpx.SyncByteStream):
        def __init__(self, request_id):
            self.request_id = request_id
            self.closed = False

        def __iter__(self):
            yield b"\xef\xbb\xbf: keepalive\r\n\r\nid: starter\r\ndata:\r\n\r\n"
            yield b'data: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n'
            yield b'data: {"jsonrpc":"2.0","id":999,"result":{}}\r\n\r\n'
            yield f'event: message\r\ndata: {{"jsonrpc":"2.0","id":{self.request_id},\r\n'.encode()
            yield 'data: "result":{"structuredContent":{"name":"Étude"}}}\r\n\r\n'.encode()
            pytest.fail("Client kept reading the SSE stream after receiving its reply")

        def close(self):
            self.closed = True

    streams = []

    def respond(request, payload):
        stream = EventStream(payload["id"])
        streams.append(stream)
        return httpx.Response(200, headers={"Content-Type": "text/event-stream; charset=utf-8"}, stream=stream)

    with _client(_after_initialize(respond)) as client:
        assert client.call_tool("daily_list_tags") == {"name": "Étude"}
    assert all(stream.closed for stream in streams)


def test_sse_initialization_and_trailing_data_event():
    def respond(request):
        payload = json.loads(request.content)
        result = json.dumps({"jsonrpc": "2.0", "id": payload["id"], "result": INITIALIZED})
        return httpx.Response(200, headers={"Content-Type": "text/event-stream"}, text=f"data: {result}")

    with _client(respond, notify_initialized=False) as client:
        assert client.initialize() == INITIALIZED


@pytest.mark.parametrize(("status", "error", "message"), [
    (401, DailyOSAuthError, "401"),
    (403, DailyOSAuthError, "403"),
    (404, DailyOSConnectionError, "404"),
    (500, DailyOSConnectionError, "500"),
])
def test_http_errors(status, error, message):
    with _client(lambda request: httpx.Response(status, text=TOKEN)) as client:
        with pytest.raises(error, match=message) as raised:
            client.initialize()
    assert TOKEN not in str(raised.value)


def test_redirect_is_rejected_without_resending_credentials():
    def respond(request):
        assert request.url == f"{URL}/mcp/"
        return httpx.Response(307, headers={"Location": "https://redirect.example.com/mcp/"})

    with _client(respond) as client, pytest.raises(DailyOSConnectionError, match="307"):
        client.initialize()


@pytest.mark.parametrize(("method", "error_type"), [
    ("initialize", DailyOSError),
    ("tools/call", DailyOSToolError),
])
def test_json_rpc_errors(method, error_type):
    def respond(request):
        payload = json.loads(request.content)
        if payload["method"] == method:
            return httpx.Response(200, json={
                "jsonrpc": "2.0",
                "id": payload["id"],
                "error": {"code": -32602, "message": f"Invalid parameters: {TOKEN}"},
            })
        if payload["method"] == "initialize":
            return _reply(payload, INITIALIZED)
        assert payload["method"] == "notifications/initialized"
        return httpx.Response(202)

    with _client(respond) as client:
        with pytest.raises(error_type, match="-32602.*Invalid parameters") as raised:
            client.call_tool("daily_list_tags")
    assert TOKEN not in str(raised.value)


@pytest.mark.parametrize(("content", "expected"), [
    ([{"type": "text", "text": "Write scope required"}], "Write scope required"),
    ([], "daily_create_task failed"),
])
def test_mcp_tool_error(content, expected):
    def respond(request, payload):
        return _reply(payload, {"isError": True, "content": content, "structuredContent": {"ok": True}})

    with _client(_after_initialize(respond)) as client, pytest.raises(DailyOSToolError, match=expected):
        client.call_tool("daily_create_task", {"title": "Example"})


@pytest.mark.parametrize(("error", "message"), [
    (httpx.ConnectError, "Could not exchange"),
    (httpx.ReadTimeout, "timed out"),
    (httpx.ConnectTimeout, "timed out"),
])
def test_httpx_network_errors(error, message):
    def respond(request):
        assert request.extensions["timeout"]["read"] == 4.0
        raise error("Test network failure", request=request)

    with _client(respond, timeout=4.0) as client, pytest.raises(DailyOSConnectionError, match=message):
        client.initialize()


@pytest.mark.parametrize(("media_type", "body", "message"), [
    ("application/json", "this is not JSON", "invalid JSON"),
    ("text/event-stream", "data: invalid\n\n", "invalid JSON"),
    ("text/event-stream", ": heartbeat\n\n", "request ID"),
    ("application/json", '{"id":9,"jsonrpc":"2.0","result":{}}', "request ID"),
    ("application/json", '{"id":1,"result":{}}', "JSON-RPC 2.0"),
    ("application/json", '{"id":1,"jsonrpc":"2.0"}', "valid result"),
    ("application/json", '{"id":1,"jsonrpc":"2.0","result":{}}', "protocol version"),
    ("text/html", "<html></html>", "unexpected response type"),
])
def test_malformed_response(media_type, body, message):
    def respond(request):
        return httpx.Response(200, headers={"Content-Type": media_type}, text=body)

    with _client(respond) as client, pytest.raises(DailyOSConnectionError, match=message):
        client.initialize()


def test_expired_session_does_not_retry_tool_call():
    methods = []

    def respond(request):
        payload = json.loads(request.content)
        method = payload["method"]
        methods.append(method)
        if method == "initialize":
            return _reply(payload, INITIALIZED, headers={"Mcp-Session-Id": "session-example"})
        if method == "notifications/initialized":
            return httpx.Response(202)
        return httpx.Response(404)

    with _client(respond) as client, pytest.raises(DailyOSConnectionError, match="session expired"):
        client.call_tool("daily_create_task", {"title": "Example"})
    assert methods == ["initialize", "notifications/initialized", "tools/call"]


@pytest.mark.parametrize("url", ["example.com", "ftp://example.com", "https://example.com:wrong"])
def test_invalid_url_has_typed_error(url):
    with pytest.raises(DailyOSConnectionError, match="valid HTTP or HTTPS DailyOS URL"):
        MCPClient(url, TOKEN)


@pytest.mark.parametrize("token", ["", "line\nbreak", "non-ascii-é"])
def test_invalid_token_has_typed_error(token):
    with pytest.raises(DailyOSAuthError, match="valid personal access token"):
        MCPClient(URL, token)
